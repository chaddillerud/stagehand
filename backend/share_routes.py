"""Share a set list by secret link: a public, read-only page with each song's practice recording.

Owner API (behind the owner login): create, read and turn off a set list's link.
Public pages under /share/<token>: only the songs of that one set list, read-only.
Anyone holding the link can listen and download; turning it off invalidates it at once.
"""
import os
import re
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, Response, StreamingResponse

from backup_archive import safe_audio
from link_import import EMBED_ORIGINS, embed_height, listen_site
from member_routes import STYLE, e, path_id

TOKEN = re.compile(r'[A-Za-z0-9_-]{32}\Z')
AUDIO_TYPES = {'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4',
               '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac'}
# The token is in the URL: never send it on to YouTube/Bandcamp, never cache, never index.
PUBLIC_HEADERS = {'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer',
                  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex, nofollow'}
CSP = ("default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; "
       f"frame-src {' '.join(EMBED_ORIGINS)}; "
       "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
CHUNK = 256 * 1024


def share_path(token):
    return '/share/' + token


def listen_label(url):
    if not isinstance(url, str) or not url.startswith('https://'):
        return ''
    return listen_site(url) or 'the original site'


def player(embed, title):
    """An official embedded player (YouTube, Bandcamp, Apple Music, Spotify, SoundCloud), or ''."""
    if not isinstance(embed, str) or not any(embed.startswith(o + '/') for o in EMBED_ORIGINS):
        return ''
    height = embed_height(embed)
    size = f'height:{height}px' if height else 'aspect-ratio:16/9'
    # The page itself sends no referrer (the token is in its URL); players get the origin only, which YouTube requires.
    return (f'<iframe src="{e(embed)}" title="{e(title)}" loading="lazy" referrerpolicy="strict-origin" '
            f'allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen '
            f'style="display:block;width:100%;max-width:560px;{size};border:0;border-radius:8px;margin:8px 0"></iframe>')


def parse_range(header, size):
    """(start, end) inclusive for a single 'bytes=' range, None for the whole file, or 'invalid'."""
    if not header:
        return None
    match = re.fullmatch(r'bytes=(\d*)-(\d*)', header.strip())
    if not match or (not match.group(1) and not match.group(2)) or size == 0:
        return 'invalid'
    first, last = match.groups()
    if first:
        start = int(first)
        end = min(int(last), size - 1) if last else size - 1
    else:
        start, end = max(size - int(last), 0), size - 1
    if start > end or start >= size:
        return 'invalid'
    return start, end


def html_page(title, body, status=200):
    markup = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
              '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">'
              f'<title>{e(title)} | Stagehand</title><style>{STYLE}</style></head><body><main>'
              '<header><strong>STAGEHAND</strong><span class="muted">Shared set list</span></header>'
              f'<h1>{e(title)}</h1>{body}</main></body></html>')
    return HTMLResponse(markup, status_code=status, headers={**PUBLIC_HEADERS, 'Content-Security-Policy': CSP})


def build_share_router(db, media_root):
    router = APIRouter()
    shares = db.setlist_shares

    async def setlist_or_404(setlist_id):
        row = await db.setlists.find_one({'id': setlist_id}, {'_id': 0})
        if not row:
            raise HTTPException(404, 'Setlist not found')
        return row

    # Owner API: guarded by the owner boundary like every /api route.
    @router.get('/api/setlists/{setlist_id}/share')
    async def get_share(setlist_id: str):
        await setlist_or_404(setlist_id)
        row = await shares.find_one({'setlist_id': setlist_id}, {'_id': 0})
        return {'path': share_path(row['token']) if row else '', 'created_at': row['created_at'] if row else ''}

    @router.post('/api/setlists/{setlist_id}/share')
    async def create_share(setlist_id: str):
        """Return the set list's link, creating it if there is none (one link per set list)."""
        await setlist_or_404(setlist_id)
        row = await shares.find_one({'setlist_id': setlist_id}, {'_id': 0})
        if not row:
            row = {'setlist_id': setlist_id, 'token': secrets.token_urlsafe(24), 'created_at': datetime.now(timezone.utc).isoformat()}
            await shares.insert_one(dict(row))
        return {'path': share_path(row['token']), 'created_at': row['created_at']}

    @router.delete('/api/setlists/{setlist_id}/share')
    async def delete_share(setlist_id: str):
        result = await shares.delete_many({'setlist_id': setlist_id})
        return {'removed': result.deleted_count > 0}

    async def shared(token):
        if not TOKEN.fullmatch(token or ''):
            raise HTTPException(404, 'This link is not valid or was turned off.')
        link = await shares.find_one({'token': token}, {'_id': 0})
        row = await db.setlists.find_one({'id': link['setlist_id']}, {'_id': 0}) if link else None
        if not row:
            raise HTTPException(404, 'This link is not valid or was turned off.')
        return row

    @router.get('/share/{token}', response_class=HTMLResponse)
    async def share_page(token: str):
        try:
            row = await shared(token)
        except HTTPException:
            return html_page('Link not available', '<p>This set list link is not valid or was turned off. Ask the band for a new one.</p>', status=404)
        ids = [i for i in row.get('song_ids', []) if isinstance(i, str)]
        songs = await db.songs.find({'id': {'$in': list(dict.fromkeys(ids))}}, {'_id': 0}).to_list(length=len(ids) or 1)
        by_id = {s['id']: s for s in songs}
        facts = [row.get('band'), row.get('venue'), row.get('gig_date')]
        body = f'<p class="muted">{" · ".join(e(f) for f in facts if f)}</p>' if any(facts) else ''
        if row.get('show_notes'):
            body += f'<p class="lyrics" style="font-size:16px">{e(row["show_notes"])}</p>'
        body += '<ol>' + ''.join(f'<li><a href="#song-{i + 1}">{e(by_id[sid]["name"]) if sid in by_id else "Song unavailable"}</a></li>' for i, sid in enumerate(ids)) + '</ol>'
        base = share_path(token)
        for i, sid in enumerate(ids):
            s = by_id.get(sid)
            if not s:
                continue
            details = [s.get('artist'), f'Key {s["key"]}' if s.get('key') else '', f'{s["tempo"]} BPM' if s.get('tempo') else '',
                       s.get('duration'), f'Capo {s["capo"]}' if s.get('capo') else '', s.get('tuning')]
            body += f'<section id="song-{i + 1}"><h2>{i + 1}. {e(s["name"])}</h2><p class="muted">{" · ".join(e(d) for d in details if d)}</p>'
            has_audio = safe_audio(s.get('audio_file')) and (media_root / s['audio_file']).is_file()
            if has_audio:
                src = f'{base}/audio/{i}'
                body += f'<audio controls preload="none" src="{src}"></audio><p><a href="{src}?download=1">Download recording</a></p>'
            label = listen_label(s.get('source_url'))
            embedded = player(s.get('listen_embed'), f'{s["name"]} on {label}')
            if embedded and not has_audio:
                body += embedded
            elif embedded:
                body += f'<details><summary>Original recording on {label}</summary>{embedded}</details>'
            if label:
                body += f'<p><a href="{e(s["source_url"])}" target="_blank" rel="noopener noreferrer">Open on {label}</a></p>'
            for field, title, css in (('chord_chart', 'Chords and lyrics', 'sheet'), ('lyrics', 'Lyrics', 'lyrics')):
                if s.get(field):
                    body += f'<details><summary>{title}</summary><div class="{css}">{e(s[field])}</div></details>'
                    break
            body += '</section>'
        body += '<p class="muted">Shared from Stagehand. Read-only; anyone with this link can open it.</p>'
        return html_page(row.get('name') or 'Set list', body)

    @router.get('/share/{token}/audio/{index}')
    async def share_audio(token: str, index: int, request: Request, download: int = 0):
        row = await shared(token)
        ids = row.get('song_ids', [])
        if not 0 <= index < len(ids):
            raise HTTPException(404, 'Recording not found.')
        s = await db.songs.find_one({'id': ids[index]}, {'_id': 0, 'name': 1, 'audio_file': 1})
        name = (s or {}).get('audio_file')
        if not safe_audio(name):
            raise HTTPException(404, 'Recording not found.')
        path = media_root / name
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404, 'Recording not found.')
        suffix = os.path.splitext(name)[1].lower()
        size = path.stat().st_size
        headers = {**PUBLIC_HEADERS, 'Accept-Ranges': 'bytes'}
        if download:
            title = re.sub(r'[^A-Za-z0-9 ._-]+', '', s.get('name') or 'recording').strip()[:80] or 'recording'
            headers['Content-Disposition'] = f'attachment; filename="{index + 1:02d} {title}{suffix}"'
        span = parse_range(request.headers.get('range'), size)
        if span == 'invalid':
            return Response(status_code=416, headers={**headers, 'Content-Range': f'bytes */{size}'})
        start, end = span or (0, size - 1)

        def chunks():
            with open(path, 'rb') as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    block = f.read(min(CHUNK, left))
                    if not block:
                        break
                    left -= len(block)
                    yield block

        headers['Content-Length'] = str(end - start + 1)
        if span:
            headers['Content-Range'] = f'bytes {start}-{end}/{size}'
        return StreamingResponse(chunks(), status_code=206 if span else 200, media_type=AUDIO_TYPES.get(suffix, 'application/octet-stream'), headers=headers)

    return router
