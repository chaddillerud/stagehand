import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { pastedSheet, ugSearchUrl } from "../musicImport.mjs";

// One paste fills a song: copy a chords-over-lyrics sheet (Ultimate Guitar, a songbook, your own notes) and paste it here.
// Stagehand never fetches the sheet itself; the link only opens a search in a new tab.
export default function ChordSheetPaste({ name, artist, onSheet, focus = false }) {
  const [text, setText] = useState("");
  const box = useRef(null);
  const search = ugSearchUrl(name, artist);

  useEffect(() => {
    if (!focus || !box.current) return;
    box.current.scrollIntoView({ block: "center" });
    box.current.focus({ preventScroll: true });
  }, [focus]);

  const use = (raw) => {
    const sheet = pastedSheet(raw);
    if (!sheet.ok) {
      toast.error(`No chord lines found: paste the sheet with chords above the words. (${sheet.reason})`);
      return;
    }
    onSheet(sheet);
    setText("");
  };

  return (
    <div id="chord-sheet" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1 min-w-48">
          <h2 className="font-semibold">Chords and lyrics from a chord sheet</h2>
          <p className="text-sm text-zinc-400">Copy the whole sheet, chords above the words, and paste it below. The chart, lyrics and key fill in and the song saves.</p>
        </div>
        {search && (
          <a href={search} target="_blank" rel="noopener noreferrer" className="btn-secondary rounded p-2 inline-flex items-center gap-2 text-sm">
            Find on Ultimate Guitar <ExternalLink size={14} />
          </a>
        )}
      </div>
      <textarea ref={box} aria-label="Paste a chord sheet" rows={5} maxLength={100000} value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { const raw = e.clipboardData?.getData("text/plain"); if (raw) { e.preventDefault(); use(raw); } }}
        placeholder={"G           D\nPaste the chord sheet here\nC           G\nchords above the words"}
        className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 font-mono text-sm" />
      {text.trim() && <button type="button" className="btn-secondary rounded p-2 text-sm" onClick={() => use(text)}>Use this sheet</button>}
    </div>
  );
}
