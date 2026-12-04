import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPreparation,offlineStatus,bandMismatch,checklistBasis,checklistState,writeChecklist,readChecklist,checklistKey,fingerprint} from '../src/gigPreparation.mjs';
import {saveSnapshot,readSnapshot} from '../src/offlineStore.mjs';
import {replaceArrangement} from '../src/arrangements.mjs';

const mem=()=>{const m=new Map();return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),get length(){return m.size;},key:i=>[...m.keys()][i]};};
// Base song plus two band-specific arrangements of it (separate records linked by arrangement_of).
const base={id:'base',name:'Song',key:'G',lyrics:'base words',chord_chart:'[G]base'};
const du={id:'du-arr',name:'Song (DU)',arrangement_of:'base',key:'A',lyrics:'base words',chord_chart:'[A]du',bands:['Drunk Uncles']};
const fc={id:'fc-arr',name:'Song (FC)',arrangement_of:'base',key:'E',lyrics:'fc words',chord_chart:'[E]fc',bands:['Famous Canadians']};
const other={id:'o',name:'Other',key:'D',lyrics:'other'};
const songs=[base,du,fc,other];
const duList={id:'dl',name:'DU Set',band:'Drunk Uncles',song_ids:['du-arr','o','du-arr']};
const fcList={id:'fl',name:'FC Set',band:'Famous Canadians',song_ids:['fc-arr','o']};
const duGig={id:'g1',band_id:'du',band_name:'Drunk Uncles',status:'scheduled',date:'2027-01-01',title:'NYD',venue_id:'v',venue_name:'Bar',load_in:'18:00',doors:'19:00',sets:[{setlist_id:'dl',label:'Set 1',start_time:'20:00'}]};
const fcGig={...duGig,id:'g2',band_id:'fc',band_name:'Famous Canadians',sets:[{setlist_id:'fl',start_time:'21:00'}]};
const rowsFor=list=>list.song_ids.map(id=>songs.find(s=>s.id===id));
// Mirrors what Prepare offline saves: the /performance records for the saved order.
const prepared=(list,gigIds=[])=>{const t=mem();return saveSnapshot({...list,band_ids:gigIds},rowsFor(list),t);};
const prep=(gig,setlists,snapshots,s=songs)=>buildPreparation({gig,songs:s,setlists,snapshots,today:'2026-12-04'});

test('base song without a band arrangement matches its prepared copy',()=>{
  const l={id:'b',name:'B',band:'',song_ids:['base']};
  assert.equal(offlineStatus(l,[base],prepared(l)),'matches');
});
test('explicit band arrangement: preparation compares the same record the musician sees',()=>{
  const r=prep(duGig,[duList],[prepared(duList,['du'])]);
  assert.equal(r.sets[0].offline,'matches');
  assert.deepEqual(r.sets[0].rows.map(s=>s.id),['du-arr','o','du-arr']);
  assert.equal(r.unique.find(x=>x.song.id==='du-arr').plays,2);
});
test('two bands, different arrangements of the same song, each ready independently',()=>{
  const snaps=[prepared(duList,['du']),prepared(fcList,['fc'])];
  assert.equal(prep(duGig,[duList,fcList],snaps).sets[0].offline,'matches');
  assert.equal(prep(fcGig,[duList,fcList],snaps).sets[0].offline,'matches');
  // Editing one band's arrangement affects only that band's readiness.
  const edited=songs.map(s=>s.id==='fc-arr'?{...s,chord_chart:'[E]fc revised'}:s);
  assert.equal(prep(duGig,[duList,fcList],snaps,edited).sets[0].offline,'matches');
  assert.equal(prep(fcGig,[duList,fcList],snaps,edited).sets[0].offline,'changed');
});
test('band key, lyrics, chart and display preference changes are detected',()=>{
  const snap=prepared(duList,['du']);
  for(const change of [{key:'B'},{lyrics:'new words'},{chord_chart:'[A]new'},{performance_display:'chart'},{scroll_speeds:{large:1.5}},{auto_scroll:false}]){
    const s=songs.map(x=>x.id==='du-arr'?{...x,...change}:x);
    assert.equal(prep(duGig,[duList],[snap],s).sets[0].offline,'changed',JSON.stringify(change));
  }
});
test('swapping to another arrangement or reordering is detected',()=>{
  const snap=prepared(duList,['du']);
  const swapped={...duList,song_ids:replaceArrangement(duList.song_ids,2,'base',songs)};
  assert.deepEqual(swapped.song_ids,['du-arr','o','base']);
  assert.equal(prep(duGig,[swapped],[snap]).sets[0].offline,'changed');
  assert.equal(prep(duGig,[{...duList,song_ids:['o','du-arr','du-arr']}],[snap]).sets[0].offline,'changed');
});
test('missing song references are unavailable, never "matches"',()=>{
  const l={...duList,song_ids:['du-arr','gone']};
  assert.equal(prep(duGig,[l],[prepared(duList,['du'])]).sets[0].offline,'unavailable');
});
test('band metadata: case, spacing and ID order are harmless',()=>{
  const snap={...prepared(duList,['x','du']),band:'  drunk UNCLES '};
  assert.equal(bandMismatch(duList,snap,duGig),false);
  assert.equal(offlineStatus(duList,rowsFor(duList),snap,duGig),'matches');
});
test('setlist moved to another band asks to prepare again without deleting the copy',()=>{
  const t=mem();const snap=saveSnapshot({...duList,band_ids:['du']},rowsFor(duList),t);
  const moved={...duList,band:'Famous Canadians'};
  assert.equal(offlineStatus(moved,rowsFor(moved),snap,{...fcGig,sets:duGig.sets}),'band-changed');
  assert.ok(readSnapshot('dl',t),'copy remains on the device');
});
test('same set used by another band\'s gig is flagged until prepared for it',()=>{
  const snap=prepared(duList,['du']);const fcUsingDu={...fcGig,sets:duGig.sets};
  assert.equal(offlineStatus(duList,rowsFor(duList),snap,fcUsingDu),'band-changed');
  assert.equal(offlineStatus(duList,rowsFor(duList),prepared(duList,['du','fc']),fcUsingDu),'matches');
});
test('ambiguous/unassigned band: no gig band means no band comparison',()=>{
  const l={...duList,band:''};
  assert.equal(offlineStatus(l,rowsFor(l),prepared(l),{...duGig,band_id:''}),'matches');
});
test('legacy snapshots without band fields or savedAt remain usable',()=>{
  const t=mem();const legacy={version:1,id:'dl',name:'DU Set',songs:rowsFor(duList).map(s=>({...s}))};t.setItem('stagehand.offline.v1.dl',JSON.stringify(legacy));
  const r=readSnapshot('dl',t);assert.ok(r);
  assert.equal(offlineStatus(duList,rowsFor(duList),r,duGig),'matches');
});
test('PDF-only arrangement without saved pages is not called ready',()=>{
  const pdf={id:'p',name:'PDF',score_file:'score-'+'c'.repeat(64)+'.pdf',score_pages:2};const l={id:'pl',name:'P',band:'',song_ids:['p']};
  assert.equal(offlineStatus(l,[pdf],saveSnapshot(l,[pdf],mem())),'pdf-not-saved');
  assert.equal(offlineStatus(l,[pdf],saveSnapshot(l,[pdf],mem(),'stagehand-offline-scores-'+'d'.repeat(36))),'matches');
});

