import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Loader2, Music, Upload, X } from "lucide-react";
import YouTubeTrack, { youtubeIdFromUrl } from "./YouTubeTrack";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const btn = "rounded border border-zinc-600 px-3 py-2 text-sm hover:border-amber-400 disabled:opacity-40";

// The song's one practice track: an uploaded recording, or a link (Bandcamp → saved as an MP3; YouTube → played from YouTube).
// Practice Mode and shared set lists play the recording when its file is there, otherwise the YouTube link.
export default function PracticeTrack({ song, audioFile, uploading, inputRef, onFile, onRemoveFile, onSaved }) {
  const [fileState, setFileState] = useState("checking"); // checking | ready | missing
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [youtubeProblem, setYoutubeProblem] = useState("");
  useEffect(() => { setFileState("checking"); }, [audioFile]);
  const video = youtubeIdFromUrl(song?.source_url);
  const bandcamp = /^https:\/\/[^/]*bandcamp\.com\//.test(song?.source_url || "");
  const fileOk = !!audioFile && fileState !== "missing";
  const plays = fileOk ? "the recording" : video && !youtubeProblem ? "the YouTube link (needs internet)" : "";
  const query = [song?.name, song?.artist].filter(Boolean).join(" ");

  const saveLink = async (url) => {
    setBusy(true);
    try {
      const { data } = await axios.put(`${API}/songs/${encodeURIComponent(song.id)}/practice-link`, { url });
      setLink(""); setYoutubeProblem("");
      onSaved(data.song);
      toast.success(data.message);
    } catch (e) {
      toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Could not use that link");
    } finally { setBusy(false); }
  };

  return (
    <div className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-6 space-y-4" data-testid="practice-track">
      <div>
        <h2 className="text-sm font-oswald uppercase tracking-wider text-zinc-500 flex items-center gap-2">
          <Music size={14} className="text-emerald-500" /> Practice track
        </h2>
        <p data-testid="practice-track-plays" className={`text-sm mt-1 ${plays ? "text-emerald-400" : "text-amber-300"}`}>
          {plays ? `Practice Mode plays ${plays}.` : "No practice track yet. Upload the recording, or paste a Bandcamp or YouTube link."}
        </p>
      </div>

      {/* Recording */}
      <input ref={inputRef} type="file" accept=".mp3,.wav,.m4a,.ogg,.flac,.aac,audio/*" onChange={onFile} className="hidden" id="practice-audio-file" data-testid="audio-upload-input" disabled={uploading} />
      {audioFile ? (
        <div className="rounded-lg border border-zinc-800 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-zinc-300">Recording{bandcamp && fileOk ? " (from Bandcamp)" : ""}</span>
            <button data-testid="delete-audio-btn" onClick={onRemoveFile} className="text-zinc-500 hover:text-red-400 p-1" title="Remove recording"><X size={16} /></button>
          </div>
          {fileState === "missing" ? (
            <p className="text-sm text-red-300">This song's recording file is missing from the server (lost in an earlier restore). Upload it again{video ? "; until then Practice Mode uses the YouTube link" : ", or use a link"}.</p>
          ) : (
            <audio controls className="w-full h-10" key={audioFile} preload="metadata"
              onLoadedMetadata={() => setFileState("ready")} onError={() => setFileState("missing")}
              src={`${API}/audio/${encodeURIComponent(audioFile)}`} />
          )}
        </div>
      ) : null}

      {/* Link */}
      {video && (
        <div className="space-y-2">
          <YouTubeTrack key={video} videoId={video} title={`${song.name} on YouTube`} onError={setYoutubeProblem}
            className="w-full max-w-[480px] aspect-video bg-black rounded-lg overflow-hidden" />
          {youtubeProblem
            ? <p data-testid="youtube-problem" className="text-sm text-red-300">{youtubeProblem}</p>
            : <p className="text-xs text-zinc-500">{fileOk ? "Backup: used if the recording is missing." : "Plays in Practice Mode and on shared set lists."}</p>}
        </div>
      )}
      {song?.source_url && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a className="text-amber-300 underline" href={song.source_url} target="_blank" rel="noopener noreferrer">Open on {video ? "YouTube" : bandcamp ? "Bandcamp" : "the original site"}</a>
          <button className="text-zinc-400 underline" disabled={busy} onClick={() => saveLink("")}>Remove link</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="practice-audio-file" className={`${btn} inline-flex items-center gap-2 ${uploading ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
          {uploading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}{uploading ? "Uploading…" : audioFile ? "Replace recording" : "Upload recording"}
        </label>
        <span className="text-xs text-zinc-500">or</span>
        <form className="flex flex-1 min-w-[240px] gap-2" onSubmit={(e) => { e.preventDefault(); if (link.trim()) saveLink(link.trim()); }}>
          <input data-testid="practice-link-input" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} disabled={busy}
            placeholder={song?.source_url ? "Paste a different Bandcamp or YouTube link" : "Paste a Bandcamp or YouTube link"}
            className="flex-1 bg-zinc-950 border border-zinc-700 rounded px-3 py-2 text-sm text-white" />
          <button data-testid="practice-link-save" className={btn + " text-amber-300"} disabled={busy || !link.trim()}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : "Use link"}
          </button>
        </form>
      </div>
      <p className="text-xs text-zinc-500">
        Bandcamp links are saved as an MP3 (works offline). YouTube links play from YouTube.{" "}
        {query && <a className="text-amber-300 underline" target="_blank" rel="noopener noreferrer" href={`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`}>Search YouTube for “{query}”</a>}
      </p>
    </div>
  );
}
