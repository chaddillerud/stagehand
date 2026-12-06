import test from 'node:test';
import assert from 'node:assert/strict';
import {listenSite,playerHeight} from '../src/listen.mjs';
test('listen sites',()=>{
  assert.equal(listenSite('https://youtu.be/NOtrf8Hb8Ag'),'YouTube');
  assert.equal(listenSite('https://music.apple.com/us/album/x/1?i=2'),'Apple Music');
  assert.equal(listenSite('https://open.spotify.com/track/abc'),'Spotify');
  assert.equal(listenSite('https://x.bandcamp.com/track/y'),'Bandcamp');
  assert.equal(listenSite('https://example.com/song'),'the original site');
  assert.equal(listenSite('http://youtube.com/watch?v=x'),'');
  assert.equal(listenSite('not a link'),'');
});
test('player heights',()=>{
  assert.equal(playerHeight('https://www.youtube-nocookie.com/embed/x'),0);
  assert.equal(playerHeight('https://open.spotify.com/embed/track/x'),152);
  assert.equal(playerHeight('https://evil.test/embed'),null);
  assert.equal(playerHeight(''),null);
});
