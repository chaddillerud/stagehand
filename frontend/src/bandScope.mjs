// Owner workspace focus only. Authorization remains exclusively server-side.
export const sameBand=(a,b)=>!!a&&!!b&&String(a).trim().toLowerCase()===String(b).trim().toLowerCase();
export function makeScope({bandId='',bands=[],setlists=[],gigs=[],rehearsals=[]}={}){
  const band=bands.find(b=>b.id===bandId)||null;
  const linked=new Set(gigs.filter(g=>g.band_id===bandId).flatMap(g=>(g.sets||[]).map(s=>s.setlist_id)));
  const list=s=>!bandId||!!band&&(sameBand(s.band,band.name)||linked.has(s.id));
  const songIds=new Set(setlists.filter(list).flatMap(s=>s.song_ids||[]));
  for(const r of rehearsals.filter(r=>r.band_id===bandId))for(const id of r.song_ids||[])songIds.add(id);
  return {band,id:bandId,name:band?.name||'',list,song:s=>!bandId||!!band&&((s.bands||[]).some(n=>sameBand(n,band.name))||songIds.has(s.id)),event:e=>!bandId||!!band&&e.band_id===bandId};
}
export function snapshotMatches(record,bandId,name){return !bandId||record.band_ids?.includes(bandId)||sameBand(record.band,name);}
export function sortSongs(rows,key='name',direction=1){
  return [...rows].sort((a,b)=>{let d=0;if(key==='tempo')d=(parseFloat(a.tempo)||0)-(parseFloat(b.tempo)||0);else if(key==='duration'){const seconds=s=>{const p=String(s.duration||'').split(':');return p.length===2?(Number(p[0])*60+Number(p[1])||0):0;};d=seconds(a)-seconds(b);}else if(key==='audio')d=Number(!!a.audio_file)-Number(!!b.audio_file);else d=String(a[key]||'').localeCompare(String(b[key]||''),undefined,{numeric:true,sensitivity:'base'});return direction*d||String(a.name||'').localeCompare(String(b.name||''))||String(a.id).localeCompare(String(b.id));});
}
