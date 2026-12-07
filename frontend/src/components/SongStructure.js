import { useMemo } from "react";
import { songStructure } from "../songStructure.mjs";

// The song's parts and chords at a glance, above the chart or lyrics: less reading of the full sheet while playing.
export default function SongStructure({ chart, options, light = false }) {
  const structure = useMemo(() => songStructure(chart, options), [chart, options]);
  if (!structure) return null;
  const chord = light ? "text-amber-800" : "text-amber-300";
  return (
    <div data-testid="song-structure" className={`mb-6 rounded border ${light ? "border-zinc-300 bg-zinc-100" : "border-zinc-700 bg-zinc-900/60"} p-3 font-mono text-base leading-relaxed`}>
      <div className="flex flex-wrap gap-x-2 opacity-80 text-sm mb-1">
        {structure.flow.map((f, i) => <span key={i}>{i > 0 && "→ "}{f.name}{f.count > 1 ? ` ×${f.count}` : ""}</span>)}
      </div>
      {structure.parts.map((p) => (
        <div key={p.name} className="flex flex-wrap gap-x-3">
          <span className="min-w-[6.5rem] opacity-70">{p.name}</span>
          <span className={`font-bold ${chord}`}>{p.chords.join("  ")}{p.more ? " …" : ""}</span>
          {p.times > 1 && <span className="opacity-70">×{p.times}</span>}
        </div>
      ))}
    </div>
  );
}
