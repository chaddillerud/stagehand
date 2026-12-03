import {useEffect,useMemo,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {useBandFocus} from '../components/BandFocus';
import axios from 'axios';
import LocalPdf from '../components/LocalPdf';
import {normalizeTab} from '../tabs.mjs';
import {ugSource,songSources,matchSource,matchFile,matchPdf,readBundle,chordDraft} from '../musicImport.mjs';
import {fileKind,filenameTitle,matchTitle,chartSource} from '../importQueue.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const btn='rounded border border-zinc-600 px-3 py-2 text-sm hover:bg-zinc-800 disabled:opacity-40';
const field='w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-sm';
const errorText=e=>typeof e.response?.data?.detail==='string'?e.response.data.detail:e.message||'Request failed';
let serial=0;
const draft=(kind,values={})=>({rowId:++serial,kind,id:'',title:'',artist:'',label:'Pasted text',text:'',url:'',key:'',destination:kind==='chart'?'chart':'tab',reviewed:false,saved:false,error:'',...values});
const kindLabel={pdf:'Original PDF',text:'Text sheet',chart:'ChordPro',audio:'Recording',playlist:'Song reference'};

export default function MusicImport(){
  const focus=useBandFocus();
  const [params]=useSearchParams();
  const [songs,setSongs]=useState([]),[lists,setLists]=useState([]),[listId,setListId]=useState(''),[targetSong,setTargetSong]=useState(''),[band,setBand]=useState(focus.name),[rows,setRows]=useState([]),[open,setOpen]=useState(null);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[permission,setPermission]=useState(false),[status,setStatus]=useState(''),[progress,setProgress]=useState(''),[loadError,setLoadError]=useState(false);
  useEffect(()=>{const c=new AbortController();Promise.all([axios.get(`${API}/songs`,{signal:c.signal}),axios.get(`${API}/setlists`,{signal:c.signal})]).then(([a,b])=>{if(c.signal.aborted)return;setSongs(a.data);setLists(b.data);const wanted=params.get('setlist'),song=params.get('song');if(wanted){if(b.data.some(x=>x.id===wanted&&focus.list(x)))setListId(wanted);else{setStatus('Requested setlist is outside this band focus or missing. Switch to All bands.');setLoadError(true);}}if(song){if(a.data.some(x=>x.id===song&&focus.song(x)))setTargetSong(song);else{setStatus('Requested song is outside this band focus or missing. Switch to All bands.');setLoadError(true);}}}).catch(e=>{if(!c.signal.aborted){setStatus(errorText(e));setLoadError(true);}}).finally(()=>{if(!c.signal.aborted)setLoading(false);});return()=>c.abort();},[params]);
  const scoped=useMemo(()=>{if(targetSong)return songs.filter(s=>s.id===targetSong);const list=lists.find(l=>l.id===listId);return list?Array.from(new Set(list.song_ids)).map(id=>songs.find(s=>s.id===id)).filter(Boolean):songs.filter(focus.song);},[songs,lists,listId,targetSong,focus.song]);
  const unsaved=rows.some(r=>!r.saved);
  useEffect(()=>{if(!unsaved)return;const guard=e=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[unsaved]);
  const change=(rowId,fields,reset=true)=>setRows(old=>old.map(r=>r.rowId===rowId?{...r,...(reset?{reviewed:false,error:''}:{}),...fields}:r));
  const add=items=>{if(rows.length+items.length>500)throw new Error('Limit 500 drafts per import.');setRows(old=>[...old,...items]);if(items.length===1)setOpen(items[0].rowId);};
  const sourceFor=id=>songSources(songs.find(s=>s.id===id)||{})[0]||'';
  const selectId=(kind,name)=>targetSong||(kind==='pdf'?matchPdf({},name,scoped):matchFile(filenameTitle(name)+'.txt',scoped));
  const loadFiles=async e=>{
    const files=Array.from(e.target.files||[]);e.target.value='';if(!files.length||busy)return;
    setBusy(true);setStatus('');const incoming=[],errors=[];
    try{for(const file of files){try{
      const kind=fileKind(file.name);if(!kind)throw new Error('Unsupported file type.');
      const limit=kind==='audio'?50:kind==='pdf'?15:kind==='json'?20:0.5;
      if(!file.size||file.size>limit*1024*1024)throw new Error(`File must be nonempty and under ${limit} MB.`);
      if(kind==='json'){
        const data=JSON.parse(await file.text());if(!Array.isArray(data)||!data.length||data.length>500)throw new Error('Expected a JSON playlist or text capture array of 1–500 entries.');
        if(data.every(x=>typeof x?.text==='string')){for(const x of readBundle(data)){const id=targetSong||matchSource(x.url,scoped);incoming.push(draft('text',{id,url:x.url,text:x.text,label:file.name,key:chordDraft(x.text).key}));}}
        else{for(const x of data){const title=String(x?.title||'').trim(),artist=String(x?.artist||'').trim(),url=ugSource(x?.url||'');if(!title||title.length>200||artist.length>200||!url)throw new Error('Playlist rows require title, artist and a valid Ultimate Guitar tab URL.');const id=targetSong||matchSource(url,scoped)||matchTitle(title,artist,scoped);incoming.push(draft('playlist',{id,title,artist,url,label:title}));}}
      }else{
        const id=selectId(kind,file.name),title=filenameTitle(file.name);const row=draft(kind,{id,title,label:file.name,url:sourceFor(id),file});
        if(kind==='text'||kind==='chart'){row.text=normalizeTab(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));row.key=chartSource(row.text,kind).key;}
        incoming.push(row);
      }
    }catch(err){errors.push(`${file.name}: ${errorText(err)}`);}}
    if(incoming.length)add(incoming);setStatus(`${incoming.length} items queued${errors.length?'; '+errors.join(' | '):''}. Review matches before importing.`);
    }catch(err){setStatus(errorText(err));}finally{setBusy(false);}
  };
  const extract=async r=>{if(busy||!r.file)return;setBusy(true);setProgress(`Extracting ${r.label}…`);try{
    const out=(await axios.post(`${API}/music-import/pdf-preview`,r.file,{headers:{'Content-Type':'application/pdf'},timeout:280000})).data;
    const meta=out.metadata||{},id=targetSong||(r.id==='new'?'new':matchPdf(meta,r.file.name,scoped)),prefix=[meta.tuning&&`Tuning: ${meta.tuning}`,meta.capo&&`Capo: ${meta.capo}`,meta.key&&`Key: ${meta.key}`].filter(Boolean).join('\n');
    const text=normalizeTab((prefix?prefix+'\n\n':'')+out.text);
    change(r.rowId,{id,title:meta.title||r.title,artist:meta.artist||r.artist,url:r.url||sourceFor(id),text,pdf:out,destination:'tab',key:chartSource(text,'text').key});
  }catch(e){change(r.rowId,{error:`Text extraction failed: ${errorText(e)}. You can still import the PDF itself.`});}finally{setBusy(false);setProgress('');}};
  const derived=r=>{try{return chartSource(r.text,r.kind==='chart'?'chart':'text');}catch{return {chart:'',lyrics:'',key:''};}};
  const payloadFor=r=>{
    const fields={};const d=derived(r),raw=r.text?normalizeTab(r.text):'';
    if(r.kind==='playlist'&&r.url)fields.tab_source_url=ugSource(r.url);
    if(r.kind==='pdf'&&!r.pdf)return fields;
    if(r.kind==='audio')return fields;
    if(r.destination==='tab'&&raw){fields.tab_text=raw;if(r.url)fields.tab_source_url=ugSource(r.url);}
    if(r.destination==='lyrics'&&raw)fields.lyrics=d.lyrics||raw;
    if(r.destination==='chart'&&raw){fields.chord_chart=d.chart;fields.chart_key=r.key;}
    if(r.kind==='pdf'&&r.pdf&&r.destination==='original')return {};
    if(r.applyMeta&&r.pdf){const m=r.pdf.metadata||{};if(m.tuning)fields.tuning=m.tuning;const cap=String(m.capo||'').match(/^([0-9]+)(?:st|nd|rd|th)?(?:\s+fret)?$/i);if(cap)fields.capo=cap[1];}
    return fields;
  };
  const problem=r=>{try{
    const s=songs.find(x=>x.id===r.id),isNew=r.id==='new';
    if(!s&&!isNew)return 'Choose an existing song or create a new one.';
    if(isNew){if(listId||targetSong)return 'New songs can be created only in Entire library.';if(!r.title.trim()||r.title.length>200||r.artist.length>200)return 'Confirm title and artist for the new song.';if(songs.some(x=>matchTitle(r.title,r.artist,[x])===x.id))return 'A matching song already exists; choose it instead.';if(rows.some(x=>x!==r&&!x.saved&&x.id==='new'&&matchTitle(r.title,r.artist,[{id:'new',name:x.title,artist:x.artist}])==='new'))return 'Duplicate proposed new song; import one at a time.';}
    if(s&&!scoped.some(x=>x.id===s.id))return 'Choose a song in the selected scope.';
    if(s&&rows.some(x=>x.rowId!==r.rowId&&!x.saved&&x.id===s.id))return 'More than one draft targets this song. Save one at a time.';
    if(r.kind==='audio'&&s?.audio_file)return 'Recording exists. Replace it explicitly in the song editor.';
    if((r.kind==='text'||r.kind==='chart')&&!r.text.trim())return 'Add musical text.';
    if(r.url&&!ugSource(r.url))return 'Invalid Ultimate Guitar source URL.';
    const f=payloadFor(r);if(r.destination==='chart'&&r.text&&(!f.chord_chart||!(/^[A-G][#b]?m?$/.test(r.key))))return 'Review the chord chart and confirm its chord-shape key.';
    if(s&&Object.entries(f).some(([k,v])=>s[k]!==undefined&&s[k]!==null&&s[k]!==''&&s[k]!==v))return 'Existing musical content differs. Choose original PDF only or edit the song explicitly.';
    return '';
  }catch(e){return errorText(e);}};
  const ready=rows.filter(r=>!r.saved&&r.reviewed&&!problem(r));
  const reviewBatch=()=>{if(!window.confirm('Confirm you reviewed every currently matched, valid item and its destination. Unmatched or conflicting items stay unapproved.'))return;setRows(old=>old.map(r=>!r.saved&&r.id!=='new'&&!problem(r)?{...r,reviewed:true}:r));};
  const updateSong=s=>setSongs(old=>[...old.filter(x=>x.id!==s.id),s]);
  const apply=async()=>{if(busy||!permission||!ready.length)return;if(!window.confirm(`Import ${ready.length} reviewed items? No existing musical content will be replaced. New songs are added to the library, not automatically to a setlist.`))return;
    setBusy(true);setStatus('');let succeeded=0;
    try{for(const [i,r] of ready.entries()){
      setProgress(`Importing ${i+1}/${ready.length}: ${r.label}`);let s=songs.find(x=>x.id===r.id),pdfSaved=false;
      try{
        if(r.id==='new'){
          // Recheck on server before creation. Failed later steps retain the new ID for retry.
          const existing=(await axios.get(`${API}/songs`)).data;if(existing.some(x=>matchTitle(r.title,r.artist,[x])===x.id))throw new Error('Matching song appeared; reload and choose it.');
          s=(await axios.post(`${API}/songs`,{name:r.title.trim(),artist:r.artist.trim(),bands:band.trim()?[band.trim()]:[],performance_display:r.kind==='pdf'?'pdf':'auto'})).data;updateSong(s);change(r.rowId,{id:s.id},false);
        }else{s=(await axios.get(`${API}/songs/${encodeURIComponent(r.id)}`)).data;}
        const fields=payloadFor(r);
        // Reject conflicts before any attachments; do not silently replace.
        if(Object.entries(fields).some(([k,v])=>s[k]!==undefined&&s[k]!==null&&s[k]!==''&&s[k]!==v))throw new Error('Existing content differs. Reload and review.');
        if(r.kind==='pdf'){s=(await axios.put(`${API}/scores/${encodeURIComponent(s.id)}`,r.file,{headers:{'Content-Type':'application/pdf'},timeout:60000})).data.song;pdfSaved=true;updateSong(s);}
        if(r.kind==='audio'){
          if(s.audio_file)throw new Error('A recording already exists.');const data=new FormData();data.append('file',r.file);await axios.post(`${API}/songs/${encodeURIComponent(s.id)}/audio?transcribe=false&replace_existing=false`,data,{timeout:180000});s=(await axios.get(`${API}/songs/${encodeURIComponent(s.id)}`)).data;
        }
        if(Object.keys(fields).length){s=(await axios.put(`${API}/music-import/${encodeURIComponent(s.id)}`,{...fields,expected_updated_at:s.updated_at})).data.song;}
        updateSong(s);change(r.rowId,{id:s.id,saved:true,error:''},false);succeeded++;
      }catch(e){if(s)updateSong(s);change(r.rowId,{error:(pdfSaved?'Original PDF attached; optional text not saved. ':'')+errorText(e),reviewed:false},false);}
    }setStatus(`${succeeded}/${ready.length} items imported. Failed items remain in the queue.`);}finally{setBusy(false);setProgress('');}
  };
  if(loading)return <main className="p-6">Loading song library…</main>;
  if(loadError)return <main className="p-6"><p role="alert">{status}</p><button className={btn} onClick={()=>window.location.reload()}>Retry</button></main>;
  return <main className="min-h-screen bg-black text-white p-4 md:p-8"><div className="max-w-7xl mx-auto space-y-5">
    <header><h1 className="text-3xl font-bold">Import music</h1><p className="text-zinc-400">One queue for original PDFs, text sheets, ChordPro, recordings and playlist JSON. PDF originals are ready to use without OCR.</p></header>
    <section className="border border-zinc-800 rounded-xl p-4 space-y-3"><h2 className="text-xl font-semibold">1. Choose files</h2><div className="grid md:grid-cols-2 gap-3"><label>Target setlist<select className={field} value={listId} disabled={busy||unsaved||!!targetSong} onChange={e=>setListId(e.target.value)}><option value="">Entire library</option>{lists.filter(focus.list).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Target song (optional)<select className={field} value={targetSong} disabled={busy||unsaved||!!listId} onChange={e=>setTargetSong(e.target.value)}><option value="">Match files to songs</option>{songs.filter(focus.song).map(s=><option key={s.id} value={s.id}>{s.name} — {s.artist}</option>)}</select></label></div>
    {!listId&&!targetSong&&<label className="block">Band label for new songs (optional)<input className={field} maxLength={100} value={band} disabled={busy||!!focus.id} onChange={e=>setBand(e.target.value)}/></label>}
    <label className="block border-2 border-dashed border-zinc-700 rounded p-5 cursor-pointer"><strong>Choose multiple files</strong><input className="block mt-3 max-w-full" type="file" multiple accept=".pdf,.txt,.cho,.chopro,.chordpro,.crd,.pro,.json,.mp3,.wav,.m4a,.mp4,.ogg,.flac,.aac" disabled={busy} onChange={loadFiles}/></label><button className={btn} disabled={busy||rows.length>=500} onClick={()=>add([draft('text',{id:targetSong,url:sourceFor(targetSong)})])}>Paste text instead</button><p className="text-xs text-zinc-400">PDF: 15 MB, six pages; audio: 50 MB; text: 500 KB. No automatic downloads from Ultimate Guitar.</p>
    <details><summary className="cursor-pointer text-amber-300">Source links for {scoped.length} songs</summary><div className="max-h-64 overflow-auto divide-y divide-zinc-800">{scoped.map(s=><div key={s.id} className="flex flex-wrap gap-2 py-2"><a href={`/song/${encodeURIComponent(s.id)}`} target="_blank" rel="noreferrer" className="flex-1 text-amber-200">{s.name} — {s.artist}</a>{songSources(s).map(u=><a key={u} className={btn} target="_blank" rel="noreferrer" href={u}>Open source</a>)}</div>)}</div></details></section>
    {progress&&<p role="status" className="text-amber-300">{progress}</p>}{status&&<p role="status" className="text-amber-200">{status}</p>}
    <section className="space-y-3"><div className="flex flex-wrap justify-between gap-2 items-center"><h2 className="text-xl font-semibold">2. Match and review</h2>{rows.length>0&&<button className={btn} disabled={busy} onClick={reviewBatch}>Approve reviewed matches</button>}</div>
    {!rows.length&&<p className="text-zinc-500">Select files to start.</p>}
    {rows.map(r=>{const s=songs.find(x=>x.id===r.id),err=problem(r),d=derived(r);return <article key={r.rowId} className="rounded-xl border border-zinc-800 p-4 space-y-3"><div className="flex flex-wrap gap-3 items-center"><button className="flex-1 text-left" onClick={()=>setOpen(open===r.rowId?null:r.rowId)}><strong>{s?.name||r.title||r.label}</strong><span className="block text-sm text-zinc-400">{kindLabel[r.kind]} · {r.saved?'Imported':r.reviewed&&!err?'Ready':err||'Needs review'} · {r.label}</span></button>{r.saved?<a className={btn} href={`/song/${encodeURIComponent(r.id)}`} target="_blank" rel="noreferrer">Open song</a>:<button className={btn} disabled={busy} onClick={()=>setRows(old=>old.filter(x=>x.rowId!==r.rowId))}>Remove</button>}</div>
    {!r.saved&&<><label className="block">Match to song<select className={field} value={r.id} disabled={busy} onChange={e=>change(r.rowId,{id:e.target.value,url:r.kind==='playlist'?r.url:sourceFor(e.target.value)||r.url})}><option value="">Select song</option>{!listId&&!targetSong&&<option value="new">+ Create new song</option>}{scoped.map(s=><option key={s.id} value={s.id}>{s.name} — {s.artist}</option>)}</select></label>
    {r.id==='new'&&<div className="grid md:grid-cols-2 gap-2"><label>Title<input className={field} value={r.title} disabled={busy} maxLength={200} onChange={e=>change(r.rowId,{title:e.target.value})}/></label><label>Artist<input className={field} value={r.artist} disabled={busy} maxLength={200} onChange={e=>change(r.rowId,{artist:e.target.value})}/></label></div>}
    {open===r.rowId&&<div className="space-y-3">{r.kind==='pdf'&&<><LocalPdf file={r.file}/><p className="text-emerald-300 text-sm">Original PDF will be attached. OCR is optional.</p><button className={btn} disabled={busy} onClick={()=>extract(r)}>{r.pdf?'Re-extract text':'Optional: extract editable text'}</button>{r.pdf&&<div className="text-xs text-amber-200 space-y-1">{r.pdf.warnings.map((w,i)=><p key={i}>{w}</p>)}<p>Review chord alignment against the PDF before saving text.</p></div>}</>}
    {(r.kind==='text'||r.kind==='chart'||r.pdf)&&<><label className="block">Import text as<select className={field} value={r.destination} disabled={busy} onChange={e=>change(r.rowId,{destination:e.target.value})}>{r.kind==='pdf'&&<option value="original">Original PDF only (discard OCR draft)</option>}<option value="tab">Raw chord sheet / tablature</option><option value="lyrics">Lyrics</option><option value="chart">Editable chord chart</option></select></label>{r.destination!=='original'&&<><label>Musical text<textarea className={`${field} font-mono whitespace-pre`} wrap="off" rows={12} maxLength={100000} value={r.text} disabled={busy} onChange={e=>change(r.rowId,{text:e.target.value})}/></label>{r.destination==='chart'&&<><label>Chord-shape key<input className={field} value={r.key} disabled={busy} onChange={e=>change(r.rowId,{key:e.target.value})}/></label><pre className="overflow-auto whitespace-pre text-xs bg-zinc-950 p-2">{r.kind==='chart'?r.text:d.chart||'No reliable chord conversion. Choose raw text instead.'}</pre></>}{r.pdf&&<label className="flex gap-2"><input type="checkbox" checked={!!r.applyMeta} disabled={busy} onChange={e=>change(r.rowId,{applyMeta:e.target.checked})}/> Import reviewed capo and tuning if empty</label>}</>}</>}
    {r.kind==='playlist'&&<p className="text-sm text-zinc-400">Song reference only. Musical content must be supplied separately.</p>}{r.kind==='audio'&&<p className="text-sm text-zinc-400">Attaches a practice recording without transcription or replacement.</p>}{r.kind!=='audio'&&<label>Source URL (optional)<input className={field} value={r.url} disabled={busy} onChange={e=>change(r.rowId,{url:e.target.value})}/></label>}</div>}
    {err&&<p className="text-sm text-amber-300">{err}</p>}{r.error&&<p className="text-sm text-red-300">{r.error}</p>}<label className="flex gap-2 items-center"><input type="checkbox" checked={r.reviewed} disabled={busy||!!err} onChange={e=>change(r.rowId,{reviewed:e.target.checked},false)}/> I reviewed the song match and selected content</label></>}</article>;})}</section>
    <footer className="sticky bottom-0 bg-black border-t border-zinc-800 p-3 space-y-2"><h2 className="font-semibold">3. Import</h2><label className="flex gap-2 items-center"><input type="checkbox" checked={permission} disabled={busy} onChange={e=>setPermission(e.target.checked)}/> I have permission to store and use these files.</label><button className={`${btn} border-amber-600 text-amber-300`} disabled={busy||!permission||!ready.length} onClick={apply}>{busy?'Working…':`Import ${ready.length} reviewed items`}</button><span className="text-sm text-zinc-400 ml-3">{rows.filter(r=>r.saved).length} imported / {rows.length} total</span></footer>
  </div></main>;
}
