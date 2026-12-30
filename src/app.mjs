import { sample, wrap } from '../core/example.mjs';
import { Scanner, linePattern } from '../core/strip.mjs';
import { pcm, speech, track, HZ } from '../core/play.mjs';
import { lanes, groupKey, time, csv } from '../core/report.mjs';

const $ = (id) => document.getElementById(id);
const screen = $('screen'),
  paint = screen.getContext('2d');
let report,
  title,
  selected = 0,
  example,
  mark,
  worker,
  device,
  playing,
  since,
  token = 0,
  busy = false;
const references = new Map();
const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
function notify(s, error = false) {
  $('status').textContent = s;
  $('status').classList.toggle('alert', error);
}
function selectedEvent() {
  return report?.events[selected];
}
function meter() {
  if (!playing) return 0;
  return Math.max(0, Math.min(1, (device.currentTime - since) / playing.buffer.duration));
}
function draw() {
  const { width: w, height: h } = screen;
  paint.clearRect(0, 0, w, h);
  const density = w / Math.max(1, screen.clientWidth);
  const pad = Math.round(w * 0.031),
    center = Math.round(h * 0.5),
    left = pad,
    span = w - 2 * pad;
  paint.fillStyle = 'rgba(202,222,189,.23)';
  for (let i = 0; i <= 60; i++) {
    const x = Math.round(left + (i / 60) * span),
      y = Math.round((i % 5 === 0 ? 6 : 3) * density);
    paint.fillRect(x, 0, 1, y);
    paint.fillRect(x, h - y, 1, y);
  }
  const active = selectedEvent();
  if (!active || (!mark && active.kind === 'speech')) return;
  if (mark) {
    const bars = Math.max(1, Math.floor(span / (1.9 * density)));
    const step = span / bars;
    paint.fillStyle = '#54644f';
    paint.fillRect(left, center, span, 1);
    for (let i = 0; i < bars; i++) {
      let hi = 0,
        lo = 0;
      for (let j = Math.floor((i / bars) * mark.length); j < ((i + 1) * mark.length) / bars; j++) {
        if (mark[j] > hi) hi = mark[j];
        if (mark[j] < lo) lo = mark[j];
      }
      const x = Math.round(left + i * step),
        y = center - hi * 0.5 * h;
      paint.fillStyle = i / bars < meter() ? '#f7dd94' : '#d2eca3';
      paint.fillRect(
        x,
        Math.round(y),
        Math.max(1, Math.floor(step * 0.86)),
        Math.max(1, Math.round((hi - lo) * 0.5 * h)),
      );
    }
    if (playing) {
      paint.fillStyle = '#ffb877';
      paint.fillRect(left + Math.round(meter() * span), 0, Math.ceil(density), h);
    }
  } else {
    // Draw the validated words of the event, not a made-up audio waveform.
    const groups = active.lanes.map((l) => wrap((l << 5) | 9, [active.id, active.parameter]));
    const size = Math.min(span / (groups.length * 8 - 1), h / 18);
    const first = left + (span - (groups.length * 8 - 1) * size) / 2;
    const y = (h - 16 * size) / 2;
    groups.forEach((g, i) =>
      g.forEach((v, k) => {
        const pattern = linePattern(v);
        for (let r = 0; r < 16; r++) {
          paint.fillStyle = pattern & (1 << r) ? '#deedb2' : '#374739';
          paint.fillRect(
            first + (8 * i + k) * size,
            y + r * size,
            Math.max(1, size - 0.65),
            Math.max(1, size - 0.55),
          );
        }
      }),
    );
  }
  if (playing) {
    $('stamp').textContent = time(active.time + meter() * playing.buffer.duration, true);
  }
}
function resize() {
  screen.width = Math.max(1, Math.round(screen.clientWidth * Math.min(3, devicePixelRatio)));
  screen.height = Math.max(1, Math.round(screen.clientHeight * Math.min(3, devicePixelRatio)));
  draw();
}
new ResizeObserver(resize).observe(screen);
function loop() {
  if (playing) {
    draw();
    requestAnimationFrame(loop);
  }
}
function stop() {
  token++;
  if (playing) {
    playing.onended = null;
    playing.stop();
    playing.disconnect();
    playing = null;
  }
  $('player').classList.remove('playing');
  $('triangle').removeAttribute('hidden');
  $('stop').setAttribute('hidden', '');
  $('play').setAttribute('aria-label', 'Play');
  if (selectedEvent()) $('stamp').textContent = time(selectedEvent().time, true);
  draw();
}
async function toggle() {
  if (!mark || busy) return;
  if (playing) {
    stop();
    return;
  }
  const version = ++token;
  try {
    device ??= new AudioContext();
    await device.resume();
    if (version !== token) return;
    const buffer = device.createBuffer(1, mark.length, HZ);
    buffer.copyToChannel(mark, 0);
    playing = device.createBufferSource();
    playing.buffer = buffer;
    playing.connect(device.destination);
    playing.onended = () => {
      if (version === token) stop();
    };
    $('player').classList.add('playing');
    $('triangle').setAttribute('hidden', '');
    $('stop').removeAttribute('hidden');
    $('play').setAttribute('aria-label', 'Stop');
    since = device.currentTime;
    playing.start(since);
    loop();
  } catch (e) {
    stop();
    notify('Playback could not start. You can still save the WAV.', true);
  }
}
function linked(e) {
  return e.kind === 'cue' && references.has(groupKey(e));
}
function description(e) {
  if (e.kind === 'speech') return 'Speech';
  return (linked(e) ? 'Linked ' : 'Cue ') + groupKey(e);
}
function info() {
  const { phrases, cues } = report.stats;
  const text =
    !phrases && !cues
      ? 'No readable responses here. Try a longer section or the original transfer.'
      : linked(selectedEvent())
        ? 'Using your WAV for every ' + groupKey(selectedEvent()) + ' cue in this file.'
        : selectedEvent()?.kind === 'cue'
          ? 'This is a toy instruction. You can match your own recording to it.'
          : example
            ? 'The demo uses computer-made sounds. Your files stay on this device.'
            : 'Speech reconstructed from picture data. Missing frames can shorten a line.';
  notify(
    text +
      (report.atLimit ? ' The first hour was scanned.' : '') +
      (report.irregularClock ? ' Frame times are approximate.' : ''),
  );
}
function select(index, scroll = false) {
  stop();
  const buttons = $('rows').children;
  buttons[selected]?.firstChild.setAttribute('aria-current', 'false');
  selected = index;
  const e = selectedEvent();
  let error;
  try {
    mark =
      e?.kind === 'speech' ? speech(e.frames) : e ? (references.get(groupKey(e)) ?? null) : null;
  } catch (ex) {
    mark = null;
    error = ex.message;
  }
  $('counter').textContent = e ? index + 1 + ' / ' + report.events.length : '0 / 0';
  $('play').disabled = !mark || busy;
  $('prev').disabled = !index || busy;
  $('next').disabled = !e || index === report.events.length - 1 || busy;
  $('stamp').textContent = time(e?.time ?? 0, true);
  $('kind').textContent = e ? description(e) : 'No responses';
  $('field').textContent = !e
    ? ''
    : mark
      ? (linked(e) ? 'Your WAV' : 'Channel ' + e.channel) + '  ·  10 kHz'
      : e.kind === 'cue'
        ? (e.lanes.length === 1 ? 'Channel ' : 'Channels ') + e.lanes.join(' ')
        : 'Channel ' + e.channel;
  $('length').textContent = mark
    ? (mark.length / HZ).toFixed(2) + ' s'
    : e?.kind === 'cue'
      ? 'Cue only'
      : '';
  $('link').hidden = e?.kind !== 'cue';
  $('link').textContent = e && linked(e) ? 'Unlink' : 'Match WAV';
  if (e) {
    buttons[index].firstChild.setAttribute('aria-current', 'true');
    if (scroll) buttons[index].scrollIntoView({ block: 'nearest' });
  }
  info();
  if (error) notify(error, true);
  draw();
}
function list() {
  const fragment = document.createDocumentFragment();
  for (const [i, e] of report.events.entries()) {
    const item = document.createElement('div'),
      button = document.createElement('button');
    item.setAttribute('role', 'listitem');
    button.className = 'event';
    const duration =
      e.kind === 'speech' ? e.frames.length * 0.02 : references.get(groupKey(e))?.length / HZ;
    for (const value of [
      time(e.time, true),
      description(e),
      e.lanes?.join(' ') ?? e.channel,
      duration ? duration.toFixed(2) + ' s' : '—',
    ]) {
      const span = document.createElement('span');
      span.textContent = String(value);
      button.appendChild(span);
    }
    button.addEventListener('click', () => {
      if (!busy) {
        select(i);
        if (mark) toggle();
      }
    });
    item.appendChild(button);
    fragment.appendChild(item);
  }
  $('rows').replaceChildren(fragment);
  $('log').hidden = !report.events.length;
}
function ready(r, name, demo = false) {
  if (report) stop();
  mark = null;
  title = name;
  report = r;
  example = demo;
  references.clear();
  $('source').textContent = title;
  $('source').title = title;
  $('rows').scrollTop = 0;
  selected = 0;
  list();
  select(0);
}
function demo() {
  const scanner = new Scanner({ width: 1 });
  scanner.push(sample());
  ready(scanner.finish(), 'Practice tape', true);
}
function loading(enabled) {
  busy = enabled;
  $('loading').hidden = !enabled;
  $('save').disabled = enabled;
  $('open').disabled = enabled;
  $('link').disabled = enabled;
  $('reset').disabled = enabled;
  $('log').inert = enabled;
  select(selected);
}
function process(file) {
  if (!file || busy) return;
  loading(true);
  $('progress').removeAttribute('value');
  notify('Checking the left edge of ' + file.name + '…');
  try {
    worker = new Worker(url);
  } catch {
    loading(false);
    notify('This browser blocked the local reader. Try a different browser or the terminal.', true);
    return;
  }
  const done = () => {
    worker?.terminate();
    worker = null;
    loading(false);
  };
  worker.onmessage = ({ data }) => {
    if (data.progress) {
      const { total, time: t } = data.progress;
      if (total > 0) $('progress').value = Math.min(1, t / Math.min(3600, total));
      notify(
        'Reading ' +
          time(t) +
          (total > 0 ? ' of ' + time(Math.min(total, 3600)) : '') +
          ' locally…',
      );
    } else {
      done();
      if (data.error) {
        notify(
          data.error + ' Open Help for format details. The previous tape is still loaded.',
          true,
        );
      } else ready(data.result, file.name);
    }
  };
  worker.onerror = () => {
    done();
    notify('Could not read this recording. Check Help for supported formats.', true);
  };
  worker.postMessage({ file, rate: $('sixty').checked });
}
$('cancel').onclick = () => {
  worker?.terminate();
  worker = null;
  loading(false);
  notify('Scan cancelled.');
};
$('open').onclick = () => $('file').click();
$('file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  process(f);
};
$('link').onclick = () => {
  if (linked(selectedEvent())) {
    references.delete(groupKey(selectedEvent()));
    list();
    select(selected);
    return;
  }
  $('sound').click();
};
$('sound').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const current = report,
    event = selectedEvent();
  try {
    if (file.size > 4e6 || !/\.wav$/i.test(file.name)) throw Error();
    const data = await file.arrayBuffer();
    const ref = new DataView(data);
    if (ref.getUint32(0) !== 0x52494646 || ref.getUint32(8) !== 0x57415645) throw Error();
    const ac = new OfflineAudioContext(1, HZ, HZ);
    const buffer = await ac.decodeAudioData(data);
    if (buffer.duration > 10 || !buffer.length) throw Error();
    if (current !== report || busy || event !== selectedEvent()) return;
    const w = new Float32Array(buffer.length);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const channel = buffer.getChannelData(ch);
      for (let i = 0; i < w.length; i++) w[i] += channel[i] / buffer.numberOfChannels;
    }
    references.set(groupKey(event), w);
    list();
    select(selected);
  } catch {
    notify('Choose a WAV of up to ten seconds and four megabytes.', true);
  }
};
$('play').onclick = toggle;
$('prev').onclick = () => select(Math.max(0, selected - 1), true);
$('next').onclick = () => select(Math.min(report.events.length - 1, selected + 1), true);
$('reset').onclick = demo;