// ---- Checklist invalidation ----
const all={gear:true,power:true,pedal:true,offline:true,backup:true,venue:true};
const ctx=(o={})=>({gig:duGig,songs,setlists:[duList],snapshots:[prepared(duList,['du'])],...o});
test('fingerprints are deterministic and sensitive',()=>{
  assert.equal(fingerprint({a:[1,'x']}),fingerprint({a:[1,'x']}));
  assert.notEqual(fingerprint({a:[1,'x']}),fingerprint({a:[1,'y']}));
  assert.match(fingerprint('x'),/^[0-9a-f]{16}$/);
  const c=ctx();assert.deepEqual(checklistBasis(c),checklistBasis(c));
});
test('confirmations persist while nothing relevant changes',()=>{
  const st=mem(),c=ctx(),basis=checklistBasis(c);writeChecklist('g1',all,st,basis);
  assert.deepEqual(checklistState('g1',checklistBasis(c),st),{checks:all,stale:[]});
  // Unrelated metadata (title, notes, another set's content) does not clear anything.
  const unrelated=checklistBasis({...c,gig:{...duGig,title:'Renamed',notes:'x'},setlists:[duList,{...fcList,song_ids:['o']}]});
  assert.deepEqual(checklistState('g1',unrelated,st).stale,[]);
});
test('set content or arrangement change clears offline and backup only',()=>{
  const st=mem(),c=ctx();writeChecklist('g1',all,st,checklistBasis(c));
  const s=songs.map(x=>x.id==='du-arr'?{...x,lyrics:'rewritten'}:x);
  const r=checklistState('g1',checklistBasis({...c,songs:s}),st);
  assert.deepEqual(r.stale.sort(),['backup','offline']);
  assert.equal(r.checks.gear&&r.checks.power&&r.checks.pedal&&r.checks.venue,true);
});
test('display-only change clears offline but not printed backup',()=>{
  const st=mem(),c=ctx();writeChecklist('g1',all,st,checklistBasis(c));
  const s=songs.map(x=>x.id==='du-arr'?{...x,scroll_speeds:{large:2}}:x);
  assert.deepEqual(checklistState('g1',checklistBasis({...c,songs:s}),st).stale,['offline']);
});
test('replaced or removed offline copy clears offline verification only',()=>{
  const st=mem(),c=ctx();writeChecklist('g1',all,st,checklistBasis(c));
  const replaced={...c.snapshots[0],savedAt:'2030-01-01T00:00:00.000Z'};
  assert.deepEqual(checklistState('g1',checklistBasis({...c,snapshots:[replaced]}),st).stale,['offline']);
  assert.deepEqual(checklistState('g1',checklistBasis({...c,snapshots:[]}),st).stale,['offline']);
});
test('venue, load-in and set-time changes clear venue confirmation only',()=>{
  const st=mem(),c=ctx();writeChecklist('g1',all,st,checklistBasis(c));
  for(const g of [{...duGig,load_in:'17:30'},{...duGig,venue_id:'v2'},{...duGig,doors:'19:30'},{...duGig,sets:[{...duGig.sets[0],start_time:'20:30'}]}])
    assert.deepEqual(checklistState('g1',checklistBasis({...c,gig:g}),st).stale,['venue']);
});
test('unreadable offline storage cannot satisfy offline confirmation',()=>{
  const st=mem(),c=ctx();writeChecklist('g1',all,st,checklistBasis(c));
  const b=checklistBasis({...c,snapshotsReadable:false});assert.equal(b.offline,null);
  assert.deepEqual(checklistState('g1',b,st).stale,['offline']);
  writeChecklist('g1',all,st,b);assert.equal(JSON.parse(st.getItem(checklistKey('g1'))).basis.offline,undefined);
});
test('legacy v2.0.6 checklist: physical checks carry over, dependent checks need reconfirming',()=>{
  const st=mem();st.setItem(checklistKey('g1'),JSON.stringify(all));
  const r=checklistState('g1',checklistBasis(ctx()),st);
  assert.deepEqual(r.stale.sort(),['backup','offline','venue']);
  assert.equal(r.checks.gear&&r.checks.power&&r.checks.pedal,true);
  assert.equal(readChecklist('g1',st).offline,true,'legacy reader unchanged');
});
test('corrupt or denied storage is safe',()=>{
  assert.deepEqual(checklistState('g1',{},{getItem:()=>'{bad'}),{checks:{},stale:[]});
  assert.deepEqual(checklistState('g1',{},{getItem:()=>'[1,2]'}).checks.gear,false);
  assert.equal(writeChecklist('g1',all,{setItem:()=>{throw Error('denied');}},{}),false);
});

