// Current-song position for performance views. Survives refresh (sessionStorage) and a
// browser or device restart (localStorage), e.g. a stage Raspberry Pi losing power.
// Only setlist/song IDs and an index are stored: nothing sensitive.
export const SESSION_TTL_MS=8*60*60*1000; // one show day; older positions are ignored
const stores=()=>[globalThis.sessionStorage,globalThis.localStorage];

export function readPosition(key,{now=Date.now(),session=stores()[0],local=stores()[1]}={}){
  const parse=store=>{try{const v=JSON.parse(store?.getItem(key)||'null');return v&&typeof v==='object'&&!Array.isArray(v)?v:null;}catch{return null;}};
  const tab=parse(session);
  if(tab)return tab; // same tab: always current, regardless of age
  const device=parse(local);
  if(!device||!Number.isFinite(device.at)||device.at>now+60000||now-device.at>SESSION_TTL_MS)return null;
  return device;
}
export function writePosition(key,record,{now=Date.now(),session=stores()[0],local=stores()[1]}={}){
  if(!record)return false;
  const value=JSON.stringify({...record,at:now});let ok=false;
  for(const store of [session,local]){try{store?.setItem(key,value);ok=true;}catch{/* storage unavailable */}}
  return ok;
}
export function clearPosition(key,{session=stores()[0],local=stores()[1]}={}){for(const store of [session,local]){try{store?.removeItem(key);}catch{}}}

// Online teleprompter: the live setlist may have changed since the position was saved.
// Returns {index, how}: 'exact' | 'moved' (same song, different place) | 'reset' (song gone) | 'start'.
export function restoreOnlineIndex(songs,saved){
  if(!Array.isArray(songs)||!songs.length||!saved?.songId)return {index:0,how:'start'};
  const i=saved.index;
  if(Number.isInteger(i)&&songs[i]?.id===saved.songId)return {index:i,how:i===0?'start':'exact'};
  const hits=songs.map((s,j)=>s?.id===saved.songId?j:-1).filter(j=>j>=0);
  if(!hits.length)return {index:0,how:'reset'};
  const target=Number.isInteger(i)?i:0;
  const nearest=hits.reduce((a,b)=>Math.abs(b-target)<Math.abs(a-target)?b:a);
  return {index:nearest,how:'moved'};
}
// What the musician is told after a restore; null when nothing needs saying.
export function restoreMessage(how,index,song){
  const label=`song ${index+1}${song?.name?`: ${song.name}`:''}`;
  if(how==='exact')return {level:'info',text:`Resumed at ${label}.`};
  if(how==='moved')return {level:'warning',text:`The set changed since last time. Resumed at the same song, now ${label}.`};
  if(how==='reset')return {level:'warning',text:'The set changed and the last song is no longer in it. Starting from the top.'};
  return null;
}
