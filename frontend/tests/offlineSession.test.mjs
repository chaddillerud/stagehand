import test from 'node:test';
import assert from 'node:assert/strict';
import {restoreOfflineIndex,offlineSessionRecord} from '../src/offlineSession.mjs';
const snapshot={savedAt:'2026-12-03T00:00:00Z',songs:[{id:'a'},{id:'b'},{id:'a'}]};
test('exact duplicate occurrence survives',()=>assert.equal(restoreOfflineIndex(snapshot,offlineSessionRecord(snapshot,2,'a')),2));
test('replacement snapshot never resumes old position',()=>assert.equal(restoreOfflineIndex({...snapshot,savedAt:'new'},offlineSessionRecord(snapshot,2,'a')),0));
test('legacy or malformed records fail closed',()=>{for(const v of [null,{}, {index:2,songId:'a'}, {index:-1,songId:'a',savedAt:snapshot.savedAt},{index:99,songId:'a',savedAt:snapshot.savedAt}])assert.equal(restoreOfflineIndex(snapshot,v),0);});
test('invalid positions cannot be persisted',()=>{assert.equal(offlineSessionRecord(snapshot,1,'a'),null);assert.equal(offlineSessionRecord(null,1,'b'),null);});
