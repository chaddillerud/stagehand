import test from 'node:test';
import assert from 'node:assert/strict';
import {filterSongs,labels,duplicateGroups,seconds,summarize,move} from '../src/repertoire.mjs';
const songs=[{id:'a',name:'Test Song',artist:'Band',bands:['A'],tags:['original'],lyrics:'hidden phrase',key:'G',tempo:'100',duration:'3:20',readiness:'gig-ready'},{id:'b',name:'test song',artist:'band',key:'D',tempo:'120',duration:'bad'}];
test('filter across lyrics, labels, band and readiness',()=>{assert.deepEqual(filterSongs(songs,'hidden phrase','A','gig-ready'),[songs[0]]);assert.equal(filterSongs(songs,'original','B','').length,0);});
test('label normalization and duplicates',()=>{assert.deepEqual(labels(' A, B, A, '),['A','B']);assert.equal(duplicateGroups(songs).length,1);});
test('set analysis and invalid durations',()=>{assert.equal(seconds('2:99'),null);assert.deepEqual(summarize(songs),{total:200,unknown:1,keys:{G:1,D:1},keyChanges:1,averageBpm:110});});
test('move does not mutate or drop duplicate songs',()=>{const a=['a','b','a'];assert.deepEqual(move(a,0,1),['b','a','a']);assert.deepEqual(a,['a','b','a']);assert.equal(move(a,0,-1),a);});
