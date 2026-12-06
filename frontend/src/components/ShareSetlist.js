import { useEffect, useState } from "react";
import axios from "axios";
import { toast } from "sonner";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const btn = "rounded border border-zinc-700 px-3 py-2 text-sm hover:border-amber-400 disabled:opacity-40";

// A secret link to a read-only page of this set list with each song's recording. No login needed to open it.
export default function ShareSetlist({ setlistId, disabled }) {
  const [link, setLink] = useState(""), [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
  const base = `${process.env.REACT_APP_BACKEND_URL || window.location.origin}`;
  const url = link ? base + link : "";
  const route = `${API}/setlists/${encodeURIComponent(setlistId)}/share`;

  useEffect(() => {
    if (!setlistId || setlistId === "new") return;
    const c = new AbortController();
    axios.get(route, { signal: c.signal }).then(r => setLink(r.data.path || "")).catch(() => {});
    return () => c.abort();
  }, [route, setlistId]);

  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); toast.success("Share link copied"); }
    catch { toast.message("Copy the link from the box"); }
  };
  const create = async () => {
    setBusy(true);
    try { const { data } = await axios.post(route); setLink(data.path); setOpen(true); await copy(base + data.path); }
    catch (e) { toast.error(e.response?.data?.detail || "Could not create a share link"); }
    finally { setBusy(false); }
  };
  const turnOff = async () => {
    if (!window.confirm("Turn off this share link? Anyone who has it will no longer be able to open the set list or its recordings.")) return;
    setBusy(true);
    try { await axios.delete(route); setLink(""); setOpen(false); toast.success("Share link turned off"); }
    catch (e) { toast.error(e.response?.data?.detail || "Could not turn off the link"); }
    finally { setBusy(false); }
  };

  if (!link) return <button data-testid="share-setlist-btn" className={btn} disabled={disabled || busy} onClick={create} title="Create a link anyone can open to see this set list and play its recordings">Share link</button>;
  return (
    <span className="relative inline-block">
      <button data-testid="share-setlist-btn" className={btn + " text-amber-300"} disabled={busy} onClick={() => setOpen(o => !o)} aria-expanded={open}>Shared ▾</button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-80 rounded border border-zinc-700 bg-zinc-900 p-3 space-y-2 text-sm shadow-lg">
          <p className="text-zinc-300">Anyone with this link can see the set list and play or download its recordings. No login.</p>
          <input readOnly aria-label="Share link" className="w-full bg-zinc-950 border border-zinc-700 rounded p-2 text-xs text-white" value={url} onFocus={e => e.target.select()} />
          <div className="flex flex-wrap gap-2">
            <button className={btn} onClick={() => copy(url)}>Copy</button>
            <a className={btn} href={url} target="_blank" rel="noopener noreferrer">Open</a>
            <button className={btn + " text-red-300"} disabled={busy} onClick={turnOff}>Turn off</button>
          </div>
          <p className="text-xs text-zinc-500">Changes to the set list and songs show up on the shared page right away.</p>
        </div>
      )}
    </span>
  );
}
