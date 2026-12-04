import test from 'node:test';
import assert from 'node:assert/strict';
import {nextShow,orderSavedCopies} from '../src/performLaunch.mjs';
const today='2026-12-04';
const gigs=[{id:'past',status:'scheduled',date:'2026-11-01',band_id:'du',sets:[]},
  {id:'nye',title:'NYD',status:'scheduled',date:'2027-01-01',band_id:'du',sets:[{setlist_id:'s1',label:'Early',start_time:'20:00'},{setlist_id:'s2'},{setlist_id:'gone'}]},
  {id:'fc',title:'FC',status:'scheduled',date:'2026-12-20',band_id:'fc',sets:[{setlist_id:'s3'}]}];
const setlists=[{id:'s1',name:'One',song_ids:['a']},{id:'s2',name:'Two',song_ids:[]},{id:'s3',name:'Three',song_ids:['b']}];
const snaps=[{id:'s1',savedAt:'2026-12-01T00:00:00Z'},{id:'old',savedAt:'2026-12-03T00:00:00Z'},{id:'s3',savedAt:'2026-12-02T00:00:00Z'}];
test('next show for the focused band, with per-set online and saved availability',()=>{
  const n=nextShow({gigs,setlists,snapshots:snaps,today,bandId:'du'});
  assert.equal(n.gig.id,'nye');
  assert.deepEqual(n.sets.map(s=>[s.label,s.start,s.online,s.saved]),[['Early','20:00',true,true],['Set 2','',false,false],['Set 3','',false,false]]);
  assert.equal(nextShow({gigs,setlists,snapshots:snaps,today}).gig.id,'fc','all bands: earliest show');
  assert.equal(nextShow({gigs:[],today}),null);
});
test('saved copies list the next show first, in running order, then newest',()=>{
  const n=nextShow({gigs,setlists,snapshots:snaps,today,bandId:'fc'});
  assert.deepEqual(orderSavedCopies(snaps,n).map(s=>s.id),['s3','old','s1']);
  assert.deepEqual(orderSavedCopies(snaps,null).map(s=>s.id),['old','s3','s1']);
});
