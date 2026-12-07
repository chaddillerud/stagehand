"""Unit tests for backend/chord_detect.py using synthesized recordings (no network, no secrets)."""
import os
import re
import shutil
import sys
import tempfile
import wave

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))
import chord_detect as cd  # noqa: E402

SR = cd.SR
NOTE = {n: i for i, n in enumerate(cd.SHARPS)}


def tone(freq, seconds, harmonics=6):
    t = np.arange(int(SR * seconds)) / SR
    y = sum(np.sin(2 * np.pi * freq * h * t) / h for h in range(1, harmonics + 1) if freq * h < SR / 2)
    env = np.minimum(1, np.exp(-t * 0.8) + 0.4)  # plucked-ish decay
    return y * env


def chord(name, seconds=2.0, octave=4):
    minor = name.endswith('m')
    root = NOTE[name.rstrip('m')]
    pcs = [root, root + (3 if minor else 4), root + 7]
    freq = lambda midi: 440 * 2 ** ((midi - 69) / 12)  # noqa: E731
    base = 12 * (octave + 1)
    y = sum(tone(freq(base + p), seconds) for p in pcs)
    y += 0.8 * tone(freq(12 * 3 + root), seconds, harmonics=3)  # bass root
    return y


def song(names, seconds=2.0, lead_in=0.0):
    parts = [np.zeros(int(SR * lead_in))] + [chord(n, seconds) for n in names]
    y = np.concatenate(parts)
    y += np.random.default_rng(1).normal(0, 0.02, len(y))
    return (y / np.abs(y).max() * 0.8).astype(np.float32)


def names(analysis):
    return [s.name(analysis.flats) for s in analysis.segments if s.root is not None]


def test_progression_detected_in_order():
    a = cd.analyze(song(['G', 'C', 'D', 'Em', 'G', 'C', 'D', 'G']))
    assert names(a) == ['G', 'C', 'D', 'Em', 'G', 'C', 'D', 'G'], names(a)
    assert a.key in ('G', 'Em'), a.key


def test_key_is_the_tonic_not_the_dominant():
    # Harmonics reinforce each chord's fifth; raw chroma alone tends to answer D here.
    a = cd.analyze(song(['G', 'C', 'D', 'G']))
    assert a.key == 'G', a.key
    seg = lambda r, m=False, d=2.0: cd.ChordSegment(0, d, r, m)  # noqa: E731
    assert cd.key_from_chords([seg(9, True), seg(5), seg(0), seg(7), seg(9, True)])[0] == 'Am'
    assert cd.key_from_chords([seg(2), seg(7), seg(9), seg(2)]) == ('D', False)
    assert cd.key_from_chords([seg(5), seg(10), seg(0), seg(5)]) == ('F', True)
    assert cd.key_from_chords([cd.ChordSegment(0, 1, None)]) is None


def test_minor_key_and_flat_spelling():
    a = cd.analyze(song(['Dm', 'A#', 'F', 'C', 'Dm', 'A#', 'C', 'Dm']))
    assert a.key in ('Dm', 'F'), a.key
    assert a.flats is True
    assert 'Bb' in names(a) and 'A#' not in names(a), names(a)


def test_silence_is_no_chord_and_does_not_crash():
    a = cd.analyze(np.zeros(SR * 3, dtype=np.float32))
    assert names(a) == []
    assert a.key == ''
    assert cd.chordpro(a, [], []) == ''
    assert cd.analyze(np.zeros(100, dtype=np.float32)).segments  # shorter than one frame


def test_lead_in_silence_is_not_a_chord():
    a = cd.analyze(song(['A', 'E'], lead_in=2.0))
    first = next(s for s in a.segments if s.root is not None)
    assert first.start >= 1.5, first.start
    assert names(a) == ['A', 'E']


def test_tempo_estimate_from_pulses():
    y = np.zeros(SR * 12, dtype=np.float32)
    for beat in np.arange(0, 12, 0.5):  # 120 BPM clicks
        i = int(beat * SR)
        y[i:i + 400] += np.hanning(400).astype(np.float32) * np.sin(np.arange(400) * 0.9).astype(np.float32)
    a = cd.analyze(y)
    assert a.tempo is not None and abs(a.tempo - 120) <= 3, a.tempo


def test_chordpro_places_chords_over_words_and_marks_instrumentals():
    a = cd.Analysis(
        segments=[cd.ChordSegment(0, 4, 7), cd.ChordSegment(4, 6, 0), cd.ChordSegment(6, 12, 2), cd.ChordSegment(12, 20, 4, True)],
        key='G', tempo=100, flats=False)
    words = [{'word': w, 'start': s, 'end': s + 0.4} for w, s in [
        ('Hello', 4.1), ('old', 4.6), ('friend', 6.2), ('of', 6.8), ('mine', 7.3)]]
    lines = [{'start': 4.0, 'end': 8.0}]
    text = cd.chordpro(a, words, lines)
    rows = text.split('\n')
    assert rows[0] == '[G]', rows  # intro before the first lyric
    assert rows[1] == '[C]Hello old [D]friend of mine', rows
    assert rows[2] == '[Em]', rows  # outro after the last lyric


def test_chordpro_without_lyrics_groups_chords():
    a = cd.Analysis([cd.ChordSegment(i, i + 1, r) for i, r in enumerate([7, 0, 2, 7, 9])], 'G', None, False)
    assert cd.chordpro(a, None, None) == '[G] [C] [D] [G]\n[A]'


