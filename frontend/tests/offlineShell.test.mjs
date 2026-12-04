import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {shellCacheName,shellReady,snapshotBandIds,performanceSnapshotSource} from '../src/offlineShell.mjs';
import {verifyOffline} from '../src/offlineReadiness.mjs';

const root=new URL('..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1');
const buildInfo=JSON.parse(readFileSync(join(root,'src/buildInfo.json'),'utf8'));
const sw=readFileSync(join(root,'public/stagehand-sw.js'),'utf8');
const files=dir=>readdirSync(dir).flatMap(n=>{const p=join(dir,n);return statSync(p).isDirectory()?files(p):[p];});

test('service worker shell cache is the release version the app checks',()=>{
  const name=sw.match(/const CACHE = '([^']+)'/)?.[1];
  assert.equal(name,shellCacheName(buildInfo.version));
});
test('no page hard-codes a shell cache version (v2.0.6 teleprompter regression)',()=>{
  const offenders=files(join(root,'src')).filter(p=>/\.(m?js|jsx)$/.test(p)&&!p.endsWith('offlineShell.mjs')&&/stagehand-shell-v/.test(readFileSync(p,'utf8')));
  assert.deepEqual(offenders,[]);
});

function storage(names){const opened=[];const maps=new Map(names.map(([n,m])=>[n,m]));return {opened,maps,api:{has:async k=>maps.has(k),keys:async()=>[...maps.keys()],open:async k=>{opened.push(k);if(!maps.has(k))maps.set(k,new Map());return {match:async p=>maps.get(k).get(p)?.clone()};}}};}
const html=()=>new Response('<script src="/static/main.js"></script>',{headers:{'content-type':'text/html'}});
const js=()=>new Response('x',{headers:{'content-type':'application/javascript'}});
const controller={scriptURL:'https://example.test/stagehand-sw.js'};

test('shellReady never creates a missing shell cache',async()=>{
  const s=storage([]);
  assert.equal(await shellReady({version:'9.9.9',cacheStorage:s.api,controller}),false);
  assert.deepEqual(s.opened,[]);assert.equal(s.maps.size,0);
});
test('shellReady requires a controller and the cached index page',async()=>{
  const s=storage([[shellCacheName('1.0.0'),new Map([['/index.html',html()]])]]);
  assert.equal(await shellReady({version:'1.0.0',cacheStorage:s.api,controller}),true);
  assert.equal(await shellReady({version:'1.0.0',cacheStorage:s.api,controller:null}),false);
  const empty=storage([[shellCacheName('1.0.0'),new Map()]]);
  assert.equal(await shellReady({version:'1.0.0',cacheStorage:empty.api,controller}),false);
  assert.equal(await shellReady({version:'1.0.0',cacheStorage:{has:async()=>{throw Error('denied');}},controller}),false);
});
test('an empty orphan shell cache does not make verification ambiguous',async()=>{
  const s=storage([['stagehand-shell-v2.0.5',new Map()],['stagehand-shell-v2.0.6',new Map([['/index.html',html()],['/static/main.js',js()]])]]);
  const r=await verifyOffline({songs:[{name:'A',lyrics:'words'}]},{cacheStorage:s.api,origin:'https://example.test',controller});
  assert.deepEqual(r,{ok:true,issues:[],pages:0});
});
test('two populated shells (pending update) fail with an actionable message',async()=>{
  const full=()=>new Map([['/index.html',html()],['/static/main.js',js()]]);
  const s=storage([['stagehand-shell-v2.0.6',full()],['stagehand-shell-v2.0.7',full()]]);
  const r=await verifyOffline({songs:[{name:'A',lyrics:'words'}]},{cacheStorage:s.api,origin:'https://example.test',controller});
  assert.equal(r.ok,false);assert.match(r.issues[0],/update is pending/);
});

test('snapshot band IDs come from linked gigs, de-duplicated and order-independent',()=>{
  const gigs=[{band_id:'y',sets:[{setlist_id:'l'}]},{band_id:'x',sets:[{setlist_id:'l'},{setlist_id:'l'}]},{band_id:'y',sets:[{setlist_id:'l'}]},{band_id:'z',sets:[{setlist_id:'other'}]},{band_id:'',sets:[{setlist_id:'l'}]}];
  assert.deepEqual(snapshotBandIds('l',gigs),['x','y']);
  assert.deepEqual(snapshotBandIds('l',[...gigs].reverse()),['x','y']);
  assert.deepEqual(snapshotBandIds('none',gigs),[]);
});
test('offline preparation uses the saved server order and refuses missing songs',()=>{
  const a={id:'a',name:'A'},b={id:'b',name:'B'};
  const src=performanceSnapshotSource({setlist:{id:'l',name:'Set',band:'Alpha'},songs:[a,b,a],missing_song_ids:[]},[{band_id:'x',sets:[{setlist_id:'l'}]}]);
  assert.deepEqual(src.songs.map(s=>s.id),['a','b','a']);
  assert.deepEqual(src.setlist,{id:'l',name:'Set',band:'Alpha',band_ids:['x']});
  assert.throws(()=>performanceSnapshotSource({setlist:{id:'l'},songs:[a],missing_song_ids:['gone']}),/missing song/);
  assert.throws(()=>performanceSnapshotSource({setlist:{id:'l'},songs:[]}),/empty/);
  assert.throws(()=>performanceSnapshotSource(null),/Could not load/);
});
