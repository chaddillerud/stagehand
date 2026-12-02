import assert from 'node:assert/strict';
import {test} from 'node:test';
import {saveSnapshot,readSnapshot,listSnapshots,deleteSnapshot,durationSeconds,PREFIX} from '../src/offlineStore.mjs';
function storage(){const m=new Map();return {get length(){return m.size},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
test('explicit snapshot preserves order and excludes audio and credentials',()=>{const s=storage();saveSnapshot({id:'a',name:'Gig'},[{id:'2',lyrics:'two',audio_file:'private.mp3',password:'secret'},{id:'1',lyrics:'one'}],s);const r=readSnapshot('a',s);assert.deepEqual(r.songs.map(x=>x.id),['2','1']);assert.equal(r.songs[0].audio_file,undefined);assert.equal(r.songs[0].password,undefined);assert.equal(listSnapshots(s).length,1);deleteSnapshot('a',s);assert.equal(readSnapshot('a',s),null)});
test('corrupt and empty snapshots are rejected',()=>{const s=storage();s.setItem(PREFIX+'x','bad');assert.equal(readSnapshot('x',s),null);assert.throws(()=>saveSnapshot({id:'x'},[],s));assert.equal(listSnapshots(s).length,0)});
test('duration parsing',()=>{assert.equal(durationSeconds('3:20'),200);assert.equal(durationSeconds('3:99'),0);assert.equal(durationSeconds('bad'),0)});
