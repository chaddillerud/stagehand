// Discard suspended/hidden frames instead of catching up on stage.
export function scrollFrameSeconds(previous, current, visibility) {
  const delta = current - previous;
  return visibility === 'visible' && Number.isFinite(delta) && delta > 0 && delta <= 250 ? delta / 1000 : 0;
}
// The musician's saved speed for this song at this lyric size, shared by the online teleprompter
// and the offline player (both scroll distance / duration * speed). Clamped to the slider range.
export function songScrollSpeed(song, fontSize) {
  const candidates = [song?.scroll_speeds?.[fontSize], song?.scroll_speed, 1];
  const value = candidates.find(v => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return Math.min(3, Math.max(0.5, Math.round(value * 10) / 10));
}

// ---- Learning from use (v2.0.22) ----
// One default for songs with no length, shared by the online teleprompter and the offline player
// (they used to differ: 60 s online, 180 s offline).
export const DEFAULT_SONG_SECONDS = 180;
const lengthOf = value => {
  if (!/^\d+:\d{2}$/.test(value || '')) return 0;
  const [m, s] = value.split(':').map(Number);
  return s < 60 ? m * 60 + s : 0;
};
const observed = song => {
  const o = song?.observed_seconds;
  return o && typeof o.seconds === 'number' && o.seconds >= 30 && o.seconds <= 1800 ? o : null;
};
// How long the song really runs: what the band has been playing (2+ plays) beats the written length,
// the written length beats a single play, and 0 means unknown.
export function expectedSeconds(song) {
  const o = observed(song), written = lengthOf(song?.duration);
  if (o && (o.plays || 0) >= 2) return Math.round(o.seconds);
  return written || (o ? Math.round(o.seconds) : 0);
}
// Seconds the lyrics should take to scroll from top to bottom: the song, minus [Solo:8]-style pauses
// (the scroll stands still during those), never below a quarter of the song.
export function scrollSeconds(song, pauseSeconds = 0) {
  const total = expectedSeconds(song) || DEFAULT_SONG_SECONDS;
  return Math.max(total * 0.25, total - Math.max(0, pauseSeconds || 0));
}
const round1 = v => Math.round(v * 10) / 10;
const clampSpeed = v => Math.min(3, Math.max(0.5, round1(v)));
// What one play of a song teaches, judged when the musician moves on to the next song.
//  play.playingSeconds   time the song was playing (pauses of Play excluded)
//  play.scrollingSeconds time the lyrics were actually auto-scrolling (marker pauses excluded)
//  play.autoSeconds      of the playing time, how long auto-scroll was on and not in manual mode
//  play.pauseSeconds     total [Solo:n] pause time in the lyrics
// Returns {scroll:{speed,plays}} when the scroll speed should move, {observed:{seconds,plays}} for the song's real
// length, or neither for plays that don't look like a full performance (skipped, abandoned, practice loops).
export function learnFromPlay(song, play, speed, rate = 0.4) {
  const out = {};
  const playing = play?.playingSeconds || 0, scrolling = play?.scrollingSeconds || 0;
  const written = lengthOf(song?.duration);
  if (playing >= 45 && playing <= 1200 && (!written || (playing >= written * 0.5 && playing <= written * 1.6))) {
    const prev = observed(song);
    const seconds = prev ? prev.seconds + 0.3 * (playing - prev.seconds) : playing;
    out.observed = {seconds: Math.round(seconds), plays: (prev?.plays || 0) + 1};
  }
  if (scrolling >= 20 && (play?.autoSeconds || 0) >= 0.8 * playing && speed > 0) {
    // The speed at which the lyrics would have reached the bottom exactly when Next was pressed.
    const needed = scrollSeconds(song, play.pauseSeconds) / scrolling;
    const ratio = needed / speed;
    if (ratio >= 0.4 && ratio <= 2.5 && Math.abs(ratio - 1) >= 0.05) {
      let next = clampSpeed(speed + rate * (needed - speed));
      if (next === round1(speed)) next = clampSpeed(speed + Math.sign(needed - speed) * 0.1); // small corrections still move
      if (next !== round1(speed)) out.scroll = {speed: next, plays: (song?.scroll_learned?.plays || 0) + 1};
    }
  }
  return out;
}
