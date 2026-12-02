import test from 'node:test';
import assert from 'node:assert/strict';
import {parseKey,parseChord,transposeChord,chartOptions,chartLines,capoShapes,nashvilleChord,compatibleKeys,relativeMajor,importedKey,chordProExport,transformChord} from '../src/chords.mjs';

test('keys, accidentals, mode and slash bass',()=>{
  assert.equal(parseKey(' B♭ minor ').label,'Bbm');
  assert.equal(parseKey('G major').label,'G');
  assert.equal(parseKey('Dorian'),null);
  assert.equal(compatibleKeys('G','Am'),false);
  assert.equal(transposeChord('G/B',2),'A/C#');
  assert.equal(transposeChord('C#m7b5',1,true),'Dm7b5');
  assert.equal(transposeChord('C6/9',2),'D6/9');
  assert.equal(transposeChord('C7(b9,#11)',2),'D7(b9,#11)');
  assert.equal(transposeChord('Bb',0),'Bb');
});
test('unknown markers and text are preserved',()=>{
  assert.equal(parseChord('Chorus'),null);
  assert.equal(parseChord('Solo:8'),null);
  const rows=chartLines('{title: Example}\n{soc}\n[G]Hello [D/F#]world [Solo:8]\n{eoc}\n[Bridge]\n{unknown: foo}',chartOptions('G','A'));
  assert.equal(rows.length,4);
  assert.equal(rows[0].parts[0].text,'Chorus');
  assert.deepEqual(rows[1].parts.map(x=>x.text),['A','Hello ','E/G#','world [Solo:8]']);
  assert.equal(rows[2].parts[0].text,'[Bridge]');
  assert.equal(rows[3].parts[0].text,'{unknown: foo}');
});
test('capo shapes and Nashville relative-major convention',()=>{
  assert.equal(capoShapes('A',2),'G');
  assert.equal(capoShapes('Bm',2),'Am');
  assert.equal(capoShapes('G',13),'');
  assert.equal(transformChord('G/B',chartOptions('G','A',2)),'G/B');
  assert.equal(nashvilleChord('D/F#','G'),'5/7');
  assert.equal(nashvilleChord('Am','Am'),'6m');
  assert.equal(relativeMajor('Am'),'C');
  assert.equal(nashvilleChord('Bb7','C'),'b7(7)');
  assert.equal(transformChord('Am',chartOptions('Am','Bm',0,'numbers')),'6m');
  assert.equal(transformChord('G',chartOptions('G','Am')),'G');
});
test('ChordPro key import/export; preserve original source otherwise',()=>{
  assert.equal(importedKey('{title: A}\n{key: Bb minor}\n[Bbm]Hello'),'Bbm');
  assert.equal(chordProExport('{title: A}\n{key: G}\n[G]Hello','A'),'{key: A}\n{title: A}\n[G]Hello');
});
