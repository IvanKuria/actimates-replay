// Make an original test strip with a few vowel sounds. No recorded show or toy
// is bundled. This passes through the same optical and speech readers as a file.
import { linePattern } from './strip.mjs';
import { levels } from './levels.mjs';

export function wrap(header, body) {
  let sum = -header;
  for (const b of body) sum -= b;
  const bytes = [header, ...body, sum & 255];
  const out = [1, 256 + bytes.length];
  let buf = 0,
    used = 0;
  for (const value of bytes) {
    buf |= value << used;
    used += 8;
    while (used >= 7) {
      out.push(256 + (buf & 127));
      buf >>>= 7;
      used -= 7;
    }
  }
  if (used) out.push(256 + buf);
  return out;
}

export function raster(words) {
  const height = 480,
    frames = Math.ceil(words.length / 26);
  const pixels = new Uint8Array(frames * height).fill(18);
  for (let i = 0; i < words.length; i++) {
    const code = linePattern(words[i]);
    let p = height * Math.floor(i / 26) + 16 + (Math.floor(i / 13) % 2) + (i % 13) * 32;
    for (let k = 0; k < 16; k++, p += 2) if ((code >> k) & 1) pixels[p] = 189;
  }
  return pixels;
}

const nearest = (a, q) => a.reduce((i, v, k) => (Math.abs(v - q) < Math.abs(a[i] - q) ? k : i), 0);
function coefficients(freqs, bands = [93, 115, 175, 212, 230]) {
  // Design an all-pole vowel from a few formants. Step down to reflection values.
  let a = [1];
  freqs.forEach((hz, i) => {
    const r = Math.exp((-Math.PI * bands[i]) / 10000);
    const next = Array(a.length + 2).fill(0);
    a.forEach((v, j) => {
      next[j] += v;
      next[j + 1] -= 2 * r * Math.cos((2 * Math.PI * hz) / 10000) * v;
      next[j + 2] += r * r * v;
    });
    a = next;
  });
  const k = [];
  for (let i = a.length - 1; i > 0; i--) {
    const t = a[i];
    k.unshift(nearest(levels['K' + i], t * 2048));
    a = a.slice(0, -1).map((v, j) => (v - a[i - j] * t) / (1 - t * t));
  }
  return k;
}

function parameterFrame(level, hz, freqs) {
  const fields = [level, 0, hz ? nearest(levels.PH, 10000 / hz) : 0, ...coefficients(freqs)];
  const body = new Uint8Array(hz ? 7 : 5);
  let pos = 0;
  [4, 1, 7, 6, 6, 5, 5, 4, 4, 4, 3, 3, 3].forEach((bits, i) => {
    if (!hz && i > 6) return;
    for (let j = bits - 1; j >= 0; j--, pos++) body[pos >> 3] |= ((fields[i] >> j) & 1) << pos % 8;
  });
  return body;
}

function phrase(knots) {
  const frames = [];
  let a = knots[0];
  for (const b of knots.slice(1)) {
    for (let i = 0; i < b[0]; i++) {
      const t = (i + 1) / b[0];
      const [, v, p, ...f] = b.map((x, j) => Math.round(a[j] + t * (x - a[j])));
      frames.push(parameterFrame(v, b[2] ? p : 0, [...f, 3470, 4280]));
    }
    a = b;
  }
  return frames;
}
const call = [
  [0, 0, 0, 520, 1710, 2600],
  [2, 6, 0, 520, 1710, 2600],
  [2, 7, 0, 530, 1710, 2600],
  [1, 6, 144, 550, 1810, 2600],
  [5, 10, 157, 556, 1790, 2620],
  [2, 6, 148, 350, 1370, 2840],
  [4, 5, 127, 350, 1200, 2800],
  [2, 8, 148, 458, 1060, 2650],
  [4, 9, 177, 505, 963, 2610],
  [6, 7, 179, 380, 840, 2630],
  [5, 0, 140, 363, 770, 2590],
];
const reply = [
  [0, 0, 190, 660, 1110, 2250],
  [3, 9, 180, 730, 1150, 2360],
  [4, 9, 173, 660, 1070, 2350],
  [3, 0, 160, 628, 1040, 2300],
  [3, 7, 157, 530, 976, 2380],
  [6, 8, 119, 490, 928, 2300],
  [6, 0, 102, 365, 815, 2250],
];
export function sample() {
  const data = new Int16Array(270 * 26);
  const insert = (values, frame, channel) =>
    values.forEach((row, i) =>
      data.set(
        wrap(channel * 32 + (row.length === 7 ? 6 : 5), row),
        26 * frame + Math.round(i * 26 * 0.6),
      ),
    );
  insert(phrase(call), 18, 1);
  insert(phrase(reply), 76, 2);
  for (const lane of [0, 1, 2]) data.set(wrap(lane * 32 + 9, [49, 0]), 26 * 126 + lane * 7);
  insert(phrase(call.map(([d, v, p, ...r]) => [d, v, p * 0.78, ...r])), 171, 1);
  data.set(wrap(9, [49, 0]), 26 * 231);
  return raster(data);
}
