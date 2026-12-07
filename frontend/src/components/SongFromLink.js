import { useState } from "react";
import axios from "axios";
import { Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;

// Add a song from a Bandcamp track or YouTube video link: to the library, and optionally to a band's repertoire.
// requireBand: the band is always added (Repertoire page); otherwise it is a choice (song library).
export default function SongFromLink({ bandId = "", bandName = "", requireBand = false, onClose, onDone }) {
  const navigate = useNavigate();
  const [url, setUrl] = useState("");
  const [toBand, setToBand] = useState(!!bandId);
  const [audio, setAudio] = useState(true);
  const [busy, setBusy] = useState(false);
  const addToBand = !!bandId && (requireBand || toBand);
  // YouTube gives details only: its audio is never downloaded, so there is nothing to keep or draft chords from.
  const youtube = /(^|\/\/|\.)(youtube\.com|youtu\.be)(\/|$)/i.test(url.trim());
  const useAudio = audio && !youtube;

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !url.trim()) return;
    setBusy(true);
    try {
      const { data } = await axios.post(`${API}/songs/from-link`, { url: url.trim(), band_id: addToBand ? bandId : "", audio: useAudio });
      const name = `"${data.song.name}"`;
      const band = addToBand ? ` and ${data.added_to_band ? "added to" : "already in"} ${bandName}'s repertoire` : "";
      if (!data.created) toast.success(`${name} was already in your library${band}.`);
      else {
        const extras = [data.lyrics_source === "bandcamp" ? "lyrics from Bandcamp" : data.lyrics_source === "transcribed" ? "transcribed lyrics" : "",
          data.audio_attached ? "practice audio" : "", data.song.chord_chart ? "draft chords (verify by ear)" : ""].filter(Boolean);
        toast.success(`Added ${name} to your library${band}.${extras.length ? " With " + extras.join(", ") + "." : ""}`, { duration: 8000 });
        if (!data.song.lyrics) toast.warning(`${data.site || "The site"} has no lyrics for this song. Paste a chord sheet to add chords and lyrics in one go.`, { duration: 12000, action: { label: "Paste chord sheet", onClick: () => navigate(`/song/${data.song.id}#chord-sheet`) } });
      }
      (data.warnings || []).forEach((w) => toast.warning(w, { duration: 8000 }));
      onDone?.(data);
    } catch (error) {
      const detail = error.response?.data?.detail;
      toast.error(typeof detail === "string" ? detail : "Could not add a song from that link");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-labelledby="song-from-link-title">
      <form onSubmit={submit} className="bg-zinc-900 border border-zinc-700 p-6 max-w-md w-full space-y-4 text-zinc-100">
        <h3 id="song-from-link-title" className="text-2xl font-oswald font-bold uppercase flex items-center gap-2">
          <Link2 size={22} strokeWidth={2} /> Add from link
        </h3>
        <p className="text-zinc-400 text-sm">Paste a Bandcamp track or YouTube video link. Title, artist and length are filled in (plus album, credits and any published lyrics from Bandcamp), and the link becomes the song's practice track.</p>
        <input
          data-testid="song-link-input"
          type="url"
          inputMode="url"
          autoFocus
          required
          placeholder="Bandcamp track or YouTube link"
          className="w-full bg-zinc-950 border border-zinc-700 px-3 py-2 text-sm"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={busy}
        />
        {bandId && !requireBand && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={toBand} onChange={(e) => setToBand(e.target.checked)} disabled={busy} />
            Also add to {bandName}'s repertoire
          </label>
        )}
        {requireBand && <p className="text-sm text-zinc-300">The song goes in your library and in {bandName}'s repertoire.</p>}
        {youtube ? (
          <p className="text-xs text-zinc-500">The YouTube video becomes the practice track: Practice Mode plays it from YouTube (needs internet).</p>
        ) : (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={audio} onChange={(e) => setAudio(e.target.checked)} disabled={busy} />
            <span>Save the Bandcamp recording as the practice track (MP3, works offline) and draft chords, key and tempo from it <span className="text-zinc-500">(takes up to a few minutes)</span></span>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary px-4 py-2 text-sm" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" data-testid="song-link-submit" className="btn-primary px-4 py-2 text-sm flex items-center gap-2" disabled={busy || !url.trim()}>
            {busy && <Loader2 size={16} className="animate-spin" />}{busy ? (useAudio ? "Adding and listening…" : "Adding…") : "Add song"}
          </button>
        </div>
      </form>
    </div>
  );
}
