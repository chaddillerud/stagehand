// Restore only an exact occurrence from the same saved snapshot.
export function restoreOfflineIndex(snapshot, saved) {
  if (!snapshot || !Array.isArray(snapshot.songs) || !saved || !Number.isInteger(saved.index) || saved.index < 0 || saved.index >= snapshot.songs.length) return 0;
  if (typeof snapshot.savedAt !== 'string' || !snapshot.savedAt || saved.savedAt !== snapshot.savedAt) return 0;
  const song = snapshot.songs[saved.index];
  return song?.id && song.id === saved.songId ? saved.index : 0;
}
export function offlineSessionRecord(snapshot, index, songId) {
  if (!snapshot?.savedAt || !Number.isInteger(index) || index < 0 || !songId || snapshot.songs?.[index]?.id !== songId) return null;
  return {index, songId, savedAt:snapshot.savedAt};
}
