import {useState} from 'react';
import {ACTIONS,PRESETS,inputLabel} from '../pedals.mjs';
const control='rounded border border-zinc-600 bg-zinc-900 text-white px-2 py-2 text-sm';
export default function PedalSettings({pedal}){
  const [learnAction,setLearnAction]=useState('pageDown');
  const profile=pedal.config.profiles[pedal.config.active];
  return <section className="space-y-3 rounded border border-zinc-700 bg-zinc-950 p-3 text-zinc-200" aria-label="Bluetooth pedal configuration">
    <h3 className="font-bold text-sm text-amber-400">Bluetooth page turner</h3>
    <p className="text-xs">Pair the iRig BlueTurn in your device's Bluetooth settings. Keyboard-style pedals are not individually identifiable by this browser. Use Test input to verify the connection.</p>
    <div className="text-xs text-zinc-400">Gamepad API: {pedal.gamepad?'controller detected':'no controller detected (normal for BlueTurn)'}</div>
    <label className="block text-sm">Profile<select className={`${control} w-full mt-1`} value={pedal.config.active} onChange={e=>pedal.choose(e.target.value)}>{Object.entries(PRESETS).map(([id,p])=><option key={id} value={id}>{p.name}</option>)}</select></label>
    <div className="grid grid-cols-2 gap-2 text-xs">{Object.entries(profile.map).map(([input,action])=><label key={input} className="min-w-0">{inputLabel(input)}<select className={`${control} w-full mt-1`} value={action} onChange={e=>pedal.bind(input,e.target.value)}>{Object.entries(ACTIONS).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>)}</div>
    <label className="block text-xs">Page overlap: {profile.overlap}%<input className="w-full" type="range" min="0" max="50" step="5" value={profile.overlap} onChange={e=>pedal.change({overlap:Number(e.target.value)})}/></label>
    <label className="block text-xs">Short scroll: {profile.step}% of screen<input className="w-full" type="range" min="5" max="50" step="5" value={profile.step} onChange={e=>pedal.change({step:Number(e.target.value)})}/></label>
    <div className="flex flex-wrap gap-2"><button type="button" className={control} aria-pressed={pedal.testing} onClick={pedal.test}>{pedal.testing?'Stop testing':'Test input'}</button><button type="button" className={control} onClick={()=>{if(window.confirm('Reset this pedal profile to its defaults?'))pedal.reset();}}>Reset profile</button></div>
    <label className="block text-xs">Learn an input for<select className={`${control} w-full mt-1`} value={learnAction} onChange={e=>setLearnAction(e.target.value)}>{Object.entries(ACTIONS).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
    <button type="button" className={control} onClick={()=>pedal.learn?pedal.cancel():pedal.arm(learnAction)}>{pedal.learn?'Cancel learn':'Learn pedal'}</button>
    {(pedal.learn||pedal.testing)&&<p className="text-xs text-amber-300" role="status">Press a pedal now. Song and scroll controls are suspended while this panel is open.</p>}
    {pedal.last&&<p className="text-xs text-emerald-300" role="status">{pedal.last.learned?'Assigned':'Received'}: {inputLabel(pedal.last.input)} → {ACTIONS[pedal.last.action]||'Unassigned'}</p>}
    {pedal.storageError&&<p className="text-xs text-red-300">Profile storage is unavailable. Changes apply until this page closes.</p>}
    <p className="text-xs text-zinc-400">Profiles are saved in this browser and shared with the offline player. No hardware-specific driver is needed.</p>
  </section>;
}
