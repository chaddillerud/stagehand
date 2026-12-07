// Explicit, device-local snapshots. No credentials, audio files or automatic API caching.
export const PREFIX = 'stagehand.offline.v1.';
const storage = () => window.localStorage;
export function saveSnapshot(setlist, songs, target = storage(), scoreCache = "") {
  if (!setlist?.id || !Array.isArray(songs) || !songs.length) throw new Error('Empty setlist');
  const record = { version: 1, id: setlist.id, name: setlist.name, band: setlist.band||"", band_ids: setlist.band_ids||[], savedAt: new Date().toISOString(), scoreCache, songs: songs.map(s => ({
    id: s.id, name: s.name, artist: s.artist, key: s.key, tempo: s.tempo, duration: s.duration, notes: s.notes, lyrics: s.lyrics,
    chord_chart: s.chord_chart, chart_key: s.chart_key, tab_text: s.tab_text, performance_display: s.performance_display,
    ...(scoreCache && s.score_file && s.score_pages ? {score_file:s.score_file,score_pages:s.score_pages,offline_score:true} : {}),
    auto_scroll: s.auto_scroll, scroll_speed: s.scroll_speed, scroll_speeds: s.scroll_speeds, observed_seconds: s.observed_seconds,
  })) };
  target.setItem(PREFIX + record.id, JSON.stringify(record));
  return record;
}
export function readSnapshot(id, target) {
  try {
    target = target || storage();
    const r = JSON.parse(target.getItem(PREFIX + id) || 'null');
    return r?.version === 1 && r.id === id && Array.isArray(r.songs) && r.songs.length && r.songs.every(song => song && typeof song === 'object' && !Array.isArray(song) && typeof song.id === 'string' && song.id.length) && (!Object.prototype.hasOwnProperty.call(r, 'savedAt') || (typeof r.savedAt === 'string' && Number.isFinite(Date.parse(r.savedAt)))) ? r : null;
  } catch { return null; }
}
export function listSnapshots(target = storage()) {
  const records = [];
  for (let i = 0; i < target.length; i++) {
    const key = target.key(i);
    if (key?.startsWith(PREFIX)) {
      const record = readSnapshot(key.slice(PREFIX.length), target);
      if (record) records.push(record);
    }
  }
  return records.sort((a,b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
}
export function deleteSnapshot(id, target = storage()) { target.removeItem(PREFIX + id); }
export function durationSeconds(value) {
  if (!/^\d+:\d{2}$/.test(value || '')) return 0;
  const [m,s] = value.split(':').map(Number);
  return s < 60 ? m * 60 + s : 0;
}
