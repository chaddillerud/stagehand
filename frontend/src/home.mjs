// Home is a read-only projection of the existing library, not an authorization boundary.
export const ACTIVE_BAND_KEY='stagehand.home.band';
export const RECENT_KEY='stagehand.home.recent';
const normalized=v=>String(v||'').trim().toLowerCase();
const time=v=>{const n=Date.parse(v||'');return Number.isFinite(n)?n:0;};
const byRecent=(a,b)=>time(b.updated_at)-time(a.updated_at)||String(a.name||'').localeCompare(String(b.name||''));
export function readPreference(key,storage){try{return (storage??globalThis.localStorage)?.getItem(key)||'';}catch{return '';}}
export function writePreference(key,value,storage){try{(storage??globalThis.localStorage)?.setItem(key,value);}catch{}}
export function rememberWork(kind,id,storage){if(!['song','setlist'].includes(kind)||!id)return;writePreference(RECENT_KEY,JSON.stringify({kind,id}),storage);if(kind==='setlist')writePreference('stagehand.last-setlist',id,storage);}
export function readWork(storage){try{const x=JSON.parse(readPreference(RECENT_KEY,storage));return ['song','setlist'].includes(x?.kind)&&typeof x.id==='string'?x:null;}catch{return null;}}
export function buildHome({songs=[],setlists=[],bands=[],gigs=[],rehearsals=[],bandId='',today,recent=null,lastSetlist=''}){
  const band=bands.find(b=>b.id===bandId)||null;
  const name=normalized(band?.name);
  const byList=new Map(setlists.map(s=>[s.id,s]));
  const bandGigs=gigs.filter(g=>!band||g.band_id===band.id);
  const linkedLists=new Set(bandGigs.flatMap(g=>(g.sets||[]).map(s=>s.setlist_id)));
  const lists=setlists.filter(s=>!band||normalized(s.band)===name||linkedLists.has(s.id));
  const songIds=new Set(lists.flatMap(s=>s.song_ids||[]));
  if(band)for(const r of rehearsals.filter(r=>r.band_id===band.id))for(const id of r.song_ids||[])songIds.add(id);
  const scopedSongs=songs.filter(s=>!band||(s.bands||[]).some(b=>normalized(b)===name)||songIds.has(s.id));
  const upcoming=[...bandGigs.filter(g=>g.status==='scheduled').map(g=>({...g,kind:'gig'})),...rehearsals.filter(r=>r.status==='planned'&&(!band||r.band_id===band.id)).map(r=>({...r,kind:'rehearsal'}))].filter(e=>/^\d{4}-\d{2}-\d{2}$/.test(e.date||'')&&e.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||a.kind.localeCompare(b.kind)||a.title.localeCompare(b.title));
  const next=upcoming[0]||null;
  const gig=next?.kind==='gig'?next:gigs.find(g=>g.id===next?.gig_id&&g.status==='scheduled'&&(!band||g.band_id===band.id));
  const nextLists=(gig?.sets||[]).map(slot=>byList.get(slot.setlist_id)).filter(Boolean);
  const last=lists.find(s=>s.id===lastSetlist);
  const record=recent?.kind==='song'?scopedSongs.find(s=>s.id===recent.id):recent?.kind==='setlist'?lists.find(s=>s.id===recent.id):null;
  const resume=record?{kind:recent.kind,record}:last?{kind:'setlist',record:last}:null;
  const play=nextLists.find(s=>s.song_ids?.length)||last&&last.song_ids?.length&&last||lists.filter(s=>s.song_ids?.length).sort(byRecent)[0]||null;
  return {band,next,nextLists,resume,play,recentSongs:[...scopedSongs].filter(s=>time(s.updated_at)>0).sort(byRecent).slice(0,5),lists};
}
export function eventDate(date,today){if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return '';const d=new Date(date+'T12:00:00');if(!Number.isFinite(d.getTime()))return '';const days=Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);return d.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'})+(days===0?' · Today':days===1?' · Tomorrow':days>1?' · '+days+' days away':'');}
