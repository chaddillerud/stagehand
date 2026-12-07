// Choose only real saved IDs. A removed or inaccessible selection never becomes a link.
export function chooseSetlist(lists, pathname, remembered=''){
  const match=pathname.match(/^\/(?:setlist|prompter)\/([^/]+)/);
  let active='';try{active=match?decodeURIComponent(match[1]):'';}catch{}
  return lists.find(s=>s.id===active)?.id||lists.find(s=>s.id===remembered)?.id||lists[0]?.id||'';
}
// Organized around the musician's workflow: prepare (Library, Repertoire, Setlists, Shows),
// rehearse, perform. Every older route still works; it simply highlights its new home.
// '/setlist' is the Setlists dropdown. Perform is the offline-capable /offline route, because the
// service worker only serves /offline* without a network.
export const NAV_ENTRIES=[['/','Home'],['/songs','Library'],['/repertoire','Repertoire'],['/setlist','Setlists'],['/gigs','Shows'],['/rehearsals','Rehearsals'],['/offline','Perform'],['/settings','Settings']];
const under=(pathname,path)=>pathname===path||pathname.startsWith(path+'/');
export function workspaceFor(pathname){
  if(pathname==='/')return '/';
  if(pathname==='/setlists'||/^\/(?:setlist|prompter)(?:\/|$)/.test(pathname))return '/setlist';
  if(/^\/(?:song|songs|music-import|covers|chord-import)(?:\/|$)/.test(pathname))return '/songs';
  if(/^\/(?:repertoire|charts|tabs)(?:\/|$)/.test(pathname))return '/repertoire';
  if(under(pathname,'/backup')||under(pathname,'/settings'))return '/settings';
  return ['/gigs','/rehearsals','/offline'].find(path=>under(pathname,path))||'';
}
