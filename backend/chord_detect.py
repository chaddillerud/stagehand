"""Lightweight draft chord, key and tempo detection for uploaded recordings.

Numpy + ffmpeg only (both already in the image); sized for a 1 GB shared-CPU VM.
Method: log-frequency chroma with a separate bass chroma -> major/minor triad
template scores -> Viterbi smoothing with a switching penalty -> segments.
Output is a *draft* for a musician to verify by ear, never ground truth.
"""
from __future__ import annotations

import difflib
import re
import subprocess
from dataclasses import dataclass

import numpy as np

SR = 11025
FRAME = 4096
HOP = 2048
MAX_SECONDS = 600
SWITCH_PENALTY = 4.0  # in per-frame z-score units (~1-2 frames of clear evidence)
NO_CHORD_Z = 1.0
SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
FLAT_KEYS = {'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Dm', 'Gm', 'Cm', 'Fm', 'Bbm', 'Ebm'}
# Krumhansl-Kessler key profiles.
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


@dataclass
class ChordSegment:
    start: float
    end: float
    root: int | None  # pitch class, None = no chord
    minor: bool = False

    def name(self, flats: bool = False) -> str:
        if self.root is None:
            return 'N'
        return (FLATS if flats else SHARPS)[self.root] + ('m' if self.minor else '')


@dataclass
class Analysis:
    segments: list[ChordSegment]
    key: str
    tempo: int | None
    flats: bool

    def chord_at(self, t: float) -> str:
        for s in self.segments:
            if s.start <= t < s.end:
                return s.name(self.flats)
        return 'N'


def decode(path: str, sr: int = SR, max_seconds: int = MAX_SECONDS) -> np.ndarray:
    """Decode any ffmpeg-readable file to mono float32. Bounded length and memory."""
    proc = subprocess.run(
        ['ffmpeg', '-nostdin', '-v', 'error', '-i', path, '-t', str(max_seconds), '-ac', '1', '-ar', str(sr), '-f', 'f32le', 'pipe:1'],
        capture_output=True, timeout=120, check=False,
    )
    if proc.returncode != 0:
        raise ValueError('Audio could not be decoded')
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def _pitch_map(sr: int, lo: float, hi: float) -> np.ndarray:
    freqs = np.fft.rfftfreq(FRAME, 1 / sr)
    mapping = np.zeros((12, len(freqs)), dtype=np.float32)
    ok = (freqs >= lo) & (freqs <= hi)
    midi = np.round(69 + 12 * np.log2(freqs[ok] / 440.0)).astype(int)
    mapping[midi % 12, np.nonzero(ok)[0]] = 1.0
    return mapping


