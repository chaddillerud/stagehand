import {useLocation} from 'react-router-dom';
export default function WorkspaceNav(){
  const {pathname}=useLocation();
  if(pathname==='/'||pathname.startsWith('/prompter/')||pathname.startsWith('/offline')||pathname.endsWith('/print'))return null;
  const entries=[['/','Setlists'],['/repertoire','Songs'],['/gigs','Gigs / bands / venues'],['/rehearsals','Rehearsals'],['/music-import','Import'],['/backup','Settings']];
  return <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-black text-white px-4 py-2 print:hidden"><a href="/" className="text-amber-400 font-bold mr-3">STAGEHAND</a>{entries.map(([path,label])=><a key={path} href={path} className={`px-3 py-2 rounded text-sm ${pathname===path?'bg-zinc-800 text-amber-300':'text-zinc-300 hover:bg-zinc-900'}`}>{label}</a>)}</nav>;
}
