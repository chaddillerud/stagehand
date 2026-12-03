import {sameBand,profileFor} from './bandScope.mjs';

// A setlist stores the real arrangement ID, never a runtime alias or inferred transpose.
export function familyId(song,byId){
  if(!song?.id||typeof song.id!=='string')return null;
  let current=song;const seen=new Set();
  while(current){
    if(seen.has(current.id))return null;
    seen.add(current.id);
    const parent=current.arrangement_of;
    if(!parent)return current.id;
    if(typeof parent!=='string'||parent===current.id)return null;
    if(!byId.has(parent))return parent; // a deleted original does not orphan sibling variants
    current=byId.get(parent);
  }
  return null;
}
export function planningBand(label,bands,focusId=''){
  if(!String(label||'').trim())return {id:focusId,unresolved:false,source:focusId?'focus':'all'};
  const matches=bands.filter(b=>sameBand(b.name,label));
  return matches.length===1?{id:matches[0].id,unresolved:false,source:'setlist'}:{id:'',unresolved:true,source:'unresolved'};
}
export function arrangementChoices(song,songs,band){
  if(!song||song.missing)return [];
  const byId=new Map(songs.map(s=>[s.id,s]));const family=familyId(song,byId);
  if(!family)return [];
  return songs.filter(s=>familyId(s,byId)===family).map(s=>{
    const profile=band?.id?profileFor(s,band.id):null;
    const assigned=!!band&&(!!profile||(s.bands||[]).some(n=>sameBand(n,band.name)));
    return {song:s,assigned,inactive:profile?.status==='inactive',preferredKey:profile?.preferred_key||''};
  }).sort((a,b)=>Number(b.assigned&&!b.inactive)-Number(a.assigned&&!a.inactive)||Number(a.inactive)-Number(b.inactive)||a.song.name.localeCompare(b.song.name,undefined,{sensitivity:'base'})||a.song.id.localeCompare(b.song.id));
}
export function replaceArrangement(ids,index,nextId,songs){
  if(!Number.isInteger(index)||index<0||index>=ids.length||ids[index]===nextId)return ids;
  const byId=new Map(songs.map(s=>[s.id,s]));const before=byId.get(ids[index]),after=byId.get(nextId);
  const root=familyId(before,byId);
  if(!root||!after||familyId(after,byId)!==root)return ids;
  return ids.map((id,i)=>i===index?nextId:id);
}
export function arrangementLabel(row,band){
  const s=row.song;const scope=band?(row.inactive?'inactive in '+band.name:row.assigned?'assigned to '+band.name:'not explicitly assigned to '+band.name):'';
  const content=[s.lyrics?.trim()?'lyrics':'',s.chord_chart?.trim()?'chart':'',s.tab_text?.trim()?'tab':'',s.score_file&&s.score_pages?'PDF':'',s.audio_file?'audio':''].filter(Boolean).join(', ');
  const review=row.preferredKey&&!sameBand(row.preferredKey,s.key)?'planned key '+row.preferredKey+' — review':'';
  return [s.name,s.key?'key '+s.key:'key unknown',content||'no material',scope,review].filter(Boolean).join(' · ');
}
