import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsFromWords, linePattern, packets, Scanner } from '../core/strip.mjs';
import { raster, sample, wrap } from '../core/example.mjs';
import { HZ, pcm, speech, track } from '../core/play.mjs';
import { time, csv, lanes } from '../core/report.mjs';

function read(data, opts = {}, stride = 480 * 480) {
  const scanner = new Scanner({ width: 1, ...opts });
  for (let pos = 0; pos < data.length; pos += stride)
    scanner.push(data.subarray(pos, pos + stride));
  return scanner.finish();
}

test('line layout and a fixed example packet', () => {
  assert.equal(linePattern(1), 0x61);
  assert.equal(linePattern(256), 0xe800);
  assert.equal(linePattern(511), 0x0fff);
  assert.equal(new Set(Array.from({ length: 512 }, (_, i) => linePattern(i))).size, 512);
  const frame = [1, 260, 265, 354, 256, 304, 268];
  assert.deepEqual(packets(frame).items, [{ index: 0, channel: 0, type: 9, data: [49, 0] }]);
  assert.deepEqual(wrap(9, [49, 0]), frame);
});

test('a changed picture bit or a bad byte sum cannot create a cue', () => {
  const words = [1, 260, 265, 354, 256, 304, 268];
  const strip = raster(words);
  for (let y = 0; y < 16; y++) {
    const pixel = 16 + 32 * 3 + 2 * y;
    const edited = strip.slice();
    edited[pixel] = 255 - edited[pixel];
    assert.equal(read(edited, { column: 0, top: 16, threshold: 110 }).stats.cues, 0);
  }
  assert.equal(packets([1, 260, 265, 355, 256, 304, 268]).items.length, 0);
  assert.equal(packets([...words, 265]).items.length, 0);
  assert.equal(packets(words.slice(0, -1)).items.length, 0);
  assert.equal(packets([1, 260, 265, 354, 256, 304, 332]).items.length, 0);
});

test('a packet can cross a field and a scan block', () => {
  const a = new Int16Array(52);
  a.set(wrap(73, [230, 2]), 23);
  const r = read(raster(a), { column: 0, top: 16, threshold: 110 }, 480);
  assert.equal(r.events.length, 1);
  assert.deepEqual(r.events[0].lanes, [2]);
  assert.deepEqual(r.events[0].words, [23]);
});

test('the practice recording has three spoken events and two grouped commands', () => {
  const a = read(sample());
  assert.equal(a.frames, 270);
  assert.deepEqual(a.stats, {
    starts: 95,
    valid: 95,
    rejected: 0,
    speechPackets: 91,
    phrases: 3,
    cues: 2,
    unknown: {},
  });
  assert.deepEqual(lanes(a), [1, 2]);
  assert.deepEqual(
    a.events.map((e) => e.frame),
    [18, 76, 126, 171, 231],
  );
  assert.deepEqual(a.events[2].lanes, [0, 1, 2]);
  assert.deepEqual(a.events[4].lanes, [0]);
  assert.equal(a.events[2].id, 0x31);
  assert.deepEqual(read(sample(), {}, 33 * 480).events, a.events);
  assert.equal(time(a.events[2].time, true), '00:04.204');
  assert.equal(time(3681.098, true), '01:01:21.098');
  assert.match(csv(a), /4\.204200,126,cue,0 1 2,31,00,,3276 3283 3290/);
});

test('finds a noisy, off-center column without confusing an adjacent black border', () => {
  const p = sample(),
    b = new Uint8Array(24 * p.length);
  let s = 12;
  for (let i = 0; i < p.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    b[i * 24 + 17] = p[i] + (s % 31) - 15;
  }
  const a = read(b, { width: 24 }, 480 * 24 * 270);
  assert.equal(a.calibration[0].column, 17);
  assert.deepEqual(a.events, read(p).events);
  assert.equal(read(b, { width: 24, column: 16 }, 480 * 24 * 270).stats.valid, 0);
});

test('changes in the left border can move the signal during a tape', () => {
  const a = sample(),
    both = new Uint8Array(a.length * 4);
  for (let i = 0; i < a.length; i++) {
    both[i * 2] = a[i];
    both[2 * a.length + 2 * i + 1] = a[i];
  }
  const r = read(both, { width: 2 }, 2 * a.length);
  assert.deepEqual(
    r.calibration.map((k) => k.column),
    [0, 1],
  );
  assert.equal(r.stats.valid, 190);
});

test('59.94 fps field images keep the timing even across odd block boundaries', () => {
  const a = sample(),
    split = new Uint8Array(a.length * 2);
  for (let i = 0; i < a.length; i++) {
    const f = Math.floor(i / 480);
    split[f * 960 + (i % 2) * 480 + (i % 480)] = a[i];
  }
  const r = read(split, { fps: 60000 / 1001 }, 173 * 480);
  assert.deepEqual(
    r.events.map((e) => e.words),
    read(a).events.map((e) => e.words),
  );
  assert.deepEqual(
    r.events.map((e) => e.time),
    read(a).events.map((e) => e.time),
  );
  assert.equal(r.stats.valid, 95);
});

test('channel assignments, different parameters, and duplicate lanes stay separate', () => {
  const b = [
    ...wrap(0xe2, [10, 0, 4]),
    ...wrap(9, [49, 0]),
    ...wrap(137, [49, 0]),
    ...wrap(9, [49, 0]),
    ...wrap(41, [49, 1]),
  ];
  const r = eventsFromWords(b);
  assert.deepEqual(r.mappings, { 4: [10] });
  assert.deepEqual(
    r.events.map((e) => e.lanes),
    [[0, 4], [0], [1]],
  );
  assert.deepEqual(
    r.events.map((e) => e.parameter),
    [0, 0, 1],
  );
  assert.deepEqual(lanes(r), []);
  assert.throws(() => track(r, 4), /No recoverable/);
});

test('silence and repeat frames alone never become an invented voice', () => {
  const r = eventsFromWords([...wrap(4, []), ...wrap(5, [16, 0, 0, 0, 0]), ...wrap(4, [])]);
  assert.equal(r.stats.unknown.repeat, 1);
  assert.equal(r.events.length, 0);
  assert.throws(() => speech([[16, 0, 0, 0, 0]]), /Repeat/);
  assert.throws(() => speech([[0]]), /Unsupported/);
  assert.throws(() => speech(Array(9001).fill([])), /three minutes/);
});

test('voice rendering is deterministic with the first sound at the packet time', () => {
  const r = read(sample()),
    a = speech(r.events[0].frames),
    b = track(r, 1);
  assert.equal(HZ, 10000);
  assert.equal(a.length, 6600);
  assert.ok(a.every((x) => Number.isFinite(x) && Math.abs(x) <= 0.77));
  assert.ok(a.some((x) => Math.abs(x) > 0.3));
  assert.ok(b.slice(0, 6006).every((x) => !x));
  assert.deepEqual(b.slice(6006, 6006 + a.length), a);
  const w = pcm(b),
    v = new DataView(w.buffer);
  assert.equal(w.length, 44 + b.length * 2);
  assert.equal(v.getUint32(24, true), HZ);
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 2 * b.length);
});

test('rejects unsupported scans before reading the picture', () => {
  for (const options of [
    { fps: 25 },
    { width: 0 },
    { column: 1, width: 1 },
    { top: 66 },
    { threshold: 0 },
  ])
    assert.throws(() => new Scanner(options));
  assert.throws(() => read(sample().slice(1)), /halfway/);
  assert.throws(() => new Scanner().finish(), /complete/);
  assert.deepEqual(read(new Uint8Array(4800).fill(164)).events, []);
});