def _spectrogram(y: np.ndarray) -> np.ndarray:
    if len(y) < FRAME:
        y = np.pad(y, (0, FRAME - len(y)))
    n = 1 + (len(y) - FRAME) // HOP
    window = np.hanning(FRAME).astype(np.float32)
    frames = np.lib.stride_tricks.as_strided(y, shape=(n, FRAME), strides=(y.strides[0] * HOP, y.strides[0]))
    out = np.empty((n, FRAME // 2 + 1), dtype=np.float32)
    for i in range(0, n, 128):  # chunked to bound peak memory on small VMs
        out[i:i + 128] = np.abs(np.fft.rfft(frames[i:i + 128] * window, axis=1))
    return out  # (n, bins)


def _templates() -> tuple[np.ndarray, list[tuple[int, bool]]]:
    rows, labels = [], []
    for minor in (False, True):
        for root in range(12):
            t = np.zeros(12)
            t[[root, (root + (3 if minor else 4)) % 12, (root + 7) % 12]] = [1.0, 0.8, 0.8]
            rows.append(t / np.linalg.norm(t))
            labels.append((root, minor))
    return np.array(rows), labels


def _viterbi(scores: np.ndarray, switch_penalty: float) -> np.ndarray:
    n, k = scores.shape
    best = scores[0].copy()
    back = np.zeros((n, k), dtype=np.int32)
    for i in range(1, n):
        stay = best
        jump = best.max() - switch_penalty
        jump_from = int(best.argmax())
        choose_jump = jump > stay
        back[i] = np.where(choose_jump, jump_from, np.arange(k))
        best = np.where(choose_jump, jump, stay) + scores[i]
    path = np.zeros(n, dtype=np.int32)
    path[-1] = int(best.argmax())
    for i in range(n - 1, 0, -1):
        path[i - 1] = back[i, path[i]]
    return path


def estimate_key(chroma_total: np.ndarray) -> tuple[str, bool]:
    if not np.any(chroma_total):
        return '', False
    best, label = -2.0, ''
    for root in range(12):
        for minor, profile in ((False, MAJOR_PROFILE), (True, MINOR_PROFILE)):
            r = np.corrcoef(chroma_total, np.roll(profile, root))[0, 1]
            if r > best:
                best, label = r, (root, minor)
    root, minor = label
    sharp_name = SHARPS[root] + ('m' if minor else '')
    flat_name = FLATS[root] + ('m' if minor else '')
    flats = flat_name in FLAT_KEYS
    return (flat_name if flats else sharp_name), flats


MAJOR_DIATONIC = {(0, False): 1.3, (5, False): 1.0, (7, False): 1.0, (2, True): 0.8, (4, True): 0.8, (9, True): 0.8}
MINOR_DIATONIC = {(0, True): 1.3, (5, True): 1.0, (7, True): 0.8, (7, False): 1.0, (3, False): 1.0, (8, False): 1.0, (10, False): 1.0}


def key_from_chords(segments: list[ChordSegment]) -> tuple[str, bool] | None:
    """Score each key by how much detected-chord time is diatonic to it, with a tonic bonus.

    More robust than raw chroma, whose harmonics inflate every chord's fifth and pull toward the dominant.
    """
    chords = [(s.root, s.minor, s.end - s.start) for s in segments if s.root is not None]
    if not chords:
        return None
    best, label = None, None
    for root in range(12):
        for minor, table in ((False, MAJOR_DIATONIC), (True, MINOR_DIATONIC)):
            score = sum(d * table.get(((r - root) % 12, m), -0.5) for r, m, d in chords)
            if chords[-1][0] == root and chords[-1][1] == minor:
                score += 0.5 * chords[-1][2]  # songs usually resolve to the tonic
            if best is None or score > best + 1e-9:
                best, label = score, (root, minor)
    root, minor = label
    flat_name = FLATS[root] + ('m' if minor else '')
    flats = flat_name in FLAT_KEYS
    return (flat_name if flats else SHARPS[root] + ('m' if minor else '')), flats


def _frame_power(y: np.ndarray, size: int, hop: int, n: int) -> np.ndarray:
    """Mean power of n frames via a cumulative sum: O(len(y)) memory, no frame matrix."""
    sq = np.concatenate([[0.0], np.cumsum(np.asarray(y, dtype=np.float64) ** 2)])
    starts = np.arange(n) * hop
    ends = np.minimum(starts + size, len(y))
    return (sq[ends] - sq[starts]) / size


def estimate_tempo(y: np.ndarray, sr: int = SR) -> int | None:
    """Onset-energy autocorrelation on a fine hop (~11.6 ms), with sub-frame peak interpolation."""
    hop, size = 128, 512
    n = (len(y) - size) // hop
    if n < 64:
        return None
    env = np.log1p(1000 * _frame_power(y, size, hop, n))
    flux = np.maximum(np.diff(env), 0)
    if not np.any(flux):
        return None
    flux = flux - flux.mean()
    ac = np.fft.irfft(np.abs(np.fft.rfft(flux, 2 * len(flux))) ** 2)[:len(flux)]
    fps = sr / hop
    lo, hi = int(fps * 60 / 200), int(fps * 60 / 50)
    if hi + 1 >= len(ac) or lo < 2:
        return None
    lag = lo + int(np.argmax(ac[lo:hi + 1]))
    a, b, c = ac[lag - 1], ac[lag], ac[lag + 1]
    denom = a - 2 * b + c
    exact = lag + (0.5 * (a - c) / denom if denom else 0.0)
    bpm = 60 * fps / exact
    while bpm < 70:
        bpm *= 2
    while bpm > 180:
        bpm /= 2
    return int(round(bpm))


def analyze(y: np.ndarray, sr: int = SR, min_segment: float = 0.9) -> Analysis:
    y = np.asarray(y, dtype=np.float32)
    spec = _spectrogram(y)
    chroma = spec @ _pitch_map(sr, 110, 2000).T
    bass = spec @ _pitch_map(sr, 40, 250).T
    chroma = np.log1p(100 * chroma / (chroma.max() or 1))
    bass = np.log1p(100 * bass / (bass.max() or 1))
    # Loudness gate on the time-domain RMS per frame (about -20 dB below the loud passages).
    n = spec.shape[0]
    rms = np.sqrt(_frame_power(y, FRAME, HOP, n))
    quiet = rms < 0.1 * (np.percentile(rms, 95) or 1)
    norm = chroma / (np.linalg.norm(chroma, axis=1, keepdims=True) + 1e-9)
    bnorm = bass / (bass.max(axis=1, keepdims=True) + 1e-9)
    templates, labels = _templates()
    roots = np.array([r for r, _ in labels])
    raw = norm @ templates.T + 0.25 * bnorm[:, roots]
    # Dense mixes give small absolute differences between triads, so compare each frame's
    # candidates relative to that frame's own spread (z-scores), then smooth over time.
    spread = raw.std(axis=1, keepdims=True)
    scores = (raw - raw.mean(axis=1, keepdims=True)) / (spread + 1e-9)
    # A flat (noise-like) chroma matches every triad about equally; require a clear winner.
    peaked = (raw.max(axis=1) - raw.mean(axis=1)) > 0.08
    no_chord = np.where(quiet | ~peaked, scores.max(axis=1) + 1.0, NO_CHORD_Z)[:, None]
    scores = np.hstack([scores, no_chord])
    seconds_per_frame = HOP / sr
    path = _viterbi(scores, switch_penalty=SWITCH_PENALTY)
    labels = labels + [(None, False)]

    segments: list[ChordSegment] = []
    for i, state in enumerate(path):
        root, minor = labels[state]
        start = i * seconds_per_frame
        if segments and segments[-1].root == root and segments[-1].minor == minor:
            segments[-1].end = start + seconds_per_frame
        else:
            segments.append(ChordSegment(start, start + seconds_per_frame, root, minor))
    segments = _merge_short(segments, min_segment)
    key, flats = key_from_chords(segments) or estimate_key((chroma[~quiet] if (~quiet).any() else chroma).sum(axis=0))
    return Analysis(segments, key, estimate_tempo(y, sr), flats)


def _merge_short(segments: list[ChordSegment], min_len: float) -> list[ChordSegment]:
    out: list[ChordSegment] = []
    for s in segments:
        if out and (s.end - s.start) < min_len:
            out[-1].end = s.end
        elif out and out[-1].root == s.root and out[-1].minor == s.minor:
            out[-1].end = s.end
        else:
            out.append(ChordSegment(s.start, s.end, s.root, s.minor))
    if len(out) > 1 and (out[0].end - out[0].start) < min_len:
        out[1].start = out[0].start
        out.pop(0)
    return out


def whisper_timings(response) -> tuple[str, list[dict], list[dict]]:
    """Normalize a Whisper verbose_json response (SDK object, dict or plain text) to (text, words, lines)."""
    if isinstance(response, str):
        return response.strip(), [], []
    get = lambda o, k, d=None: o.get(k, d) if isinstance(o, dict) else getattr(o, k, d)  # noqa: E731
    text = get(response, 'text', '') or ''
    words = [{'word': str(get(w, 'word', '')), 'start': float(get(w, 'start', 0) or 0), 'end': float(get(w, 'end', 0) or 0)} for w in (get(response, 'words') or [])]
    lines = [{'start': float(get(s, 'start', 0) or 0), 'end': float(get(s, 'end', 0) or 0)} for s in (get(response, 'segments') or [])]
    return str(text).strip(), words, lines


def chordpro(analysis: Analysis, words: list[dict] | None, lines: list[dict] | None, gap: float = 4.0) -> str:
    """Place detected chords above transcribed words using Whisper word timestamps.

    words: [{'word','start','end'}]; lines: [{'start','end'}] (Whisper segments).
    Instrumental gaps longer than `gap` seconds become chord-only lines.
    """
    words = [w for w in (words or []) if str(w.get('word', '')).strip()]
    if not words:
        return chords_only(analysis)
    groups: list[list[dict]] = []
    if lines:
        for ln in lines:
            group = [w for w in words if ln['start'] - 0.05 <= w['start'] < ln['end'] + 0.05 and not any(w is x for g in groups for x in g)]
            if group:
                groups.append(group)
        leftover = [w for w in words if not any(w is x for g in groups for x in g)]
        if leftover:
            groups.append(leftover)
            groups.sort(key=lambda g: g[0]['start'])
    else:
        groups = [words[i:i + 8] for i in range(0, len(words), 8)]
    return render(analysis, [{'words': g} for g in groups], gap)


def chords_only(analysis: Analysis) -> str:
    names = [s.name(analysis.flats) for s in analysis.segments if s.root is not None]
    return '\n'.join(' '.join(f'[{n}]' for n in names[i:i + 4]) for i in range(0, len(names), 4))


def render(analysis: Analysis, groups: list[dict], gap: float = 4.0) -> str:
    """groups: [{'words': [{'word','start','end'}], 'blank_before': bool, 'label': str|None}] in sung order."""
    chords = [s for s in analysis.segments if s.root is not None]
    name = lambda s: s.name(analysis.flats)  # noqa: E731

    def chord_line(start: float, end: float, current: str | None) -> str:
        # A small margin keeps a chord that starts with the first word off the intro line.
        names = []
        for s in chords:
            if s.end > start + 0.25 and s.start < end - 0.25 and name(s) != (names[-1] if names else current):
                names.append(name(s))
        return ' '.join(f'[{n}]' for n in names)

    out: list[str] = []
    previous_end, last = 0.0, None
    for group in groups:
        sung = [w for w in group.get('words') or [] if str(w.get('word', '')).strip()]
        if group.get('blank_before') and out and out[-1] != '':
            out.append('')
        if group.get('label'):
            out.append('{c: %s}' % group['label'])
        if not sung:
            continue
        start = float(sung[0]['start'])
        if start - previous_end >= gap:
            instrumental = chord_line(previous_end, start, last)
            if instrumental:
                out.append(instrumental)
                last = instrumental.split('[')[-1].rstrip('] ')
        parts = []
        for j, w in enumerate(sung):
            c = analysis.chord_at(float(w['start']) + 0.05)
            text = str(w['word']).strip()
            if c != 'N' and (c != last or j == 0):
                parts.append(f'[{c}]{text}')
                last = c
            else:
                parts.append(text)
        out.append(' '.join(parts))
        previous_end = max(previous_end, float(sung[-1].get('end', sung[-1]['start'])))
    end = analysis.segments[-1].end if analysis.segments else previous_end
    if end - previous_end >= gap:
        outro = chord_line(previous_end, end, last)
        if outro:
            out.append(outro)
    while out and out[-1] == '':
        out.pop()
    return '\n'.join(out)


# --- Merging detected chords with lyrics the musician already has -------------------------------

_LABEL = re.compile(r"^[\[(]?\s*((?:pre-?\s?)?chorus|verse|bridge|intro|outro|solo|instrumental|refrain|hook|interlude|tag|break|coda|breakdown)\b[^\]\)]{0,20}[\])]?\s*:?\s*$", re.I)
_BRACKETED = re.compile(r"^\s*[\[{].*[\]}]\s*$")


def _norm(word: str) -> str:
    return re.sub(r"[^a-z0-9]", '', word.lower().replace('\u2019', "'"))


def lyric_groups(lyrics: str) -> list[dict]:
    """Split stored lyrics into sung lines; keep stanza breaks and section labels (Chorus, Verse 2...)."""
    groups: list[dict] = []
    blank, label = False, None
    for raw in str(lyrics or '').replace('\r\n', '\n').replace('\r', '\n').split('\n'):
        text = raw.strip()
        if not text:
            blank = bool(groups) or label is not None
            continue
        if _LABEL.match(text) or _BRACKETED.match(text):
            if label is not None:  # two labels in a row: keep the first as a label-only group
                groups.append({'words': [], 'blank_before': blank, 'label': label})
                blank = False
            label = text.strip('[](){}: ').strip() or None
            continue
        # Lyric brackets would read as chords in ChordPro.
        text = text.replace('[', '(').replace(']', ')').replace('{', '(').replace('}', ')')
        groups.append({'words': [{'word': w} for w in text.split()], 'blank_before': blank, 'label': label})
        blank, label = False, None
    if label is not None:
        groups.append({'words': [], 'blank_before': blank, 'label': label})
    return groups


def align_timings(groups: list[dict], sung: list[dict]) -> float:
    """Give every lyric word a time from Whisper's words (sequence alignment, interpolation between matches).

    Returns the share of lyric words matched to sung words (0 when nothing matched; timings untouched then).
    """
    lyric = [w for g in groups for w in g['words']]
    sung = [w for w in sung if _norm(str(w.get('word', '')))]
    if not lyric or not sung:
        return 0.0
    a = [_norm(w['word']) for w in lyric]
    b = [_norm(str(w['word'])) for w in sung]
    times: dict[int, tuple[float, float]] = {}
    for block in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        for k in range(block.size):
            s = sung[block.b + k]
            times[block.a + k] = (float(s['start']), float(s.get('end', s['start'])))
    if not times:
        return 0.0
    known = sorted(times)
    for i, w in enumerate(lyric):
        if i in times:
            w['start'], w['end'] = times[i]
            continue
        before = max((k for k in known if k < i), default=None)
        after = min((k for k in known if k > i), default=None)
        if before is not None and after is not None:
            t0, t1 = times[before][1], times[after][0]
            frac = (i - before) / (after - before)
            w['start'] = t0 + (t1 - t0) * frac
        elif before is not None:
            w['start'] = times[before][1] + 0.4 * (i - before)
        else:
            w['start'] = max(0.0, times[after][0] - 0.4 * (after - i))
        w['end'] = w['start'] + 0.3
    return len(times) / len(lyric)


def spread_timings(groups: list[dict], start: float, end: float) -> None:
    """No timings available: spread lyric lines evenly across the sung part of the recording."""
    lines = [g for g in groups if g['words']]
    if not lines or end <= start:
        return
    step = (end - start) / len(lines)
    for i, g in enumerate(lines):
        n = len(g['words'])
        for j, w in enumerate(g['words']):
            w['start'] = start + step * (i + j / n)
            w['end'] = w['start'] + step / n


def merge_lyrics(analysis: Analysis, lyrics: str, sung: list[dict] | None) -> tuple[str, str]:
    """Chart of the musician's own lyrics with detected chords. Returns (chordpro, placement).

    placement: 'timed' (chords follow the singing), 'approximate' (lines spread evenly; no usable timings),
    'chords-only' (no lyrics at all).
    """
    groups = lyric_groups(lyrics)
    if not any(g['words'] for g in groups):
        if sung:
            return chordpro(analysis, sung, None), 'timed'
        return chords_only(analysis), 'chords-only'
    if sung and align_timings(groups, sung) >= 0.3:
        return render(analysis, groups), 'timed'
    chords = [s for s in analysis.segments if s.root is not None]
    first = chords[0].start if chords else 0.0
    last = chords[-1].end if chords else (analysis.segments[-1].end if analysis.segments else 0.0)
    length = last - first
    # Leave room for an intro and outro; the musician corrects the rest.
    spread_timings(groups, first + 0.08 * length, last - 0.08 * length)
    return render(analysis, groups), 'approximate'


_CHORD_TOKEN = re.compile(r"\[([A-G][#b]?[^\]\s]{0,12})\]")


def chart_chords(chart: str) -> list[str]:
    """The chord sequence of a ChordPro chart ([G], [Am7] ...), section labels and lyrics ignored."""
    return _CHORD_TOKEN.findall(chart or "")


def draft_agreement(draft: str, final: str) -> dict:
    """How much of an automatic chord draft survived the musician's corrections.

    Chords are compared in order (an edit-distance alignment), so moved, replaced, added and removed chords all
    count against the draft. Returns kept (draft chords still in place), draft and final counts, and score 0..1."""
    import difflib
    a, b = chart_chords(draft), chart_chords(final)
    if not a:
        return {"kept": 0, "draft": 0, "final": len(b), "score": None}
    kept = sum(block.size for block in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_matching_blocks())
    return {"kept": kept, "draft": len(a), "final": len(b), "score": round(2 * kept / (len(a) + len(b)), 3)}
