// What the online teleprompter tells a musician when the network drops. Silent while online,
// so the stage display stays uncluttered.
export function connectionNotice(online,{savedCopy=false,current=false}={}){
  if(online)return null;
  if(savedCopy&&current)return {text:'Connection lost. Loaded lyrics and charts keep working; PDFs may not. Saved offline copy is current.',action:'Switch to saved copy'};
  if(savedCopy)return {text:'Connection lost. Loaded lyrics and charts keep working; PDFs may not. The saved copy may be older than this set.',action:'Switch to saved copy'};
  return {text:'Connection lost. Loaded lyrics and charts keep working; PDFs may not. No saved offline copy on this device.',action:null};
}
