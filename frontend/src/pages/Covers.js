import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import { ExternalLink, Loader2 } from "lucide-react";
import { bookmarklet, coversNeeding } from "../chordSend.mjs";
import { ugSearchUrl } from "../musicImport.mjs";
import { useBandFocus } from "../components/BandFocus";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;

// Covers still missing chords or lyrics, each with a search link, plus the "Send to Stagehand" bookmark that brings a chord
// page the player is viewing into Stagehand in one click.
export default function Covers() {
  const focus = useBandFocus();
  const [songs, setSongs] = useState(null);
  const [failed, setFailed] = useState(false);
  const code = useMemo(() => bookmarklet(window.location.origin), []);
  const load = () => { setFailed(false); axios.get(`${API}/songs`).then(({ data }) => setSongs(data)).catch(() => setFailed(true)); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, []);
  // Refresh when coming back from a tab where a sheet was saved.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const again = () => { if (document.visibilityState === "visible") load(); }; document.addEventListener("visibilitychange", again); return () => document.removeEventListener("visibilitychange", again); }, []);

  const bandNames = (focus.bands || []).map((b) => b.name);
  const rows = useMemo(() => coversNeeding(songs || [], bandNames), [songs, bandNames.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  // React refuses javascript: links, so the bookmark's address is set on the element directly.
  const bookmarkRef = (el) => { if (el) el.setAttribute("href", code); };
  const [filling, setFilling] = useState(false);
  const missingDetails = (songs || []).filter((s) => s.artist?.trim() && (!s.tempo?.trim() || !s.duration?.trim())).length;
  const fillDetails = async () => {
    setFilling(true);
    try {
      const { data } = await axios.post(`${API}/songs/lookup-details`);
      toast.info(data.message);
      // The server works through the list in the background; follow it, then show the result.
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const { data: status } = await axios.get(`${API}/songs/lookup-details`);
        if (!status.running) { toast.success(`Checked ${status.checked} of ${status.total} songs: filled ${status.tempos} tempos and ${status.lengths} lengths.`); break; }
      }
      load();
    }
    catch (e) { toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Could not look up tempos and lengths"); }
    finally { setFilling(false); }
  };
  const copy = () => navigator.clipboard.writeText(code).then(() => toast.success("Bookmark code copied")).catch(() => toast.error("Could not copy. Select the code and copy it."));

  return (
    <main className="max-w-4xl mx-auto p-6 space-y-6 text-zinc-300">
      <div>
        <h1 className="text-2xl font-semibold text-white">Covers needing chords or lyrics</h1>
        <p className="text-sm text-zinc-400">Songs by other artists without a chord chart or lyrics. Stagehand never downloads chord sites: you open the page, and the bookmark or a paste brings in what you are looking at.</p>
      </div>

      {missingDetails > 0 && (
        <section className="rounded-xl border border-zinc-800 p-4 flex flex-wrap items-center gap-3">
          <p className="flex-1 min-w-48 text-sm">{missingDetails} song{missingDetails === 1 ? " has" : "s have"} no tempo or length. Look them up in a public music catalogue (Deezer): only blank fields are filled. New songs are looked up when added.</p>
          <button className="btn-secondary rounded p-2 text-sm" disabled={filling} onClick={fillDetails}>{filling && <Loader2 size={14} className="inline animate-spin mr-2" />}Fill tempo &amp; length</button>
        </section>
      )}

      <section className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
        <h2 className="font-semibold text-white">Send to Stagehand bookmark</h2>
        <ol className="list-decimal pl-5 text-sm space-y-1">
          <li>Drag this button to your bookmarks bar: <a ref={bookmarkRef} onClick={(e) => { e.preventDefault(); toast("Drag it to the bookmarks bar, then click it on a chord page."); }}
            className="ml-1 inline-block rounded bg-amber-500 px-3 py-1 font-semibold text-black cursor-grab">Send to Stagehand</a></li>
          <li>Open a cover's chord page (Find on Ultimate Guitar below) and click the bookmark.</li>
          <li>Stagehand opens with the sheet matched to the song. Click Save, then close the tab.</li>
        </ol>
        <details className="text-sm">
          <summary className="cursor-pointer">No bookmarks bar (phone or tablet)?</summary>
          <p className="mt-2">Bookmark any page, edit the bookmark, and replace its address with this code. On the chord page, type the bookmark's name in the address bar and choose it.</p>
          <div className="mt-2 flex gap-2 items-start">
            <textarea readOnly value={code} rows={3} className="flex-1 bg-zinc-950 border border-zinc-700 rounded p-2 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <button className="btn-secondary rounded p-2" onClick={copy}>Copy</button>
          </div>
        </details>
      </section>

      {failed ? (
        <p>Could not load songs. <button className="text-amber-300 underline" onClick={load}>Try again</button></p>
      ) : songs === null ? (
        <p role="status"><Loader2 size={16} className="inline animate-spin mr-2" />Loading songs…</p>
      ) : !rows.length ? (
        <p>Every cover has chords and lyrics.</p>
      ) : (
        <section className="space-y-2">
          <h2 className="font-semibold text-white">{rows.length} cover{rows.length === 1 ? "" : "s"} to do</h2>
          <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
            {rows.map(({ song, lyrics, chart }) => (
              <li key={song.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="flex-1 min-w-48">
                  <Link to={`/song/${song.id}`} className="font-medium text-white hover:text-amber-300">{song.name}</Link>
                  <span className="text-zinc-400"> · {song.artist}</span>
                  <div className="text-xs text-zinc-500">{[lyrics && "No lyrics", chart && "No chord chart"].filter(Boolean).join(" · ")}</div>
                </div>
                <a href={ugSearchUrl(song.name, song.artist)} target="_blank" rel="noopener noreferrer" className="btn-secondary rounded p-2 text-sm inline-flex items-center gap-1">
                  Find on Ultimate Guitar <ExternalLink size={13} />
                </a>
                <Link to={`/song/${song.id}#chord-sheet`} className="btn-secondary rounded p-2 text-sm">Paste sheet</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
