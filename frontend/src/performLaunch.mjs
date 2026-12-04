// Perform launcher: what to open next on this device. Pure, so it is testable and works with
// whatever is available: saved device copies always, live show data only when online.
import {upcomingGigs} from './gigPreparation.mjs';

export function nextShow({gigs=[],setlists=[],snapshots=[],today,bandId=''}){
  const gig=upcomingGigs(gigs,today,bandId)[0];
  if(!gig)return null;
  const bySet=new Map(setlists.map(s=>[s.id,s])),bySnap=new Map(snapshots.map(s=>[s.id,s]));
  return {gig,sets:(gig.sets||[]).map((slot,i)=>{
    const list=bySet.get(slot.setlist_id)||null,snapshot=bySnap.get(slot.setlist_id)||null;
    return {label:slot.label||`Set ${i+1}`,start:slot.start_time||'',setlistId:slot.setlist_id,list,snapshot,
      // Live performance needs the setlist and songs; the saved copy can be opened without a network.
      online:!!list&&(list.song_ids||[]).length>0,saved:!!snapshot};
  })};
}
// Saved copies, the next show's sets first in running order, then the rest newest first.
export function orderSavedCopies(snapshots,show){
  const order=new Map((show?.sets||[]).map((s,i)=>[s.setlistId,i]));
  return [...snapshots].sort((a,b)=>(order.has(a.id)?order.get(a.id):Infinity)-(order.has(b.id)?order.get(b.id):Infinity)||String(b.savedAt||'').localeCompare(String(a.savedAt||'')));
}
