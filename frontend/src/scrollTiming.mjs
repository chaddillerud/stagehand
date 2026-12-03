// Discard suspended/hidden frames instead of catching up on stage.
export function scrollFrameSeconds(previous, current, visibility) {
  const delta = current - previous;
  return visibility === 'visible' && Number.isFinite(delta) && delta > 0 && delta <= 250 ? delta / 1000 : 0;
}
