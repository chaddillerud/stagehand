"""Add a song from a public song link: a Bandcamp track or a YouTube video.

Only fixed public hosts are contacted: the track page on bandcamp.com and its
128 kbps preview stream on bcbits.com; YouTube's oEmbed endpoint and watch page
on www.youtube.com (details only: YouTube audio is never downloaded). Redirects
are refused, every resolved address must be public, and downloads are size- and
time-bounded.
"""
import asyncio
import html
import ipaddress
import json
import re
import socket
from urllib.parse import urlencode, urlsplit

PAGE_MAX_BYTES = 3 * 1024 * 1024
AUDIO_MAX_BYTES = 50 * 1024 * 1024
TIMEOUT_SECONDS = 30
USER_AGENT = 'Stagehand-song-import/1.0'  # Browser-like agents get a bot challenge page instead of the track

_LABEL = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
_PAGE_HOST = re.compile(rf'^(?:{_LABEL}\.)?bandcamp\.com$')
_AUDIO_HOST = re.compile(rf'^(?:{_LABEL}\.)*bcbits\.com$')
_TRACK_PATH = re.compile(r'^/track/[A-Za-z0-9_-]{1,200}/?$')
_YOUTUBE_HOSTS = {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'}
_VIDEO_ID = re.compile(r'^[A-Za-z0-9_-]{11}$')
_ACCEPTED = 'Paste a Bandcamp track link (https://artist.bandcamp.com/track/song-name) or a YouTube video link.'
YOUTUBE_PAGE_MAX_BYTES = 4 * 1024 * 1024


class LinkError(Exception):
    """A user-facing reason the link cannot be imported."""


def _split(url: str):
    raw = (url or '').strip()
    if raw.startswith('http://'):
        raw = 'https://' + raw[len('http://'):]
    elif not raw.startswith('https://'):
        raw = 'https://' + raw
    try:
        parts = urlsplit(raw)
        port = parts.port
    except ValueError as exc:
        raise LinkError('That is not a valid link.') from exc
    if parts.username or parts.password or port not in (None, 443):
        raise LinkError(_ACCEPTED)
    return parts, (parts.hostname or '').lower()


def youtube_id(parts, host: str) -> str:
    """The video id of a YouTube watch, short, shorts or music link, or ''."""
    if host == 'youtu.be':
        candidate = parts.path.strip('/')
    elif host in _YOUTUBE_HOSTS:
        if parts.path.rstrip('/') == '/watch':
            candidate = next((v for k, v in (p.split('=', 1) for p in parts.query.split('&') if '=' in p) if k == 'v'), '')
        elif parts.path.startswith(('/shorts/', '/live/', '/embed/')):
            candidate = parts.path.split('/')[2]
        else:
            candidate = ''
    else:
        return ''
    return candidate if _VIDEO_ID.match(candidate) else ''


def classify(url: str):
    """Return ('bandcamp' | 'youtube', canonical URL), or raise LinkError explaining what is accepted."""
    parts, host = _split(url)
    if host == 'youtu.be' or host in _YOUTUBE_HOSTS:
        video = youtube_id(parts, host)
        if not video:
            raise LinkError('Paste a link to one YouTube video, like https://www.youtube.com/watch?v=… (not a playlist or channel).')
        return 'youtube', f'https://www.youtube.com/watch?v={video}'
    return 'bandcamp', normalize_link(url)


def normalize_link(url: str) -> str:
    """Return the canonical Bandcamp track URL, or raise LinkError explaining what is accepted."""
    parts, host = _split(url)
    if not _PAGE_HOST.match(host):
        raise LinkError(_ACCEPTED)
    if parts.path.startswith('/album/'):
        raise LinkError('That is an album link. Open the song on Bandcamp and paste its track link.')
    if not _TRACK_PATH.match(parts.path):
        raise LinkError(_ACCEPTED)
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
        'track_id': str(track.get('id') or track.get('track_id') or ''),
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
        raise LinkError(f'Could not reach {host}. Check the link and try again.') from exc
    if not infos or not all(ipaddress.ip_address(info[4][0]).is_global for info in infos):
        raise LinkError('That link does not point to a public server.')


async def _get(url: str, max_bytes: int, sink=None, site: str = 'Bandcamp') -> bytes:
    """GET without redirects. Returns the body, or streams it into sink (a binary file)."""
    import aiohttp
    await _check_public(urlsplit(url).hostname)
    timeout = aiohttp.ClientTimeout(total=TIMEOUT_SECONDS)
    async with aiohttp.ClientSession(timeout=timeout, headers={'User-Agent': USER_AGENT}) as session:
        try:
            async with session.get(url, allow_redirects=False) as response:
                if response.status == 404:
                    raise LinkError(f'{site} says that song does not exist.')
                if response.status != 200:
                    raise LinkError(f'{site} answered {response.status}. Try again later.')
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
            raise LinkError(f'Could not download from {site}. Try again in a minute.') from exc


_TITLE_NOISE = re.compile(r'\s*[\[(](?:[^\])]*\b(?:official|audio|video|lyrics?|lyric video|visuali[sz]er|hd|hq|4k|remaster(?:ed)?|live)\b[^\])]*)[\])]\s*', re.I)


def parse_youtube(oembed: dict, source_url: str, length_seconds=None) -> dict:
    """Song details from YouTube's oEmbed answer: 'Artist - Title [Official Audio]' becomes artist and title."""
    title = _text(oembed.get('title'))
    channel = _text(oembed.get('author_name'))
    if not title:
        raise LinkError('That YouTube video has no title.')
    channel = re.sub(r'(?:\s*-\s*Topic|VEVO)$', '', channel).strip()
    clean = _TITLE_NOISE.sub(' ', title).strip() or title
    artist = channel
    if ' - ' in clean:
        left, right = (p.strip() for p in clean.split(' - ', 1))
        if left and right:
            artist, clean = left, right
    clean = re.sub(r'\s+', ' ', clean).strip(' -')
    return {'title': clean[:300], 'artist': artist[:300], 'album': '', 'duration': _seconds_to_duration(length_seconds),
            'lyrics': '', 'credits': '', 'audio_url': '', 'source_url': source_url, 'site': 'YouTube'}


async def _youtube_length(source: str):
    """Best effort: YouTube may serve a consent or bot page to servers, then the length is left blank."""
    try:
        page = (await _get(source, YOUTUBE_PAGE_MAX_BYTES, site='YouTube')).decode('utf-8', errors='replace')
    except LinkError:
        return None
    found = re.search(r'"lengthSeconds":"(\d{1,6})"', page)
    return int(found.group(1)) if found else None


async def fetch_details(url: str) -> dict:
    kind, source = classify(url)
    if kind == 'youtube':
        query = urlencode({'url': source, 'format': 'json'})
        raw = await _get(f'https://www.youtube.com/oembed?{query}', PAGE_MAX_BYTES, site='YouTube')
        try:
            oembed = json.loads(raw)
        except ValueError as exc:
            raise LinkError('Could not read that YouTube video\'s details.') from exc
        return parse_youtube(oembed, source, await _youtube_length(source))
    page = await _get(source, PAGE_MAX_BYTES)
    details = parse_bandcamp(page.decode('utf-8', errors='replace'), source)
    details['site'] = 'Bandcamp'
    return details


async def download_audio(audio_url: str, sink) -> None:
    if not is_allowed_audio_url(audio_url):
        raise LinkError('That track has no playable audio on Bandcamp.')
    await _get(audio_url, AUDIO_MAX_BYTES, sink)


# Official embedded players. Apple Music and Spotify play a preview unless the listener is signed in there.
EMBED_ORIGINS = ('https://www.youtube-nocookie.com', 'https://bandcamp.com', 'https://embed.music.apple.com',
                 'https://open.spotify.com', 'https://w.soundcloud.com')
_SPOTIFY = re.compile(r'^/(?:intl-[a-z]{2}(?:-[A-Za-z]{2})?/)?(track|album|playlist|episode)/([A-Za-z0-9]{10,40})/?$')
_APPLE = re.compile(r'^/[a-z]{2}/(album|song|playlist)/[^\s?#]{1,300}$')
_SOUNDCLOUD = re.compile(r'^/[A-Za-z0-9_-]{1,100}/[A-Za-z0-9_-]{1,200}/?$')


def listen_site(url: str) -> str:
    """'YouTube', 'Bandcamp', 'Apple Music', 'Spotify', 'SoundCloud' or '' for other links."""
    try:
        host = (urlsplit(url).hostname or '').lower()
    except ValueError:
        return ''
    if host == 'youtu.be' or host in _YOUTUBE_HOSTS:
        return 'YouTube'
    if _PAGE_HOST.match(host):
        return 'Bandcamp'
    if host == 'music.apple.com':
        return 'Apple Music'
    if host == 'open.spotify.com':
        return 'Spotify'
    if host in ('soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'):
        return 'SoundCloud'
    return ''


def embed_for(url: str, bandcamp_track_id: str = '') -> str:
    """The official player URL for a listen link, or '' when there is none."""
    try:
        parts, host = _split(url)
    except LinkError:
        return ''
    if parts.scheme != 'https':
        return ''
    site = listen_site(url)
    if site == 'YouTube':
        video = youtube_id(parts, host)
        return f'https://www.youtube-nocookie.com/embed/{video}' if video else ''
    if site == 'Bandcamp':
        if not re.fullmatch(r'\d{1,20}', bandcamp_track_id or ''):
            return ''
        return f'https://bandcamp.com/EmbeddedPlayer/track={bandcamp_track_id}/size=large/bgcol=333333/linkcol=fbbf24/tracklist=false/artwork=small/transparent=true/'
    if site == 'Apple Music' and _APPLE.match(parts.path):
        song = re.search(r'(?:^|&)i=(\d{1,20})(?:&|$)', parts.query)
        return f'https://embed.music.apple.com{parts.path}' + (f'?i={song.group(1)}' if song else '')
    if site == 'Spotify':
        found = _SPOTIFY.match(parts.path)
        return f'https://open.spotify.com/embed/{found.group(1)}/{found.group(2)}' if found else ''
    if site == 'SoundCloud' and _SOUNDCLOUD.match(parts.path):
        return 'https://w.soundcloud.com/player/?' + urlencode({'url': f'https://soundcloud.com{parts.path.rstrip("/")}', 'visual': 'false', 'color': '#fbbf24'})
    return ''


def embed_height(embed: str) -> int:
    for origin, height in (('https://bandcamp.com', 120), ('https://embed.music.apple.com', 175),
                           ('https://open.spotify.com', 152), ('https://w.soundcloud.com', 166)):
        if embed.startswith(origin + '/'):
            return height
    return 0  # YouTube: 16:9 video


async def listen_embed(url: str) -> str:
    """Player for a listen link; Bandcamp needs one page read for its track number. Never raises."""
    if not url:
        return ''
    if listen_site(url) == 'Bandcamp':
        try:
            details = await fetch_details(url)
        except LinkError:
            return ''
        return embed_for(details['source_url'], details.get('track_id', ''))
    return embed_for(url)
