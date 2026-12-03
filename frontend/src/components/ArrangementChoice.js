import {arrangementChoices,arrangementLabel} from '../arrangements.mjs';
export default function ArrangementChoice({song,songs,band,index,disabled,onChoose}){
  const choices=arrangementChoices(song,songs,band);
  if(choices.length<2)return null;
  return <label className="block text-xs text-zinc-400 mt-1">Arrangement<select aria-label={`Arrangement for position ${index+1}`} className="block w-full max-w-full bg-zinc-950 text-zinc-100 rounded border border-zinc-700 p-1 text-xs" value={song.id} disabled={disabled} onChange={e=>{const next=choices.find(x=>x.song.id===e.target.value);if(!next)return;if(window.confirm(`Use ${next.song.name} for position ${index+1}? This selects its saved music, key and settings. Existing members with access to this setlist will see the new arrangement after you save.`))onChoose(index,next.song.id);}}>{choices.map(row=><option key={row.song.id} value={row.song.id}>{arrangementLabel(row,band)}</option>)}</select></label>;
}
