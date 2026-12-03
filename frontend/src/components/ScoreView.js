import {useState} from 'react';
const API=`${process.env.REACT_APP_BACKEND_URL||''}/api`;
function Page({url,index}){
  const [error,setError]=useState(false);
  return <div className="bg-white text-black rounded overflow-hidden mb-2">{error?<div className="p-4 text-base">Page {index} could not load. <button className="underline" onClick={()=>setError(false)}>Retry</button></div>:<img src={url} alt={`Original sheet page ${index}`} className="block w-full h-auto" style={{minHeight:120}} draggable={false} onError={()=>setError(true)}/>}</div>;
}
export default function ScoreView({song}){
  const n=Math.min(6,Number(song?.score_pages)||0);
  return <div key={song?.id+':'+song?.score_file} className="w-full max-w-5xl mx-auto" data-testid="score-view">{Array.from({length:n},(_,i)=><Page key={i} index={i+1} url={`${API}/scores/${encodeURIComponent(song.id)}/page/${i+1}`}/>)}</div>;
}
