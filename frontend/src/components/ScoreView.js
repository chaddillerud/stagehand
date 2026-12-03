import {useEffect,useState} from 'react';
import {loadSavedScorePage} from '../offlineScores.mjs';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
function Page({url,index,song,offlineCache}){
  const [error,setError]=useState(false),[local,setLocal]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{if(!offlineCache)return;let active=true,objectUrl='';setError(false);setLocal('');loadSavedScorePage(offlineCache,song,index).then(blob=>{if(!active)return;objectUrl=URL.createObjectURL(blob);setLocal(objectUrl);}).catch(()=>{if(active)setError(true);});return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[offlineCache,song,index,attempt]);
  const src=offlineCache?local:url;
  return <div className="bg-white text-black rounded overflow-hidden mb-2">{error?<div className="p-4 text-base">Page {index} could not load. {offlineCache?'Choose a text display or prepare the offline set again. ':''}<button className="underline" onClick={()=>{setError(false);setAttempt(v=>v+1);}}>Retry</button></div>:src?<img src={src} alt={`Original sheet page ${index}`} className="block w-full h-auto" style={{minHeight:120}} draggable={false} onError={()=>setError(true)}/>:<p className="p-4">Loading page {index}…</p>}</div>;
}
export default function ScoreView({song,offlineCache=''}){
  const n=Math.min(6,Number(song?.score_pages)||0);
  return <div key={song?.id+':'+song?.score_file+':'+offlineCache} className="w-full max-w-5xl mx-auto" data-testid="score-view">{Array.from({length:n},(_,i)=><Page key={`${song.id}-${i}`} song={song} offlineCache={offlineCache} index={i+1} url={`${API}/scores/${encodeURIComponent(song.id)}/page/${i+1}`}/>)}</div>;
}
