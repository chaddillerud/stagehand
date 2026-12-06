"""One song per title and artist: the rule that keeps the library (and so each band's repertoire) free of duplicates.

Titles and artists are compared ignoring case, punctuation, apostrophes and extra spaces, so
"Don't Listen To Me" and "dont listen to me " are the same song. A song with no artist matches the same title
by any artist (it cannot be told apart). Arrangements have their own name, so they are different songs.
Pure functions only, so the rule is unit-tested without a database.
"""
import re
import unicodedata

# Fields copied from a duplicate into the kept song when the kept song has none.
TEXT_FIELDS = ('artist', 'key', 'tempo', 'duration', 'notes', 'lyrics', 'chord_chart', 'chart_key', 'tab_text',
               'tab_source_url', 'tuning', 'capo', 'source_url', 'score_file', 'score_pages')


def norm(value) -> str:
    text = unicodedata.normalize('NFKC', value if isinstance(value, str) else '').casefold()
    text = re.sub(r"['’‘`]", '', text)
    text = re.sub(r'[\W_]+', ' ', text)
    return ' '.join(text.split())


def song_key(name, artist) -> tuple:
    return norm(name), norm(artist)


def same_song(a: tuple, b: tuple) -> bool:
    """a and b are song_key()s. Same title, and the same artist unless either has none."""
    return bool(a[0]) and a[0] == b[0] and (a[1] == b[1] or not a[1] or not b[1])


def find_same(name, artist, songs, exclude_id=None):
    """The first song in songs (dicts with id, name, artist) that is the same song, or None."""
    key = song_key(name, artist)
    for s in songs:
        if s.get('id') != exclude_id and same_song(key, song_key(s.get('name'), s.get('artist'))):
            return s
    return None


def describe(song) -> str:
    name = (song.get('name') or '').strip() or 'Untitled'
    artist = (song.get('artist') or '').strip()
    return f'"{name}" by {artist}' if artist else f'"{name}"'


def duplicate_groups(songs):
    """Groups (lists, 2+) of songs with exactly the same title and artist key. Used for merging existing duplicates;
    a blank artist only groups with other blank artists here, so nothing is merged on a guess."""
    groups = {}
    for s in songs:
        key = song_key(s.get('name'), s.get('artist'))
        if key[0]:
            groups.setdefault(key, []).append(s)
    return [g for g in groups.values() if len(g) > 1]


def keeper_rank(song, audio_ok, uses):
    """Higher is better: a working recording, then most used (set lists, rehearsals, repertoire), then content, then newest."""
    content = sum(1 for f in ('lyrics', 'chord_chart', 'tab_text', 'source_url', 'score_file') if song.get(f))
    return (1 if audio_ok else 0, uses + len(song.get('band_repertoire') or {}), content, str(song.get('updated_at') or ''))


def merged_fields(keep, others, audio_ok):
    """$set values for the kept song: blanks filled from the duplicates, labels and band profiles combined.
    audio_ok(song) says whether a song's recording file is on the server."""
    changes = {}
    for field in TEXT_FIELDS:
        if keep.get(field) in (None, '', [], 0):
            for other in others:
                if other.get(field) not in (None, '', [], 0):
                    changes[field] = other[field]
                    break
    if not audio_ok(keep):
        donor = next((o for o in others if audio_ok(o)), None)
        if donor:
            changes['audio_file'] = donor['audio_file']
    for field in ('bands', 'tags'):
        values = list(dict.fromkeys(v for s in [keep, *others] for v in (s.get(field) or [])))
        if values != list(keep.get(field) or []):
            changes[field] = values
    profiles = dict(keep.get('band_repertoire') or {})
    for other in others:
        for band_id, profile in (other.get('band_repertoire') or {}).items():
            profiles.setdefault(band_id, profile)
    if profiles != (keep.get('band_repertoire') or {}):
        changes['band_repertoire'] = profiles
    return changes


def replace_ids(ids, mapping):
    """A song id list with merged ids pointed at the kept song, keeping only the first appearance of each."""
    out = []
    for sid in ids or []:
        sid = mapping.get(sid, sid)
        if sid not in out:
            out.append(sid)
    return out
