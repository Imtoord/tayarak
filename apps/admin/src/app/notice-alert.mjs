/**
 * Which unread notices arrived since the last look. The first look only remembers: opening the page must not ring for
 * what was already waiting. Without this a shop saw a new message only when it looked at the list.
 */
export function newNotices(seen, items) {
  const unread = items.filter(item => !item.read);
  const fresh = seen ? unread.filter(item => !seen.has(item.id)) : [];
  return { seen: new Set([...(seen ?? []), ...items.map(item => item.id)]), fresh };
}

let audio = null;
/** Browsers allow sound only after a click on the page; the notices button does that. */
export function readySound() {
  const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (!Context) return;
  audio ??= new Context();
  void audio.resume?.().catch?.(() => undefined);
}
/** Two short tones, made here: no sound file to load. */
export function ring() {
  if (!audio || audio.state !== 'running') return false;
  for (const [at, pitch] of [[0, 880], [0.18, 1174]]) {
    const tone = audio.createOscillator(), level = audio.createGain(), start = audio.currentTime + at;
    tone.frequency.value = pitch; level.gain.setValueAtTime(0.0001, start);
    level.gain.exponentialRampToValueAtTime(0.25, start + 0.02); level.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
    tone.connect(level).connect(audio.destination); tone.start(start); tone.stop(start + 0.17);
  }
  return true;
}
