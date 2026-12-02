import test from 'node:test';
import assert from 'node:assert/strict';
import {readinessHistory,gigSongs,priorityQueue} from '../src/rehearsals.mjs';
const row=(result,minutes)=>({song_id:'a',result,minutes});
const session=(id,band_id,date,outcomes,status='completed')=>({id,band_id,date,status,completed_at:date,outcomes});
test('history is band-specific, chronological and ignores skipped/planned rows',()=>{
 const h=readinessHistory([session('2','b','2026-02-02',[row('gig-ready',5)]),session('1','b','2026-01-01',[row('needs-work',10)]),session('3','b','2026-03-03',[row('skipped',0)]),session('4','other','2026-04-04',[row('needs-work',99)]),session('5','b','2026-05-05',[row('needs-work',99)],'planned')],'b');
 assert.equal(h.get('a').result,'gig-ready');assert.equal(h.get('a').minutes,15);assert.equal(h.get('a').count,2);
});
test('gig import deduplicates and reports missing references',()=>{
 assert.deepEqual(gigSongs({sets:[{setlist_id:'s'},{setlist_id:'lost'},{setlist_id:'s'}]},[{id:'s',song_ids:['a','a','gone']}],[{id:'a'}]),{ids:['a'],missing:['gone','lost']});
});
test('priority queue favors weak songs then unassessed and ready songs',()=>{
 const songs=['c','b','a','d'].map(id=>({id,name:id}));
 const h=new Map([['a',{result:'needs-work'}],['c',{result:'gig-ready'}],['d',{result:'developing'}]]);
 assert.deepEqual(priorityQueue(songs,h).map(s=>s.id),['a','b','d','c']);
 assert.equal(songs[0].id,'c');
});