// ---- Show preparation workspace ----
import {readinessSummary} from '../src/gigPreparation.mjs';
test('flags a set holding another band\'s arrangement when this band has its own',()=>{
  const wrong={...duList,song_ids:['fc-arr','o']};
  const r=prep(duGig,[wrong],[]);
  assert(r.unique.find(x=>x.song.id==='fc-arr').flags.includes('Another arrangement is assigned to this band'));
  // The band's own arrangement, a song with no alternatives, and unassigned gigs are not flagged.
  assert(!prep(duGig,[duList],[]).unique.some(x=>x.flags.includes('Another arrangement is assigned to this band')));
  assert(!prep({...duGig,band_id:'',band_name:''},[wrong],[]).unique.some(x=>x.flags.includes('Another arrangement is assigned to this band')));
  // An inactive own arrangement does not count as an alternative.
  const inactive=songs.map(s=>s.id==='du-arr'?{...s,band_repertoire:{du:{status:'inactive'}}}:s);
  assert(!prep(duGig,[wrong],[],inactive).unique.find(x=>x.song.id==='fc-arr').flags.includes('Another arrangement is assigned to this band'));
});
test('summary separates prepared content from a verified device',()=>{
  const ready=songs.map(s=>({...s,readiness:'gig-ready',band_repertoire:{du:{readiness:'gig-ready'}}}));
  const r=prep(duGig,[duList],[prepared(duList,['du'])],ready);
  const by=(rows)=>Object.fromEntries(rows.map(x=>[x.key,x.state]));
  assert.deepEqual(by(readinessSummary(r,{})),{plan:'ok',material:'ok',rehearsal:'ok',offline:'ok',device:'todo',backup:'todo'});
  assert.deepEqual(by(readinessSummary(r,{offline:true,backup:true})),{plan:'ok',material:'ok',rehearsal:'ok',offline:'ok',device:'ok',backup:'ok'});
  // A manual tick cannot mark the device verified while content is stale.
  const stale=prep(duGig,[duList],[],ready);
  const s=readinessSummary(stale,{offline:true});
  assert.equal(s.find(x=>x.key==='offline').state,'todo');assert.equal(s.find(x=>x.key==='device').state,'todo');
  assert.match(s.find(x=>x.key==='device').detail,/Prepare current offline copies/);
});
test('summary reports wrong arrangements, missing material and plan gaps',()=>{
  const bare={id:'n',name:'Nothing'};
  const r=prep({...duGig,venue_id:''},[{...duList,song_ids:['fc-arr','n']}],[],[...songs,bare]);
  const s=Object.fromEntries(readinessSummary(r,{}).map(x=>[x.key,x]));
  assert.equal(s.plan.state,'warn');assert.match(s.plan.detail,/Venue not assigned/);
  assert.equal(s.material.state,'warn');assert.match(s.material.detail,/1 without display material/);assert.match(s.material.detail,/another band's arrangement/);
});
