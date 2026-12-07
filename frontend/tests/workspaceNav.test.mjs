import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chooseSetlist,workspaceFor,NAV_ENTRIES} from '../src/workspaceNav.mjs';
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
  for(const p of ['/','/gigs','/rehearsals','/offline','/settings'])assert.equal(workspaceFor(p),p);
  assert.equal(workspaceFor('/offline/a'),'/offline');
  assert.equal(workspaceFor('/gigs/prepare'),'/gigs');
  assert.equal(workspaceFor('/music-import'),'/songs','import lives in the Library');
  assert.equal(workspaceFor('/backup'),'/settings','backup lives under Settings');
  assert.equal(workspaceFor('/gigs-extra'),'');
});
test('navigation follows prepare / rehearse / perform and every entry is a real route',()=>{
  assert.deepEqual(NAV_ENTRIES.map(e=>e[1]),['Home','Library','Repertoire','Setlists','Shows','Rehearsals','Perform','Settings']);
  const app=readFileSync(new URL('../src/App.js',import.meta.url),'utf8');
  for(const [path] of NAV_ENTRIES.filter(([p])=>p!=='/setlist'))assert.match(app,new RegExp(`path="${path}"`),path);
  // Older bookmarked routes still exist.
  for(const path of ['/music-import','/backup','/offline/:id','/gigs/prepare','/charts','/tabs'])assert.match(app,new RegExp(`path="${path}"`),path);
  // Perform must stay on the route the service worker serves without a network.
  assert.equal(NAV_ENTRIES.find(e=>e[1]==='Perform')[0],'/offline');
  const sw=readFileSync(new URL('../public/stagehand-sw.js',import.meta.url),'utf8');
  assert.match(sw,/url\.pathname === '\/offline'/);
  // The teleprompter also opens from the cached app offline, so a reload at a venue shows its saved-copy link.
  assert.match(sw,/startsWith\('\/prompter\/'\)/);
});
