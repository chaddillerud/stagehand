import { seconds } from './repertoire.mjs';
import { expectedSeconds } from './scrollTiming.mjs';

export function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
export function monthCells(month) {
  const [year, m] = month.split('-').map(Number);
  const first = new Date(year,m-1,1), days = new Date(year,m,0).getDate();
  return [...Array(first.getDay()).fill(null), ...Array.from({length:days},(_,i)=>`${month}-${String(i+1).padStart(2,'0')}`)];
}
export function shiftMonth(month, delta) {
  const [y,m] = month.split('-').map(Number);
  return localDay(new Date(y,m-1+delta,1)).slice(0,7);
}
export function estimateSet(songs, gapSeconds=15, start='') {
  // The band's real length once a song has been played through twice (learned in the teleprompter), else the written one.
  const lengths = songs.map(s => expectedSeconds(s) || seconds(s?.duration));
  const unknown = lengths.filter(x=>x===null).length;
  const total = lengths.reduce((sum,x)=>sum+(x??0),0)+Math.max(0,songs.length-1)*gapSeconds;
  let finish = '';
  if (start && /^([01]\d|2[0-3]):[0-5]\d$/.test(start) && !unknown && songs.length) {
    const [h,m]=start.split(':').map(Number), end=h*60+m+Math.ceil(total/60);
    const clock=end%1440;
    finish=`${String(Math.floor(clock/60)).padStart(2,'0')}:${String(clock%60).padStart(2,'0')}${end>=1440?` (+${Math.floor(end/1440)}d)`:''}`;
  }
  return {total,unknown,finish};
}
export function performanceHistory(gigs, bandId='') {
  const map=new Map();
  for(const g of gigs){
    if(g.status!=='completed'||(bandId&&g.band_id!==bandId))continue;
    const gigSongs=new Set();
    for(const slot of g.performed_sets||[])for(const s of slot.songs||[]){
      const row=map.get(s.id)||{id:s.id,name:s.name,artist:s.artist,plays:0,gigs:0,last:''};
      row.plays++; if(!gigSongs.has(s.id)){row.gigs++;gigSongs.add(s.id);}
      if(g.date>=row.last){row.last=g.date;row.name=s.name;row.artist=s.artist;}
      map.set(s.id,row);
    }
  }
  return [...map.values()];
}
