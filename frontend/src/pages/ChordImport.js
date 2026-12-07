import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { readSend, songFromTitle, matchSong, coversNeeding } from "../chordSend.mjs";
import { pastedSheet, ugSource } from "../musicImport.mjs";
import { useBandFocus } from "../components/BandFocus";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const STASH = "stagehand-chord-send";
const NEW = "__new__";
const KEY = /^[A-G][#b]?m?$/;

// Where "Send to Stagehand" lands: the chord sheet from the page the player was viewing, matched to a song, saved in one click.
export default function ChordImport() {
  const focus = useBandFocus();
  const [sent] = useState(() => {
    const fromHash = readSend(window.location.hash);
    if (fromHash) {
      sessionStorage.setItem(STASH, JSON.stringify(fromHash));
      window.history.replaceState(null, "", window.location.pathname); // the sheet does not stay in the address bar or history
      return fromHash;
    }
    try { return JSON.parse(sessionStorage.getItem(STASH) || "null"); } catch { return null; }
  });
  const sheet = useMemo(() => (sent ? pastedSheet(sent.text) : null), [sent]);
  const guess = useMemo(() => songFromTitle(sent?.title), [sent]);
  const [songs, setSongs] = useState(null);
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState(guess.name);
  const [newArtist, setNewArtist] = useState(guess.artist);
  const [key, setKey] = useState(sheet?.key || "");
  const [replaceLyrics, setReplaceLyrics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    axios.get(`${API}/songs`).then(({ data }) => {
      setSongs(data);
      setTarget(matchSong(data, guess.name, guess.artist) || (guess.name ? NEW : ""));
    }).catch(() => setSongs([]));
  }, [guess]);

  const bandNames = (focus.bands || []).map((b) => b.name);
  const song = songs?.find((s) => s.id === target) || null;
  const needing = useMemo(() => new Set(coversNeeding(songs || [], bandNames).map((r) => r.song.id)), [songs, bandNames.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => [...(songs || [])].sort((a, b) => Number(needing.has(b.id)) - Number(needing.has(a.id)) || String(a.name).localeCompare(String(b.name))), [songs, needing]);
  const remaining = saved ? coversNeeding(songs || [], bandNames).filter((r) => r.song.id !== saved.id).length : 0;

  if (!sent) return (
    <main className="max-w-3xl mx-auto p-6 space-y-3 text-zinc-300">
      <h1 className="text-2xl font-semibold text-white">Send to Stagehand</h1>
      <p>Nothing was sent. On a chord page, click your <b>Send to Stagehand</b> bookmark. <Link className="text-amber-300" to="/covers">Set up the bookmark</Link>.</p>
    </main>
  );

  const save = async () => {
    if (!sheet?.ok || busy) return;
    if (!KEY.test(key)) { toast.error("Set the chord-shape key (for example G or Am)."); return; }
    const source = ugSource(sent.url);
    setBusy(true);
    try {
      let result;
      if (target === NEW) {
        if (!newName.trim()) { toast.error("Song name is required."); return; }
        result = (await axios.post(`${API}/songs`, { name: newName.trim(), artist: newArtist.trim(), lyrics: sheet.lyrics, chord_chart: sheet.chart,
          chart_key: key, performance_display: "chart", tab_source_url: source, bands: focus.name ? [focus.name] : [] })).data;
      } else {
        const current = (await axios.get(`${API}/songs/${target}`)).data; // the latest copy, so nothing saved elsewhere is overwritten
        const payload = { chord_chart: sheet.chart, chart_key: key };
        if (!current.lyrics?.trim() || replaceLyrics) payload.lyrics = sheet.lyrics;
        if ((current.performance_display || "lyrics") === "lyrics") payload.performance_display = "chart";
        if (source && !current.tab_source_url) payload.tab_source_url = source;
        result = (await axios.put(`${API}/songs/${target}`, payload)).data;
      }
      sessionStorage.removeItem(STASH);
      setSongs((list) => [...(list || []).filter((s) => s.id !== result.id), result]);
      setSaved(result);
      toast.success(`Saved chords and lyrics to "${result.name}".`);
    } catch (e) {
      const detail = e.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Could not save the chord sheet");
    } finally { setBusy(false); }
  };

  if (saved) return (
    <main className="max-w-3xl mx-auto p-6 space-y-4 text-zinc-300">
      <h1 className="text-2xl font-semibold text-white">Saved to “{saved.name}”</h1>
      <p>{remaining ? `${remaining} cover${remaining === 1 ? "" : "s"} still need chords or lyrics.` : "Every cover has chords and lyrics."}</p>
      <div className="flex flex-wrap gap-3">
        <button className="btn-secondary rounded p-2" onClick={() => window.close()}>Close this tab</button>
        <Link className="btn-secondary rounded p-2" to={`/song/${saved.id}`}>Open the song</Link>
        <Link className="btn-secondary rounded p-2" to="/covers">Covers list</Link>
      </div>
    </main>
  );

  return (
    <main className="max-w-3xl mx-auto p-6 space-y-4 text-zinc-300">
      <h1 className="text-2xl font-semibold text-white">Chord sheet sent to Stagehand</h1>
      <p className="text-sm text-zinc-400">From: {sent.title || sent.url || "a web page"}</p>
      {!sheet.ok ? (
        <p className="rounded border border-red-500/40 bg-red-500/10 p-3">No chord lines were found in what was sent ({sheet.reason}). Select the chords and words on the page, then click Send to Stagehand again.</p>
      ) : songs === null ? (
        <p role="status"><Loader2 size={16} className="inline animate-spin mr-2" />Loading songs…</p>
      ) : (
        <div className="space-y-4">
          <label className="block">Song
            <select className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2 mt-1" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose a song…</option>
              <option value={NEW}>New song{guess.name ? `: ${guess.name}` : ""}</option>
              {options.map((s) => <option key={s.id} value={s.id}>{needing.has(s.id) ? "• " : ""}{s.name}{s.artist ? ` (${s.artist})` : ""}</option>)}
            </select>
          </label>
          {target === NEW && (
            <div className="grid sm:grid-cols-2 gap-3">
              <label>Name<input className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={300} /></label>
              <label>Artist<input className="block w-full bg-zinc-950 border border-zinc-700 rounded p-2" value={newArtist} onChange={(e) => setNewArtist(e.target.value)} maxLength={300} /></label>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-4">
            <label>Chord-shape key<input className="block w-24 bg-zinc-950 border border-zinc-700 rounded p-2" value={key} onChange={(e) => setKey(e.target.value.trim())} maxLength={8} placeholder="G" /></label>
            <p className="text-sm text-zinc-400">{sheet.lines} chord lines found.</p>
          </div>
          {song?.chord_chart?.trim() && <p className="text-sm text-amber-300">This song already has a chord chart. Saving replaces it.</p>}
          {song?.lyrics?.trim() && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={replaceLyrics} onChange={(e) => setReplaceLyrics(e.target.checked)} />
              Also replace the song's lyrics (otherwise they are kept)</label>
          )}
          <button className="rounded bg-amber-500 px-4 py-2 font-semibold text-black disabled:opacity-50" disabled={!target || busy} onClick={save}>
            {busy && <Loader2 size={14} className="inline animate-spin mr-2" />}Save chords and lyrics
          </button>
          <details className="rounded border border-zinc-800 p-3">
            <summary className="cursor-pointer text-sm">Preview</summary>
            <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap font-mono text-sm">{sheet.chart}</pre>
          </details>
        </div>
      )}
    </main>
  );
}
