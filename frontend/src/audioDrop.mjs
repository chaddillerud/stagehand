// Drag-and-drop helpers for "new song from audio". Mirrors the backend allow-list in
// POST /api/songs/from-audio (server.py) and its 50 MB limit.
export const AUDIO_EXTENSIONS=['.mp3','.wav','.m4a','.mp4','.ogg','.flac','.aac'];
export const MAX_AUDIO_BYTES=50*1024*1024;
export const carriesFiles=dt=>!!dt&&Array.from(dt.types||[]).includes('Files');
export const isAudioName=name=>AUDIO_EXTENSIONS.some(ext=>String(name||'').toLowerCase().endsWith(ext));
// Returns {file} for exactly one acceptable recording, otherwise {error} with a message for the musician.
export function pickDroppedAudio(files){
  const list=Array.from(files||[]);
  if(!list.length)return {error:'No file was dropped.'};
  if(list.length>1)return {error:'Drop one recording at a time.'};
  const [file]=list;
  if(!isAudioName(file.name))return {error:`Unsupported file. Use ${AUDIO_EXTENSIONS.join(', ')}.`};
  if(file.size>MAX_AUDIO_BYTES)return {error:'File too large. Maximum size: 50MB.'};
  if(!file.size)return {error:'The file is empty.'};
  return {file};
}
