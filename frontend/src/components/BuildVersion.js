import { useEffect, useState } from 'react';
import info from '../buildInfo.json';

export default function BuildVersion() {
  const local={version:info.version,commit:process.env.REACT_APP_BUILD_SHA||'unknown'};
  const [server,setServer]=useState(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(`${process.env.REACT_APP_BACKEND_URL||''}/api/version`,{cache:'no-store',credentials:'same-origin',signal:controller.signal})
      .then(r=>{if(!r.ok)throw new Error('Version unavailable');return r.json();})
      .then(data=>{if(!controller.signal.aborted)setServer(data);})
      .catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[]);
  const mismatch=server&&(server.version!==local.version||(local.commit!=='unknown'&&server.commit!=='unknown'&&server.commit!==local.commit));
  return <div className="mt-1 text-xs font-mono text-zinc-400" aria-live="polite" title={`UI ${local.version} (${local.commit})${server?` | API ${server.version} (${server.commit})`:''}`}>
    <span>v{local.version} · {local.commit==='unknown'?'unstamped build':local.commit.slice(0,7)}</span>
    {mismatch?<span className="text-amber-400 ml-2">API v{server.version} · {server.commit.slice(0,7)} — refresh recommended</span>:server?<span className="ml-2 text-zinc-500">{local.commit!=='unknown'&&server.commit===local.commit?'API verified':'API version checked'}</span>:error?<span className="ml-2 text-zinc-500">API version unavailable</span>:null}
  </div>;
}
