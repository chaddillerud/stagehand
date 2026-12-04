import {useState} from 'react';
import {Link} from 'react-router-dom';
import buildInfo from '../buildInfo.json';
import {FONT_PIXELS,readStageFont,writeStageFont} from '../displayPreferences.mjs';
import {listSnapshots} from '../offlineStore.mjs';
import usePedalControls from '../components/usePedalControls';
import PedalSettings from '../components/PedalSettings';

const panel='rounded-lg border border-zinc-800 bg-zinc-950 p-4 space-y-3';
const btn='inline-block rounded border border-zinc-700 px-3 py-2 text-sm hover:border-amber-400';

// Device-level setup in one place, so a stage device (e.g. the Raspberry Pi wedge) can be
// configured and its pedal tested before a show, not from inside a performance screen.
export default function Settings(){
  const [font,setFont]=useState(readStageFont),[fontError,setFontError]=useState(false);
  // panelOpen keeps pedal presses from triggering anything while testing here.
  const pedal=usePedalControls({enabled:true,blocked:false,panelOpen:true,onAction:()=>{}});
  let copies=[],storageError=false;try{copies=listSnapshots();}catch{storageError=true;}
  const chooseFont=v=>{setFont(v);setFontError(!writeStageFont(v));};
  return <main className="max-w-4xl mx-auto p-4 md:p-8 space-y-4 text-zinc-100">
    <header><h1 className="text-3xl font-bold">Settings</h1><p className="text-sm text-zinc-400">Settings on this page apply to this browser on this device unless noted.</p></header>
    <section className={panel} aria-labelledby="stage-display"><h2 id="stage-display" className="text-lg font-semibold">Stage display</h2>
      <label className="block text-sm">Lyric size for performance (online and offline)
        <select className="block mt-1 bg-zinc-900 border border-zinc-700 rounded p-2" value={font} onChange={e=>chooseFont(e.target.value)}>{Object.entries(FONT_PIXELS).map(([k,px])=><option key={k} value={k}>{k} · {px}px</option>)}</select></label>
      <p style={{fontSize:FONT_PIXELS[font]}} className="leading-snug border border-zinc-800 rounded p-3 bg-black">[G]Sample lyric line at stage size</p>
      {fontError&&<p role="alert" className="text-amber-300 text-sm">Browser storage unavailable; the size applies only until this page closes.</p>}
    </section>
    <section className={panel} aria-labelledby="pedal"><h2 id="pedal" className="text-lg font-semibold">Pedal</h2>
      <p className="text-sm text-zinc-400">Test and configure the page turner here before the show. Pedal presses do nothing else on this page.</p>
      <PedalSettings pedal={pedal}/></section>
    <section className={panel} aria-labelledby="offline"><h2 id="offline" className="text-lg font-semibold">Offline copies on this device</h2>
      <p className="text-sm">{storageError?'Local storage could not be read.':`${copies.length} saved setlist${copies.length===1?'':'s'}.`}</p>
      <Link className={btn} to="/offline">Open Perform</Link></section>
    <section className={panel} aria-labelledby="people"><h2 id="people" className="text-lg font-semibold">Users, bands and venues</h2>
      <p className="text-sm text-zinc-400">Owner administration for bands, venues and member access (server-side authorization).</p>
      <a className={btn} href="/api/member-admin">Users, Bands &amp; Venues</a></section>
    <section className={panel} aria-labelledby="backup"><h2 id="backup" className="text-lg font-semibold">Backup and recovery</h2>
      <p className="text-sm text-zinc-400">Create, verify and restore complete library backups (server data, all bands).</p>
      <Link className={btn} to="/backup">Backup and recovery</Link></section>
    <section className={panel} aria-labelledby="about"><h2 id="about" className="text-lg font-semibold">About</h2>
      <p className="text-sm font-mono">Stagehand v{buildInfo.version} · build {(process.env.REACT_APP_BUILD_SHA||'unknown').slice(0,7)}</p></section>
  </main>;
}
