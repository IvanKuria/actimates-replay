import { Input, BlobSource, ALL_FORMATS, VideoSampleSink } from 'mediabunny';
import { Scanner } from '../core/strip.mjs';
const chunkSize = 480;
const maxSeconds = 3600;

function notify(time, total) {
  postMessage({ progress: { time, total } });
}

async function fromStrip(file, width, rate) {
  const step = 480 * width;
  if (!file.size || file.size % step)
    throw Error('That strip ends partway through a frame. Check the width.');
  const fps = rate ? 60000 / 1001 : 30000 / 1001;
  const scanner = new Scanner({ width, fps });
  const limit = step * Math.ceil(maxSeconds * fps);
  if (file.size > limit) throw Error('Choose up to one hour at a time.');
  for (let i = 0; i < file.size; i += chunkSize * step) {
    scanner.push(new Uint8Array(await file.slice(i, i + chunkSize * step).arrayBuffer()));
    notify(scanner.frames / fps, file.size / step / fps);
  }
  return scanner.finish();
}

async function fromVideo(file) {
  if (!self.VideoDecoder)
    throw Error('Use a current desktop Chrome or Edge, or open a .col strip.');
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw Error('No video track was found.');
    if (!(await v.canDecode()))
      throw Error('This browser cannot read that codec. Try the FFmpeg step in Help.');
    const stats = await v.computePacketStats(150);
    const average = stats.averagePacketRate;
    if (Math.min(Math.abs(average - 30), Math.abs(average - 60)) > 0.8)
      throw Error('Choose an NTSC transfer at 29.97 or 59.94 fps.');
    const nominal = average > 45 ? 60 : 30;
    const fps = Math.abs(average - nominal) < nominal * 0.0004 ? nominal : (nominal * 1000) / 1001;
    const clock = await v.getDurationFromMetadata();
    const width = 24,
      size = width * 480;
    const scanner = new Scanner({ width, fps });
    const sink = new VideoSampleSink(v);
    const block = new Uint8Array(chunkSize * size);
    let used = 0,
      first = null,
      gaps = 0;
    let scratch = new Uint8Array(4 * size);
    for await (const frame of sink.samples()) {
      try {
        first ??= frame.timestamp;
        const t = frame.timestamp - first;
        const n = scanner.frames + used;
        if (t >= maxSeconds || n >= Math.ceil(maxSeconds * fps)) break;
        if (Math.abs(t - n / fps) > 0.08) gaps++;
        const rect = { x: frame.visibleRect.x, y: frame.visibleRect.y, width, height: 480 };
        if (frame.visibleRect.height !== 480 || frame.visibleRect.width < width || frame.rotation) {
          throw Error(
            'Use a recording with 480 picture rows. Upscaling or cropping can remove the signal.',
          );
        }
        const gray = /^(I420A?|I422A?|I444A?|NV12)$/.test(frame.format);
        const opts = gray ? { rect } : { rect, format: 'RGBA' };
        const need = frame.allocationSize(opts);
        if (scratch.length < need) scratch = new Uint8Array(need);
        const [plane] = await frame.copyTo(scratch, opts);
        if (gray && plane.stride === width) {
          block.set(scratch.subarray(plane.offset, plane.offset + size), used * size);
        } else {
          for (let y = 0; y < 480; y++) {
            let pos = plane.offset + y * plane.stride;
            for (let x = 0; x < width; x++) {
              block[used * size + y * width + x] = gray
                ? scratch[pos++]
                : (77 * scratch[pos] + 150 * scratch[pos + 1] + 29 * scratch[pos + 2]) >> 8;
              if (!gray) pos += 4;
            }
          }
        }
        used++;
        if (used === chunkSize) {
          scanner.push(block);
          used = 0;
        }
        if (n % 45 === 0) notify(t, clock || 0);
      } finally {
        frame.close();
      }
    }
    if (used) scanner.push(block.subarray(0, used * size));
    const report = scanner.finish();
    report.atLimit = scanner.frames >= Math.floor(maxSeconds * fps);
    report.irregularClock = gaps > 0;
    return report;
  } finally {
    input.dispose();
  }
}

onmessage = async ({ data: { file, rate } }) => {
  try {
    if (/\.(mpg|mpeg|vob|ts|m2v)$/i.test(file.name))
      throw Error(
        'For DVD and MPEG-2 video, see Help for a local FFmpeg command that preserves both fields.',
      );
    const result = /\.col$/i.test(file.name)
      ? await fromStrip(file, 1, rate)
      : /\.(edge|gray)$/i.test(file.name)
        ? await fromStrip(file, 24, rate)
        : await fromVideo(file);
    postMessage({ result });
  } catch (e) {
    postMessage({ error: String(e.message || e).slice(0, 320) });
  }
};
