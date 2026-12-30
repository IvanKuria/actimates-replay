import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sample } from '../core/example.mjs';

const exe = fileURLToPath(new URL('../cli.mjs', import.meta.url));
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'actimates-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return {
    dir,
    run: (...args) => spawnSync(process.execPath, [exe, ...args], { cwd: dir, encoding: 'utf8' }),
    read: (file) => readFileSync(join(dir, file)),
    put: (file, data) => writeFileSync(join(dir, file), data),
  };
}

test('CLI accepts paths with spaces and protects an existing output directory', (t) => {
  const { run, read, put } = setup(t);
  put('practice tape.col', sample());
  const r = run('practice tape.col', 'my results', '--keep-column');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(new Uint8Array(read('my results/measured.col')), sample());
  const result = JSON.parse(read('my results/events.json'));
  assert.equal(result.stats.valid, 95);
  assert.equal(result.stats.cues, 2);
  assert.equal(result.events.length, 5);
  assert.equal(read('my results/events.csv').toString().trim().split('\n').length, 6);
  assert.ok(read('my results/lane-2.wav').length > 44);
  assert.notEqual(run('practice tape.col', 'my results').status, 0);
  assert.ok(read('my results/lane-2.wav').length > 44);
});

test('raw 24-column files, shortened reads and invalid input', (t) => {
  const { run, read, dir, put } = setup(t);
  const col = sample(),
    edge = new Uint8Array(col.length * 24);
  col.forEach((v, i) => {
    edge[i * 24 + 9] = v;
  });
  put('test.edge', edge);
  assert.equal(run('test.edge', 'log', '--report-only', '--seconds', '2').status, 0);
  const report = JSON.parse(read('log/events.json'));
  assert.equal(report.stats.phrases, 1);
  assert.equal(report.calibration[0].column, 9);
  assert.deepEqual(readdirSync(join(dir, 'log')).sort(), ['events.csv', 'events.json']);
  put('short.col', col.slice(0, 300));
  assert.notEqual(run('short.col', 'incomplete').status, 0);
  assert.notEqual(run('test.edge', 'oops', '--column', '24').status, 0);
  assert.notEqual(run('test.edge', 'oops', '--from', '4').status, 0);
  assert.notEqual(run('test.edge', 'oops', '--seconds', '3700').status, 0);
  assert.notEqual(run('test.edge', 'oops', '--madeup').status, 0);
  assert.deepEqual(readdirSync(dir).sort(), ['log', 'short.col', 'test.edge']);
});

test('silent video and the raw strip produce the same events', (t) => {
  for (const tool of ['ffmpeg', 'ffprobe']) {
    if (spawnSync(tool, ['-version'], { stdio: 'ignore' }).status !== 0) {
      t.skip('Install FFmpeg to include the video test.');
      return;
    }
  }
  const { dir, run, read, put } = setup(t);
  const a = sample(),
    frame = Buffer.alloc(48 * a.length, 18);
  a.forEach((v, i) => frame.fill(v, i * 48 + 6, i * 48 + 14));
  put('practice.col', a);
  const mux = spawnSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'gray',
      '-video_size',
      '48x480',
      '-framerate',
      '30000/1001',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'ffv1',
      '-threads',
      '1',
      'silent.mkv',
    ],
    { cwd: dir, input: frame },
  );
  assert.equal(mux.status, 0, mux.stderr.toString());
  for (const input of ['silent.mkv', 'practice.col']) {
    const r = run(input, input + '-out', '--report-only');
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(
    JSON.parse(read('silent.mkv-out/events.json')).events,
    JSON.parse(read('practice.col-out/events.json')).events,
  );
});
