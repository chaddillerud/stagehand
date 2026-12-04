export function offlineScrollStep(remainder, distance, duration, speed, seconds) {
  if (![remainder,distance,duration,speed,seconds].every(Number.isFinite) || duration<=0 || speed<=0 || seconds<=0 || seconds>.25 || distance<=0 || remainder<0 || remainder>=1) return {pixels:0,remainder:0};
  const total=remainder+distance/duration*speed*seconds;
  if (!Number.isFinite(total)) return {pixels:0,remainder:0};
  const pixels=Math.floor(total);
  return {pixels,remainder:total-pixels};
}
