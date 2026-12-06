"""Add a song from a public song link (Bandcamp track pages).

Only fixed public hosts are contacted: the track page on bandcamp.com and its
128 kbps preview stream on bcbits.com. Redirects are refused, every resolved
address must be public, and downloads are size- and time-bounded.
"""
import asyncio
import html
import ipaddress
import json
import re
import socket
from urllib.parse import urlsplit

PAGE_MAX_BYTES = 3 * 1024 * 1024
AUDIO_MAX_BYTES = 50 * 1024 * 1024
TIMEOUT_SECONDS = 30
USER_AGENT = 'Stagehand-song-import/1.0'  # Browser-like agents get a bot challenge page instead of the track

_LABEL = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
_PAGE_HOST = re.compile(rf'^(?:{_LABEL}\.)?bandcamp\.com$')
_AUDIO_HOST = re.compile(rf'^(?:{_LABEL}\.)*bcbits\.com$')
_TRACK_PATH = re.compile(r'^/track/[A-Za-z0-9_-]{1,200}/?$')


class LinkError(Exception):
    """A user-facing reason the link cannot be imported."""


def normalize_link(url: str) -> str:
    """Return the canonical track URL, or raise LinkError explaining what is accepted."""
    raw = (url or '').strip()
    if raw.startswith('http://'):
        raw = 'https://' + raw[len('http://'):]
    elif not raw.startswith('https://'):
        raw = 'https://' + raw
    try:
        parts = urlsplit(raw)
    except ValueError as exc:
        raise LinkError('That is not a valid link.') from exc
    host = (parts.hostname or '').lower()
    if parts.username or parts.password or parts.port not in (None, 443) or not _PAGE_HOST.match(host):
        raise LinkError('Paste a Bandcamp track link, like https://artist.bandcamp.com/track/song-name.')
    if parts.path.startswith('/album/'):
        raise LinkError('That is an album link. Open the song on Bandcamp and paste its track link.')
    if not _TRACK_PATH.match(parts.path):
        raise LinkError('Paste a Bandcamp track link, like https://artist.bandcamp.com/track/song-name.')
    return f'https://{host}{parts.path.rstrip("/")}'


def _seconds_to_duration(value) -> str:
    try:
        total = int(round(float(value)))
    except (TypeError, ValueError):
        return ''
    if total <= 0:
        return ''
    return f'{total // 60}:{total % 60:02d}'


def _text(value) -> str:
    if not isinstance(value, str):
        return ''
    return value.replace('\r\n', '\n').replace('\r', '\n').strip()


def parse_bandcamp(page: str, source_url: str) -> dict:
    """Extract song details from a Bandcamp track page. Raises LinkError if it is not one."""
    match = re.search(r'data-tralbum="([^"]+)"', page)
    if not match:
        raise LinkError('Could not read song details from that Bandcamp page.')
    try:
        data = json.loads(html.unescape(match.group(1)))
    except ValueError as exc:
        raise LinkError('Could not read song details from that Bandcamp page.') from exc
    if data.get('item_type') != 'track' or not data.get('trackinfo'):
        raise LinkError('That Bandcamp page is not a single track.')
    track = data['trackinfo'][0] or {}
    current = data.get('current') or {}
    title = _text(track.get('title')) or _text(current.get('title'))
    if not title:
        raise LinkError('That Bandcamp track has no title.')
    artist = _text(track.get('artist')) or _text(current.get('artist')) or _text(data.get('artist'))
    album = ''
    og = re.search(r'<meta property="og:description" content="([^"]*)"', page)
    if og:
        found = re.search(r'from the album (.+)$', html.unescape(og.group(1)).strip())
        album = found.group(1).strip() if found else ''
    audio_url = ''
    stream = (track.get('file') or {}).get('mp3-128') if isinstance(track.get('file'), dict) else None
    if isinstance(stream, str) and is_allowed_audio_url(stream):
        audio_url = stream
    return {
        'title': title[:300],
        'artist': artist[:300],
        'album': album[:300],
        'duration': _seconds_to_duration(track.get('duration')),
        'lyrics': (_text(track.get('lyrics')) or _text(current.get('lyrics')))[:100000],
        'credits': _text(current.get('credits'))[:2000],
        'audio_url': audio_url,
        'source_url': source_url,
    }


def is_allowed_audio_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return (parts.scheme == 'https' and not parts.username and parts.port in (None, 443)
            and bool(_AUDIO_HOST.match((parts.hostname or '').lower())))


def describe(details: dict) -> str:
    """Song notes recording where the song came from."""
    lines = [f"Added from {details['source_url']}"]
    if details.get('album'):
        lines.append(f"Album: {details['album']}")
    if details.get('credits'):
        lines.append(details['credits'])
    return '\n'.join(lines)


async def _check_public(host: str) -> None:
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise LinkError('Could not reach Bandcamp. Check the link and try again.') from exc
    if not infos or not all(ipaddress.ip_address(info[4][0]).is_global for info in infos):
        raise LinkError('That link does not point to a public Bandcamp server.')


async def _get(url: str, max_bytes: int, sink=None) -> bytes:
    """GET without redirects. Returns the body, or streams it into sink (a binary file)."""
    import aiohttp
    await _check_public(urlsplit(url).hostname)
    timeout = aiohttp.ClientTimeout(total=TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(timeout=timeout, headers={'User-Agent': USER_AGENT}) as session:
        try:
            async with session.get(url, allow_redirects=False) as response:
                if response.status == 404:
                    raise LinkError('Bandcamp says that track does not exist.')
                if response.status != 200:
                    raise LinkError(f'Bandcamp answered {response.status}. Try again later.')
                if (response.content_length or 0) > max_bytes:
                    raise LinkError('That file is too large to import.')
                body = bytearray()
                size = 0
                async for chunk in response.content.iter_chunked(64 * 1024):
                    size += len(chunk)
                    if size > max_bytes:
                        raise LinkError('That file is too large to import.')
                    if sink is None:
                        body.extend(chunk)
                    else:
                        sink.write(chunk)
                return bytes(body)
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            raise LinkError('Could not download from Bandcamp. Try again in a minute.') from exc


async def fetch_details(url: str) -> dict:
    source = normalize_link(url)
    page = await _get(source, PAGE_MAX_BYTES)
    return parse_bandcamp(page.decode('utf-8', errors='replace'), source)


async def download_audio(audio_url: str, sink) -> None:
    if not is_allowed_audio_url(audio_url):
        raise LinkError('That track has no playable audio on Bandcamp.')
    await _get(audio_url, AUDIO_MAX_BYTES, sink)
