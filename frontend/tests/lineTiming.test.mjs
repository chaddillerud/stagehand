import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lineTimes, songTiming, timePoints, yAt, tAt} from '../src/lineTiming.mjs';

const sung = 'I told you it was over but I never kicked you out I am guilty of sticking up for myself you never told me you were leaving'
  .split(' ').map((w, i) => [w, 10 + i * 0.5]);

test('each line starts when its first word is sung, after the lyrics were corrected', () => {
  const lyrics = 'I told you it was over\nBut I never kicked you out\n\nI am guilty of standing\nUp for myself\nYou never told me you were leaving';
  const r = lineTimes(lyrics, sung);
  assert.deepEqual(r.times, [10, 13, null, 16, 18.5, 20]);
  assert.ok(r.coverage > 0.9);
});

test('an unmatched line sits between its neighbours', () => {
  const lyrics = 'I told you it was over\nTotally different words here\nI am guilty of sticking\nUp for myself\nYou never told me you were leaving';
  const r = lineTimes(lyrics, sung);
  assert.equal(r.times[2], 16.5); // the stray early "I" is skipped: the line starts at "am"
  assert.equal(r.times[1], (10 + 16.5) / 2);
});

test('timings that do not fit the lyrics are not used', () => {
  assert.equal(lineTimes('Completely other song\nwith other words\nand more\nand more', sung), null);
  assert.equal(lineTimes('I told you', [['I', 1]]), null);
  assert.equal(lineTimes('', sung), null);
  assert.equal(songTiming({id: 'x', lyrics: 'a', word_times: []}), null);
});

test('scroll position follows the song clock and back', () => {
  const points = timePoints([0, 100, 200, 300], [5, 10, null, 20]);
  assert.deepEqual(points, [{y: 0, t: 5}, {y: 100, t: 10}, {y: 300, t: 20}]);
  assert.equal(yAt(points, 2), null);
  assert.equal(yAt(points, 7.5), 50);
  assert.equal(yAt(points, 15), 200);
  assert.equal(yAt(points, 99), 300);
  assert.equal(tAt(points, 200), 15);
  assert.equal(tAt(points, -5), 5);
});
