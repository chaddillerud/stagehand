import { useEffect, useState, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import { filterSongs, duplicateGroups, labels } from '../repertoire.mjs';
import {useBandFocus} from '../components/BandFocus';
const API = `${process.env.REACT_APP_BACKEND_URL || ''}/api`;
const inputClass = 'w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-white';
const buttonClass = 'rounded border border-zinc-700 px-3 py-2 hover:border-amber-400 disabled:opacity-40';
const readinessOptions = ['unrated','learning','rehearsing','gig-ready'];
function Field({label, value, onChange, type='text'}) {
  return <label className="block text-sm text-zinc-400">{label}<input type={type} className={inputClass} value={value} onChange={e=>onChange(e.target.value)} /></label>;
}
function Metadata({song, onSaved}) {
  const [draft,setDraft]=useState({bands:(song.bands||[]).join(', '),tags:(song.tags||[]).join(', '),tuning:song.tuning||'',capo:song.capo||'',time_signature:song.time_signature||'',readiness:song.readiness||'unrated'});
  const [variant,setVariant]=useState(`${song.name} - alternate`);
  const [variantBand,setVariantBand]=useState('');
  const [busy,setBusy]=useState(false);
  const navigate=useNavigate();
  const update=(key,value)=>setDraft(old=>({...old,[key]:value}));
  const run=async(fn)=>{setBusy(true);try{await fn();}catch(e){toast.error(typeof e.response?.data?.detail==='string'?e.response.data.detail:'Operation failed');}finally{setBusy(false);}};
  return <section className="rounded-xl border border-zinc-700 p-4 space-y-4">
    <div className="flex justify-between gap-2"><h2 className="text-xl font-bold">{song.name}</h2><Link className="text-amber-400" to={`/song/${song.id}`}>Full song editor</Link></div>
    {song.arrangement_of && <p className="text-xs text-zinc-400">Linked arrangement · <Link className="text-amber-400" to={`/song/${song.arrangement_of}`}>Original song</Link></p>}
    <div className="grid gap-3 sm:grid-cols-2">
      {['bands','tags','tuning','capo','time_signature'].map(k=><Field key={k} label={k.replace('_',' ')+(k==='bands'||k==='tags'?' (comma separated)':'')} value={draft[k]} onChange={v=>update(k,v)}/>)}
      <label className="text-sm text-zinc-400">Readiness<select className={inputClass} value={draft.readiness} onChange={e=>update('readiness',e.target.value)}>{readinessOptions.map(v=><option key={v}>{v}</option>)}</select></label>
    </div>
    <button disabled={busy} className={buttonClass+' text-amber-400'} onClick={()=>run(async()=>{const {data}=await axios.put(`${API}/songs/${song.id}`,{...draft,bands:labels(draft.bands),tags:labels(draft.tags)});onSaved(data);toast.success('Metadata saved');})}>Save metadata</button>
    <div className="border-t border-zinc-800 pt-4 space-y-2"><h3 className="font-semibold">Create alternate arrangement</h3><p className="text-sm text-zinc-400">Copies the song and performance settings, links it to the original, and leaves the practice recording independent.</p><Field label="Arrangement name" value={variant} onChange={setVariant}/><Field label="Band" value={variantBand} onChange={setVariantBand}/><button disabled={busy||!variant.trim()} className={buttonClass} onClick={()=>run(async()=>{const {data}=await axios.post(`${API}/repertoire/variants/${song.id}`,{name:variant,band:variantBand});onSaved(data);navigate(`/song/${data.id}`);})}>Create arrangement</button></div>
    <div className="border-t border-zinc-800 pt-4 space-y-2"><h3 className="font-semibold">Lyric history</h3><p className="text-sm text-zinc-400">Previous versions from edits made after this release; up to 10 versions.</p>{(song.lyric_history||[]).slice().reverse().map((r,i)=><details key={i} className="border border-zinc-800 p-2 rounded"><summary>{new Date(r.saved_at).toLocaleString()}</summary><pre className="whitespace-pre-wrap max-h-64 overflow-auto text-sm text-zinc-300 py-2">{r.lyrics||'(empty)'}</pre><button disabled={busy} className={buttonClass} onClick={()=>{if(window.confirm('Restore these lyrics? Current lyrics will be retained in history.'))run(async()=>{const {data}=await axios.put(`${API}/songs/${song.id}`,{lyrics:r.lyrics});onSaved(data);toast.success('Lyrics restored');});}}>Restore this version</button></details>)}</div>
  </section>;
}
export default function Repertoire() {
  const focus=useBandFocus();
  const [songs,setSongs]=useState([]),[setlists,setSetlists]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[band,setBand]=useState(''),[readiness,setReadiness]=useState(''),[selected,setSelected]=useState([]),[editId,setEditId]=useState('');
  const [bulkBand,setBulkBand]=useState(''),[bulkTag,setBulkTag]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{const c=new AbortController();Promise.all([axios.get(`${API}/songs`,{signal:c.signal}),axios.get(`${API}/setlists`,{signal:c.signal})]).then(([a,b])=>{if(!c.signal.aborted){setSongs(a.data);setSetlists(b.data);setLoading(false);}}).catch(()=>{if(!c.signal.aborted){setError('Could not load repertoire. Retry when connected.');setLoading(false);}});return()=>c.abort();},[]);
  const bands=useMemo(()=>[...new Set(songs.flatMap(s=>s.bands||[]))].sort(),[songs]);
  const filtered=filterSongs(songs.filter(focus.song),query,band,readiness);
  const duplicates=duplicateGroups(songs.filter(focus.song));
  const byId=useMemo(()=>new Map(songs.map(s=>[s.id,s])),[songs]);
  const editing=byId.get(editId);
  const saveSong=s=>setSongs(old=>old.some(x=>x.id===s.id)?old.map(x=>x.id===s.id?s:x):[...old,s]);
  const run=async(fn)=>{setBusy(true);try{await fn();}catch(e){toast.error(typeof e.response?.data?.detail==='string'?e.response.data.detail:'Operation failed');}finally{setBusy(false);}};
  if(loading)return <div className="p-8">Loading repertoire...</div>;
  if(error)return <div className="p-8"><Link to="/">Dashboard</Link><p>{error}</p><button onClick={()=>window.location.reload()}>Retry</button></div>;
  return <main className="min-h-screen p-4 md:p-8 text-zinc-100"><div className="max-w-7xl mx-auto space-y-5">
    <header className="flex flex-wrap justify-between items-center gap-4"><div><Link className="text-amber-400 text-sm" to="/">← Dashboard</Link><h1 className="text-3xl font-bold">Repertoire</h1><p className="text-zinc-400">{songs.filter(focus.song).length} songs · {focus.name||'All bands'} · {setlists.filter(focus.list).length} setlists</p></div><div className="flex gap-2 flex-wrap"><Link className={buttonClass} to="/song/new">New song</Link><Link className={buttonClass} to="/music-import">Import music</Link><Link className={buttonClass} to="/charts">Advanced charts / key sheets</Link><Link className={buttonClass} to="/offline">Offline sets</Link></div></header>
    <div className="grid lg:grid-cols-2 gap-5"><section className="space-y-3"><div className="grid sm:grid-cols-3 gap-2"><input aria-label="Search songs" className={inputClass} value={query} onChange={e=>setQuery(e.target.value)} placeholder="Title, lyrics, tag, key..."/><select aria-label="Filter by band" className={inputClass} value={band} onChange={e=>setBand(e.target.value)}><option value="">All bands</option>{bands.map(x=><option key={x}>{x}</option>)}</select><select aria-label="Filter by readiness" className={inputClass} value={readiness} onChange={e=>setReadiness(e.target.value)}><option value="">All readiness levels</option>{readinessOptions.map(x=><option key={x}>{x}</option>)}</select></div>
    <div className="flex flex-wrap items-center gap-2 text-sm"><span>{filtered.length} matching · {selected.length} selected</span><button className={buttonClass} onClick={()=>setSelected(old=>[...new Set([...old,...filtered.map(x=>x.id)])].slice(0,100))}>Select matching (max 100)</button><button className={buttonClass} onClick={()=>setSelected([])}>Clear selection</button></div>
    <div className="max-h-[32rem] overflow-auto divide-y divide-zinc-800 border border-zinc-800 rounded">{filtered.map(s=><div key={s.id} className="flex items-center gap-2 p-3"><input type="checkbox" aria-label={`Select ${s.name}`} checked={selected.includes(s.id)} onChange={()=>setSelected(old=>old.includes(s.id)?old.filter(x=>x!==s.id):old.length<100?[...old,s.id]:old)}/><button className="flex-1 text-left min-w-0" onClick={()=>setEditId(s.id)}><div className="font-semibold truncate">{s.name}</div><div className="text-xs text-zinc-400 truncate">{[s.artist,s.key,s.tempo&&`${s.tempo} BPM`,...(s.bands||[]),...(s.tags||[]),s.readiness].filter(Boolean).join(' · ')}</div></button></div>)}</div>
    <div className="border border-zinc-800 rounded p-3 space-y-2"><h2 className="font-semibold">Bulk labels</h2><Field label="Add band" value={bulkBand} onChange={setBulkBand}/><Field label="Add tag" value={bulkTag} onChange={setBulkTag}/><button disabled={busy||!selected.length||(!bulkBand.trim()&&!bulkTag.trim())} className={buttonClass} onClick={()=>run(async()=>{const {data}=await axios.post(`${API}/repertoire/bulk-labels`,{song_ids:selected,band:bulkBand,tag:bulkTag});const r=await axios.get(`${API}/songs`);setSongs(r.data);toast.success(`${data.matched} of ${data.requested} songs matched`);})}>Add labels to selected</button></div>
    <details className="border border-zinc-800 p-3 rounded"><summary>Possible duplicates ({duplicates.length} groups)</summary>{duplicates.map((g,i)=><div key={i} className="py-2">{g.map(s=><button key={s.id} onClick={()=>setEditId(s.id)} className="block text-amber-400">{s.name} · {s.artist||'Unknown artist'} · {s.key||'No key'}</button>)}</div>)}<p className="text-xs text-zinc-500">Review only; nothing is automatically merged or deleted.</p></details>
    </section><section className="space-y-3">{editing?<Metadata key={`${editing.id}-${editing.updated_at}`} song={editing} onSaved={saveSong}/>:<div className="rounded border border-zinc-800 p-4 text-sm text-zinc-400">Select a song to manage its band assignments, tags, readiness and arrangements.</div>}<a className="inline-block rounded border border-zinc-700 px-3 py-2 text-amber-300" href="/setlist/new">Create a setlist ↗</a>
    </section></div></div></main>;
}
