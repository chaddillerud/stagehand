import { chartLines, chartOptions } from '../chords.mjs';

// Plain React text rendering: never inject HTML from imported charts.
export default function ChordChart({source,sourceKey,targetKey,capo=0,mode='chords',chordScale=0.8,light=false}) {
  const options=chartOptions(sourceKey,targetKey,capo,mode);
  const lines=chartLines(source,options);
  return <div className="stagehand-chart whitespace-pre-wrap font-mono leading-relaxed break-words">
    {lines.map((line,i)=><div key={i} className={line.section?'font-bold opacity-75 mt-3':''}>
      {line.parts.length?line.parts.map((p,j)=>p.chord?<span key={j} className={light?'font-bold text-amber-800':'font-bold text-amber-300'} style={{fontSize:`${chordScale}em`}}>[{p.text}]</span>:<span key={j}>{p.text}</span>):<span>&nbsp;</span>}
    </div>)}
  </div>;
}
