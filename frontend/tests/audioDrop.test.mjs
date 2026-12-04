import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AUDIO_EXTENSIONS,carriesFiles,isAudioName,pickDroppedAudio,MAX_AUDIO_BYTES} from '../src/audioDrop.mjs';

const f=(name,size=1000)=>({name,size});
test('accepts one supported recording, case-insensitive',()=>{
  for(const n of ['a.mp3','B.WAV','c.m4a','d.flac','e.ogg','f.aac','g.mp4'])assert.equal(pickDroppedAudio([f(n)]).file.name,n);
});
test('rejects nothing, many, wrong type, empty and oversized drops with a clear reason',()=>{
  assert.match(pickDroppedAudio([]).error,/No file/);
  assert.match(pickDroppedAudio(null).error,/No file/);
  assert.match(pickDroppedAudio([f('a.mp3'),f('b.mp3')]).error,/one recording/);
  assert.match(pickDroppedAudio([f('lyrics.pdf')]).error,/Unsupported/);
  assert.match(pickDroppedAudio([f('a.mp3',0)]).error,/empty/);
  assert.match(pickDroppedAudio([f('a.mp3',MAX_AUDIO_BYTES+1)]).error,/too large/);
  assert.equal(isAudioName('song.mp3.exe'),false);
});
test('only file drags activate the drop target (not text or in-page row drags)',()=>{
  assert.equal(carriesFiles({types:['Files']}),true);
  assert.equal(carriesFiles({types:['text/plain']}),false);
  assert.equal(carriesFiles(null),false);
});
test('allow-list matches the backend from-audio endpoint',()=>{
  const server=readFileSync(new URL('../../backend/server.py',import.meta.url),'utf8');
  const block=server.slice(server.indexOf('async def create_song_from_audio'));
  const list=JSON.parse(block.match(/allowed_extensions = (\[[^\]]+\])/)[1].replace(/'/g,'"'));
  assert.deepEqual([...list].sort(),[...AUDIO_EXTENSIONS].sort());
});
