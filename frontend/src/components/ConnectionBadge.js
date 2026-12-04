import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {connectionNotice} from '../connection.mjs';
import {readSnapshot} from '../offlineStore.mjs';
import {offlineStatus} from '../gigPreparation.mjs';

// Appears only while the browser reports no network. Checks for a saved copy of this set at that moment.
export default function ConnectionBadge({setlistId,setlist,songs=[]}){
  const [online,setOnline]=useState(()=>typeof navigator==='undefined'||navigator.onLine!==false);
  useEffect(()=>{const up=()=>setOnline(true),down=()=>setOnline(false);window.addEventListener('online',up);window.addEventListener('offline',down);return()=>{window.removeEventListener('online',up);window.removeEventListener('offline',down);};},[]);
  if(online)return null;
  let snapshot=null;try{snapshot=setlistId?readSnapshot(setlistId):null;}catch{}
  // Same content comparison as show preparation, against the songs currently loaded on screen.
  const current=!!snapshot&&!!setlist&&offlineStatus(setlist,songs,snapshot)==='matches';
  const notice=connectionNotice(false,{savedCopy:!!snapshot,current});
  return <div role="status" aria-live="assertive" className="fixed top-2 left-1/2 -translate-x-1/2 z-[60] max-w-[95vw] rounded border-2 border-amber-500 bg-black/90 px-3 py-2 text-sm text-amber-200 flex flex-wrap items-center gap-3 shadow-lg">
    <span>{notice.text}</span>
    {/* Client-side navigation: works offline even if the service worker is not controlling this page. */}
    {notice.action&&<Link className="rounded bg-amber-600 px-3 py-1 font-semibold text-black" to={`/offline/${encodeURIComponent(setlistId)}`}>{notice.action}</Link>}
  </div>;
}