def test_whisper_timings_accepts_sdk_objects_dicts_and_text():
    class O:
        def __init__(self, **k):
            self.__dict__.update(k)
    sdk = O(text=' Hello friend ', words=[O(word='Hello', start=1.0, end=1.4), O(word='friend', start=1.5, end=2.0)], segments=[O(start=1.0, end=2.0, text='Hello friend')])
    assert cd.whisper_timings(sdk) == ('Hello friend', [{'word': 'Hello', 'start': 1.0, 'end': 1.4}, {'word': 'friend', 'start': 1.5, 'end': 2.0}], [{'start': 1.0, 'end': 2.0}])
    assert cd.whisper_timings({'text': 'x', 'words': None}) == ('x', [], [])
    assert cd.whisper_timings(' plain ') == ('plain', [], [])


def test_decode_with_ffmpeg_when_available():
    if not shutil.which('ffmpeg'):
        print('skip: ffmpeg not installed')
        return
    y = song(['C', 'G'])
    with tempfile.TemporaryDirectory() as d:
        path = os.path.join(d, 'x.wav')
        with wave.open(path, 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes((y * 32767).astype('<i2').tobytes())
        decoded = cd.decode(path)
        assert abs(len(decoded) - len(y)) < SR // 10
        assert names(cd.analyze(decoded)) == ['C', 'G']
        bad = os.path.join(d, 'bad.mp3')
        open(bad, 'wb').write(b'not audio')
        try:
            cd.decode(bad)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid audio must raise')

def _song():
    # Intro G (0-4), verse: C over "Hello old", D over "friend of mine", chorus G then Em, outro Em.
    return cd.Analysis(
        segments=[cd.ChordSegment(0, 4, 7), cd.ChordSegment(4, 6, 0), cd.ChordSegment(6, 10, 2),
                  cd.ChordSegment(10, 13, 7), cd.ChordSegment(13, 24, 4, True)],
        key='G', tempo=100, flats=False)


LYRICS = "[Verse 1]\nHello old friend of mine\n\nChorus:\nSing it back to me\n"
STRIP = re.compile(r'\[[^\]]+\]')


def test_merge_uses_the_musicians_lyrics_and_sung_timings():
    # Whisper mishears one word ("Hollow") and adds a filler ("yeah"); the stored lyrics win.
    sung = [{'word': w, 'start': s, 'end': s + 0.4} for w, s in [
        ('Hollow', 4.1), ('old', 4.6), ('friend', 6.2), ('of', 6.8), ('mine', 7.3),
        ('yeah', 8.5), ('Sing', 10.2), ('it', 10.6), ('back', 13.1), ('to', 13.5), ('me', 14.0)]]
    text, placement = cd.merge_lyrics(_song(), LYRICS, sung)
    assert placement == 'timed'
    assert text.split('\n') == [
        '{c: Verse 1}', '[G]', '[C]Hello old [D]friend of mine', '',
        '{c: Chorus}', '[G]Sing it [Em]back to me'], text  # outro stays on Em: no repeat


def test_merge_without_timings_spreads_lines_and_says_so():
    text, placement = cd.merge_lyrics(_song(), LYRICS, [])
    assert placement == 'approximate'
    rows = text.split('\n')
    lyric_rows = [r for r in rows if r and not r.startswith('{') and STRIP.sub('', r).strip()]
    assert [STRIP.sub('', r) for r in lyric_rows] == ['Hello old friend of mine', 'Sing it back to me'], rows
    assert rows[0] == '{c: Verse 1}' and '' in rows and '{c: Chorus}' in rows, rows
    assert all('[' in r for r in lyric_rows), rows  # every sung line carries chords


def test_merge_with_unrelated_transcript_falls_back_to_approximate():
    sung = [{'word': 'zzz', 'start': 5.0, 'end': 5.3}]
    assert cd.merge_lyrics(_song(), LYRICS, sung)[1] == 'approximate'


def test_merge_without_lyrics_uses_transcript_or_chords_only():
    sung = [{'word': 'Hello', 'start': 4.1, 'end': 4.5}]
    assert cd.merge_lyrics(_song(), '', sung) == ('[G]\n[C]Hello\n[D] [G] [Em]', 'timed')
    assert cd.merge_lyrics(_song(), '  \n', None) == ('[G] [C] [D] [G]\n[Em]', 'chords-only')


def test_lyric_brackets_are_not_read_as_chords():
    groups = cd.lyric_groups('Oh [whispered] yeah\n(x2)')
    assert [w['word'] for w in groups[0]['words']] == ['Oh', '(whispered)', 'yeah']
    assert groups[1]['label'] is None and groups[1]['words'][0]['word'] == '(x2)'


if __name__ == '__main__':
    tests = [v for k, v in sorted(globals().items()) if k.startswith('test_')]
    for t in tests:
        t()
        print('ok', t.__name__)
    print(f'{len(tests)} chord detection tests passed')


import unittest


class DraftAgreementTests(unittest.TestCase):
    def test_untouched_corrected_and_empty(self):
        from chord_detect import draft_agreement, chart_chords
        draft = "{c: Verse}\n[G]Words [C]more [D]words\n[G]End"
        self.assertEqual(chart_chords(draft), ['G', 'C', 'D', 'G'])
        self.assertEqual(draft_agreement(draft, draft)['score'], 1.0)
        fixed = draft_agreement(draft, "[G]Words [Am7]more [D]words\n[G]End")
        self.assertEqual((fixed['kept'], fixed['draft'], fixed['final']), (3, 4, 4))
        self.assertEqual(fixed['score'], 0.75)
        self.assertIsNone(draft_agreement("", "[G]x")['score'])
        self.assertEqual(draft_agreement(draft, "")['score'], 0.0)
