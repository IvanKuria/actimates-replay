#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { Scanner } from './core/strip.mjs';
import { track, pcm } from './core/play.mjs';
import { csv, lanes } from './core/report.mjs';

const help = `ActiMates Replay

  node cli.mjs <recording> <new folder> [options]

  --from SEC       start in seconds, for video files
  --seconds SEC    length, up to one hour per scan
  --strip WIDTH    raw gray8 input, WIDTH bytes per row, 480 rows
  --fps FPS        raw frame rate (default 30000/1001)
  --column X       pin one column in the left 24 pixels (zero based)
  --top Y          pin the start row of field one, 0–65
  --threshold N    pin the brightness threshold, 1–254
  --keep-column    save the measured column as a .col file
  --report-only    skip audio exports
  --help           show this list

Original-height NTSC video needs ffmpeg and ffprobe. Raw strips need only Node.
.col is gray8 1 by 480. .edge is 24 by 480. Use --fps 59.94 for split fields.`;

function ffprobe(input) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file,pipe',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=height,width,avg_frame_rate,r_frame_rate',
      '-of',
      'json',
      input,
    ],
    { encoding: 'utf8', timeout: 30000 },
  );
  if (result.error?.code === 'ENOENT')
    throw Error('Please install FFmpeg with ffprobe or use a .col file.');
  if (result.status !== 0) throw Error('Could not open a local video in ffprobe.');
  const track = JSON.parse(result.stdout).streams[0];
  if (!track || track.height !== 480 || track.width < 24)
    throw Error('Use an uncropped video with 480 rows.');
  // Prefer NTSC timebase to the average of a short clip with a partial last frame.
  for (const value of [track.r_frame_rate, track.avg_frame_rate]) {
    const [a, b] = value.split('/').map(Number);
    if (Math.min(Math.abs(a / b - 29.97), Math.abs(a / b - 59.94)) <= 0.25) return a / b;
  }
  throw Error('Expected 29.97 or 59.94 fps NTSC video.');
}

async function main(args) {
  if (args.includes('--help') || !args.length) return console.log(help);
  const positional = [],
    opts = {};
  const numbers = ['--column', '--strip', '--fps', '--top', '--threshold', '--from', '--seconds'];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (numbers.includes(arg)) {
      const value = Number(args[++i]);
      if (!Number.isFinite(value)) throw Error('Expected a number after ' + arg);
      opts[arg.slice(2)] = value;
    } else if (['--keep-column', '--report-only'].includes(arg)) opts[arg.slice(2)] = true;
    else if (arg.startsWith('-')) throw Error('Unknown option ' + arg);
    else positional.push(arg);
  }
  if (positional.length !== 2)
    throw Error('Specify a local recording and a new output folder. See --help.');
  const [input, dir] = positional.map((x) => resolve(x));
  if (!existsSync(input)) throw Error('Input file not found.');
  if (existsSync(dir))
    throw Error('Choose a new destination. No existing folder will be overwritten.');
  const raw = opts.strip !== undefined || /\.(col|edge)$/i.test(input);
  if (!raw && /\.gray$/i.test(input)) throw Error('Specify --strip WIDTH for a .gray stream.');
  if (raw && opts.from != null) throw Error('--from is only available with a video.');
  if (!raw && opts.fps != null) throw Error('--fps is only available with a strip.');
  const from = opts.from ?? 0,
    seconds = opts.seconds ?? 3600;
  if (from < 0 || seconds <= 0 || seconds > 3600)
    throw Error('Set a start of 0 or later and a duration of up to 3600 seconds.');
  const fps = raw ? (opts.fps ?? 30000 / 1001) : ffprobe(input);
  const width = raw ? (opts.strip ?? (/\.edge$/i.test(input) ? 24 : 1)) : 24;
  const scanner = new Scanner({
    width,
    fps,
    column: opts.column ?? null,
    top: opts.top ?? null,
    threshold: opts.threshold ?? null,
  });
  const cap = Math.ceil(fps * seconds);
  const bytes = width * 480,
    limit = cap * bytes,
    block = Buffer.alloc(480 * bytes);
  let pos = 0,
    total = 0,
    task,
    finished;
  const columns = [];
  function feed(data) {
    const layout = scanner.push(data);
    if (opts['keep-column']) {
      const col = Buffer.alloc(data.length / width);
      for (let i = 0; i < col.length; i++) col[i] = data[i * width + layout.col];
      columns.push(col);
    }
  }
  let source;
  if (raw) source = createReadStream(input, { end: limit - 1 });
  else {
    task = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-threads',
        '2',
        '-filter_threads',
        '1',
        '-protocol_whitelist',
        'file,pipe',
        ...(from ? ['-ss', String(from)] : []),
        '-i',
        input,
        '-t',
        String(seconds),
        '-map',
        '0:v:0',
        '-an',
        '-sn',
        '-dn',
        '-vf',
        'format=gray,crop=24:480:0:0',
        '-fps_mode',
        'passthrough',
        '-frames:v',
        String(cap),
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    source = task.stdout;
    finished = new Promise((resolve) => {
      task.once('error', () => resolve(-1));
      task.once('close', (code) => resolve(code));
    });
  }
  try {
    for await (const chunk of source) {
      total += chunk.length;
      for (let j = 0; j < chunk.length; ) {
        const n = Math.min(chunk.length - j, block.length - pos);
        chunk.copy(block, pos, j, j + n);
        pos += n;
        j += n;
        if (pos === block.length) {
          feed(block);
          pos = 0;
        }
      }
    }
    if (finished && (await finished) !== 0)
      throw Error('ffmpeg could not finish decoding this file.');
  } finally {
    if (task && task.exitCode === null) task.kill();
  }
  if (pos) feed(block.subarray(0, pos));
  const report = scanner.finish();
  report.sourceStart = from;
  report.atLimit = total >= limit;
  const { phrases, cues } = report.stats;
  const write = (file, data) => writeFileSync(join(dir, file), data, { flag: 'wx' });
  mkdirSync(dir);
  write('events.json', JSON.stringify(report, null, 2) + '\n');
  write('events.csv', csv(report));
  if (columns.length) write('measured.col', Buffer.concat(columns));
  console.log('%d pictures, %d speech segments, %d cue events', report.frames, phrases, cues);
  if (report.atLimit) console.log('Reached the time limit. Times are relative to this scan.');
  if (cues && !phrases) console.log('Toy commands survived. There is no decoded speech to play.');
  if (!cues && !phrases)
    console.log('No readable responses in this section. Check the original picture edge.');
  if (!opts['report-only']) {
    for (const channel of lanes(report))
      write('lane-' + channel + '.wav', pcm(track(report, channel)));
  }
}
main(process.argv.slice(2)).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
