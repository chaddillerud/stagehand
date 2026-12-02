// Readiness is band-specific, derived only from actual completed rehearsals.
export function readinessHistory(sessions, bandId) {
  const map = new Map();
  const completed = sessions.filter(s=>s.status==='completed' && s.band_id===bandId)
    .sort((a,b)=>a.date.localeCompare(b.date)||String(a.completed_at).localeCompare(String(b.completed_at))||a.id.localeCompare(b.id));
  for (const s of completed) for (const row of s.outcomes || []) {
    if(row.result==='skipped') continue;
    const previous=map.get(row.song_id);
    map.set(row.song_id,{...row,last:s.date,minutes:(previous?.minutes||0)+(row.minutes||0),count:(previous?.count||0)+1});
  }
  return map;
}
export function gigSongs(gig,setlists,songs) {
  const lists=new Map(setlists.map(s=>[s.id,s]));
  const ids=new Set(songs.map(s=>s.id));
  const result=[], missing=[];
  for(const slot of gig?.sets||[]) {
    const list=lists.get(slot.setlist_id);
    if(!list){missing.push(slot.setlist_id);continue;}
    for(const id of list.song_ids||[]) if(ids.has(id)) result.push(id); else missing.push(id);
  }
  return {ids:[...new Set(result)],missing:[...new Set(missing)]};
}
export function priorityQueue(songs, history) {
  const priority={'needs-work':0,unrated:1,developing:2,'gig-ready':3};
  return [...songs].sort((a,b)=>{
    const x=history.get(a.id),y=history.get(b.id);
    return (priority[x?.result||'unrated']??1)-(priority[y?.result||'unrated']??1)||
      (x?.last||'').localeCompare(y?.last||'')||a.name.localeCompare(b.name);
  });
}
