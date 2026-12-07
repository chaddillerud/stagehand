import {makeScope,sameBand,profileFor,byBand} from './bandScope.mjs';
import {performanceHistory} from './gigs.mjs';
import {readinessHistory} from './rehearsals.mjs';
export const statusLabels={active:'Active',learning:'Learning',inactive:'Inactive'};
export const readinessLabels={auto:'From rehearsals',unrated:'Not rated','needs-work':'Needs work',developing:'Developing','gig-ready':'Gig-ready'};
export function profileDraft(profile,member=true){return {status:profile?.status||(member?'active':'learning'),readiness:profile?.readiness||'auto',preferred_key:profile?.preferred_key||'',notes:profile?.notes||'',expected_revision:profile?.revision||''};}
export function repertoireRows({bandId,bands=[],songs=[],setlists=[],gigs=[],rehearsals=[]}){
  const scope=makeScope({bandId,bands,setlists,gigs,rehearsals});
  if(!bandId||!scope.band)return [];
  const performed=new Map(performanceHistory(gigs,bandId).map(x=>[x.id,x]));
  const practiced=readinessHistory(rehearsals,bandId);
  return songs.map(song=>{
    const profile=profileFor(song,bandId);
    const member=scope.song(song),practice=practiced.get(song.id),performance=performed.get(song.id);
    const manual=profile?.readiness&&profile.readiness!=='auto';
    const readiness=manual?profile.readiness:practice?.result||'unrated';
    return {song,profile,member,status:profile?.status||(member?'active':'learning'),readiness,manual:!!manual,practice,performance,
      source:profile?'Band profile':(song.bands||[]).some(n=>sameBand(n,scope.name))?'Band label':byBand(song,scope.name)?"Band's own song":member?'Setlist / history':'Not assigned'};
  });
}
export function filterRepertoire(rows,{view='current',query='',readiness='',sort='name'}={}){
  const q=query.trim().toLowerCase();
  const filtered=rows.filter(r=>(view==='add'?!r.member:view==='inactive'?r.member&&r.status==='inactive':r.member&&r.status!=='inactive')&&(!readiness||r.readiness===readiness)&&(!q||[r.song.name,r.song.artist,r.song.key,r.profile?.preferred_key,r.profile?.notes,...(r.song.tags||[])].some(s=>String(s||'').toLowerCase().includes(q))));
  return filtered.sort((a,b)=>{
    const priority={'needs-work':0,unrated:1,developing:2,'gig-ready':3};
    let delta=0;
    if(sort==='readiness')delta=(priority[a.readiness]??1)-(priority[b.readiness]??1);
    else if(sort==='last-played')delta=String(b.performance?.last||'').localeCompare(String(a.performance?.last||''));
    else if(sort==='last-rehearsed')delta=String(b.practice?.last||'').localeCompare(String(a.practice?.last||''));
    else if(sort==='plays')delta=(b.performance?.plays||0)-(a.performance?.plays||0);
    return delta||String(a.song.name||'').localeCompare(String(b.song.name||''),undefined,{sensitivity:'base'})||String(a.song.id).localeCompare(String(b.song.id));
  });
}
