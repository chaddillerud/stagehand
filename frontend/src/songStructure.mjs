// A song's shape from its chord chart: the parts in order (Intro, Verse ×2, Chorus…) and each part's chords, with
// repeats folded ("G D Em C ×2"). Only charts that label their parts get a structure; nothing is guessed.
import {chartLines} from './chords.mjs';

const PART=/^(intro|verse|pre[- ]?chorus|chorus|post[- ]?chorus|bridge|middle 8|solo|guitar solo|instrumental|interlude|break|breakdown|outro|ending|coda|tag|refrain|hook|riff|turnaround)\b/i;
const MAX_CHORDS=12;

// "[Verse 1]", "Verse 2:", "{c: Chorus}" → "Verse 1". Plain words that are not a known part name are lyrics, not headers.
function headerName(line){
  if(line.section)return line.parts.map(p=>p.text).join('').trim();
  if(line.parts.some(p=>p.chord))return '';
  const text=line.parts.map(p=>p.text).join('').trim();
  const bracket=/^\[([^\]]{1,40})\]$/.exec(text);
  const name=bracket?bracket[1].trim():/^([^:]{1,40}):$/.exec(text)?.[1]?.trim()||text;
  return PART.test(name)&&(bracket||name.length<=24)?name:'';
}
// The part a numbered or annotated header belongs to: "Verse 2" and "Verse (x2)" are both "Verse".
export const partKind=name=>String(name||'').replace(/\s*[(\[]?\s*[x×]\s*\d+\s*[)\]]?\s*$/i,'').replace(/\s+\d+$/,'').trim();
const timesIn=name=>Number(/[x×]\s*(\d+)\s*[)\]]?\s*$/i.exec(String(name||''))?.[1]||1);

// Shortest repeating cycle of a chord sequence: [G,D,G,D] → {chords:[G,D], times:2}.
export function foldRepeats(seq){
  const n=seq.length;
  for(let p=1;p<=n/2;p++){
    if(n%p)continue;
    if(seq.every((c,i)=>c===seq[i%p]))return {chords:seq.slice(0,p),times:n/p};
  }
  return {chords:seq,times:1};
}

export function songStructure(chart,options={valid:false}){
  const lines=chartLines(chart,options);
  const sections=[];let current=null;
  for(const line of lines){
    const name=headerName(line);
    if(name){current={name,chords:[]};sections.push(current);continue;}
    const chords=line.parts.filter(p=>p.chord).map(p=>p.text);
    if(!chords.length)continue;
    if(!current){current={name:'Intro',chords:[]};sections.push(current);}
    current.chords.push(...chords);
  }
  if(!sections.some(s=>s.name!=='Intro')||sections.length<2)return null;
  // One summary per kind of part, from its first appearance that has chords.
  const parts=[];
  for(const s of sections){
    const kind=partKind(s.name);
    if(!s.chords.length||parts.some(p=>p.name===kind))continue;
    const folded=foldRepeats(s.chords);
    parts.push({name:kind,chords:folded.chords.slice(0,MAX_CHORDS),more:folded.chords.length>MAX_CHORDS,times:folded.times});
  }
  // The running order, with back-to-back repeats of a part counted ("Chorus ×2").
  const flow=[];
  for(const s of sections){
    const kind=partKind(s.name),times=timesIn(s.name),last=flow[flow.length-1];
    if(last&&last.name===kind)last.count+=times;else flow.push({name:kind,count:times});
  }
  return parts.length?{parts,flow}:null;
}
