// Shared, device-local keyboard and gamepad controls. No Web Bluetooth permission required.
export const STORAGE_KEY = 'stagehand.pedals.v1';
export const ACTIONS = Object.freeze({next:'Next song',previous:'Previous song',pageDown:'Page down',pageUp:'Page up',scrollDown:'Scroll down',scrollUp:'Scroll up',top:'Return to top',toggle:'Play / pause',manual:'Emergency manual scroll',faster:'Increase scroll speed',slower:'Decrease scroll speed',none:'No action'});
const common = {'key: ': 'toggle','gamepad:0':'next','gamepad:1':'previous','gamepad:2':'toggle'};
export const PRESETS = Object.freeze({
  legacy:{name:'Legacy / song navigation',map:{...common,'key:ArrowLeft':'previous','key:ArrowRight':'next','key:PageUp':'previous','key:PageDown':'next','key:ArrowUp':'scrollUp','key:ArrowDown':'scrollDown'}},
  blueturn:{name:'iRig BlueTurn (all modes)',map:{...common,'key:ArrowUp':'scrollUp','key:ArrowDown':'scrollDown','key:PageUp':'pageUp','key:PageDown':'pageDown','key:ArrowLeft':'previous','key:ArrowRight':'next'}},
  pages:{name:'Two-pedal lyric paging',map:{...common,'key:ArrowUp':'pageUp','key:ArrowDown':'pageDown','key:PageUp':'pageUp','key:PageDown':'pageDown','key:ArrowLeft':'pageUp','key:ArrowRight':'pageDown','gamepad:0':'pageDown','gamepad:1':'pageUp'}},
});
export function keyInput(event) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing) return null;
  const key = event.key === 'Spacebar' ? ' ' : event.key;
  // Reserve ordinary text editing, browser shortcuts and emergency controls.
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown',' '].includes(key)) return 'key:'+key;
  if (typeof key==='string' && /^[a-rt-z0-9]$/i.test(key)) return 'key:'+key.toLowerCase();
  return null;
}
export function validInput(value){return typeof value==='string'&&(/^(key:(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|PageUp|PageDown| |[a-rt-z0-9]))$/.test(value)||/^gamepad:(0|[1-9]\d?)$/.test(value));}
export function inputLabel(value){if(value==='key: ')return 'Space';if(value.startsWith('gamepad:'))return 'Gamepad button '+(Number(value.slice(8))+1);return value.slice(4);}
export function normalizeConfig(raw){
  const profiles={};
  for(const [id,preset] of Object.entries(PRESETS)){
    const saved=raw?.profiles?.[id];
    const map={...preset.map};
    if(saved?.map&&typeof saved.map==='object')for(const [input,action] of Object.entries(saved.map).slice(0,100))if(validInput(input)&&Object.hasOwn(ACTIONS,action))map[input]=action;
    profiles[id]={map,overlap:Number.isFinite(saved?.overlap)?Math.min(50,Math.max(0,saved.overlap)):15,step:Number.isFinite(saved?.step)?Math.min(50,Math.max(5,saved.step)):20};
  }
  return {active:Object.hasOwn(PRESETS,raw?.active)?raw.active:'legacy',profiles};
}
export function readConfig(storage){try{return normalizeConfig(JSON.parse(storage.getItem(STORAGE_KEY)||'null'));}catch{return normalizeConfig(null);}}
export function updateProfile(config,changes){return normalizeConfig({...config,profiles:{...config.profiles,[config.active]:{...config.profiles[config.active],...changes}}});}
export function actionFor(config,input){return config.profiles[config.active].map[input]||null;}
export function scrollTarget(top,clientHeight,scrollHeight,action,profile){
  const max=Math.max(0,scrollHeight-clientHeight);const page=clientHeight*(1-profile.overlap/100);const step=clientHeight*profile.step/100;
  const delta={pageDown:page,pageUp:-page,scrollDown:step,scrollUp:-step}[action];
  return action==='top'?0:Math.max(0,Math.min(max,top+(delta||0)));
}
export function scrollElement(el,action,profile){if(!el)return;el.scrollTop=scrollTarget(el.scrollTop,el.clientHeight,el.scrollHeight,action,profile);}
export function isScroll(action){return ['pageDown','pageUp','scrollDown','scrollUp','top'].includes(action);}
export function shouldAccept(last,now,interval=180){return last===undefined||now-last>=interval;}
// Seed the first sample to avoid firing held buttons when a controller connects/reconnects.
export function risingButtons(previous,current){return previous?current.flatMap((pressed,i)=>pressed&&!previous[i]?[i]:[]):[];}
