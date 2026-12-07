import {test} from 'node:test';
import assert from 'node:assert/strict';
import {songStructure,foldRepeats,partKind} from '../src/songStructure.mjs';
import {chartOptions} from '../src/chords.mjs';

const chart = `[Intro]
[G] [D] [G] [D]
[Verse 1]
[G]Words here [D]more words
[Em]And then [C]some
[G]Words here [D]more words
[Em]And then [C]some
[Chorus]
[C]Sing it [G]loud
[D]Sing it [G]proud
[Verse 2]
[G]Second verse [D]words
[Chorus]
[C]Sing it [G]loud
[Chorus]
[C]Sing it [G]loud
[Outro]
[G]`;

test('parts with folded chords and the running order', () => {
  const s = songStructure(chart);
  assert.deepEqual(s.parts.map(p => [p.name, p.chords.join(' '), p.times]),
    [['Intro', 'G D', 2], ['Verse', 'G D Em C', 2], ['Chorus', 'C G D G', 1], ['Outro', 'G', 1]]);
  assert.deepEqual(s.flow.map(f => `${f.name}${f.count > 1 ? ' x' + f.count : ''}`), ['Intro', 'Verse', 'Chorus', 'Verse', 'Chorus x2', 'Outro']);
});

test('chords follow the performance key', () => {
  const s = songStructure(chart, chartOptions('G', 'A'));
  assert.equal(s.parts[0].chords.join(' '), 'A E');
});

test('ChordPro sections and (x2) markers', () => {
  const s = songStructure('{soc}\n[A]la [E]la\n{eoc}\n{c: Bridge (x2)}\n[F#m]oh [D]oh');
  assert.deepEqual(s.parts.map(p => p.name), ['Chorus', 'Bridge']);
  assert.deepEqual(s.flow, [{name: 'Chorus', count: 1}, {name: 'Bridge', count: 2}]);
});

test('charts without part labels get no structure; lyric lines are not headers', () => {
  assert.equal(songStructure('[G]Just a [D]song\n[C]with no [G]parts'), null);
  assert.equal(songStructure('Verse of my life:\n[G]words'), null);
  assert.equal(songStructure(''), null);
});

test('helpers', () => {
  assert.deepEqual(foldRepeats(['A', 'B', 'A', 'B', 'A', 'B']), {chords: ['A', 'B'], times: 3});
  assert.deepEqual(foldRepeats(['A', 'B', 'A']), {chords: ['A', 'B', 'A'], times: 1});
  assert.equal(partKind('Verse 2'), 'Verse');
  assert.equal(partKind('Chorus (x2)'), 'Chorus');
});
