import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { listSnapshots, readSnapshot, deleteSnapshot, durationSeconds } from '../offlineStore.mjs';
import ChordChart from '../components/ChordChart';
import { normalizeKey, compatibleKeys } from '../chords.mjs';
import buildInfo from '../buildInfo.json';

export default function OfflinePlayer() {
  const { id } = useParams();
  const [records, setRecords] = useState(() => { try { return listSnapshots(); } catch { return []; } });
  const record = id ? readSnapshot(id) : null;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [font, setFont] = useState(36);
  const [locked, setLocked] = useState(false);
  const [showChart, setShowChart] = useState(false);
  const lyrics = useRef(null);
  const song = record?.songs[index];
  const chartKey=normalizeKey(song?.chart_key);
  const chartTarget=compatibleKeys(chartKey,song?.key)?normalizeKey(song.key):chartKey;
  const chartVisible=showChart&&!!song?.chord_chart;
  const count = record?.songs.length || 0;
  const duration = durationSeconds(song?.duration) || 180;
  const autoScroll = song?.auto_scroll !== false;
  const songId = song?.id;
  useEffect(() => { setIndex(0); setPlaying(false); }, [id]);
  useEffect(() => { if (lyrics.current) lyrics.current.scrollTop = 0; }, [id, index]);
  useEffect(() => {
    if (!playing || !songId || !autoScroll) return;
    let frame, last, fractional = 0;
    const tick = now => {
      const el = lyrics.current;
      if (el && last !== undefined) {
        fractional += Math.max(0, el.scrollHeight - el.clientHeight) / duration * speed * Math.min(now-last, 100) / 1000;
        const whole = Math.floor(fractional);
        if (whole) { el.scrollTop += whole; fractional -= whole; }
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, songId, duration, autoScroll, speed, index, id]);
  useEffect(() => {
    if (!id || !count) return;
    const handler = e => {
      if (e.repeat || ['INPUT','SELECT','TEXTAREA','BUTTON'].includes(e.target?.tagName)) return;
      if (['ArrowRight','PageDown'].includes(e.key)) { e.preventDefault(); setIndex(i => Math.min(count-1, i+1)); }
      else if (['ArrowLeft','PageUp'].includes(e.key)) { e.preventDefault(); setIndex(i => Math.max(0,i-1)); }
      else if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'Escape') setPlaying(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [id,count]);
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
  const button='border border-zinc-600 rounded px-4 py-3 text-white bg-zinc-900';
  if (!id || !song) return <main className="min-h-screen bg-black text-white p-5">
    <h1 className="text-3xl font-bold mb-3">Stagehand Offline <span className="text-sm font-mono text-zinc-400">v{buildInfo.version} · {(process.env.REACT_APP_BUILD_SHA||'unknown').slice(0,7)} (local build)</span></h1>
    <p className="text-zinc-300 mb-4">Saved lyrics, notes and chord charts stay on this device. Older snapshots need to be prepared again to include charts. Audio and editing require the online application. Anyone with access to this browser profile may read saved setlists.</p>
    <Link className="text-yellow-400 underline" to="/">Online dashboard</Link>
    {id && <p className="mt-4">This setlist is not saved on this device.</p>}
    {records.length===0 && <p className="mt-5">No saved setlists. Open a setlist in the online teleprompter and choose Prepare offline.</p>}
    {records.map(r=><div key={r.id} className="border border-zinc-700 rounded my-3 p-4 flex flex-wrap items-center gap-4">
      <Link className="flex-1 text-yellow-400 text-xl" to={`/offline/${encodeURIComponent(r.id)}`}>{r.name}<div className="text-xs text-zinc-400">{r.songs.length} songs · Saved {new Date(r.savedAt).toLocaleString()}</div></Link>
      <button className={button} onClick={()=>{if(window.confirm('Remove the offline copy from this device?')){deleteSnapshot(r.id);setRecords(listSnapshots());}}}>Remove</button>
    </div>)}
  </main>;
  return <main className="h-screen bg-black text-white flex flex-col overflow-hidden">
    <header className="p-3 border-b border-zinc-700 flex flex-wrap gap-3 items-center">
      {!locked && <Link to="/offline" className="text-yellow-400">Saved setlists</Link>}
      <span className="text-amber-400">OFFLINE COPY · {index+1}/{count}</span>
      <button className={button} onClick={()=>setLocked(v=>!v)}>{locked?'Unlock':'Lock controls'}</button>
      {!locked && <button className={button} onClick={()=>document.fullscreenElement?document.exitFullscreen?.().catch(()=>{}):document.documentElement.requestFullscreen?.().catch(()=>{})}>Fullscreen</button>}
    </header>
    <div className="p-3 border-b border-zinc-700"><h1 className="text-3xl font-bold">{song.name}</h1><p className="text-zinc-300">{[chartVisible ? `Chart key: ${chartTarget||'unspecified'}` : song.key && `Key: ${song.key}`,song.tempo && `BPM: ${song.tempo}`,song.duration].filter(Boolean).join(' · ')}</p>{song.notes && <p className="text-amber-300 whitespace-pre-wrap">{song.notes}</p>}</div>
    <div ref={lyrics} className="flex-1 min-h-0 overflow-auto p-4 whitespace-pre-wrap leading-relaxed" style={{fontSize:font}}>{chartVisible?<ChordChart source={song.chord_chart} sourceKey={chartKey} targetKey={chartTarget}/>:song.lyrics || '(No lyrics)'}</div>
    <footer className="p-3 border-t border-zinc-700">
      <p className="text-zinc-300 mb-2">Next: {record.songs[index+1]?.name || 'End of set'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} disabled={index===0} onClick={()=>setIndex(i=>i-1)}>Previous</button>
        <button className={button} onClick={()=>setPlaying(p=>!p)}>{playing?'Pause':'Scroll'}</button>
        <button className={button} disabled={index===count-1} onClick={()=>setIndex(i=>i+1)}>Next</button>
        {!locked && <><label className="flex gap-2 items-center"><input type="checkbox" checked={showChart} disabled={playing} onChange={e=>{setShowChart(e.target.checked);if(lyrics.current)lyrics.current.scrollTop=0;}}/> Charts when saved</label><label>Speed <input type="range" min="0.5" max="3" step="0.1" value={speed} onChange={e=>setSpeed(Number(e.target.value))}/></label><label>Font <input type="range" min="22" max="72" value={font} onChange={e=>setFont(Number(e.target.value))}/></label></>}
      </div>
    </footer>
  </main>;
}