function dialog(part, name) {
  stop();
  $('dtitle').textContent = name;
  for (const p of ['helpText', 'saveText', 'statsText']) $(p).hidden = p !== part;
  $('dialog').showModal();
  $('dialog').scrollTop = 0;
}
$('close').onclick = () => $('dialog').close();
$('guide').onclick = () => dialog('helpText', 'Using Replay');
$('more').onclick = () => {
  const s = report.stats;
  $('stats').replaceChildren();
  for (const label of [
    report.frames.toLocaleString() + ' frames at ' + report.fps.toFixed(3) + ' fps',
    s.valid.toLocaleString() + ' complete packets',
    s.rejected.toLocaleString() + ' rejected starts',
    s.phrases + ' speech segments',
    s.cues + ' instruction events',
    'Columns used (zero based)  ' +
      [...new Set(report.calibration.map((s) => s.column))].join(', '),
  ]) {
    const el = document.createElement('p');
    el.textContent = label;
    $('stats').appendChild(el);
  }
  dialog('statsText', 'Reading details');
};
function linkedWav() {
  const w = new Float32Array(Math.min(3600 * HZ, Math.ceil((report.frames / report.fps) * HZ)));
  for (const e of report.events)
    if (linked(e)) {
      const a = references.get(groupKey(e)),
        start = Math.round(e.time * HZ);
      for (let i = 0; i < a.length && i + start < w.length; i++) w[i + start] += a[i];
    }
  return pcm(w);
}
$('save').onclick = () => {
  const root = $('saveText');
  root.replaceChildren();
  function link(label, name, generate, type = 'audio/wav') {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      try {
        const l = document.createElement('a');
        l.href = URL.createObjectURL(new Blob([generate()], { type }));
        l.download = name;
        l.click();
        setTimeout(() => URL.revokeObjectURL(l.href), 30000);
      } catch (e) {
        $('dialog').close();
        notify(e.message, true);
      }
    };
    root.appendChild(b);
  }
  if (mark)
    link('Selected sound · WAV', linked(selectedEvent()) ? 'linked.wav' : 'speech.wav', () =>
      pcm(mark),
    );
  if (references.size)
    link('Your linked sounds on the timeline · WAV', 'user-replay.wav', linkedWav);
  for (const n of lanes(report))
    link('Speech on channel ' + n + ' · WAV', 'lane-' + n + '.wav', () => pcm(track(report, n)));
  link('Event times · CSV', 'events.csv', () => csv(report), 'text/csv');
  link(
    'Full reading · JSON',
    'events.json',
    () => JSON.stringify(report, null, 2) + '\n',
    'application/json',
  );
  if (example) link('Practice tape · COL', 'practice.col', sample, 'application/octet-stream');
  dialog('saveText', 'Save on this device');
};
document.addEventListener('keydown', (e) => {
  if ($('dialog').open || busy || !report.events.length || e.metaKey || e.ctrlKey || e.altKey)
    return;
  if (
    e.code === 'Space' &&
    (!e.target.closest('button,a') || e.target.closest('.transport,.event'))
  ) {
    e.preventDefault();
    toggle();
  }
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    e.preventDefault();
    select(
      Math.max(
        0,
        Math.min(report.events.length - 1, selected + (e.code === 'ArrowRight' ? 1 : -1)),
      ),
      true,
    );
    if (e.target.closest('.event'))
      $('rows').children[selected].firstChild.focus({ preventScroll: true });
  }
});
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!busy) document.body.classList.add('drop');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('drop');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drop');
  process(e.dataTransfer.files?.[0]);
});
demo();
resize();
