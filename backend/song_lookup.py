"""Tempo and length of a released song from Deezer's public catalogue (api.deezer.com, no account or key).

Only song facts are read: title, artist, length and BPM. Never lyrics. The one fixed host goes through
link_import's guarded GET (public addresses only, no redirects, size- and time-bounded).
"""
import json
import re
from urllib.parse import urlencode

import link_import
from song_identity import norm

API = 'https://api.deezer.com'
MAX_BYTES = 512 * 1024
# Versions that are not the band's model of the song: their length and tempo differ from the studio cut.
_ODD_VERSION = re.compile(r'\b(live|remix|acoustic|demo|karaoke|instrumental|edit|version|session|cover|tribute|sped up|slowed)\b', re.I)
_DECORATION = re.compile(r'\s*(?:[(\[][^)\]]*[)\]]|\s-\s.*)$')


def _title_key(title: str) -> str:
    """'Wagon Wheel (Remastered 2011)' and 'Wagon Wheel - Live' compare as 'wagon wheel'."""
    previous = None
    text = str(title or '')
    while text != previous:
        previous, text = text, _DECORATION.sub('', text).strip()
    return norm(text)


def pick(results: list, name: str, artist: str) -> list:
    """Catalogue entries that are this song by this artist, studio versions first."""
    want_title, want_artist = _title_key(name), norm(artist)
    if not want_title or not want_artist:
        return []
    found = []
    for r in results or []:
        if not isinstance(r, dict):
            continue
        their_artist = norm((r.get('artist') or {}).get('name'))
        if _title_key(r.get('title')) != want_title:
            continue
        if not (their_artist == want_artist or their_artist.removeprefix('the ') == want_artist.removeprefix('the ')):
            continue
        found.append(r)
    return sorted(found, key=lambda r: bool(_ODD_VERSION.search(str(r.get('title') or ''))))


def duration_text(seconds) -> str:
    try:
        total = int(seconds)
    except (TypeError, ValueError):
        return ''
    return f'{total // 60}:{total % 60:02d}' if 30 <= total <= 1800 else ''


def tempo_text(bpm) -> str:
    try:
        value = float(bpm)
    except (TypeError, ValueError):
        return ''
    return str(round(value)) if 40 <= value <= 240 else ''


async def _json(path: str, params: dict | None = None) -> dict:
    url = f'{API}{path}' + (f'?{urlencode(params)}' if params else '')
    raw = await link_import._get(url, MAX_BYTES, site='Deezer')
    try:
        data = json.loads(raw)
    except ValueError as exc:
        raise link_import.LinkError('Deezer sent an unreadable answer.') from exc
    if isinstance(data, dict) and data.get('error'):
        raise link_import.LinkError('Deezer could not answer right now. Try again later.')
    return data if isinstance(data, dict) else {}


async def lookup(name: str, artist: str) -> dict:
    """{'duration': 'm:ss' or '', 'tempo': 'NNN' or '', 'title': matched title, 'source': 'Deezer'}; empty values when
    the song is not in the catalogue. Raises link_import.LinkError when Deezer cannot be reached."""
    empty = {'duration': '', 'tempo': '', 'title': '', 'source': 'Deezer'}
    if not (name or '').strip() or not (artist or '').strip():
        return empty
    matches = []
    for query in (f'artist:"{artist}" track:"{name}"', f'{artist} {name}'):
        data = await _json('/search', {'q': query, 'limit': 15})
        matches = pick(data.get('data') or [], name, artist)
        if matches:
            break
    if not matches:
        return empty
    best = matches[0]
    result = {**empty, 'title': str(best.get('title') or ''), 'duration': duration_text(best.get('duration'))}
    # BPM is only on the track itself, and often missing (0): try the next few matching releases.
    for candidate in matches[:3]:
        track = await _json(f"/track/{int(candidate.get('id') or 0)}") if candidate.get('id') else {}
        tempo = tempo_text(track.get('bpm'))
        if tempo:
            result['tempo'] = tempo
            break
    return result
