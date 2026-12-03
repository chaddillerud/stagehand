// Shared draft model. Preserve ordered IDs, including duplicates and missing records.
export function setDraft(record={},defaultBand=''){
  return {name:record.name??'',band:record.band??defaultBand,venue:record.venue??'',gig_date:record.gig_date??'',show_notes:record.show_notes??'',song_ids:[...(record.song_ids||[])]};
}
export function draftChanged(a,b){return JSON.stringify(setDraft(a))!==JSON.stringify(setDraft(b));}
export function fromTemplate(record,defaultBand=''){
  return {...setDraft(record),name:record.name+' - copy',band:defaultBand||record.band||'',venue:'',gig_date:''};
}
export function reorder(ids,from,to){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=ids.length||to>=ids.length||from===to)return ids;
  const copy=[...ids];const [item]=copy.splice(from,1);copy.splice(to,0,item);return copy;
}
export function orderedRows(ids,songs){
  const byId=new Map(songs.map(s=>[s.id,s]));return ids.map(id=>byId.get(id)||{id,name:'Missing song',missing:true});
}
export function sameSavedVersion(a,b){return !!a&&!!b&&a.id===b.id&&a.updated_at===b.updated_at&&!draftChanged(a,b);}
export function validateDraft(d){
  if(!d.name.trim())return 'Enter a setlist name.';
  if(d.band.length>100||d.venue.length>200||d.gig_date.length>30||d.show_notes.length>4000)return 'A setlist detail exceeds its allowed length.';
  return '';
}
