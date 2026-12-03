import {readSnapshot,saveSnapshot,deleteSnapshot} from './offlineStore.mjs';
const PREFIX='stagehand-offline-scores-';
export const validScoreCache=name=>typeof name==='string'&&/^stagehand-offline-scores-[a-f0-9-]{36}$/.test(name);
export const validScore=s=>typeof s?.score_file==='string'&&/^score-[a-f0-9]{64}\.pdf$/.test(s.score_file)&&Number.isInteger(s.score_pages)&&s.score_pages>=1&&s.score_pages<=6;
const LIMIT=200*1024*1024;
export const scoreKey=(origin,s,page)=>new URL(`/__stagehand_saved_score/${s.score_file}/${page}`,origin).href;
export async function prepareOfflineSet(setlist,songs,{cacheStorage=window.caches,target=window.localStorage,origin=window.location.origin,fetcher=fetch,api='/api',withScores=true,onProgress=()=>{}}={}){
  const prior=readSnapshot(setlist.id,target);
  const scored=withScores?songs.filter(s=>s.score_file||s.score_pages):[];
  if(scored.some(s=>!validScore(s)))throw new Error('A PDF reference is invalid. Prepare a text-only copy or repair it.');
  let name='';
  try{
    if(scored.length){
      if(!cacheStorage)throw new Error('PDF cache unavailable in this browser.');
      name=PREFIX+crypto.randomUUID();const cache=await cacheStorage.open(name);const seen=new Set();let bytes=0,done=0;
      const unique=[...new Map(scored.map(s=>[s.score_file,s])).values()];const total=unique.reduce((n,s)=>n+s.score_pages,0);
      for(const s of unique)for(let page=1;page<=s.score_pages;page++){
        const key=scoreKey(origin,s,page);if(seen.has(key))continue;
        onProgress(++done,total,s.name);
        const response=await fetcher(`${api}/scores/${encodeURIComponent(s.id)}/page/${page}`,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(45000)});
        if(!response.ok||response.redirected||!response.headers.get('content-type')?.includes('image/png'))throw new Error(`Could not save ${s.name}, page ${page}. Previous offline copy is unchanged.`);
        const blob=await response.blob();bytes+=blob.size;
        const magic=new Uint8Array(await blob.slice(0,8).arrayBuffer());
        if(blob.size>24*1024*1024||bytes>LIMIT||magic.join(',')!=='137,80,78,71,13,10,26,10')throw new Error('Invalid or oversized offline PDF image. Previous offline copy is unchanged.');
        await cache.put(key,new Response(blob,{headers:{'Content-Type':'image/png'}}));seen.add(key);
      }
    }
    const record=saveSnapshot(setlist,songs,target,name);
    if(validScoreCache(prior?.scoreCache)&&prior.scoreCache!==name){try{await cacheStorage.delete(prior.scoreCache);}catch{}}
    return record;
  }catch(e){if(name){try{await cacheStorage.delete(name);}catch{}}throw e;}
}
export async function removeOfflineSet(id,{cacheStorage=window.caches,target=window.localStorage}={}){
  const record=readSnapshot(id,target);deleteSnapshot(id,target);if(validScoreCache(record?.scoreCache)){try{await cacheStorage.delete(record.scoreCache);}catch{}}
}
export async function loadSavedScorePage(cacheName,s,page,{cacheStorage=window.caches,origin=window.location.origin}={}){
  if(!validScoreCache(cacheName)||!validScore(s)||!Number.isInteger(page)||page<1||page>s.score_pages)throw new Error('Invalid saved PDF page');
  if(!(await cacheStorage.has(cacheName)))throw new Error('Saved PDF cache is missing');
  const cache=await cacheStorage.open(cacheName),response=await cache.match(scoreKey(origin,s,page));
  if(!response||!response.headers.get('content-type')?.includes('image/png'))throw new Error('Saved PDF page is missing');
  return response.blob();
}
