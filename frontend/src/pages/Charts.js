import {useBandFocus} from '../components/BandFocus';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { toast } from 'sonner';
import ChordChart from '../components/ChordChart';
import { KEY_OPTIONS, normalizeKey, compatibleKeys, capoShapes, relativeMajor, importedKey, chordProExport } from '../chords.mjs';

const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const control='rounded-lg border border-zinc-700 bg-zinc-900 text-white px-3 py-2 text-sm';
const btn='rounded-lg border border-zinc-600 px-3 py-2 text-sm hover:bg-zinc-800 disabled:opacity-50';
const primary=`${btn} border-amber-600 text-amber-300`;
const panel='rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-3';
const errorText=e=>typeof e.response?.data?.detail==='string'?e.response.data.detail:e.message||'Request failed';
function downloadChart(name,text){
  const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=(name.replace(/[^a-z0-9 _-]/gi,'_')||'chart')+'.cho';
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function KeySelect({label,value,onChange,allowEmpty=false,source=''}){
  return <label className="flex flex-col gap-1 text-sm">{label}<select className={control} value={value} onChange={e=>onChange(e.target.value)}>
    {allowEmpty&&<option value="">Not specified</option>}
    {KEY_OPTIONS.filter(k=>!source||compatibleKeys(source,k)).map(k=><option key={k} value={k}>{k}</option>)}
  </select></label>;
}
function Editor({song,onSaved,onDirty,busy,onBusy}){
  const [source,setSource]=useState(song.chord_chart||'');
  const [key,setKey]=useState(normalizeKey(song.chart_key)||normalizeKey(song.key)||'');
  const [target,setTarget]=useState(normalizeKey(song.key)||normalizeKey(song.chart_key)||'');
  const [capo,setCapo]=useState(0),[mode,setMode]=useState('chords'),[font,setFont]=useState(18),[scale,setScale]=useState(0.85);
  const effectiveTarget=compatibleKeys(key,target)?target:key;
  const dirty=source!==(song.chord_chart||'')||key!==(normalizeKey(song.chart_key)||normalizeKey(song.key)||'');
  useEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
  useEffect(()=>{if(!dirty)return;const prevent=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',prevent);return()=>window.removeEventListener('beforeunload',prevent);},[dirty]);
  const changeKey=k=>{setKey(k);setTarget(k);};
  const importFile=async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;
    if(file.size>500000){toast.error('Chart file is too large');return;}
    if(source.trim()&&!window.confirm('Replace the chart draft with this file? Lyrics will not change.'))return;
    try{const value=await file.text();if(value.length>100000)throw new Error('Chart exceeds 100,000 characters');setSource(value);const k=importedKey(value);if(k)changeKey(k);}catch(err){toast.error(errorText(err));}
  };
  const save=async()=>{
    if(source.trim()&&!key){toast.error('Select the key in which the chart was written');return;}
    onBusy(true);try{const r=await axios.put(`${API}/songs/${encodeURIComponent(song.id)}`,{chord_chart:source,chart_key:key});onSaved(r.data);toast.success('Chart saved; lyrics unchanged');}catch(e){toast.error(errorText(e));}finally{onBusy(false);}
  };
  return <div className="grid lg:grid-cols-2 gap-4 items-start print:block">
    <fieldset disabled={busy} className={`${panel} print:hidden`}>
      <h2 className="text-xl font-bold">{song.name}</h2><p className="text-sm text-zinc-400">{song.artist} · Library key {song.key||'not set'}. This is a separate chart, not a replacement for your lyrics.</p>
      <KeySelect label="Original chart key" value={key} onChange={changeKey} allowEmpty/>
      <label className="block text-sm space-y-1"><span>ChordPro source</span><textarea className={`${control} w-full font-mono`} rows={18} maxLength={100000} placeholder={'[G]First line of lyrics\n[C]Next line [D]more lyrics\n{comment: Guitar solo}\n[G] [C] [D]'} value={source} onChange={e=>setSource(e.target.value)}/></label>
      <p className="text-xs text-zinc-400">Use bracketed chord symbols, e.g. [G], [D/F#], [Am7]. Common ChordPro metadata and section directives are supported. Unknown markers stay as text.</p>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={primary} onClick={save}>Save original chart</button><button type="button" className={btn} disabled={busy} onClick={()=>{if(!source.trim()||window.confirm('Replace the chart draft with a copy of lyrics?'))setSource(song.lyrics||'');}}>Copy lyrics into chart</button><label className={`${btn} cursor-pointer`}>Import ChordPro<input className="sr-only" type="file" accept=".cho,.chopro,.chordpro,.crd,.pro,.txt,text/plain" onChange={importFile}/></label><button className={btn} disabled={!source.trim()} onClick={()=>downloadChart(song.name,chordProExport(source,key))}>Export original .cho</button></div>
      {dirty&&<p className="text-amber-400 text-sm" role="status">Unsaved chart changes</p>}
    </fieldset>
    <section className={`${panel} stagehand-printable`}>
      <div className="print:hidden space-y-3"><h2 className="text-xl font-bold">Musician preview</h2><p className="text-xs text-zinc-400">Changing preview key or capo does not modify the song, chart, or recording.</p><div className="grid sm:grid-cols-2 gap-2"><KeySelect label="Sounding key" value={effectiveTarget} onChange={setTarget} allowEmpty={!key} source={key}/><label className="text-sm flex flex-col gap-1">Notation<select className={control} value={mode} onChange={e=>setMode(e.target.value)}><option value="chords">Chord names</option><option value="numbers">Nashville numbers</option></select></label><label className="text-sm flex flex-col gap-1">Capo (fret)<select className={control} disabled={mode==='numbers'} value={capo} onChange={e=>setCapo(Number(e.target.value))}>{Array.from({length:13},(_,i)=><option key={i} value={i}>{i||'No capo'}</option>)}</select></label><div className="text-sm self-end pb-2">{effectiveTarget&&(mode==='numbers'?`Numbering: ${relativeMajor(effectiveTarget)} major`:`Play ${capoShapes(effectiveTarget,capo)} shapes`)}</div></div><div className="flex flex-wrap gap-4 text-sm"><label>Lyrics size <input type="range" min="12" max="36" value={font} onChange={e=>setFont(Number(e.target.value))}/></label><label>Chord size <input type="range" min="0.55" max="1.2" step="0.05" value={scale} onChange={e=>setScale(Number(e.target.value))}/></label></div><button className={btn} disabled={!source.trim()} onClick={()=>window.print()}>Print chart</button></div>
      <div className="border-t border-zinc-700 pt-3 print:border-0"><h3 className="text-2xl font-bold">{song.name}</h3><p className="text-sm opacity-80 mb-3">{song.artist} · Sounding key {effectiveTarget||'unspecified'}{mode==='numbers'?` · Nashville${effectiveTarget?` (${relativeMajor(effectiveTarget)} major reference)`:''}`:` · Capo ${capo} · ${capoShapes(effectiveTarget,capo)||'original'} shapes`}</p>{source.trim()?<div style={{fontSize:font}}><ChordChart source={source} sourceKey={key} targetKey={effectiveTarget} capo={mode==='numbers'?0:capo} mode={mode} chordScale={scale}/></div>:<p className="text-zinc-400">Add a chart to preview it.</p>}</div>
    </section>
  </div>;
}
function KeySheet({lists,songs,initialId}){
  const [id,setId]=useState(initialId||'');const list=lists.find(l=>l.id===id);const byId=new Map(songs.map(s=>[s.id,s]));
  return <section className={`${panel} stagehand-printable`}><div className="print:hidden flex flex-wrap items-end gap-3"><label className="flex flex-col gap-1 text-sm">Setlist<select className={control} value={id} onChange={e=>setId(e.target.value)}><option value="">Choose a setlist</option>{lists.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label><button className={btn} disabled={!list} onClick={()=>window.print()}>Print key reference</button></div>{list&&<><h2 className="text-2xl font-bold">{list.name} — key reference</h2><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr>{['#','Song','Library key','Chart key','Capo','BPM','Chart'].map(h=><th key={h} className="border-b border-zinc-600 p-2">{h}</th>)}</tr></thead><tbody>{(list.song_ids||[]).map((id,i)=>{const s=byId.get(id);return <tr key={i} className="border-b border-zinc-800"><td className="p-2">{i+1}</td><td className="p-2">{s?.name||'Missing song'}</td><td className="p-2">{s?.key||'—'}</td><td className="p-2">{s?.chart_key||'—'}</td><td className="p-2">{s?.capo||'—'}</td><td className="p-2">{s?.tempo||'—'}</td><td className="p-2">{s?.chord_chart?'Available':'—'}</td></tr>;})}</tbody></table></div><p className="text-xs opacity-80">Capo is the stored repertoire note, not a transposed chart preview. Missing keys and deleted songs are shown explicitly.</p></>}</section>;
}
export default function Charts(){
  const focus=useBandFocus();
  const {songId}=useParams();const [params]=useSearchParams();const initialSet=params.get('setlist')||'';const [songs,setSongs]=useState([]),[lists,setLists]=useState([]),[selected,setSelected]=useState(songId||''),[tab,setTab]=useState(initialSet?'keys':'charts'),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[query,setQuery]=useState('');
  useEffect(()=>{const c=new AbortController();Promise.all([axios.get(`${API}/songs`,{signal:c.signal}),axios.get(`${API}/setlists`,{signal:c.signal})]).then(([s,l])=>{if(!c.signal.aborted){setSongs(s.data);setLists(l.data);setLoading(false);}}).catch(e=>{if(!c.signal.aborted){setError(errorText(e));setLoading(false);}});return()=>c.abort();},[]);
  const song=songs.find(s=>s.id===selected);const change=fn=>{if(busy)return;if(!dirty||window.confirm('Discard unsaved chart changes?')){setDirty(false);fn();}};
  const visible=songs.filter(focus.song).filter(s=>`${s.name} ${s.artist||''}`.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>a.name.localeCompare(b.name));
  return <main className="min-h-screen bg-black text-white p-4 md:p-8"><style>{`@media print { body, .App, main {background:#fff!important;color:#000!important;} .stagehand-printable {background:#fff!important;color:#000!important;border:0!important;padding:0!important;} .stagehand-printable * {color:#000!important;} .stagehand-chart {overflow:visible!important;} tr {break-inside:avoid;} .stagehand-printable .overflow-x-auto {overflow:visible!important;} .print\\:hidden {display:none!important;} }`}</style><div className="max-w-7xl mx-auto space-y-4">
    <header className="print:hidden"><Link className="text-amber-400 text-sm" to="/" onClick={e=>{if(busy||(dirty&&!window.confirm('Discard unsaved chart changes?')))e.preventDefault();}}>← Stagehand</Link><h1 className="text-3xl font-bold">Chord charts</h1><p className="text-zinc-400">Original arrangements, transpose previews, Nashville notation and printable charts.</p></header>
    <nav className="flex flex-wrap gap-2 print:hidden" aria-label="Chart workspace"><button className={tab==='charts'?primary:btn} onClick={()=>change(()=>setTab('charts'))}>Song charts</button><button className={tab==='keys'?primary:btn} onClick={()=>change(()=>setTab('keys'))}>Setlist key sheet</button></nav>
    {loading?<p role="status">Loading library…</p>:error?<p role="alert" className="text-red-400">{error} <button className={btn} onClick={()=>window.location.reload()}>Retry</button></p>:tab==='keys'?<KeySheet lists={lists.filter(s=>focus.list(s)||s.id===initialSet)} songs={songs} initialId={initialSet}/>:<><div className="print:hidden space-y-2"><label className="block text-sm">Search songs<input className={`${control} block w-full`} value={query} onChange={e=>setQuery(e.target.value)}/></label><label className="block text-sm">Choose song<select className={`${control} block w-full`} disabled={busy} value={selected} onChange={e=>change(()=>setSelected(e.target.value))}><option value="">Select song</option>{song&&!visible.some(s=>s.id===song.id)&&<option value={song.id}>{song.name}</option>}{visible.map(s=><option value={s.id} key={s.id}>{s.name} · {s.artist||'Unknown artist'}{s.chord_chart?' ♪ chart':''}</option>)}</select></label></div>{song?<Editor key={song.id} song={song} onSaved={updated=>setSongs(old=>old.map(s=>s.id===updated.id?updated:s))} onDirty={setDirty} busy={busy} onBusy={setBusy}/>:<p className="text-zinc-400">Choose a song to create or edit a chart.</p>}</>}
  </div></main>;
}
