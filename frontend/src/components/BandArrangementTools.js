import {useRef,useState} from 'react';
import {useNavigate} from 'react-router-dom';
import axios from 'axios';
import {toast} from 'sonner';
import {arrangementChoices,arrangementLabel} from '../arrangements.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
export default function BandArrangementTools({song,songs,band,disabled}){
  const navigate=useNavigate();const [name,setName]=useState(()=>`${song.name} — ${band.name}`.slice(0,200)),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  const related=arrangementChoices(song,songs,band).filter(r=>r.song.id!==song.id);
  const create=async e=>{e.preventDefault();if(disabled||lock.current||!name.trim())return;
    if(!window.confirm('Create an independent song arrangement for this band? Lyrics, editable chart and tab are copied. Recording and original PDF are not copied. Review all musical content before performing.'))return;
    lock.current=true;setBusy(true);
    try{const {data}=await axios.post(`${API}/repertoire/variants/${encodeURIComponent(song.id)}`,{name:name.trim(),band_id:band.id});toast.success('Arrangement created; review its musical content and performance settings.');navigate('/song/'+encodeURIComponent(data.id));}catch(e){toast.error(typeof e.response?.data?.detail==='string'?e.response.data.detail:'Unable to create arrangement');}finally{lock.current=false;setBusy(false);}
  };
  return <section className="border border-zinc-700 rounded-lg p-4 space-y-3"><h2 className="font-semibold">Performance arrangements · {band.name}</h2><p className="text-xs text-zinc-400">Use a separate arrangement when this band plays a different key, structure, chart, recording or display preference. Editing it does not change the original. Setlists use an explicit arrangement, not an automatic key override.</p>{related.length>0&&<div className="divide-y divide-zinc-800">{related.map(r=><div key={r.song.id} className="py-2 text-sm"><p>{arrangementLabel(r,band)}</p><a href={'/song/'+encodeURIComponent(r.song.id)} className="text-amber-300">Open song editor</a></div>)}</div>}<form className="space-y-2" onSubmit={create}><label className="block text-sm">New arrangement name<input value={name} maxLength={200} required disabled={disabled||busy} onChange={e=>setName(e.target.value)} className="block w-full rounded border border-zinc-700 bg-zinc-950 p-2"/></label><button className="rounded border border-amber-700 text-amber-300 px-3 py-2 text-sm disabled:opacity-40" disabled={disabled||busy||!name.trim()}>{busy?'Creating…':'Create band arrangement'}</button>{disabled&&<p className="text-xs text-zinc-400">Save or discard profile changes first.</p>}</form></section>;
}
