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
