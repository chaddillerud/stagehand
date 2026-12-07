import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import axios from "axios";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const STALE_DAYS = 14;
const when = (iso) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
export const backupAgeDays = (last, now = Date.now()) => (last ? Math.floor((now - Date.parse(last.created_at)) / 86400000) : null);

export function useBackupStatus() {
  const [status, setStatus] = useState(null);
  useEffect(() => { axios.get(`${API}/backup/status`).then(({ data }) => setStatus(data)).catch(() => setStatus(null)); }, []);
  return status;
}

// Backup page: what the last complete backup held and what one made now would hold.
export function BackupSummary({ status }) {
  if (!status) return null;
  const last = status.last_backup;
  return (
    <div data-testid="backup-summary" className="text-sm space-y-1">
      <p className={last && backupAgeDays(last) <= STALE_DAYS ? "text-emerald-400" : "text-amber-300"}>
        {last ? `Last complete backup: ${when(last.created_at)} (${last.songs} songs, ${last.recordings} recordings).` : "No complete backup has been made from this server yet."}
      </p>
      <p className="text-zinc-400">A backup made now includes {status.recordings} recording{status.recordings === 1 ? "" : "s"}.
        {status.missing_recordings ? ` ${status.missing_recordings} songs point at recordings that are no longer on the server, so no backup can include them; upload them again on each song's Audio tab.` : ""}</p>
    </div>
  );
}

// Library: a quiet reminder when there is no recent complete backup.
export function BackupReminder() {
  const status = useBackupStatus();
  if (!status) return null;
  const age = backupAgeDays(status.last_backup);
  if (age !== null && age <= STALE_DAYS) return null;
  return (
    <p data-testid="backup-reminder" className="text-sm text-amber-300">
      {age === null ? "No complete backup yet." : `Last complete backup was ${age} days ago.`}{" "}
      <Link to="/backup" className="underline">Back up songs, set lists and recordings</Link>
    </p>
  );
}
