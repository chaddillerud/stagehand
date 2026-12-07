import {toggleFullscreen} from '../fullscreen.mjs';
import {restoreOfflineIndex,offlineSessionRecord} from '../offlineSession.mjs';
import {readPosition,writePosition} from '../performanceSession.mjs';
import {nextShow,orderSavedCopies} from '../performLaunch.mjs';
import {localDay} from '../gigs.mjs';
import axios from 'axios';
import React, { useEffect, useRef, useState } from 'react';
import {FONT_PIXELS,readStageFont,writeStageFont} from '../displayPreferences.mjs';
import {useBandFocus} from '../components/BandFocus';
import {snapshotMatches} from '../bandScope.mjs';
import { Link, useParams } from 'react-router-dom';
import { listSnapshots, readSnapshot } from '../offlineStore.mjs';
import {removeOfflineSet,validScoreCache} from '../offlineScores.mjs';
import ScoreView from '../components/ScoreView';
import ChordChart from '../components/ChordChart';
import TabView from '../components/TabView';
import {DISPLAY_OPTIONS,resolveDisplay} from '../performanceDisplay.mjs';
import { normalizeKey, compatibleKeys } from '../chords.mjs';
import buildInfo from '../buildInfo.json';
import usePedalControls from '../components/usePedalControls';
import PedalSettings from '../components/PedalSettings';
import {isScroll,scrollElement} from '../pedals.mjs';
import {scrollFrameSeconds,songScrollSpeed,scrollSeconds} from '../scrollTiming.mjs';
import {offlineScrollStep} from '../offlineScroll.mjs';

