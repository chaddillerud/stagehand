import { useEffect, useRef, useState } from 'react';
import { ACTIONS, PRESETS, STORAGE_KEY, actionFor, keyInput, normalizeConfig, readConfig, risingButtons, shouldAccept, updateProfile, validInput } from '../pedals.mjs';

export default function usePedalControls({enabled,blocked,panelOpen,onAction}) {
  const [config,setConfig]=useState(()=>{try{return readConfig(window.localStorage);}catch{return normalizeConfig(null);}});
  const [learn,setLearn]=useState(null),[testing,setTesting]=useState(false),[last,setLast]=useState(null),[gamepad,setGamepad]=useState(false),[storageError,setStorageError]=useState(false);
  const latest=useRef(null);
  useEffect(()=>{latest.current={enabled,blocked,panelOpen,onAction,config,learn,testing};});
  useEffect(()=>{try{window.localStorage.setItem(STORAGE_KEY,JSON.stringify(config));setStorageError(false);}catch{setStorageError(true);}},[config]);
  useEffect(()=>{if(!panelOpen){setLearn(null);setTesting(false);}},[panelOpen]);
  useEffect(()=>{
    let frame,disposed=false,wasConnected=false;const held=new Set(),lastTime=new Map();let pads=new Map();
    const send=(input)=>{
      const ctx=latest.current;if(!ctx?.enabled||!validInput(input))return;
      const now=performance.now();if(!shouldAccept(lastTime.get(input),now))return;lastTime.set(input,now);
      if(ctx.panelOpen){
        if(ctx.learn&&Object.hasOwn(ACTIONS,ctx.learn)){
          setConfig(c=>updateProfile(c,{map:{...c.profiles[c.active].map,[input]:ctx.learn}}));setLast({input,action:ctx.learn,learned:true});setLearn(null);latest.current={...ctx,learn:null};
        }else if(ctx.testing){setLast({input,action:actionFor(ctx.config,input)});}
        return;
      }
      if(!ctx.blocked){const action=actionFor(ctx.config,input);if(action&&action!=='none')ctx.onAction(action,ctx.config.profiles[ctx.config.active]);}
    };
    const interactive=el=>el?.isContentEditable||['INPUT','SELECT','TEXTAREA'].includes(el?.tagName);
    const down=e=>{
      const ctx=latest.current;if(!ctx?.enabled||e.defaultPrevented||interactive(e.target))return;
      if(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.isComposing)return;
      const capture=ctx.panelOpen&&(ctx.learn||ctx.testing);
      const input=keyInput(e);
      if(!input){
        if(!ctx.panelOpen&&!ctx.blocked&&!e.repeat&&['Escape','Home','s','S'].includes(e.key)){
          e.preventDefault();ctx.onAction(e.key==='Escape'?'stop':e.key==='Home'?'start':'settings',ctx.config.profiles[ctx.config.active]);
        }
        return;
      }
      if(!capture&&ctx.panelOpen)return;
      if(!capture&&ctx.blocked)return;
      if(!capture&&!actionFor(ctx.config,input))return;
      // Preserve keyboard activation of a focused button or link unless explicitly testing.
      if(!capture&&input==='key: '&&['BUTTON','A'].includes(e.target?.tagName))return;
      e.preventDefault();if(e.repeat||held.has(input))return;held.add(input);send(input);
    };
    const up=e=>{const input=keyInput({key:e.key});if(input)held.delete(input);};
    const reset=()=>{held.clear();lastTime.clear();pads.clear();};
    const poll=()=>{
      if(disposed)return;
      let devices=[];try{devices=Array.from(navigator.getGamepads?.()||[]).filter(Boolean);}catch{}
      const connected=devices.length>0;if(connected!==wasConnected){wasConnected=connected;setGamepad(connected);}
      const current=new Map();const focused=document.visibilityState==='visible'&&document.hasFocus();
      for(const device of devices){const id=`${device.index}:${device.id}`;const buttons=Array.from(device.buttons||[],b=>!!b.pressed);current.set(id,buttons);if(focused)for(const button of risingButtons(pads.get(id),buttons))send('gamepad:'+button);}
      pads=focused?current:new Map();frame=requestAnimationFrame(poll);
    };
    window.addEventListener('keydown',down);window.addEventListener('keyup',up);window.addEventListener('blur',reset);document.addEventListener('visibilitychange',reset);poll();
    return()=>{disposed=true;cancelAnimationFrame(frame);window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',reset);document.removeEventListener('visibilitychange',reset);};
  },[]);
  return {config,learn,testing,last,gamepad,storageError,
    choose:id=>{if(Object.hasOwn(PRESETS,id)){setConfig(c=>normalizeConfig({...c,active:id}));setLearn(null);setLast(null);}},
    change:changes=>setConfig(c=>updateProfile(c,changes)),
    bind:(input,action)=>setConfig(c=>updateProfile(c,{map:{...c.profiles[c.active].map,[input]:action}})),
    reset:()=>{setConfig(c=>normalizeConfig({...c,profiles:{...c.profiles,[c.active]:null}}));setLearn(null);setLast(null);},
    arm:action=>{setLearn(action);setTesting(false);setLast(null);},
    test:()=>{setTesting(v=>!v);setLearn(null);setLast(null);},
    cancel:()=>{setLearn(null);setTesting(false);}
  };
}
