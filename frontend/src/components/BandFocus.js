import {createContext,useContext,useEffect,useMemo,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import axios from 'axios';
import {ACTIVE_BAND_KEY,readPreference,writePreference} from '../home.mjs';
import {makeScope} from '../bandScope.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const NAME_KEY='stagehand.focus.band-name';
const Context=createContext(null);
export const useBandFocus=()=>useContext(Context);
export function BandFocusProvider({children}){
  const {pathname}=useLocation();
  const [id]=useState(()=>readPreference(ACTIVE_BAND_KEY));
  const [savedName]=useState(()=>readPreference(NAME_KEY));
  const [data,setData]=useState({bands:[],gigs:[],setlists:[],rehearsals:[]});
  const [loaded,setLoaded]=useState(false),[error,setError]=useState(false),[attempt,setAttempt]=useState(0);
  // Band, gig, set list and rehearsal data is refreshed on navigation at most every 30 s (it was every page change).
  const fresh=useRef({at:Date.now(),key:id+'|0'});const [tick,setTick]=useState(0);
  useEffect(()=>{const key=id+'|'+attempt;if(fresh.current.key!==key||Date.now()-fresh.current.at>30000)setTick(t=>t+1);},[pathname,id,attempt]);
  useEffect(()=>{const c=new AbortController();const get=p=>axios.get(API+p,{signal:c.signal,timeout:12000}).then(r=>r.data);Promise.all([get('/gig-management'),get('/setlists'),get('/rehearsals')]).then(([w,setlists,rehearsals])=>{if(c.signal.aborted)return;setData({bands:w.bands||[],gigs:w.gigs||[],setlists,rehearsals});fresh.current={at:Date.now(),key:id+'|'+attempt};setError(false);const name=(w.bands||[]).find(b=>b.id===id)?.name;if(name)writePreference(NAME_KEY,name);}).catch(()=>{if(!c.signal.aborted)setError(true);}).finally(()=>{if(!c.signal.aborted)setLoaded(true);});return()=>c.abort();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- id and attempt changes arrive through tick
  },[tick]);
  const scope=useMemo(()=>makeScope({bandId:id,...data}),[id,data]);
  const value={...scope,bands:data.bands,ready:!id||loaded&&!error&&!!scope.band,loaded,error,offlineName:scope.name||savedName,retry:()=>setAttempt(v=>v+1),gigs:data.gigs};
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function BandSelector(){
  const f=useBandFocus();const {pathname}=useLocation();
  return <label className="flex items-center gap-2 text-xs text-zinc-400 shrink-0"><span className="sr-only">Band focus</span><select aria-label="Band focus" className="max-w-[12rem] rounded border border-zinc-700 bg-zinc-900 p-2 text-sm text-white" value={f.id} onChange={e=>{const id=e.target.value;if(id===f.id)return;if(!window.confirm('Switch band focus? Save any unsaved changes before switching.'))return;writePreference(ACTIVE_BAND_KEY,id);writePreference(NAME_KEY,f.bands.find(b=>b.id===id)?.name||'');if(/^\/(song|setlist|prompter|offline)\//.test(pathname))window.location.assign(pathname.startsWith('/offline/')?'/offline':pathname.startsWith('/song/')?'/songs':'/');else window.location.assign(pathname);}}><option value="">All bands</option>{f.id&&!f.bands.some(b=>b.id===f.id)&&<option value={f.id}>{f.offlineName||'Selected band (unavailable)'}</option>}{[...f.bands].sort((a,b)=>a.name.localeCompare(b.name)).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>;
}
export function BandGate({children}){
  const f=useBandFocus();const {pathname}=useLocation();
  if(pathname.startsWith('/offline')||pathname==='/backup'||/^\/(song|setlist|prompter)\//.test(pathname)&&pathname!='/song/new'&&pathname!='/setlist/new')return children;
  if(f.id&&!f.ready)return <main className="max-w-4xl mx-auto p-6 text-zinc-300" role="status">{!f.loaded?'Loading band focus…':<>Selected band could not be loaded. Choose All bands, or <button className="text-amber-300 underline" onClick={f.retry}>retry</button>.</>}</main>;
  return children;
}
