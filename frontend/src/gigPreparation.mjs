import {estimateSet} from './gigs.mjs';
import {profileFor,sameBand} from './bandScope.mjs';
import {readinessHistory} from './rehearsals.mjs';

export const upcomingGigs=(gigs,today,bandId='')=>gigs.filter(g=>g.status==='scheduled'&&/^\d{4}-\d{2}-\d{2}$/.test(g.date||'')&&g.date>=today&&(!bandId||g.band_id===bandId)).sort((a,b)=>a.date.localeCompare(b.date)||String(a.title).localeCompare(String(b.title))||String(a.id).localeCompare(String(b.id)));
export const hasText=s=>['lyrics','chord_chart','tab_text'].some(k=>typeof s?.[k]==='string'&&s[k].trim());
export const hasPdf=s=>typeof s?.score_file==='string'&&/^score-[a-f0-9]{64}\.pdf$/.test(s.score_file)&&Number.isInteger(s.score_pages)&&s.score_pages>=1&&s.score_pages<=6;
const compareFields=['name','artist','key','tempo','duration','notes','lyrics','chord_chart','chart_key','tab_text','performance_display','auto_scroll','scroll_speed'];
// Compare saved content and order, not wall-clock times. PDF availability is a separate check.
export function offlineStatus(list,rows,snapshot){
  if(!list||!rows.length||rows.some(s=>!s))return 'unavailable';
  if(!snapshot)return 'missing';
  if(snapshot.id!==list.id||snapshot.name!==list.name||!Array.isArray(snapshot.songs)||snapshot.songs.length!==rows.length)return 'changed';
  if(rows.some((s,i)=>{const t=snapshot.songs[i];return !t||s.id!==t.id||compareFields.some(k=>(s[k]??'')!==(t[k]??''))||Object.keys({...s.scroll_speeds,...t.scroll_speeds}).some(k=>s.scroll_speeds?.[k]!==t.scroll_speeds?.[k]);}))return 'changed';
  if(rows.some((s,i)=>hasPdf(s)&&(!snapshot.songs[i].offline_score||s.score_file!==snapshot.songs[i].score_file||s.score_pages!==snapshot.songs[i].score_pages||!/^stagehand-offline-scores-[a-f0-9-]{36}$/.test(snapshot.scoreCache||''))))return 'pdf-not-saved';
  if(rows.some((s,i)=>!hasPdf(s)&&snapshot.songs[i].offline_score))return 'changed';
  if(rows.some((s,i)=>!hasText(snapshot.songs[i])&&!snapshot.songs[i].offline_score))return 'missing-material';
  return 'matches';
}
export const offlineLabels={unavailable:'Repair set first',missing:'No saved copy on this device',changed:'Saved copy differs — prepare again','pdf-not-saved':'PDF pages not saved — review','missing-material':'Saved copy lacks display material',matches:'Saved content matches — test offline'};
export function buildPreparation({gig,songs=[],setlists=[],rehearsals=[],snapshots=[],today}){
  const bySong=new Map(songs.map(s=>[s.id,s])),bySet=new Map(setlists.map(s=>[s.id,s])),bySnapshot=new Map(snapshots.map(s=>[s.id,s]));
  const history=readinessHistory(rehearsals,gig.band_id||'');
  const ordered=new Map();let missingSlots=0,missingRefs=0,total=0,unknown=0;
  const sets=(gig.sets||[]).map((slot,i)=>{
    const list=bySet.get(slot.setlist_id);const ids=list?.song_ids||[],rows=ids.map(id=>bySong.get(id)||null);
    const missing=rows.filter(s=>!s).length;
    if(!list)missingSlots++;missingRefs+=missing;
    const estimate=estimateSet(rows,gig.gap_seconds??15,slot.start_time||'');total+=estimate.total;unknown+=estimate.unknown;
    for(const song of rows){if(!song)continue;const prior=ordered.get(song.id);if(prior){prior.plays++;continue;}const p=gig.band_id?profileFor(song,gig.band_id):null;const practice=history.get(song.id);const readiness=p?.readiness&&p.readiness!=='auto'?p.readiness:practice?.result||'unrated';const flags=[];
      if(!hasText(song)&&!hasPdf(song))flags.push('No display material');
      if(!song.key?.trim())flags.push('Key not recorded');
      if(p?.preferred_key&& !sameBand(p.preferred_key,song.key))flags.push('Band key differs — verify arrangement');
      if(p?.status==='inactive')flags.push('Inactive repertoire song');
      if(p?.status==='learning')flags.push('Learning');
      ordered.set(song.id,{song,readiness,practice,flags,plays:1});
    }
    return {slot,index:i,list,rows,missing,estimate,offline:offlineStatus(list,rows,bySnapshot.get(slot.setlist_id))};
  });
  const priority={'needs-work':0,unrated:1,developing:2,'gig-ready':3};
  const unique=[...ordered.values()].sort((a,b)=>Number(!a.flags.includes('No display material'))-Number(!b.flags.includes('No display material'))||(priority[a.readiness]??1)-(priority[b.readiness]??1)||b.flags.length-a.flags.length||a.song.name.localeCompare(b.song.name));
  const sessions=rehearsals.filter(r=>r.gig_id===gig.id&&r.band_id===(gig.band_id||'')&&r.status==='planned'&&r.date>=today&&r.date<=gig.date).sort((a,b)=>a.date.localeCompare(b.date));
  const warnings=[];if(!gig.band_id)warnings.push('Band not assigned');if(!gig.venue_id)warnings.push('Venue not assigned');if(!gig.load_in)warnings.push('Load-in time not recorded');if(!gig.doors)warnings.push('Doors time not recorded');if(!sets.length)warnings.push('No setlists assigned');if(missingSlots)warnings.push(`${missingSlots} missing setlist reference(s)`);if(missingRefs)warnings.push(`${missingRefs} missing song reference(s)`);if(sets.some(s=>s.list&&!s.rows.length))warnings.push('One or more sets are empty');if(sets.some(s=>!s.slot.start_time))warnings.push('One or more set start times are missing');
  return {sets,unique,sessions,warnings,total,unknown,missingSlots,missingRefs,ready:unique.filter(r=>r.readiness==='gig-ready').length,missingMaterials:unique.filter(r=>r.flags.includes('No display material')).length};
}
export const checklistItems=[['gear','Pack monitor / tablet, pedal, cables and power'],['power','Verify display, charger and screen visibility'],['pedal','Test pedal navigation and scroll controls'],['offline','Open every prepared set with Wi-Fi disabled'],['backup','Pack printed or emergency lyric sheets'],['venue','Confirm venue, load-in, soundcheck and set times']];
export const checklistKey=id=>'stagehand.gig-prep.v1.'+id;
export function readChecklist(id,storage){try{const v=JSON.parse((storage??globalThis.localStorage).getItem(checklistKey(id))||'{}');return Object.fromEntries(checklistItems.map(([k])=>[k,v?.[k]===true]));}catch{return {};}}
export function writeChecklist(id,value,storage){try{(storage??globalThis.localStorage).setItem(checklistKey(id),JSON.stringify(Object.fromEntries(checklistItems.map(([k])=>[k,value[k]===true]))));return true;}catch{return false;}}
