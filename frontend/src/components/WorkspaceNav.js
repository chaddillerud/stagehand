import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {BandSelector,useBandFocus} from './BandFocus';
import axios from 'axios';
import info from '../buildInfo.json';
import {chooseSetlist,workspaceFor} from '../workspaceNav.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const linkClass='rounded px-3 py-2 text-sm whitespace-nowrap hover:bg-zinc-800';
const entries=[['/','Home'],['/songs','Songs'],['/repertoire','Repertoire'],['/gigs','Gigs'],['/rehearsals','Rehearsals'],['/music-import','Import'],['/offline','Offline'],['/backup','Settings']];
const storageKey='stagehand.last-setlist';
export default function WorkspaceNav(){
  const {pathname}=useLocation();
  const focus=useBandFocus();
  const [lists,setLists]=useState([]),[selected,setSelected]=useState(''),[loading,setLoading]=useState(false),[error,setError]=useState(''),[expanded,setExpanded]=useState(false);
  const nav=useRef(null),dropdown=useRef(null),request=useRef(null);
  useLayoutEffect(()=>{
    const element=nav.current;if(!element)return;
    const app=element.closest('.App');
    const measure=()=>app?.style.setProperty('--stagehand-nav-height',element.getBoundingClientRect().height+'px');
    measure();const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(measure):null;observer?.observe(element);
    window.addEventListener('resize',measure);document.addEventListener('fullscreenchange',measure);
    return()=>{observer?.disconnect();window.removeEventListener('resize',measure);document.removeEventListener('fullscreenchange',measure);app?.style.removeProperty('--stagehand-nav-height');};
  },[]);
  useEffect(()=>{if(dropdown.current)dropdown.current.open=false;setExpanded(false);},[pathname]);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{
    const outside=e=>{if(dropdown.current?.open&&!dropdown.current.contains(e.target))dropdown.current.open=false;};
    const escape=e=>{if(e.key==='Escape'&&dropdown.current?.open){dropdown.current.open=false;dropdown.current.querySelector('summary')?.focus();}};
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',escape);
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[]);
  const refresh=async()=>{
    request.current?.abort();const c=new AbortController();request.current=c;setLoading(true);setError('');setLists([]);
    try{const {data}=await axios.get(API+'/setlists',{signal:c.signal});if(c.signal.aborted)return;
      const rows=data.filter(focus.list).sort((a,b)=>a.name.localeCompare(b.name));let remembered='';try{remembered=localStorage.getItem(storageKey)||'';}catch{}
      setLists(rows);setSelected(chooseSetlist(rows,pathname,remembered));
    }catch(e){if(!c.signal.aborted){setLists([]);setSelected('');setError('Setlists unavailable. Retry when connected.');}}
    finally{if(!c.signal.aborted)setLoading(false);}
  };
  const choose=id=>{setSelected(id);try{localStorage.setItem(storageKey,id);}catch{}};
  const active=workspaceFor(pathname);
  const link=([path,label])=><a key={path} href={path} aria-current={active===path?'page':undefined} className={linkClass+(active===path?' bg-zinc-800 text-amber-300':' text-zinc-300')}>{label}</a>;
  // Full navigation links intentionally honor existing beforeunload guards on editors.
  return <nav ref={nav} aria-label="Main navigation" className="stagehand-global-nav sticky top-0 z-40 border-b border-zinc-800 bg-zinc-950 text-white px-3 py-2 print:hidden">
    <div className="flex flex-wrap items-center gap-2 max-w-7xl mx-auto">
      <a href="/" className="text-amber-400 font-oswald font-bold tracking-wide text-lg mr-2">STAGEHAND</a>
      <BandSelector/><span className="text-xs text-zinc-500 mr-auto">v{info.version}</span>
      <button type="button" className="md:hidden rounded border border-zinc-700 px-3 py-2 text-sm" aria-expanded={expanded} aria-controls="stagehand-nav-links" onClick={()=>{setExpanded(v=>!v);if(dropdown.current)dropdown.current.open=false;}}>Menu</button>
      <div id="stagehand-nav-links" className={`${expanded?'flex':'hidden'} md:flex w-full md:w-auto flex-wrap items-center gap-1`}>
        {entries.slice(0,3).map(link)}
        <details ref={dropdown} className="md:relative" onToggle={e=>{if(e.currentTarget.open)refresh();}}>
          <summary className={linkClass+' cursor-pointer list-none '+(active==='/setlist'?'text-amber-300 bg-zinc-800':'text-zinc-300')}>Setlists ▾</summary>
          <div className="absolute left-3 md:left-0 top-full mt-2 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-zinc-700 bg-zinc-950 p-3 shadow-xl space-y-3">
            <a href="/setlist/new" className="block rounded border border-amber-700 p-2 text-amber-300 text-center text-sm" data-testid="create-setlist-btn">+ Create setlist</a>
            <a href="/setlists" className="block rounded border border-zinc-700 p-2 text-center text-sm">Manage setlists</a>
            <p className="text-xs text-zinc-400 border-t border-zinc-800 pt-2">Saved setlists · Open to edit, or play the saved order</p>
            {loading&&<p role="status" className="text-sm text-zinc-400">Loading…</p>}
            {error&&<p role="alert" className="text-xs text-amber-300">{error} <button type="button" onClick={refresh} className="underline">Retry</button></p>}
            {!loading&&!error&&!lists.length&&<p className="text-sm text-zinc-400">No setlists in this band focus.</p>}
            {!loading&&lists.length>0&&<div className="max-h-[50dvh] overflow-y-auto space-y-1" aria-label="Saved setlists">{lists.map(s=><div key={s.id} className={'flex items-center gap-2 rounded p-2 '+(selected===s.id?'bg-zinc-800':'hover:bg-zinc-900')}>
              <a className="flex-1 min-w-0 text-sm" href={'/setlist/'+encodeURIComponent(s.id)} onClick={()=>choose(s.id)}><span className="block break-words">{s.name}</span><span className="block text-xs text-zinc-400">{s.song_ids?.length||0} songs{selected===s.id?' · Selected':''}</span></a>
              {(s.song_ids?.length||0)>0&&<a className="shrink-0 rounded bg-emerald-700 px-3 py-2 text-xs" aria-label={'Perform '+s.name} href={'/prompter/'+encodeURIComponent(s.id)} onClick={()=>choose(s.id)}>Perform</a>}
            </div>)}</div>}
          </div>
        </details>
        {entries.slice(3).map(link)}
      </div>
    </div>
  </nav>;
}
