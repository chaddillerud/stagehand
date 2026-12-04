import test from 'node:test';
import assert from 'node:assert/strict';
import {readSnapshot,listSnapshots,PREFIX} from '../src/offlineStore.mjs';
const good={version:1,id:'a',savedAt:'2026-12-03T00:00:00Z',songs:[{id:'song'},{id:'song'}]};
function store(records){const m=new Map(Object.entries(records).map(([k,v])=>[PREFIX+k,JSON.stringify(v)]));return {length:m.size,key:i=>[...m.keys()][i],getItem:k=>m.get(k)};}
test('valid snapshots retain duplicate song occurrences',()=>assert.deepEqual(readSnapshot('a',store({a:good})),good));
test('malformed timestamps do not poison the snapshot list',()=>{for(const savedAt of [null,42,{},'bad'])assert.deepEqual(listSnapshots(store({a:good,b:{...good,id:'b',savedAt}})),[good]);});
test('malformed song entries are rejected without modifying storage',()=>{for(const song of [null,[],{},'song',{id:42},{id:''}]){const s=store({a:{...good,songs:[song]}});const before=s.getItem(PREFIX+'a');assert.equal(readSnapshot('a',s),null);assert.equal(s.getItem(PREFIX+'a'),before);}});
