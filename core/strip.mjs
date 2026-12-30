// The 16-line word layout is in US6742188B1, tables 1–3.
// Read in transmission order. A row group never crosses two fields.
export function linePattern(value) {
  const [a, b, c, d, e, f, g, h, j] = Array.from({ length: 9 }, (_, i) => (value >> i) & 1);
  return [
    a,
    b,
    c,
    d,
    b ^ c ^ d,
    a ^ b ^ d,
    a ^ c ^ d,
    e,
    f,
    g,
    h,
    j,
    e ^ f ^ g ^ h,
    e ^ f ^ h ^ j,
    e ^ g ^ h ^ j,
    f ^ g ^ h ^ j,
  ].reduce((v, bit, i) => v | (bit << i), 0);
}

const word = new Int16Array(65536).fill(-1);
for (let i = 0; i < 512; i++) word[linePattern(i)] = i;
const evidence = new Int8Array(word.length);
for (let i = 0; i < word.length; i++) {
  const v = word[i];
  evidence[i] = v === 1 ? 9 : v >= 256 && v < 384 ? 5 : v === 0 ? 0 : -2;
}

export function readWords(strip, width, col, top, threshold, doubleRate, frameBase = 0) {
  const step = width * 480;
  const count = strip.length / step;
  const fields = doubleRate ? 1 : 2;
  const out = new Int16Array(count * fields * 13);
  let k = 0;
  for (let f = 0; f < count; f++) {
    for (let field = 0; field < fields; field++) {
      const row = top ^ (doubleRate ? (f + frameBase) & 1 : field);
      let off = f * step + row * width + col;
      for (let j = 0; j < 13; j++) {
        let value = 0;
        for (let b = 0; b < 16; b++, off += 2 * width) {
          if (strip[off] >= threshold) value |= 1 << b;
        }
        out[k++] = word[value];
      }
    }
  }
  return out;
}

// A packet starts at word 1. Never infer a missing bit or fill in a damaged payload.
export function packets(words) {
  const items = [];
  let starts = 0;
  for (let i = 0; i + 1 < words.length; i++) {
    if (words[i] !== 1) continue;
    starts++;
    const size = words[i + 1] - 256;
    if (size < 2 || size > 9) continue;
    const end = i + 2 + Math.ceil((size * 8) / 7);
    if (end > words.length || (end < words.length && words[end] >= 256)) continue;
    let buf = 0,
      used = 0,
      sum = 0,
      bytes = [];
    for (let n = i + 2; n < end; n++) {
      const w = words[n] - 256;
      if (w < 0 || w > 127) {
        buf = -1;
        break;
      }
      buf |= w << used;
      used += 7;
      if (used >= 8) {
        bytes.push(buf & 255);
        sum += buf & 255;
        buf >>>= 8;
        used -= 8;
      }
    }
    if (buf || bytes.length !== size || sum & 255) continue;
    const [header] = bytes;
    items.push({ index: i, channel: header >>> 5, type: header & 31, data: bytes.slice(1, -1) });
    i = end - 1;
  }
  return { starts, items };
}

const standard = { width: 24, fps: 30000 / 1001, column: null, top: null, threshold: null };
export function settings(input = {}) {
  const opts = { ...standard, ...input };
  const { width, fps, column, top, threshold } = opts;
  function int(n, lo, hi) {
    return Number.isInteger(n) && n >= lo && n <= hi;
  }
  if (!int(width, 1, 128)) throw Error('Use 1 to 128 pixels from the left edge.');
  if (column !== null && !int(column, 0, width - 1)) throw Error('Column is outside this strip.');
  if (top !== null && !int(top, 0, 65))
    throw Error('Start the first field on a row between 0 and 65.');
  if (threshold !== null && !int(threshold, 1, 254))
    throw Error('Choose a brightness threshold from 1 to 254.');
  if (!Number.isFinite(fps) || Math.min(Math.abs(fps - 29.97), Math.abs(fps - 59.94)) > 0.25) {
    throw Error('Use an NTSC transfer at 29.97 or 59.94 frames per second.');
  }
  return { ...opts, doubleRate: fps > 45 };
}

// Score all possible starts at once by sliding a 16-bit window down the odd
// and even scan lines. A flat black border carries no positive evidence.
function candidates(strip, opts) {
  const { width, top, column, threshold, doubleRate, base } = opts;
  const count = strip.length / (width * 480);
  const samples = Math.min(count, 39);
  const trials = [];
  for (let col = column ?? 0; col <= (column ?? width - 1); col++) {
    for (const cut of threshold === null ? [79, 110, 144] : [threshold]) {
      const rows = new Int32Array(450);
      for (let j = 0; j < samples; j++) {
        const frame = Math.floor(((j + 0.25) * count) / samples);
        const start = frame * 480 * width + col;
        for (let parity = 0; parity < 2; parity++) {
          let bits = 0;
          for (let y = parity; y < 480; y += 2) {
            bits = (bits >>> 1) | (strip[start + y * width] >= cut ? 32768 : 0);
            if (y >= 30) {
              const pos = (y - 30) ^ (doubleRate ? (frame + base) & 1 : 0);
              rows[pos] += evidence[bits];
            }
          }
        }
      }
      for (let row = top ?? 0; row <= (top ?? 65); row++) {
        let score = 0;
        for (let k = 0; k < 13; k++) {
          const y = row + k * 32;
          score += rows[y] + (doubleRate ? 0 : rows[y ^ 1]);
        }
        trials.push({ score, col, row, cut });
      }
    }
  }
  trials.sort((a, b) => b.score - a.score || Math.abs(a.row - 16) - Math.abs(b.row - 16));
  return trials;
}

