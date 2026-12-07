// Lyric lines in time with the song: each line's start, from when its words are sung in the song's recording
// (song.word_times, [[word, seconds], ...], from Whisper). The lyrics may since have been corrected, so the words
// are aligned (longest common subsequence) and lines with no aligned word are placed between their neighbours.

const MAX_WORDS = 1500;
const MIN_COVERAGE = 0.5;
const MIN_LINES = 4;
const PAUSE_MARKER = /\[[^\]:]+:\d+\]/g;

const tokens = text => String(text || '').replace(PAUSE_MARKER, ' ').normalize('NFKC').toLowerCase()
  .replace(/['’`]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Per lyric line: its start in seconds, or null for lines with no words. Null when the timing does not fit these lyrics.
export function lineTimes(lyrics, wordTimes) {
  if (!Array.isArray(wordTimes) || wordTimes.length < 8 || !String(lyrics || '').trim()) return null;
  const lines = String(lyrics).replace(/\r\n?/g, '\n').split('\n');
  const a = []; // lyric words: line index
  lines.forEach((line, i) => tokens(line).forEach(w => a.push({w, line: i})));
  const b = [];
  for (const entry of wordTimes) {
    if (!Array.isArray(entry)) continue;
    const t = Number(entry[1]);
    if (Number.isFinite(t)) tokens(entry[0]).forEach(w => b.push({w, t}));
  }
  if (!a.length || !b.length || a.length > MAX_WORDS || b.length > MAX_WORDS) return null;
  // LCS table, then walk back to pair lyric words with sung words.
  const n = a.length, m = b.length, width = m + 1, table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    table[i * width + j] = a[i].w === b[j].w ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const hits = lines.map(() => []);
  let matched = 0;
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i].w === b[j].w) { matched++; hits[a[i].line].push(b[j].t); i++; j++; }
    else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  // A line starts at its first matched word, unless that word is far ahead of the rest of the line (a common word like "I"
  // matched to an earlier line's copy).
  const first = hits.map(h => { const k = h.findIndex((t, i) => i === h.length - 1 || h[i + 1] - t < 2.5); return k < 0 ? null : h[k]; });
  const worded = lines.map(l => tokens(l).length > 0);
  const timed = first.filter(t => t !== null).length;
  if (matched / n < MIN_COVERAGE || timed < MIN_LINES) return null;
  // Lines with words but no match: spread evenly between the timed lines around them.
  const times = first.slice();
  for (let i = 0; i < times.length; i++) {
    if (times[i] !== null || !worded[i]) continue;
    let p = i - 1; while (p >= 0 && times[p] === null) p--;
    let q = i + 1; while (q < times.length && first[q] === null) q++;
    if (p < 0 || q >= times.length) continue;
    const between = []; for (let k = p + 1; k < q; k++) if (worded[k]) between.push(k);
    between.forEach((k, idx) => { times[k] = times[p] + (first[q] - times[p]) * (idx + 1) / (between.length + 1); });
  }
  return {times, coverage: matched / n};
}

// Cached per song: the teleprompter asks every time its scroll loop restarts.
const cache = new Map();
export function songTiming(song) {
  if (!song?.word_times?.length || !song.lyrics) return null;
  const key = `${song.id}\u0000${song.lyrics}\u0000${song.word_times.length}\u0000${song.word_times[song.word_times.length - 1]?.[1]}`;
  if (!cache.has(key)) { if (cache.size > 50) cache.clear(); cache.set(key, lineTimes(song.lyrics, song.word_times)); }
  return cache.get(key);
}

// Points (y position of a line's top, its start time) for the lines that have a time, in order.
export function timePoints(tops, times) {
  const points = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t === null || !Number.isFinite(tops[i])) continue;
    if (points.length && t < points[points.length - 1].t) continue; // never run backwards
    points.push({y: tops[i], t});
  }
  return points;
}
// Where the focus line should be at time t (between the line being sung and the next), or null before the first line.
export function yAt(points, t) {
  if (!points.length || t < points[0].t) return null;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (t < b.t) return b.t > a.t ? a.y + (b.y - a.y) * (t - a.t) / (b.t - a.t) : a.y;
  }
  return points[points.length - 1].y;
}
// The time matching a focus position y: when the player scrolls by hand, the song clock follows.
export function tAt(points, y) {
  if (!points.length) return 0;
  if (y <= points[0].y) return points[0].t;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (y < b.y) return b.y > a.y ? a.t + (b.t - a.t) * (y - a.y) / (b.y - a.y) : a.t;
  }
  return points[points.length - 1].t;
}
