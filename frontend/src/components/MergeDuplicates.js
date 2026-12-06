import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const label = (s) => (s.artist ? `${s.name} (${s.artist})` : s.name);

// Songs in the library more than once (same title and artist), and one button to merge them.
// Shown only when there are duplicates; new duplicates are refused by the server.
export default function MergeDuplicates({ onMerged }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => axios.get(`${API}/song-duplicates`).then(({ data }) => setReport(data)).catch(() => setReport(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!report?.extra_copies) return null;

  const merge = async () => {
    if (!window.confirm(`Merge ${report.groups.length} songs that are in the library more than once?\n\nOne copy of each is kept: the one with the recording, or used in the most set lists. Anything only the other copy has (lyrics, chords, links, band repertoire) is copied over, and set lists and rehearsals are updated to use the kept song.`)) return;
    setBusy(true);
    try {
      const { data } = await axios.post(`${API}/song-duplicates/merge`);
      toast.success(data.message);
      await load();
      onMerged?.();
    } catch (e) {
      toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Could not merge the duplicates");
    } finally { setBusy(false); }
  };

  return (
    <div data-testid="merge-duplicates" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-amber-200">
          {report.groups.length === 1 ? "1 song is" : `${report.groups.length} songs are`} in the library more than once.
        </p>
        <button onClick={merge} disabled={busy} data-testid="merge-duplicates-btn"
          className="inline-flex items-center gap-2 rounded border border-amber-400 px-3 py-1.5 text-sm text-amber-300 hover:bg-amber-400/10 disabled:opacity-50">
          {busy && <Loader2 size={14} className="animate-spin" />} Merge duplicates
        </button>
      </div>
      <details className="text-sm text-zinc-400">
        <summary className="cursor-pointer">Which songs</summary>
        <ul className="mt-2 columns-1 sm:columns-2 list-disc pl-5">
          {report.groups.map((g) => <li key={g.keep.id}>{label(g.keep)} × {g.remove.length + 1}</li>)}
        </ul>
      </details>
    </div>
  );
}

// When the server refuses a song that is already in the library, offer to open the existing one.
export function existingSongToast(error, navigate, fallback) {
  const detail = typeof error?.response?.data?.detail === "string" ? error.response.data.detail : "";
  const existing = error?.response?.status === 409 && error.response.headers?.["x-existing-song"];
  if (existing) toast.error(detail, { action: { label: "Open it", onClick: () => navigate(`/song/${existing}`) } });
  else toast.error(detail || error?.message || fallback);
}
