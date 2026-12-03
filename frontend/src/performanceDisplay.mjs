export const DISPLAY_OPTIONS=[['lyrics','Lyrics'],['auto','Automatic'],['chart','Chords & lyrics'],['pdf','Original PDF'],['tab','Tablature']];
export function resolveDisplay(song,override='song',offline=false){
  const available={lyrics:!!song?.lyrics?.trim(),chart:!!song?.chord_chart?.trim(),tab:!!song?.tab_text?.trim(),pdf:(!offline||!!song?.offline_score)&&!!song?.score_file&&Number(song?.score_pages)>0};
  const wanted=override==='song'?(song?.performance_display||'lyrics'):override;
  // Explicit preferences fall back to another available representation rather than a blank screen.
  if(wanted!=='auto'&&available[wanted])return wanted;
  const order=wanted==='auto'?['pdf','chart','lyrics','tab']:['lyrics','chart','tab','pdf'];
  return order.find(x=>available[x])||'lyrics';
}
export const displayName=v=>DISPLAY_OPTIONS.find(([k])=>k===v)?.[1]||'Song preference';
