// Read-only, device-local verification. Never fetch or repair caches here.
import {validScore,validScoreCache,scoreKey} from './offlineScores.mjs';
export async function verifyOffline(snapshot,{cacheStorage=globalThis.caches,origin=globalThis.location?.origin,controller=globalThis.navigator?.serviceWorker?.controller}={}){
  const issues=[]; let pages=0;
  if(!snapshot?.songs?.length)return {ok:false,issues:['No saved set'],pages};
  if(!cacheStorage||!origin)return {ok:false,issues:['Cache storage unavailable'],pages};
  try{
    if(!controller||new URL(controller.scriptURL,origin).href!==new URL('/stagehand-sw.js',origin).href)issues.push('Offline service worker is not controlling this page');
    const names=(await cacheStorage.keys()).filter(n=>n.startsWith('stagehand-shell-'));
    if(names.length!==1)issues.push('Offline shell missing or ambiguous');
    else {
      const shell=await cacheStorage.open(names[0]);
      const response=await shell.match('/index.html');
      if(!response?.ok||!response.headers.get('content-type')?.includes('text/html'))issues.push('Offline HTML missing');
      else {
        const html=await response.text();
        const assets=[...new Set([...html.matchAll(/(?:src|href)=["'](\/static\/[a-zA-Z0-9._/-]+\.(?:js|css))["']/g)].map(m=>m[1]))];
        if(!assets.some(p=>p.endsWith('.js')))issues.push('Offline entry scripts not identified');
        for(const path of assets){const r=await shell.match(path);if(!r?.ok||!r.headers.get('content-type')?.includes(path.endsWith('.css')?'css':'javascript'))issues.push(`Missing shell asset: ${path}`);}
      }
    }
    const scored=snapshot.songs.filter(s=>s.offline_score);
    if(scored.length){
      if(!validScoreCache(snapshot.scoreCache)||!await cacheStorage.has(snapshot.scoreCache))issues.push('Saved PDF cache missing');
      else {
        const cache=await cacheStorage.open(snapshot.scoreCache),seen=new Set();
        for(const s of scored){if(!validScore(s)){issues.push('Invalid saved PDF reference');continue;}
          for(let p=1;p<=s.score_pages;p++){const key=scoreKey(origin,s,p);if(seen.has(key))continue;seen.add(key);
            const r=await cache.match(key);
            if(!r?.ok||!r.headers.get('content-type')?.includes('image/png')){issues.push(`Missing PDF: ${s.name}, page ${p}`);continue;}
            const b=await r.blob();const magic=new Uint8Array(await b.slice(0,8).arrayBuffer());
            if(b.size<=8||b.size>24*1024*1024||magic.join(',')!=='137,80,78,71,13,10,26,10')issues.push(`Invalid PDF image: ${s.name}, page ${p}`);else pages++;
          }
        }
      }
    }
    for(const s of snapshot.songs)if(!s.offline_score&&!['lyrics','chord_chart','tab_text'].some(k=>typeof s[k]==='string'&&s[k].trim()))issues.push(`No display material: ${s.name}`);
  }catch{issues.push('Cache inspection failed');}
  return {ok:issues.length===0,issues,pages};
}
