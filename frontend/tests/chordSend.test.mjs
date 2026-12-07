import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bookmarklet,readSend,songFromTitle,matchSong,coversNeeding,SEND_PATH} from '../src/chordSend.mjs';

test('bookmarklet is valid JavaScript aimed at this Stagehand', () => {
  const code = bookmarklet('https://stagehand.example/');
  assert.ok(code.startsWith('javascript:'));
  assert.ok(code.includes(`"https://stagehand.example${SEND_PATH}#"`));
  assert.doesNotThrow(() => new Function(code.slice('javascript:'.length)));
});

test('sent sheet round-trips through the URL fragment; junk is ignored', () => {
  const sent = {v: 1, title: 'X Chords by Y', url: 'https://tabs.ultimate-guitar.com/tab/y/x-chords-1', text: 'G  C\nHello world'};
  assert.deepEqual(readSend('#' + encodeURIComponent(JSON.stringify(sent))), {title: sent.title, url: sent.url, text: sent.text});
  assert.equal(readSend(''), null);
  assert.equal(readSend('#not-json'), null);
  assert.equal(readSend('#' + encodeURIComponent(JSON.stringify({text: '  '}))), null);
  assert.equal(readSend('#' + encodeURIComponent(JSON.stringify({text: 5}))), null);
  assert.equal(readSend('#' + encodeURIComponent(JSON.stringify({text: 'a', title: {x: 1}}))).title, '');
});

test('song and artist from chord page titles', () => {
  assert.deepEqual(songFromTitle('WAGON WHEEL CHORDS (ver 2) by Old Crow Medicine Show @ Ultimate-Guitar.Com'), {name: 'Wagon Wheel', artist: 'Old Crow Medicine Show'});
  assert.deepEqual(songFromTitle('Tennessee Whiskey Chords by Chris Stapleton | Ultimate Guitar'), {name: 'Tennessee Whiskey', artist: 'Chris Stapleton'});
  assert.deepEqual(songFromTitle('Friends In Low Places Official Tab by Garth Brooks'), {name: 'Friends In Low Places', artist: 'Garth Brooks'});
  assert.deepEqual(songFromTitle('Old Crow Medicine Show - Wagon Wheel Chords | AZChords'), {name: 'Wagon Wheel', artist: 'Old Crow Medicine Show'});
  assert.deepEqual(songFromTitle('Some random page'), {name: '', artist: ''});
});

test('matching a sent sheet to a library song', () => {
  const songs = [{id: 'a', name: 'Wagon Wheel', artist: 'Old Crow Medicine Show'}, {id: 'b', name: 'Wagon Wheel', artist: 'Darius Rucker'},
    {id: 'c', name: "Friends in Low Places", artist: 'Garth Brooks'}, {id: 'd', name: 'Solo', artist: ''}];
  assert.equal(matchSong(songs, 'wagon wheel', 'Darius Rucker'), 'b');
  assert.equal(matchSong(songs, 'Wagon Wheel', ''), '');
  assert.equal(matchSong(songs, 'Friends In Low Places', 'The Garth Brooks'), 'c');
  assert.equal(matchSong(songs, 'Solo', 'Anyone'), 'd');
  assert.equal(matchSong(songs, 'Missing', 'X'), '');
});

test('covers needing charts skip the band\'s own songs and finished covers', () => {
  const songs = [
    {id: '1', name: 'B Song', artist: 'Zed', lyrics: '', chord_chart: ''},
    {id: '2', name: 'A Song', artist: 'Abba', lyrics: 'words', chord_chart: ''},
    {id: '3', name: 'Done', artist: 'Abba', lyrics: 'words', chord_chart: '[G]words'},
    {id: '4', name: 'Ours', artist: 'Drunk Uncles', lyrics: '', chord_chart: ''},
    {id: '5', name: 'No artist', artist: '', lyrics: '', chord_chart: ''},
  ];
  const rows = coversNeeding(songs, ['The Drunk Uncles']);
  assert.deepEqual(rows.map(r => r.song.id), ['2', '1']);
  assert.deepEqual(rows.map(r => [r.lyrics, r.chart]), [[false, true], [true, true]]);
});