export default function OfflinePlayer() {
  const focus=useBandFocus();
  const { id } = useParams();
  const [records, setRecords] = useState(() => { try { return listSnapshots(); } catch { return []; } });
  const visibleRecords=records.filter(r=>snapshotMatches(r,focus.id,focus.offlineName));
  const record = React.useMemo(()=>id ? readSnapshot(id) : null,[id,records]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [fontSize, setFontSize] = useState(readStageFont);
  const font = FONT_PIXELS[fontSize];
  const [locked, setLocked] = useState(false);
  const [pedalsOpen,setPedalsOpen]=useState(false);
  const [manual,setManual]=useState(false);
  const [restoredId,setRestoredId]=useState(null);
  const [displayOverride,setDisplayOverride]=useState("song");
  const lyrics = useRef(null);
  const song = record?.songs[index];
  const chartKey=normalizeKey(song?.chart_key);
  const chartTarget=compatibleKeys(chartKey,song?.key)?normalizeKey(song.key):chartKey;
  const [availableCache,setAvailableCache]=useState('');
  useEffect(()=>{let active=true;setAvailableCache('');const name=record?.scoreCache;if(validScoreCache(name)&&window.caches)window.caches.has(name).then(ok=>{if(active&&ok)setAvailableCache(name);}).catch(()=>{});return()=>{active=false;};},[record?.scoreCache]);
  const offlineCache=availableCache===record?.scoreCache?availableCache:'';
  const mode=resolveDisplay(song?{...song,offline_score:!!offlineCache&&song.offline_score}:song,displayOverride,true);
  const tabVisible=mode==="tab",chartVisible=mode==="chart";
  const count = record?.songs.length || 0;
  const duration = song ? scrollSeconds(song) : 180; // same timing as the online teleprompter
  const autoScroll = mode!=="pdf" && song?.auto_scroll !== false;
  const songId = song?.id;
  useEffect(() => {setPlaying(false);setPedalsOpen(false);setLocked(false);setManual(false);let restored=0;try{const saved=readPosition(`stagehand.offline.session.${id}`);const snapshot=id?readSnapshot(id):null;restored=restoreOfflineIndex(snapshot,saved);}catch{}setIndex(restored);setRestoredId(id);}, [id]);
  useEffect(()=>{if(!id||!songId||restoredId!==id)return;try{const entry=offlineSessionRecord(readSnapshot(id),index,songId);if(entry)writePosition(`stagehand.offline.session.${id}`,entry);}catch{}},[id,index,songId,restoredId]);
  useEffect(() => { if (lyrics.current) lyrics.current.scrollTop = 0; }, [id, index, mode]);
  // Start each song at the speed tuned for it online at this lyric size (adjustments here are not saved).
  useEffect(() => { if (song) setSpeed(songScrollSpeed(song, fontSize)); }, [songId, fontSize]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (manual || !playing || !songId || !autoScroll) return;
    let frame, last, fractional = 0;
    const tick = now => {
      const el = lyrics.current;
      if (el && last !== undefined) {
        const step = offlineScrollStep(fractional, el.scrollHeight - el.clientHeight, duration, speed, scrollFrameSeconds(last, now, document.visibilityState));
        fractional = step.remainder;
        if (step.pixels) el.scrollTop += step.pixels;
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [manual, playing, songId, duration, autoScroll, speed, index, id]);
  const pedal=usePedalControls({enabled:!!id&&count>0,blocked:false,panelOpen:pedalsOpen,onAction:(action,profile)=>{
    if(isScroll(action)){scrollElement(lyrics.current,action,profile);return;}
    if(action==='next')setIndex(i=>Math.min(count-1,i+1));else if(action==='previous')setIndex(i=>Math.max(0,i-1));
    else if(action==='toggle')setPlaying(v=>!v);else if(action==='manual'||(action==='stop'&&locked))setManual(true);
    else if(action==='faster')setSpeed(v=>Math.min(3,Math.round((v+0.1)*10)/10));else if(action==='slower')setSpeed(v=>Math.max(0.5,Math.round((v-0.1)*10)/10));
    else if(!locked){if(action==='stop')setPlaying(false);else if(action==='start'){setIndex(0);setPlaying(false);}else if(action==='settings')setPedalsOpen(v=>!v);}
  }});
  useEffect(() => {
    if (!id) return;
    let disposed=false, pending=false, lock;
    const acquire=async()=>{
      if(disposed || pending || !navigator.wakeLock || document.visibilityState!=='visible' || (lock && !lock.released)) return;
      pending=true;
      try { const next=await navigator.wakeLock.request('screen'); if(disposed) await next.release(); else lock=next; } catch {} finally { pending=false; }
    };
    acquire(); document.addEventListener('visibilitychange',acquire);
    return ()=>{disposed=true;document.removeEventListener('visibilitychange',acquire);if(lock && !lock.released) lock.release().catch(()=>{});};
  },[id]);
  // Perform launcher: live show data when reachable; never required.
  const [show,setShow]=useState({state:'loading',next:null});
  useEffect(()=>{
    if(id&&record)return;
    const c=new AbortController();setShow(s=>({...s,state:'loading'}));
    const get=p=>axios.get(`${process.env.REACT_APP_BACKEND_URL||''}/api${p}`,{signal:c.signal,timeout:6000}).then(r=>r.data);
    Promise.all([get('/gig-management'),get('/setlists')]).then(([w,setlists])=>{if(!c.signal.aborted)setShow({state:'online',next:nextShow({gigs:w.gigs||[],setlists,snapshots:records,today:localDay(),bandId:focus.id})});})
      .catch(()=>{if(!c.signal.aborted)setShow({state:'offline',next:null});});
    return()=>c.abort();
  },[id,record,records,focus.id]);
  const button='border border-zinc-600 rounded px-4 py-3 text-white bg-zinc-900';
  if (!id || !song) return <main className="min-h-screen bg-black text-white p-5 max-w-5xl mx-auto">
    <h1 className="text-3xl font-bold mb-1">Perform <span className="text-sm font-mono text-zinc-400">v{buildInfo.version} · {(process.env.REACT_APP_BUILD_SHA||'unknown').slice(0,7)}</span></h1>
    <p className={'text-sm mb-4 '+(show.state==='offline'?'text-amber-300':'text-zinc-400')} role="status">{show.state==='loading'?'Checking for the next show…':show.state==='offline'?'No connection. Showing copies saved on this device, which work without a network.':'Online. Saved copies on this device also work without a network.'}</p>
    {id && <p className="mb-4 text-amber-300">This setlist is not saved on this device.</p>}
    {show.next&&<section className="border border-zinc-700 rounded p-4 mb-5 space-y-2" aria-label="Next show">
      <div className="flex flex-wrap justify-between gap-2"><h2 className="text-xl font-bold">Next show · {show.next.gig.title}</h2><Link className="text-yellow-400 underline text-sm" to={`/gigs/prepare?gig=${encodeURIComponent(show.next.gig.id)}`}>Show preparation</Link></div>
      <p className="text-sm text-zinc-400">{[show.next.gig.date,show.next.gig.band_name,show.next.gig.venue_name].filter(Boolean).join(' · ')}</p>
      {show.next.sets.map(s=><div key={s.label+s.setlistId} className="flex flex-wrap items-center gap-3 border-t border-zinc-800 pt-2">
        <div className="flex-1 min-w-[12rem]"><strong>{s.label}{s.start?` · ${s.start}`:''}</strong><div className="text-sm text-zinc-400">{s.list?.name||'Missing setlist'} · {s.saved?`Saved on this device ${new Date(s.snapshot.savedAt).toLocaleString()}`:'Not saved on this device'}</div></div>
        {s.saved&&<Link className={button+' text-yellow-300'} to={`/offline/${encodeURIComponent(s.setlistId)}`}>Open saved copy</Link>}
        {s.online&&<a className={button+' bg-emerald-800'} href={`/prompter/${encodeURIComponent(s.setlistId)}`}>Perform online</a>}
      </div>)}
      {!show.next.sets.length&&<p className="text-sm text-zinc-400">No setlists assigned to this show yet.</p>}
    </section>}
    <h2 className="text-xl font-bold mt-2">Saved on this device</h2>
    <p className="text-xs text-zinc-500 mb-2">Lyrics, notes, charts, tabs and successfully downloaded PDF pages. Audio and editing need the online app. Anyone using this browser profile can read saved setlists.</p>
    {records.length===0 && <p className="mt-3">No saved setlists. Open a setlist and choose Prepare offline.</p>}
    {focus.id&&!visibleRecords.length&&<p className="text-sm text-zinc-400 mt-3">No offline copies for this band. Choose All bands to see older or unassigned snapshots.</p>}
    {orderSavedCopies(visibleRecords,show.next).map(r=><div key={r.id} className="border border-zinc-700 rounded my-3 p-4 flex flex-wrap items-center gap-4">
      <Link className="flex-1 text-yellow-400 text-xl" to={`/offline/${encodeURIComponent(r.id)}`}>{r.name}<div className="text-xs text-zinc-400">{r.songs.length} songs · Saved {new Date(r.savedAt).toLocaleString()}</div></Link>
      <button className={button} onClick={async()=>{if(window.confirm('Remove the offline copy and its downloaded PDF pages from this device?')){await removeOfflineSet(r.id);setRecords(listSnapshots());}}}>Remove</button>
    </div>)}
  </main>;
  return <main data-stagehand-performance={locked?"true":"false"} className="stagehand-player bg-black text-white flex flex-col overflow-hidden">
    <header className="p-3 border-b border-zinc-700 flex flex-wrap gap-3 items-center">
      {!locked && <Link to="/offline" className="text-yellow-400">Saved setlists</Link>}
      <span className="text-amber-400">OFFLINE COPY · {record.name} · {index+1}/{count}</span>
      <button className={button} onClick={()=>{setLocked(v=>!v);setPedalsOpen(false);}}>{locked?'Unlock':'Lock stage controls'}</button>
      {!locked&&<><button className={button} onClick={()=>setPedalsOpen(v=>!v)}>Pedals</button><button className={button} onClick={()=>setManual(v=>!v)}>{manual?'Resume auto-scroll':'Manual scroll'}</button></>}
      {manual&&<span className="text-amber-400">MANUAL</span>}
      {!locked && <button className={button} onClick={async()=>{if(!await toggleFullscreen())window.alert('Fullscreen unavailable. You can continue in the current view.');}}>Fullscreen</button>}
    </header>
    {pedalsOpen&&!locked&&<div className="fixed inset-0 z-50 bg-black/80 flex justify-center items-center p-4"><div role="dialog" aria-label="Pedal settings" className="bg-zinc-900 p-3 rounded max-h-[85vh] overflow-auto w-full max-w-md"><button className={button} onClick={()=>setPedalsOpen(false)}>Close settings</button><PedalSettings pedal={pedal}/></div></div>}
    <div className="p-3 border-b border-zinc-700"><h1 className="text-3xl font-bold">{song.name}</h1><p className="text-zinc-300">{[chartVisible ? `Chart key: ${chartTarget||'unspecified'}` : song.key && `Key: ${song.key}`,song.tempo && `BPM: ${song.tempo}`,song.duration].filter(Boolean).join(' · ')}</p>{song.notes && <p className="text-amber-300 whitespace-pre-wrap">{song.notes}</p>}</div>
    <div ref={lyrics} className="flex-1 min-h-0 overflow-auto p-4 whitespace-pre-wrap leading-relaxed" style={{fontSize:font}}>{mode==="pdf"?<ScoreView song={song} offlineCache={offlineCache}/>:tabVisible?<TabView text={song.tab_text} font={Math.max(14,Math.round(font*0.6))}/>:chartVisible?<ChordChart source={song.chord_chart} sourceKey={chartKey} targetKey={chartTarget}/>:song.lyrics || '(No lyrics)'}</div>
    <footer className="p-3 border-t border-zinc-700">
      <p className="text-zinc-300 mb-2">Next: {record.songs[index+1]?.name || 'End of set'}</p>
      {!locked&&<div className="flex flex-wrap items-center gap-2">
        <button className={button} disabled={index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button>
        <button className={button} disabled={mode==='pdf'} onClick={()=>setPlaying(p=>!p)}>{mode==='pdf'?'Pedal scroll':playing?'Pause':'Scroll'}</button>
        <button className={button} disabled={index===count-1} onClick={()=>setIndex(i=>i+1)}>Next</button>
        {!locked && <><label>Display <select className="bg-zinc-900 border border-zinc-700 p-2" value={displayOverride} disabled={playing&&mode!=="pdf"} onChange={e=>{setPlaying(false);setDisplayOverride(e.target.value);if(lyrics.current)lyrics.current.scrollTop=0;}}><option value="song">Song preference</option>{DISPLAY_OPTIONS.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label><label>Speed <input type="range" min="0.5" max="3" step="0.1" value={speed} onChange={e=>setSpeed(Number(e.target.value))}/></label><label>Font <select className="bg-zinc-900 border border-zinc-700 p-2" value={fontSize} onChange={e=>{setFontSize(e.target.value);writeStageFont(e.target.value);}}>{Object.keys(FONT_PIXELS).map(v=><option key={v} value={v}>{v}</option>)}</select></label></>}
      </div>}
    </footer>
  </main>;
}
