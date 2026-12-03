import {useEffect,useMemo,useState} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import axios from 'axios';
import {normalizeTab} from '../tabs.mjs';
import PdfBatch from '../components/PdfBatch';
import LocalPdf from '../components/LocalPdf';
import {ugSource,songSources,matchSource,matchFile,matchPdf,readBundle,chordDraft} from '../musicImport.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const btn='rounded border border-zinc-600 px-3 py-2 text-sm hover:bg-zinc-800 disabled:opacity-40';
const field='w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-sm';
let serial=0;
const newRow=(text='',url='',id='',label='Pasted text')=>({rowId:++serial,text,url,id,label,reviewed:false,chart:false,lyrics:false,key:'',status:''});
const errText=e=>typeof e.response?.data?.detail==='string'?e.response.data.detail:e.message||'Request failed';

export default function MusicImport(){
  const [params]=useSearchParams();
  const [songs,setSongs]=useState([]),[lists,setLists]=useState([]),[listId,setListId]=useState(''),[rows,setRows]=useState([]),[open,setOpen]=useState(null);
  const [progress,setProgress]=useState('');
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[permission,setPermission]=useState(false);
  useEffect(()=>{const controller=new AbortController();Promise.all([axios.get(`${API}/songs`,{signal:controller.signal}),axios.get(`${API}/setlists`,{signal:controller.signal})]).then(([a,b])=>{if(controller.signal.aborted)return;setSongs(a.data);setLists(b.data);const wanted=params.get('setlist');if(b.data.some(s=>s.id===wanted))setListId(wanted);}).catch(e=>{if(!controller.signal.aborted)setError(errText(e));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[params]);
  const scoped=useMemo(()=>{const list=lists.find(s=>s.id===listId);return list?Array.from(new Set(list.song_ids)).map(id=>songs.find(s=>s.id===id)).filter(Boolean):songs;},[lists,listId,songs]);
  const unsaved=rows.some(r=>r.status!=='Saved'&&r.text.trim());
  useEffect(()=>{if(!unsaved)return;const fn=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',fn);return()=>window.removeEventListener('beforeunload',fn);},[unsaved]);
  const change=(rowId,values)=>setRows(prev=>prev.map(r=>r.rowId===rowId?{...r,...values,reviewed:false,status:''}:r));
  const add=(items)=>{if(rows.length+items.length>500)throw new Error('Limit 500 drafts per import.');setRows(prev=>[...prev,...items]);if(items.length===1)setOpen(items[0].rowId);};
  const loadFiles=async e=>{
    const files=Array.from(e.target.files||[]);e.target.value='';if(!files.length)return;
    if(files.length+rows.length>500){setError('Limit 500 drafts per import.');return;}
    setBusy(true);setError('');const incoming=[],errors=[];
    try{for(const [index,file] of files.entries()){
      setProgress(`Processing ${index+1}/${files.length}: ${file.name}`);
      try{
        if(file.size>20*1024*1024)throw new Error('File exceeds 20 MB.');
        if(/\.pdf$/i.test(file.name)){
          if(file.size>15*1024*1024)throw new Error('PDF exceeds 15 MB.');
          const result=(await axios.post(`${API}/music-import/pdf-preview`,file,{headers:{'Content-Type':'application/pdf'},timeout:280000})).data;
          const meta=result.metadata||{},id=matchPdf(meta,file.name,scoped),target=scoped.find(s=>s.id===id);
          const prefix=[meta.tuning&&`Tuning: ${meta.tuning}`,meta.capo&&`Capo: ${meta.capo}`,meta.key&&`Key: ${meta.key}`].filter(Boolean).join('\n');
          const r=newRow(normalizeTab((prefix?prefix+'\n\n':'')+result.text),songSources(target||{})[0]||'',id,file.name);
          r.pdf={metadata:meta,pages:result.pages,methods:result.methods,warnings:result.warnings};r.pdfFile=file;r.key=chordDraft(r.text).key;incoming.push(r);
        }else{
          const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
          if(/\.json$/i.test(file.name)){
            for(const row of readBundle(JSON.parse(text))){const r=newRow(row.text,row.url,matchSource(row.url,scoped),file.name);r.key=chordDraft(row.text).key;incoming.push(r);}
          }else if(/\.(txt|cho|chopro|chordpro|crd)$/i.test(file.name)){
            const id=matchFile(file.name,scoped),raw=normalizeTab(text),target=scoped.find(s=>s.id===id);const r=newRow(raw,songSources(target||{})[0]||'',id,file.name);r.key=chordDraft(raw).key;incoming.push(r);
          }else throw new Error('Choose PDF, text or a JSON bundle.');
        }
      }catch(e){errors.push(`${file.name}: ${errText(e)}`);}
    }
    if(incoming.length)add(incoming);if(errors.length)setError(errors.join(' | '));
    }catch(e){setError(errText(e));}finally{setBusy(false);setProgress('');}
  };
  const prepareSong=s=>{const existing=rows.find(r=>r.id===s.id&&r.status!=='Saved');if(existing){setOpen(existing.rowId);return;}const row=newRow('',songSources(s)[0]||'',s.id,s.name);add([row]);};
  const metaFields=r=>{const m=r.pdf?.metadata||{},fields={};if(m.tuning)fields.tuning=m.tuning;const capo=String(m.capo||'').match(/^([0-9]+)(?:st|nd|rd|th)?(?:\s+fret)?$/i);if(capo)fields.capo=capo[1];return fields;};
  const draftFor=r=>{try{return chordDraft(r.text);}catch{return {chart:'',lyrics:'',reason:'Invalid text',key:''};}};
  const problems=r=>{try{const s=songs.find(x=>x.id===r.id),raw=normalizeTab(r.text);if(!s||!scoped.some(x=>x.id===r.id))return 'Select an existing song in this setlist.';if(!raw.trim())return 'Add musical text.';const url=r.url.trim()?ugSource(r.url.trim()):'';if(r.url.trim()&&!url)return 'Invalid Ultimate Guitar tab URL.';if(s.tab_source_url&&url&&s.tab_source_url!==url)return 'Existing source differs; use individual Tabs editor.';if(s.tab_text&&s.tab_text!==raw)return 'Existing tab differs; use individual Tabs editor.';if(rows.some(x=>x.rowId!==r.rowId&&x.id===r.id&&x.status!=='Saved'))return 'More than one pending entry targets this song.';const d=draftFor(r);if(r.chart&&(!d.chart||!(/^[A-G][#b]?m?$/.test(r.key))||s.chord_chart&&s.chord_chart!==d.chart||s.chart_key&&s.chart_key!==r.key))return 'Chart requires a reviewed conversion, confirmed key and empty/matching existing chart.';if(r.lyrics&&(!d.lyrics||s.lyrics&&s.lyrics!==d.lyrics))return 'Lyrics must be empty or identical.';return '';}catch(e){return errText(e);}};
  const ready=rows.filter(r=>r.status!=='Saved'&&r.reviewed&&!problems(r));
  const apply=async()=>{if(!permission||!ready.length||busy)return;if(!window.confirm(`Save ${ready.length} reviewed song(s)? Only empty or identical fields will be accepted. Existing musical content is never overwritten.`))return;setBusy(true);setError('');let succeeded=0;try{for(const r of ready){try{const song=songs.find(x=>x.id===r.id),d=draftFor(r);const payload={expected_updated_at:song.updated_at,tab_text:normalizeTab(r.text),tab_source_url:ugSource(r.url.trim())||''};if(r.chart){payload.chord_chart=d.chart;payload.chart_key=r.key;}if(r.lyrics)payload.lyrics=d.lyrics;if(r.applyMeta)Object.assign(payload,metaFields(r));const response=await axios.put(`${API}/music-import/${encodeURIComponent(r.id)}`,payload);setSongs(old=>old.map(s=>s.id===r.id?response.data.song:s));setRows(old=>old.map(x=>x.rowId===r.rowId?{...x,status:'Saved'}:x));succeeded++;}catch(e){setRows(old=>old.map(x=>x.rowId===r.rowId?{...x,status:errText(e),reviewed:false}:x));}}setError(`${succeeded}/${ready.length} reviewed entries saved. Failed entries remain available for review.`);}finally{setBusy(false);}};
  if(loading)return <main className="p-6">Loading music library…</main>;
  return <main className="min-h-screen bg-black text-white p-4 md:p-8"><div className="max-w-7xl mx-auto space-y-5">
    <header><Link to="/tabs" className="text-amber-400">← Tabs</Link><h1 className="text-3xl font-bold">Import musical content</h1><p className="text-zinc-400">Add permitted text exports or pasted music to existing songs. Stagehand never fetches Ultimate Guitar content or credentials.</p></header>
    <section className="border border-zinc-800 rounded-xl p-4 space-y-3"><label className="block">Target setlist<select className={field} value={listId} disabled={busy||unsaved} onChange={e=>setListId(e.target.value)}><option value="">Entire library</option>{lists.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><p className="text-sm text-zinc-400">{scoped.length} songs · {scoped.filter(s=>s.tab_text).length} with stored tabs · {scoped.filter(s=>s.chord_chart).length} with chord charts</p>
    <div className="flex flex-wrap gap-3"><label className={btn}>Import multiple files<input type="file" className="block max-w-full" multiple accept=".pdf,.txt,.cho,.chopro,.chordpro,.crd,.json" disabled={busy} onChange={loadFiles}/></label><button className={btn} disabled={busy||rows.length>=500} onClick={()=>add([newRow()])}>Paste a tab</button></div><p className="text-xs text-zinc-400">PDFs are processed sequentially (15 MB / 6 pages each). Text PDFs retain layout; image PDFs use OCR. Match title and artist, compare with original PDF, and review every entry. JSON bundles match saved Ultimate Guitar tab IDs. For original PDF retention without OCR, use the separate Original PDFs panel below.</p>
    <details open={listId?true:undefined}><summary className="cursor-pointer text-amber-300">Source links and import queue</summary><div className="max-h-80 overflow-auto divide-y divide-zinc-800">{scoped.map(s=><div className="flex flex-wrap items-center gap-2 py-2" key={s.id}><div className="flex-1 min-w-40"><strong>{s.name}</strong><span className="text-sm text-zinc-400"> · {s.artist||'Unknown artist'} · {s.tab_text?'Tab saved':'Needs tab'}</span></div>{songSources(s).map(u=><a key={u} href={u} target="_blank" rel="noopener noreferrer" className={btn}>Open source</a>)}<button className={btn} disabled={busy||rows.length>=500} onClick={()=>prepareSong(s)}>Add text</button></div>)}</div></details></section>
    <PdfBatch songs={scoped} disabled={busy} onBusy={setBusy} onSaved={song=>setSongs(old=>old.map(s=>s.id===song.id?song:s))}/>
    {progress&&<p role="status" className="text-amber-300">{progress}</p>}
    {error&&<p role="status" className="text-amber-300">{error}</p>}
    {rows.map(r=>{const s=songs.find(x=>x.id===r.id),d=draftFor(r),problem=problems(r),saved=r.status==='Saved';return <section key={r.rowId} className="border border-zinc-800 rounded-xl p-4 space-y-3"><div className="flex flex-wrap gap-3 items-center"><button className="flex-1 text-left" onClick={()=>setOpen(open===r.rowId?null:r.rowId)}><strong>{s?.name||r.label}</strong><span className="text-sm text-zinc-400"> · {saved?'Saved':r.reviewed&&!problem?'Ready':problem||'Needs review'}</span></button>{!saved&&<button className={btn} disabled={busy} onClick={()=>setRows(old=>old.filter(x=>x.rowId!==r.rowId))}>Remove</button>}</div>
    {open===r.rowId&&!saved&&<>{r.pdf&&<div className="border border-amber-800 rounded p-3 text-sm text-amber-200 space-y-1"><strong>PDF extraction — {r.label}</strong><p>{[r.pdf.metadata.title,r.pdf.metadata.artist,r.pdf.metadata.tuning&&`Tuning: ${r.pdf.metadata.tuning}`,r.pdf.metadata.capo&&`Capo: ${r.pdf.metadata.capo}`,`${r.pdf.pages} pages`,r.pdf.methods.join(', ')].filter(Boolean).join(' · ')}</p>{r.pdf.warnings.map((w,i)=><p key={i}>{w}</p>)}<p>Compare text and chords against the original PDF. Confirm the chord-shape key (not concert key if capo is used). Capo/tuning are retained in the extracted text. Optional metadata import below fills only empty or identical fields.</p>{Object.keys(metaFields(r)).length>0&&<label className="flex gap-2"><input type="checkbox" checked={!!r.applyMeta} disabled={busy} onChange={e=>change(r.rowId,{applyMeta:e.target.checked})}/> Also import reviewed capo/tuning: {Object.entries(metaFields(r)).map(([k,v])=>`${k}: ${v}`).join(' · ')}</label>}</div>}<label className="block">Match to song<select className={field} value={r.id} disabled={busy} onChange={e=>{const target=scoped.find(x=>x.id===e.target.value);change(r.rowId,{id:e.target.value,url:r.url||songSources(target||{})[0]||'',chart:false,lyrics:false});}}><option value="">Choose song</option>{scoped.map(s=><option value={s.id} key={s.id}>{s.name} — {s.artist}</option>)}</select></label><label className="block">Source URL (optional)<input className={field} value={r.url} disabled={busy} onChange={e=>change(r.rowId,{url:e.target.value})}/></label><div className="grid lg:grid-cols-2 gap-3">{r.pdfFile&&<LocalPdf file={r.pdfFile}/>}<label className="block min-w-0">Original musical text<textarea className={`${field} font-mono whitespace-pre`} wrap="off" rows={12} value={r.text} disabled={busy} onChange={e=>change(r.rowId,{text:e.target.value,chart:false,lyrics:false,key:draftFor({text:e.target.value}).key})}/></label></div>
    {d.chart&&<details><summary className="cursor-pointer text-amber-300">Optional derived chord chart and lyrics</summary><p className="text-xs text-zinc-400">{d.reason} Conversion uses character alignment and may need correction. Original text is always retained.</p><pre className="overflow-x-auto whitespace-pre text-xs bg-zinc-950 p-2">{d.chart}</pre><label className="flex gap-2 items-center"><input type="checkbox" checked={r.chart} disabled={busy||!!s?.chord_chart} onChange={e=>change(r.rowId,{chart:e.target.checked})}/> Also populate empty chord chart</label>{r.chart&&<label>Confirm chart key<input className={field} value={r.key} placeholder="G, Bb, Am…" onChange={e=>change(r.rowId,{key:e.target.value})} disabled={busy}/></label>}<pre className="overflow-x-auto whitespace-pre text-xs bg-zinc-950 p-2">{d.lyrics}</pre><label className="flex gap-2 items-center"><input type="checkbox" checked={r.lyrics} disabled={busy||!!s?.lyrics} onChange={e=>change(r.rowId,{lyrics:e.target.checked})}/> Also populate empty lyrics</label></details>}
    {problem&&<p className="text-amber-300 text-sm">{problem}</p>}<label className="flex gap-2 items-center"><input type="checkbox" checked={r.reviewed} disabled={busy||!!problem} onChange={e=>setRows(old=>old.map(x=>x.rowId===r.rowId?{...x,reviewed:e.target.checked}:x))}/> I reviewed the text and song match</label></>}{r.status&&!saved&&<p className="text-amber-300 text-sm">{r.status}</p>}</section>;})}
    <footer className="sticky bottom-0 bg-black border-t border-zinc-800 p-3 space-y-2"><label className="flex items-center gap-2"><input type="checkbox" checked={permission} disabled={busy} onChange={e=>setPermission(e.target.checked)}/> I have permission to store and use these musical exports.</label><button className={`${btn} text-amber-300 border-amber-600`} disabled={busy||!ready.length||!permission} onClick={apply}>{busy?'Working…':`Save ${ready.length} reviewed entries`}</button><span className="text-sm ml-3 text-zinc-400">{rows.filter(r=>r.status==='Saved').length} saved / {rows.length} drafts</span></footer>
  </div></main>;
}
