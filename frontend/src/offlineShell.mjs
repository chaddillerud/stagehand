// Shared offline-shell helpers. The cache name must match frontend/public/stagehand-sw.js,
// which is derived from buildInfo.version (a regression test enforces this).
export const SHELL_PREFIX='stagehand-shell-';
export const shellCacheName=version=>SHELL_PREFIX+'v'+version;

// Read-only: never call caches.open() on a name that may not exist, because open() creates
// an empty cache and a stray empty shell cache makes offline verification ambiguous.
export async function shellReady({version,cacheStorage=globalThis.caches,controller=globalThis.navigator?.serviceWorker?.controller}={}){
  if(!version||!cacheStorage||!controller)return false;
  const name=shellCacheName(version);
  try{
    if(!(await cacheStorage.has(name)))return false;
    const response=await (await cacheStorage.open(name)).match('/index.html');
    return !!response;
  }catch{return false;}
}

// Band IDs recorded on a snapshot: bands of gigs that use this setlist. Order-independent, de-duplicated.
export function snapshotBandIds(setlistId,gigs=[]){
  return [...new Set(gigs.filter(g=>(g.sets||[]).some(s=>s.setlist_id===setlistId)).map(g=>g.band_id).filter(Boolean))].sort();
}

// Validate a server performance payload before it becomes an offline snapshot.
// Always prepare from the saved setlist, never from a locally reordered or edited view.
export function performanceSnapshotSource(perf,gigs=[]){
  if(!perf?.setlist?.id||!Array.isArray(perf.songs))throw new Error('Could not load the saved setlist.');
  if(perf.missing_song_ids?.length)throw new Error('Repair missing song references before preparing offline.');
  if(!perf.songs.length)throw new Error('The saved setlist is empty.');
  return {setlist:{...perf.setlist,band_ids:snapshotBandIds(perf.setlist.id,gigs)},songs:perf.songs};
}
