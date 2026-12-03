import {useEffect,useState} from 'react';
import {Navigate,useLocation} from 'react-router-dom';
import axios from 'axios';
import {CalendarDays,ChevronRight,ListMusic,Music,Play,Plus,Upload} from 'lucide-react';
import {localDay} from '../gigs.mjs';
import {upcomingGigs} from '../gigPreparation.mjs';
import {readPreference,readWork,buildHome,eventDate} from '../home.mjs';
import {useBandFocus} from '../components/BandFocus';
import BuildVersion from '../components/BuildVersion';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
const action='inline-flex items-center gap-2 rounded border border-zinc-700 px-3 py-2 text-sm hover:border-amber-500 hover:text-amber-300';
const heading='text-xs uppercase tracking-widest text-zinc-400 font-semibold';
const setPath=s=>'/setlist/'+encodeURIComponent(s.id);
const songPath=s=>'/song/'+encodeURIComponent(s.id);
const empty={songs:[],setlists:[],bands:[],gigs:[],rehearsals:[]};
function ActivityHome(){
  const [data,setData]=useState(empty),[loading,setLoading]=useState(true),[failed,setFailed]=useState([]),[attempt,setAttempt]=useState(0);
  useEffect(()=>{const c=new AbortController();setLoading(true);setFailed([]);const get=p=>axios.get(API+p,{signal:c.signal}).then(r=>r.data);Promise.allSettled([get('/songs'),get('/setlists'),get('/gig-management'),get('/rehearsals')]).then(results=>{if(c.signal.aborted)return;const val=(i,f)=>results[i].status==='fulfilled'?results[i].value:f;const w=val(2,{});setData({songs:val(0,[]),setlists:val(1,[]),bands:w.bands||[],gigs:w.gigs||[],rehearsals:val(3,[])});setFailed(results.flatMap((r,i)=>r.status==='rejected'?[['songs','setlists','gigs and bands','rehearsals'][i]]:[]));setLoading(false);});return()=>c.abort();},[attempt]);
  const focus=useBandFocus();const bandId=focus.id;
  const today=localDay();const home=buildHome({...data,bands:bandId&&!data.bands.some(b=>b.id===bandId)&&focus.band?[focus.band]:data.bands,bandId,today,recent:readWork(),lastSetlist:readPreference('stagehand.last-setlist')});
  const next=home.next;
  const nextGig=upcomingGigs(data.gigs,today,bandId)[0];
  const resume=home.resume;
  const eventLink=next?(next.kind==='gig'?'/gigs?gig=':'/rehearsals?session=')+encodeURIComponent(next.id):'';
  return <main className="max-w-4xl mx-auto p-4 md:p-8 space-y-6 text-zinc-100" data-testid="activity-home">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-3xl font-oswald font-bold">Prepare. Rehearse. Perform.</h1><p className="text-sm text-zinc-400">Your next steps, all in one place.</p></div></header>
    {loading?<p role="status" className="text-zinc-400">Loading your workspace…</p>:<>
    {!!failed.length&&<p role="alert" className="text-sm text-amber-300 border border-amber-800 rounded p-3">Could not load {failed.join(', ')}. Showing available information. <button className="underline" onClick={()=>setAttempt(v=>v+1)}>Retry</button></p>}
    <section className="space-y-2 border-b border-zinc-800 pb-5"><h2 className={heading}>Up next</h2>{next?<><a href={eventLink} className="flex items-center gap-3 group"><CalendarDays size={24} className="text-amber-400 shrink-0"/><div className="flex-1 min-w-0"><p className="text-xl font-semibold group-hover:text-amber-300 break-words">{next.title}</p><p className="text-sm text-zinc-400">{[next.kind==='gig'?'Gig':'Rehearsal',next.band_name,next.venue_name||next.location].filter(Boolean).join(' · ')}</p><p className="text-sm text-zinc-400">{eventDate(next.date,today)}</p></div><ChevronRight size={20}/></a>{home.nextLists.length>0&&<div className="flex flex-wrap gap-2 pl-9">{home.nextLists.map((s,i)=><a key={s.id+'-'+i} href={setPath(s)} className={action}><ListMusic size={16}/>{s.name}</a>)}</div>}</>:<p className="text-sm text-zinc-400">{failed.some(x=>x==='rehearsals'||x==='gigs and bands')?'Upcoming schedule is incomplete.':'Nothing scheduled for this band focus.'} <a href="/gigs" className="text-amber-300 underline">Gigs</a> · <a href="/rehearsals" className="text-amber-300 underline">Rehearsals</a></p>}</section>
    {nextGig&&<section className="space-y-2 border-b border-zinc-800 pb-5"><h2 className={heading}>Show preparation</h2><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{nextGig.title}</p><p className="text-xs text-zinc-400">{eventDate(nextGig.date,today)} · {nextGig.band_name||'Unassigned band'}</p></div><a className={action+' border-amber-700 text-amber-300'} href={'/gigs/prepare?gig='+encodeURIComponent(nextGig.id)}>Review show plan <ChevronRight size={16}/></a></div></section>}
    <section className="space-y-2 border-b border-zinc-800 pb-5"><h2 className={heading}>Continue working</h2>{resume?<a className="flex items-center gap-3 group" href={resume.kind==='setlist'?setPath(resume.record):songPath(resume.record)}>{resume.kind==='setlist'?<ListMusic size={24} className="text-amber-400 shrink-0"/>:<Music size={24} className="text-amber-400 shrink-0"/>}<div className="flex-1 min-w-0"><p className="font-semibold group-hover:text-amber-300 break-words">{resume.record.name}</p><p className="text-sm text-zinc-400">{resume.kind==='setlist'?`${resume.record.song_ids?.length||0} songs · Setlist`:resume.record.artist||'Song'}</p></div><ChevronRight size={20}/></a>:<p className="text-sm text-zinc-400">Open a song or setlist to resume it here next time.</p>}</section>
    <section className="space-y-2 border-b border-zinc-800 pb-5"><h2 className={heading}>Quick actions</h2><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{home.play?<a className={action+' border-emerald-700 text-emerald-300'} href={'/prompter/'+encodeURIComponent(home.play.id)} title={'Perform '+home.play.name}><Play size={16}/> Perform</a>:<span aria-disabled="true" className={action+' opacity-50'}><Play size={16}/> Perform</span>}<a className={action} href="/songs"><Music size={16}/> Browse songs</a><a className={action} href="/setlist/new"><Plus size={16}/> New setlist</a><a className={action} href="/music-import"><Upload size={16}/> Import music</a></div><p className="text-xs text-zinc-400">{home.play?`Perform opens ${home.play.name} in its saved order.`:"Create a setlist with songs to enable Perform."}</p></section>
    <section className="space-y-2"><h2 className={heading}>Recently updated songs</h2>{home.recentSongs.length?<div className="divide-y divide-zinc-800">{home.recentSongs.map(s=><a key={s.id} href={songPath(s)} className="flex items-center gap-3 py-2 group"><Music size={17} className="text-zinc-500 shrink-0"/><div className="flex-1 min-w-0"><p className="font-medium group-hover:text-amber-300 truncate">{s.name}</p><p className="text-xs text-zinc-400 truncate">{[s.artist,s.key].filter(Boolean).join(' · ')}</p></div><ChevronRight size={16} className="text-zinc-500"/></a>)}</div>:<p className="text-sm text-zinc-400">No updated songs in this view.</p>}</section>
    </>}
    <footer className="flex flex-wrap justify-between items-center gap-2 border-t border-zinc-800 pt-2"><BuildVersion/><span className="text-xs text-zinc-500">Band focus is a device preference, not an access restriction.</span></footer>
  </main>;
}
export default function Home(){const {search,hash}=useLocation();if(new URLSearchParams(search).get('newSetlist')==='1')return <Navigate replace to="/setlist/new"/>;if(hash==='#songs')return <Navigate replace to={'/songs'+search+hash}/>;return <ActivityHome/>;}
