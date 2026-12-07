"""Recordings and PDFs served with byte ranges, so players can seek without re-downloading
and iOS Safari (which requires 206 range responses for audio) can play them."""
import os
import re

from fastapi.responses import Response, StreamingResponse

AUDIO_TYPES = {'.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4',
               '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac'}
CHUNK = 256 * 1024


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


def audio_type(name, default='audio/mpeg'):
    return AUDIO_TYPES.get(os.path.splitext(name or '')[1].lower(), default)


def ranged_file(request, path, media_type, headers=None):
    """The file, or the one byte range the request asks for (206), streamed in chunks."""
    size = path.stat().st_size
    headers = {**(headers or {}), 'Accept-Ranges': 'bytes'}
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
    return StreamingResponse(chunks(), status_code=206 if span else 200, media_type=media_type, headers=headers)
