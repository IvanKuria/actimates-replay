import { levels } from './levels.mjs';

// This is a listening approximation of D6 frames. It uses a generated excitation
// and a ten-stage lattice. The show sound and the toy's ROM are never loaded.
export const HZ = 10000;
const lengths = [4, 1, 7, 6, 6, 5, 5, 4, 4, 4, 3, 3, 3];
function parameters(body) {
  if (!body.length) return new Array(12).fill(0);
  if (![5, 7].includes(body.length)) throw Error('Unsupported speech frame.');
  let p = 0;
  const [energy, repeat, pitch, ...indices] = lengths.map((n) => {
    let x = 0;
    for (let k = 0; k < n; k++, p++) x = x * 2 + (((body[p >>> 3] || 0) >> (p & 7)) & 1);
    return x;
  });
  if (repeat) throw Error('Repeat speech frames are not supported.');
  const period = pitch ? levels.PH[pitch] : 0;
  return [
    levels.EN[energy] / 128,
    period,
    ...indices.map((v, i) => (pitch || i < 4 ? levels['K' + (i + 1)][v] / 2048 : 0)),
  ];
}

function pulse(time) {
  const a = 0.86 * Math.PI * time;
  return 0.86 * (a === 0 ? 1 : Math.sin(a) / a);
}
export function speech(frames) {
  if (frames.length > 9000)
    throw Error('Speech segment exceeds three minutes. Try a shorter clip.');
  const n = frames.length * 200;
  const wave = new Float64Array(n),
    impulse = new Float64Array(n + 16);
  const energy = new Float64Array(n),
    coeff = new Float64Array(10);
  const periods = new Float64Array(n),
    states = new Float64Array(11);
  let phase = 0.999,
    seed = 1278;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) + 0.5) / 4294967296;
  let prev;
  const params = frames.map(parameters);
  for (let i = 0; i < frames.length; i++) {
    let b = params[i],
      a = prev ?? [0, ...b.slice(1)];
    prev = b;
    if (b[0] === 0 && a[0]) b = [0, ...a.slice(1)];
    else if (!a[0] || !!a[1] !== !!b[1]) a = [a[0], ...b.slice(1)];
    for (let k = 0; k < 200; k++) {
      const t = (k + 0.5) / 200,
        j = i * 200 + k,
        p = (periods[j] = a[1] + t * (b[1] - a[1]));
      energy[j] = a[0] + t * (b[0] - a[0]);
      if (p === 0) {
        wave[j] = 0.21 * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
        continue;
      }
      const last = phase;
      phase += 1 / p;
      if (Math.floor(phase) === Math.floor(last)) continue;
      for (let v = 0; v < 15; v++)
        impulse[j + v] +=
          pulse(v - 7 + (phase % 1) * p) * (0.54 - 0.46 * Math.cos((2 * Math.PI * v) / 14));
    }
  }
  prev = null;
  for (let i = 0; i < frames.length; i++) {
    let b = params[i],
      a = prev ?? [0, ...b.slice(1)];
    prev = b;
    if (b[0] === 0 && a[0]) b = [0, ...a.slice(1)];
    else if (!a[0] || !!a[1] !== !!b[1]) a = [a[0], ...b.slice(1)];
    for (let k = 0; k < 200; k++) {
      const j = i * 200 + k,
        t = (k + 0.5) / 200;
      let v = energy[j] * (periods[j] ? impulse[j + 7] : wave[j]);
      for (let h = 9; h >= 0; h--) {
        coeff[h] = a[h + 2] + t * (b[h + 2] - a[h + 2]);
        v -= coeff[h] * states[h];
        states[h + 1] = states[h] + coeff[h] * v;
      }
      if (!Number.isFinite(v)) throw Error('Invalid speech coefficients.');
      states[0] = v;
      wave[j] = v;
    }
  }
  const absolute = wave.map(Math.abs).sort();
  const gain = 1.3 * (absolute[Math.floor((n - 1) * 0.995)] || 0.000001);
  return Float32Array.from(
    wave,
    (x, j) => 0.76 * Math.tanh(x / gain) * Math.min(1, j / 18, (n - 1 - j) / 38),
  );
}

export function pcm(w) {
  const bytes = new Uint8Array(44 + 2 * w.length),
    v = new DataView(bytes.buffer);
  const tag = (k, s) => [...s].forEach((c, i) => v.setUint8(k + i, c.charCodeAt(0)));
  const two = (k, x) => v.setUint16(k, x, true),
    four = (k, x) => v.setUint32(k, x, true);
  tag(0, 'RIFF');
  four(4, bytes.length - 8);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  four(16, 16);
  two(20, 1);
  two(22, 1);
  four(24, HZ);
  four(28, 2 * HZ);
  two(32, 2);
  two(34, 16);
  tag(36, 'data');
  four(40, 2 * w.length);
  for (let i = 0; i < w.length; i++)
    v.setInt16(44 + 2 * i, Math.round(Math.min(1, Math.max(-1, w[i])) * 32766), true);
  return bytes;
}

export function track(report, channel) {
  const phrases = report.events.filter((e) => e.channel === channel && e.kind === 'speech');
  if (!phrases.length) throw Error('No recoverable speech on this lane.');
  const size = Math.min(3600 * HZ, Math.ceil((HZ * report.frames) / report.fps));
  if (report.frames > Math.ceil(report.fps * 3600))
    throw Error('Export up to one hour per WAV. Select a shorter section.');
  const out = new Float32Array(size);
  for (const event of phrases) {
    const start = Math.round(event.time * HZ);
    const w = speech(event.frames);
    for (let i = 0; i < w.length && i + start < out.length; i++) out[start + i] += w[i];
  }
  return out;
}
