import test from 'node:test';
import assert from 'node:assert/strict';
import {readPosition,writePosition,clearPosition,restoreOnlineIndex,restoreMessage,SESSION_TTL_MS} from '../src/performanceSession.mjs';
import {restoreOfflineIndex,offlineSessionRecord} from '../src/offlineSession.mjs';

const mem=()=>{const m=new Map();return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
const T=Date.UTC(2027,0,1,21,0);

test('position survives a refresh and a browser/device restart',()=>{
  const session=mem(),local=mem();
  assert(writePosition('k',{songId:'b',index:3},{now:T,session,local}));
  assert.equal(readPosition('k',{now:T+1000,session,local}).songId,'b');
  // Restart: the tab-scoped store is gone, the device store remains.
  assert.deepEqual(readPosition('k',{now:T+5*60*1000,session:mem(),local}),{songId:'b',index:3,at:T});
});
test('device position expires after a show day; future-dated and corrupt records ignored',()=>{
  const local=mem();writePosition('k',{songId:'b',index:3},{now:T,session:mem(),local});
  assert.equal(readPosition('k',{now:T+SESSION_TTL_MS+1,session:mem(),local}),null);
  assert.equal(readPosition('k',{now:T-10*60*1000,session:mem(),local}),null);
  local.setItem('k','{bad');assert.equal(readPosition('k',{now:T,session:mem(),local}),null);
  local.setItem('k','[1]');assert.equal(readPosition('k',{now:T,session:mem(),local}),null);
  local.setItem('k',JSON.stringify({songId:'b',index:1}));assert.equal(readPosition('k',{now:T,session:mem(),local}),null,'legacy record without time is not trusted after restart');
});
test('legacy same-tab session records (v2.0.6) still restore after refresh',()=>{
  const session=mem();session.setItem('k',JSON.stringify({songId:'b',index:1}));
  assert.deepEqual(readPosition('k',{now:T,session,local:mem()}),{songId:'b',index:1});
});
test('denied storage is safe',()=>{
  const deny={getItem:()=>{throw Error('denied');},setItem:()=>{throw Error('denied');},removeItem:()=>{throw Error('denied');}};
  assert.equal(writePosition('k',{index:0},{session:deny,local:deny}),false);
  assert.equal(readPosition('k',{session:deny,local:deny}),null);
  clearPosition('k',{session:deny,local:deny});
});

const set=ids=>ids.map(id=>({id,name:id.toUpperCase()}));
test('online restore: exact, moved, repeated songs, removed and empty',()=>{
  assert.deepEqual(restoreOnlineIndex(set(['a','b','c']),{songId:'b',index:1}),{index:1,how:'exact'});
  assert.deepEqual(restoreOnlineIndex(set(['b','a','c']),{songId:'b',index:2}),{index:0,how:'moved'});
  // Repeated song: choose the occurrence nearest the saved position, not the first.
  assert.deepEqual(restoreOnlineIndex(set(['x','a','y','z','a']),{songId:'a',index:3}),{index:4,how:'moved'});
  assert.deepEqual(restoreOnlineIndex(set(['a','c']),{songId:'b',index:1}),{index:0,how:'reset'});
  assert.deepEqual(restoreOnlineIndex(set(['a']),null),{index:0,how:'start'});
  assert.deepEqual(restoreOnlineIndex([],{songId:'a',index:0}),{index:0,how:'start'});
  assert.deepEqual(restoreOnlineIndex(set(['a','b']),{songId:'a',index:0}),{index:0,how:'start'});
});
test('every non-trivial resume is announced; a fresh start is silent',()=>{
  assert.equal(restoreMessage('start',0),null);
  assert.match(restoreMessage('exact',4,{name:'Wagon'}).text,/song 5: Wagon/);
  assert.equal(restoreMessage('moved',2,{name:'X'}).level,'warning');
  assert.match(restoreMessage('reset',0).text,/from the top/);
});
test('offline restore stays strict across a restart: same saved copy and exact position only',()=>{
  const snap={savedAt:'2027-01-01T20:00:00.000Z',songs:[{id:'a'},{id:'b'},{id:'a'}]};
  const local=mem();writePosition('o',offlineSessionRecord(snap,2,'a'),{now:T,session:mem(),local});
  const saved=readPosition('o',{now:T+60000,session:mem(),local});
  assert.equal(restoreOfflineIndex(snap,saved),2);
  assert.equal(restoreOfflineIndex({...snap,savedAt:'2027-01-01T20:30:00.000Z'},saved),0,'re-prepared copy restarts');
});
