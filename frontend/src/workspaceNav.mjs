// Choose only real saved IDs. A removed or inaccessible selection never becomes a link.
export function chooseSetlist(lists, pathname, remembered=''){
  const match=pathname.match(/^\/(?:setlist|prompter)\/([^/]+)/);
  let active='';try{active=match?decodeURIComponent(match[1]):'';}catch{}
  return lists.find(s=>s.id===active)?.id||lists.find(s=>s.id===remembered)?.id||lists[0]?.id||'';
}
export function workspaceFor(pathname){
  if(pathname==='/')return '/';
  if(pathname==='/setlists'||/^\/(?:setlist|prompter)(?:\/|$)/.test(pathname))return '/setlist';
  if(/^\/(?:song|songs)(?:\/|$)/.test(pathname))return '/songs';
  if(/^\/(?:repertoire|charts|tabs)(?:\/|$)/.test(pathname))return '/repertoire';
  return ['/gigs','/rehearsals','/music-import','/offline','/backup'].find(path=>pathname===path||pathname.startsWith(path+'/'))||'';
}
