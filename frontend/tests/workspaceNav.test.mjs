import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseSetlist,workspaceFor} from '../src/workspaceNav.mjs';
const lists=[{id:'a',name:'First'},{id:'b',name:'Second'}];
test('setlist selector prefers current saved set, then remembered, then first',()=>{
  assert.equal(chooseSetlist(lists,'/setlist/b','a'),'b');
  assert.equal(chooseSetlist(lists,'/prompter/b','a'),'b');
  assert.equal(chooseSetlist(lists,'/','b'),'b');
  assert.equal(chooseSetlist(lists,'/setlist/deleted','gone'),'a');
  assert.equal(chooseSetlist([],'/','b'),'');
  assert.equal(chooseSetlist(lists,'/setlist/%invalid','b'),'b');
});
test('shared navigation highlights management and player routes',()=>{
  for(const p of ['/song/new','/song/a','/songs'])assert.equal(workspaceFor(p),'/songs');
  for(const p of ['/charts/a','/tabs','/repertoire'])assert.equal(workspaceFor(p),'/repertoire');
  for(const p of ['/setlists','/setlist/new','/setlist/a','/setlist/a/print','/prompter/a'])assert.equal(workspaceFor(p),'/setlist');
  for(const p of ['/','/music-import','/gigs','/rehearsals','/offline','/backup'])assert.equal(workspaceFor(p),p);
  assert.equal(workspaceFor('/offline/a'),'/offline');
  assert.equal(workspaceFor('/gigs-extra'),'');
});
