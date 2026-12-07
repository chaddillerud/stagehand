import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const day = (iso) => { try { return new Date(iso).toLocaleDateString(); } catch { return ""; } };

// Songs deleted in the last 30 days, each restorable (back into the set lists it was in, at the same position).
export default function RecentlyDeleted({ className = "" }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(() => axios.get(`${API}/deleted-songs`).then(({ data }) => setRows(data)).catch(() => setRows(null)), []);
  useEffect(() => { load(); }, [load]);
  if (!rows) return null;
  const restore = async (row) => {
    setBusy(row.id);
    try {
      const { data } = await axios.post(`${API}/deleted-songs/${encodeURIComponent(row.id)}/restore`);
      toast.success(data.message);
      await load();
    } catch (e) {
      toast.error(typeof e.response?.data?.detail === "string" ? e.response.data.detail : "Could not restore the song");
    } finally { setBusy(""); }
  };
  return (
    <section className={className} data-testid="recently-deleted">
      <h2 className="text-xl font-bold">Recently deleted songs</h2>
      {rows.length === 0
        ? <p className="text-sm text-zinc-400">Nothing deleted in the last 30 days.</p>
        : <ul className="divide-y divide-zinc-800">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{r.name}{r.artist ? <span className="text-zinc-400"> · {r.artist}</span> : null}
                  <span className="block text-xs text-zinc-500">Deleted {day(r.deleted_at)}{r.setlists ? ` · was in ${r.setlists} set list${r.setlists === 1 ? "" : "s"}` : ""}{r.recording ? " · recording kept" : ""}</span></span>
                <button className="rounded border border-amber-400 px-3 min-h-11 text-sm text-amber-300 disabled:opacity-50" disabled={!!busy} onClick={() => restore(r)}>
                  {busy === r.id ? "Restoring…" : "Restore"}
                </button>
              </li>
            ))}
          </ul>}
      <p className="text-xs text-zinc-500">Kept for 30 days. Deleted songs are not in backups.</p>
    </section>
  );
}