function calibrate(strip, opts, prev) {
  const all = candidates(strip, opts);
  if (!all.length) throw Error('No column to inspect.');
  const best = all[0];
  if (best.score <= 0 && opts.column === null) return prev ?? { ...best, locked: false };
  const finalists = all.filter((x) => x.score >= best.score * 0.68).slice(0, 16);
  if (prev?.locked) finalists.unshift(prev);
  if (!finalists.length) finalists.push(best);
  const frames = Math.min(strip.length / (480 * opts.width), opts.doubleRate ? 240 : 120);
  const excerpt = strip.subarray(0, frames * 480 * opts.width);
  let pick = null;
  for (const t of finalists) {
    const w = readWords(excerpt, opts.width, t.col, t.row, t.cut, opts.doubleRate, opts.base);
    const { items, starts } = packets(w);
    let usable = 0,
      valid = 0;
    for (const q of items) if (q.type === 9 || (q.type >= 4 && q.type <= 6)) usable++;
    for (const b of w) if (b >= 0) valid++;
    const score = items.length * 10 + usable - (starts - items.length) * 0.7 + valid / w.length;
    if (!pick || score > pick.score)
      pick = { ...t, score, locked: items.length > 0 || best.score > 0 };
  }
  return pick;
}

function hex(n) {
  return n.toString(16).padStart(2, '0').toUpperCase();
}
export function eventsFromWords(words, fps = 30000 / 1001) {
  const { starts, items } = packets(words);
  const frameSize = fps > 45 ? 13 : 26,
    period = 1 / (fps * frameSize);
  const voices = new Map(),
    active = new Map(),
    cues = [],
    routes = new Map();
  const unknown = {};
  // Service records associate a product number with a current output lane.
  // This is a measurement, not a universal table of character names.
  for (const { index, channel, type, data } of items) {
    const time = index * period;
    if (channel === 7 && type === 2 && data.length === 3 && data[1] === 0 && data[2] <= 5) {
      if (!routes.has(data[2])) routes.set(data[2], new Set());
      routes.get(data[2]).add(data[0]);
      continue;
    }
    if (type === 9 && channel <= 5 && data.length === 2) {
      const [id, parameter] = data;
      const key = hex(id) + hex(parameter);
      let event = active.get(key);
      // An instruction can be sent to several lanes in consecutive packets.
      if (!event || time - event.time > 0.106 || event.lanes.includes(channel)) {
        event = {
          kind: 'cue',
          time,
          frame: Math.floor(index / frameSize),
          id,
          parameter,
          lanes: [],
          words: [],
        };
        active.set(key, event);
        cues.push(event);
      }
      event.lanes.push(channel);
      event.words.push(index);
    } else if (
      (type === 4 && !data.length) ||
      (type === 5 && data.length === 5) ||
      (type === 6 && data.length === 7)
    ) {
      if (data.length && data[0] & 16) {
        unknown.repeat = (unknown.repeat || 0) + 1;
        continue;
      }
      if (!voices.has(channel)) voices.set(channel, []);
      voices.get(channel).push({ frame: Math.floor(index / frameSize), index, data });
    }
  }
  const phrases = [];
  let voiced = 0;
  for (const [channel, units] of voices) {
    let group = [];
    const flush = () => {
      if (group.reduce((n, q) => n + Number(q.data.length > 0), 0) >= 3) {
        const first = group[0];
        phrases.push({
          kind: 'speech',
          time: first.index * period,
          frame: first.frame,
          channel,
          frames: group.map((q) => q.data),
          words: group.map((q) => q.index),
        });
      }
      group = [];
    };
    for (const unit of units) {
      if (group.length && unit.frame - group.at(-1).frame > (fps > 45 ? 14 : 7)) flush();
      group.push(unit);
      voiced++;
    }
    flush();
  }
  const events = [...cues, ...phrases].sort((a, b) => a.time - b.time);
  const mappings = Object.fromEntries([...routes].map(([k, v]) => [k, [...v]]));
  return {
    events,
    stats: {
      starts,
      valid: items.length,
      rejected: starts - items.length,
      speechPackets: voiced,
      phrases: phrases.length,
      cues: cues.length,
      unknown,
    },
    mappings,
  };
}

export class Scanner {
  constructor(input = {}) {
    this.options = settings(input);
    this.frames = 0;
    this.steps = [];
    this.buffers = [];
    this.layout = null;
  }
  push(strip) {
    const { width, doubleRate } = this.options;
    const size = width * 480,
      n = strip.length / size;
    if (!Number.isInteger(n) || !n) throw Error('The strip ends halfway through a picture.');
    const fixed = { ...this.options, base: this.frames };
    const c = calibrate(strip, fixed, this.layout);
    const { col, row, cut } = c;
    const words = readWords(strip, width, col, row, cut, doubleRate, this.frames);
    const prev = this.steps.at(-1);
    if (!prev || prev.column !== col || prev.top !== row || prev.threshold !== cut) {
      this.steps.push({ from: this.frames, column: col, top: row, threshold: cut });
    }
    this.layout = c;
    this.frames += n;
    this.buffers.push(words);
    return c;
  }
  finish() {
    if (!this.frames) throw Error('No complete video frames were available.');
    const { fps } = this.options;
    const data = new Int16Array(this.frames * (fps > 45 ? 13 : 26));
    let pos = 0;
    for (const b of this.buffers) {
      data.set(b, pos);
      pos += b.length;
    }
    this.buffers = [];
    return {
      format: 'ActiMates Replay 1',
      fps,
      frames: this.frames,
      calibration: this.steps,
      ...eventsFromWords(data, fps),
    };
  }
}
