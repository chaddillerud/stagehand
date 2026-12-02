export function normalize(value) { return String(value || '').trim().toLowerCase(); }
export function labels(value) { return [...new Set(String(value || '').split(',').map(x => x.trim()).filter(Boolean))]; }
export function filterSongs(songs, query, band, readiness) {
  const q = normalize(query);
  return songs.filter(s => (!band || (s.bands || []).includes(band)) &&
    (!readiness || (s.readiness || 'unrated') === readiness) &&
    (!q || normalize([s.name,s.artist,s.key,s.lyrics,s.notes,s.tuning,...(s.bands || []),...(s.tags || [])].join(' ')).includes(q)));
}
export function duplicateGroups(songs) {
  const groups = new Map();
  for (const s of songs) {
    const key = normalize(s.name).replace(/[^\p{L}\p{N}]+/gu, ' ') + '|' + normalize(s.artist);
    if (!normalize(s.name)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  return [...groups.values()].filter(g => g.length > 1);
}
export function seconds(value) {
  const m = /^(\d+):([0-5]\d)$/.exec(String(value || ''));
  return m ? Number(m[1])*60+Number(m[2]) : null;
}
export function formatDuration(n) { return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`; }
export function summarize(songs) {
  let total=0, unknown=0, tempos=[], keys=new Map(), keyChanges=0;
  for (let i=0;i<songs.length;i++) {
    const s=songs[i], d=seconds(s.duration), bpm=Number(s.tempo);
    if (d===null) unknown++; else total+=d;
    if (Number.isFinite(bpm) && bpm>0) tempos.push(bpm);
    if (s.key) keys.set(s.key,(keys.get(s.key)||0)+1);
    if (i && s.key && songs[i-1].key && s.key!==songs[i-1].key) keyChanges++;
  }
  return {total,unknown,keys:Object.fromEntries(keys),keyChanges,averageBpm:tempos.length?Math.round(tempos.reduce((a,b)=>a+b,0)/tempos.length):null};
}
export function move(items,index,delta) {
  const to=index+delta;
  if(index<0||index>=items.length||to<0||to>=items.length)return items;
  const next=[...items]; [next[index],next[to]]=[next[to],next[index]]; return next;
}
