export const hex = (n) => n.toString(16).padStart(2, '0').toUpperCase();
export function time(s, ms = false) {
  const n = Math.max(0, Math.round(1000 * s));
  const two = (x) => String(x).padStart(2, '0');
  return (
    (n >= 3600000 ? two(Math.floor(n / 3600000)) + ':' : '') +
    two(Math.floor(n / 60000) % 60) +
    ':' +
    two(Math.floor(n / 1000) % 60) +
    (ms ? '.' + String(n % 1000).padStart(3, '0') : '')
  );
}
export const csv = (r) =>
  [
    'time_s,frame,kind,lanes,command_hex,parameter_hex,speech_frames,words',
    ...r.events.map((e) =>
      [
        e.time.toFixed(6),
        e.frame,
        e.kind,
        (e.lanes ?? [e.channel]).join(' '),
        e.kind === 'cue' ? hex(e.id) : '',
        e.kind === 'cue' ? hex(e.parameter) : '',
        e.frames?.length ?? '',
        e.words.join(' '),
      ].join(','),
    ),
  ].join('\r\n') + '\r\n';
export function lanes(r) {
  return [...new Set(r.events.filter((e) => e.kind === 'speech').map((e) => e.channel))].sort();
}
// Cue numbers have different meanings on other products. No word is inferred from them.
export function groupKey(e) {
  return hex(e.id) + ' ' + hex(e.parameter);
}
