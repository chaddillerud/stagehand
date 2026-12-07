import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTitle,matchingSongs} from '../src/songMatch.mjs';

test('recording file names reduce to the song title',()=>{
  assert.equal(normalizeTitle('32. bad-ink-v4.mp3'),'bad ink');
  assert.equal(normalizeTitle('Bad Ink'),'bad ink');
  assert.equal(normalizeTitle('07 - Don\u2019t Stop (Final Mix).wav'),'dont stop');
  assert.equal(normalizeTitle('track 3 Highway_61 take 2.m4a'),'highway 61');
  assert.equal(normalizeTitle('1999.mp3'),'1999');
});

test('matching prefers the song that already has lyrics',()=>{
  const songs=[{id:'a',name:'32. bad-ink-v4',lyrics:''},{id:'b',name:'Bad Ink',lyrics:'Yeah, it used to mean something'},{id:'c',name:'Bad Influence',lyrics:'x'}];
  assert.deepEqual(matchingSongs('32. bad-ink-v4.mp3',songs).map(s=>s.id),['b','a']);
  assert.deepEqual(matchingSongs('unknown.mp3',songs),[]);
  assert.deepEqual(matchingSongs('.mp3',songs),[]);
});

test('version words are dropped only from the end, never from inside a title',()=>{
  assert.equal(normalizeTitle('32. bad-ink-v4.mp3'),'bad ink');
  assert.equal(normalizeTitle('Empty Room New Session v2 Mix1 final.wav'),'empty room new session');
  assert.equal(normalizeTitle('Live Wire.mp3'),'live wire');
  assert.equal(normalizeTitle('Master of Puppets (demo).wav'),'master of puppets');
  assert.notEqual(normalizeTitle('The Final Countdown'),normalizeTitle('The Countdown'));
  assert.equal(normalizeTitle('Live'),'live');
});
