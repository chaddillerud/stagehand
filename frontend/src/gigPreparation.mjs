import {estimateSet} from './gigs.mjs';
import {profileFor,sameBand,snapshotMatches} from './bandScope.mjs';
import {readinessHistory} from './rehearsals.mjs';
import {arrangementChoices} from './arrangements.mjs';

export const upcomingGigs=(gigs,today,bandId='')=>gigs.filter(g=>g.status==='scheduled'&&/^\d{4}-\d{2}-\d{2}$/.test(g.date||'')&&g.date>=today&&(!bandId||g.band_id===bandId)).sort((a,b)=>a.date.localeCompare(b.date)||String(a.title).localeCompare(String(b.title))||String(a.id).localeCompare(String(b.id)));
export const hasText=s=>['lyrics','chord_chart','tab_text'].some(k=>typeof s?.[k]==='string'&&s[k].trim());
export const hasPdf=s=>typeof s?.score_file==='string'&&/^score-[a-f0-9]{64}\.pdf$/.test(s.score_file)&&Number.isInteger(s.score_pages)&&s.score_pages>=1&&s.score_pages<=6;
const compareFields=['name','artist','key','tempo','duration','notes','lyrics','chord_chart','chart_key','tab_text','performance_display','auto_scroll','scroll_speed'];
// Setlists store the concrete arrangement song ID (see arrangements.mjs), and both preparation and
// the offline/performance views read that same record, so rows here are the effective material.
// Snapshot band labels drive band-focused offline lists; a different band is a material mismatch.
// Legacy snapshots without band metadata are not penalized. Case, spacing and ID order are ignored.
export function bandMismatch(list,snapshot,gig){
  if(Object.hasOwn(snapshot,'band')&&String(snapshot.band||'').trim().toLowerCase()!==String(list.band||'').trim().toLowerCase())return true;
  // Same rule the band-focused offline list uses, so "matches" here means it is visible there.
  const legacy=!Object.hasOwn(snapshot,'band')&&!Object.hasOwn(snapshot,'band_ids');
  return !!gig?.band_id&&!legacy&&!snapshotMatches(snapshot,gig.band_id,gig.band_name);
}
// Compare saved content and order, not wall-clock times. PDF availability is a separate check.
export function offlineStatus(list,rows,snapshot,gig){
  if(!list||!rows.length||rows.some(s=>!s))return 'unavailable';
  if(!snapshot)return 'missing';
  if(snapshot.id!==list.id||snapshot.name!==list.name||!Array.isArray(snapshot.songs)||snapshot.songs.length!==rows.length)return 'changed';
  if(rows.some((s,i)=>{const t=snapshot.songs[i];return !t||s.id!==t.id||compareFields.some(k=>(s[k]??'')!==(t[k]??''))||Object.keys({...s.scroll_speeds,...t.scroll_speeds}).some(k=>s.scroll_speeds?.[k]!==t.scroll_speeds?.[k]);}))return 'changed';
  if(bandMismatch(list,snapshot,gig))return 'band-changed';
  if(rows.some((s,i)=>hasPdf(s)&&(!snapshot.songs[i].offline_score||s.score_file!==snapshot.songs[i].score_file||s.score_pages!==snapshot.songs[i].score_pages||!/^stagehand-offline-scores-[a-f0-9-]{36}$/.test(snapshot.scoreCache||''))))return 'pdf-not-saved';
  if(rows.some((s,i)=>!hasPdf(s)&&snapshot.songs[i].offline_score))return 'changed';
  if(rows.some((s,i)=>!hasText(snapshot.songs[i])&&!snapshot.songs[i].offline_score))return 'missing-material';
  return 'matches';
}
export const offlineLabels={unavailable:'Repair set first',missing:'No saved copy on this device',changed:'Saved copy differs — prepare again','band-changed':'Saved copy is filed under a different band — prepare again','pdf-not-saved':'PDF pages not saved — review','missing-material':'Saved copy lacks display material',matches:'Saved content matches — test offline'};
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
      // Uses the shared arrangement resolver: a set holding another band's version while this band has its own.
      if(gig.band_id){const band={id:gig.band_id,name:gig.band_name||''};const choices=arrangementChoices(song,songs,band);const self=choices.find(c=>c.song.id===song.id);
        if(self&&!self.assigned&&choices.some(c=>c.song.id!==song.id&&c.assigned&&!c.inactive))flags.push('Another arrangement is assigned to this band');}
      ordered.set(song.id,{song,readiness,practice,flags,plays:1});
    }
    return {slot,index:i,list,rows,missing,estimate,offline:offlineStatus(list,rows,bySnapshot.get(slot.setlist_id),gig)};
  });
  const priority={'needs-work':0,unrated:1,developing:2,'gig-ready':3};
  const unique=[...ordered.values()].sort((a,b)=>Number(!a.flags.includes('No display material'))-Number(!b.flags.includes('No display material'))||(priority[a.readiness]??1)-(priority[b.readiness]??1)||b.flags.length-a.flags.length||a.song.name.localeCompare(b.song.name));
  const sessions=rehearsals.filter(r=>r.gig_id===gig.id&&r.band_id===(gig.band_id||'')&&r.status==='planned'&&r.date>=today&&r.date<=gig.date).sort((a,b)=>a.date.localeCompare(b.date));
  const warnings=[];if(!gig.band_id)warnings.push('Band not assigned');if(!gig.venue_id)warnings.push('Venue not assigned');if(!gig.load_in)warnings.push('Load-in time not recorded');if(!gig.doors)warnings.push('Doors time not recorded');if(!sets.length)warnings.push('No setlists assigned');if(missingSlots)warnings.push(`${missingSlots} missing setlist reference(s)`);if(missingRefs)warnings.push(`${missingRefs} missing song reference(s)`);if(sets.some(s=>s.list&&!s.rows.length))warnings.push('One or more sets are empty');if(sets.some(s=>!s.slot.start_time))warnings.push('One or more set start times are missing');
  return {sets,unique,sessions,warnings,total,unknown,missingSlots,missingRefs,ready:unique.filter(r=>r.readiness==='gig-ready').length,missingMaterials:unique.filter(r=>r.flags.includes('No display material')).length};
}
// One-line answers for the top of show preparation. "Content prepared" (data) is kept separate
// from "device verified" (a person tested the actual performance device), which data cannot prove.
export function readinessSummary(report,checks={}){
  const flagged=flag=>report.unique.filter(r=>r.flags.includes(flag)).length;
  const sets=report.sets.filter(s=>s.list),current=sets.filter(s=>s.offline==='matches').length;
  const wrongArrangement=flagged('Another arrangement is assigned to this band'),keyReview=flagged('Band key differs — verify arrangement');
  const plan=report.warnings.length?{state:'warn',detail:report.warnings.join(' · ')}:{state:'ok',detail:'Band, venue, times and sets recorded'};
  const material=report.missingMaterials||wrongArrangement||keyReview
    ?{state:'warn',detail:[report.missingMaterials&&`${report.missingMaterials} without display material`,wrongArrangement&&`${wrongArrangement} using another band's arrangement`,keyReview&&`${keyReview} key to verify`].filter(Boolean).join(' · ')}
    :{state:report.unique.length?'ok':'todo',detail:report.unique.length?'Every song has display material and the band\'s arrangement':'No songs yet'};
  const rehearsal=report.unique.length&&report.ready===report.unique.length?{state:'ok',detail:'All songs rated gig-ready'}:{state:'todo',detail:`${report.ready} of ${report.unique.length} rated gig-ready`};
  const offline=sets.length&&current===sets.length?{state:'ok',detail:`All ${sets.length} set(s) saved and current on this device`}:{state:'todo',detail:`${current} of ${sets.length} set(s) saved and current on this device`};
  const device=checks.offline&&offline.state==='ok'?{state:'ok',detail:'Tested with Wi-Fi off (manual confirmation)'}:{state:'todo',detail:offline.state==='ok'?'Open every set with Wi-Fi off on the performance device, then tick the checklist':'Prepare current offline copies first'};
  const backup=checks.backup?{state:'ok',detail:'Printed or emergency sheets packed'}:{state:'todo',detail:'Print the sets and pack them'};
  return [['plan','Show plan',plan],['material','Songs and arrangements',material],['rehearsal','Rehearsal',rehearsal],['offline','Offline content',offline],['device','Device verified',device],['backup','Backup material',backup]].map(([key,label,v])=>({key,label,...v}));
}
export const checklistItems=[['gear','Pack monitor / tablet, pedal, cables and power'],['power','Verify display, charger and screen visibility'],['pedal','Test pedal navigation and scroll controls'],['offline','Open every prepared set with Wi-Fi disabled'],['backup','Pack printed or emergency lyric sheets'],['venue','Confirm venue, load-in, soundcheck and set times']];
export const checklistKey=id=>'stagehand.gig-prep.v1.'+id;
// Deterministic 64-bit FNV-1a fingerprint (two 32-bit lanes). Used only to detect change, not for security.
export function fingerprint(value){
  const text=JSON.stringify(value);let a=0x811c9dc5,b=0x01000193^0x5bd1e995;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193)>>>0;b=Math.imul(b^c,0x5bd1e995)>>>0;}
  return a.toString(16).padStart(8,'0')+b.toString(16).padStart(8,'0');
}
const printFields=['name','artist','key','tempo','duration','notes','lyrics','chord_chart','chart_key','tab_text','score_file','score_pages'];
const pick=(s,fields)=>s?fields.map(k=>s[k]??''):null;
// Which confirmation depends on what. Gear, power and pedal are physical checks with no data inputs.
export const checklistDependencies={offline:'Sets, songs or this device\'s saved offline copies changed since this was confirmed.',backup:'Set order or song text changed since printed material was confirmed.',venue:'Venue, date, load-in, doors or set times changed since this was confirmed.'};
export function checklistBasis({gig,songs=[],setlists=[],snapshots=[],snapshotsReadable=true}){
  if(!gig)return {};
  const bySong=new Map(songs.map(s=>[s.id,s])),bySet=new Map(setlists.map(s=>[s.id,s])),bySnapshot=new Map(snapshots.map(s=>[s.id,s]));
  const slots=(gig.sets||[]).map(slot=>{const list=bySet.get(slot.setlist_id);return {slot,list,ids:list?.song_ids||[]};});
  // Backup sheets: assigned sets, their order and the printable content of the effective arrangement records.
  const printed=slots.map(({slot,list,ids})=>[slot.setlist_id,list?.name??null,ids.map(id=>[id,pick(bySong.get(id),printFields)])]);
  // Offline: everything shown in performance plus the identity of each saved copy on this device.
  const offline=snapshotsReadable?slots.map(({slot,list,ids})=>{const snap=bySnapshot.get(slot.setlist_id);return [slot.setlist_id,list?.name??null,list?.band??null,ids.map(id=>{const s=bySong.get(id);return [id,pick(s,compareFields),s?.scroll_speeds??null,s?.score_file??null,s?.score_pages??null];}),snap?[snap.savedAt??null,snap.scoreCache??'',snap.songs?.length??0]:null];}):null;
  const venue=[gig.date??'',gig.venue_id??'',gig.venue_name??'',gig.load_in??'',gig.doors??'',(gig.sets||[]).map(s=>[s.setlist_id,s.label??'',s.start_time??''])];
  return {offline:offline?fingerprint(offline):null,backup:fingerprint(printed),venue:fingerprint(venue)};
}
// Returns {checks,stale}. A dependent confirmation is valid only if recorded against the current basis.
// Legacy (pre-v2.0.7) dependent confirmations have no basis and must be reconfirmed; physical checks carry over.
export function checklistState(id,basis={},storage){
  try{
    const v=JSON.parse((storage??globalThis.localStorage).getItem(checklistKey(id))||'{}');
    const saved=v&&typeof v==='object'&&!Array.isArray(v)?v:{},recorded=saved.basis&&typeof saved.basis==='object'?saved.basis:{};
    const checks={},stale=[];
    for(const [k] of checklistItems){
      let ok=saved[k]===true;
      if(ok&&Object.hasOwn(checklistDependencies,k)&&(!basis[k]||recorded[k]!==basis[k])){ok=false;stale.push(k);}
      checks[k]=ok;
    }
    return {checks,stale};
  }catch{return {checks:{},stale:[]};}
}
export function readChecklist(id,storage,basis){return basis?checklistState(id,basis,storage).checks:(()=>{try{const v=JSON.parse((storage??globalThis.localStorage).getItem(checklistKey(id))||'{}');return Object.fromEntries(checklistItems.map(([k])=>[k,v?.[k]===true]));}catch{return {};}})();}
export function writeChecklist(id,value,storage,basis={}){
  try{
    const checks=Object.fromEntries(checklistItems.map(([k])=>[k,value[k]===true]));
    const recorded=Object.fromEntries(Object.keys(checklistDependencies).filter(k=>checks[k]&&basis[k]).map(k=>[k,basis[k]]));
    (storage??globalThis.localStorage).setItem(checklistKey(id),JSON.stringify({...checks,basis:recorded}));return true;
  }catch{return false;}
}
