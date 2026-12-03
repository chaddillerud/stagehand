import {useEffect,useState} from 'react';
export default function LocalPdf({file}){
  const [url,setUrl]=useState('');
  useEffect(()=>{if(!file){setUrl('');return;}const u=URL.createObjectURL(file);setUrl(u);return()=>URL.revokeObjectURL(u);},[file]);
  if(!url)return null;
  return <div className="min-w-0 space-y-2"><a className="text-amber-300 underline text-sm" href={url} target="_blank" rel="noopener noreferrer">Open original PDF in separate tab</a><iframe title="Original PDF comparison" src={url} className="w-full h-[34rem] bg-white rounded" sandbox="allow-same-origin" /></div>;
}
