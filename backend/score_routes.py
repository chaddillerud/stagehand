"""Original score retention: private, add-only, content-addressed files on the existing volume."""
import asyncio
import hashlib
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, Response
from pdf_music import command, PdfError, MAX_BYTES, MAX_PAGES

SCORE_NAME = re.compile(r'score-[a-f0-9]{64}\.pdf\Z')


def validate_pdf(path):
    with path.open('rb') as f:
        if f.read(5) != b'%PDF-' or not 0 < path.stat().st_size <= MAX_BYTES:
            raise PdfError('Choose a valid PDF under 15 MB.')
    info = command(['pdfinfo', str(path)], 10)
    m = re.search(r'^Pages:\s+(\d+)', info, re.M)
    if not m or not 1 <= int(m[1]) <= MAX_PAGES:
        raise PdfError('PDF must have 1–6 pages.')
    if re.search(r'^Encrypted:\s+yes', info, re.M):
        raise PdfError('Encrypted PDFs are not supported.')
    return int(m[1])


def render_page(path, page):
    with tempfile.TemporaryDirectory(prefix='stagehand-score-render-') as tmp:
        prefix = str(Path(tmp) / 'page')
        command(['pdftoppm', '-f', str(page), '-l', str(page), '-singlefile', '-scale-to', '2200', '-png', str(path), prefix], 20)
        data = Path(prefix + '.png').read_bytes()
        if not data.startswith(b'\x89PNG\r\n\x1a\n') or len(data) > 24 * 1024 * 1024:
            raise PdfError('Unable to render this page.')
        return data


def build_score_router(db, root, song_model):
    router = APIRouter(prefix='/api/scores', tags=['original-pdf'])
    render_lock = asyncio.Lock()

    async def get_song(song_id):
        row = await db.songs.find_one({'id': song_id}, {'_id': 0})
        if row is None:
            raise HTTPException(404, 'Song not found.')
        return row

    def existing_path(row):
        name = row.get('score_file', '')
        if not isinstance(name, str) or not SCORE_NAME.fullmatch(name):
            raise HTTPException(404, 'No original PDF attached.')
        path = root / name
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404, 'Original PDF is missing from storage.')
        return path

    @router.put('/{song_id}')
    async def attach(song_id: str, request: Request):
        row = await get_song(song_id)
        fd, temp_name = tempfile.mkstemp(prefix='.stagehand-score-', dir=root)
        temp = Path(temp_name)
        try:
            h = hashlib.sha256(); size = 0
            with os.fdopen(fd, 'wb') as out:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise HTTPException(413, 'PDF exceeds 15 MB.')
                    out.write(chunk); h.update(chunk)
            try:
                pages = await asyncio.to_thread(validate_pdf, temp)
            except PdfError as e:
                raise HTTPException(422, str(e)) from e
            name = 'score-' + h.hexdigest() + '.pdf'
            if row.get('score_file') not in (None, '', name):
                raise HTTPException(409, 'A different original PDF already exists. Nothing overwritten.')
            dest = root / name
            if dest.is_symlink():
                raise HTTPException(409, 'Unsafe existing file.')
            try:
                os.link(temp, dest)
            except FileExistsError:
                if not dest.is_file() or dest.stat().st_size != size or await asyncio.to_thread(lambda: hashlib.sha256(dest.read_bytes()).hexdigest()) != h.hexdigest():
                    raise HTTPException(409, 'Existing PDF file conflicts with this upload.')
            if row.get('score_file') == name and row.get('score_pages') == pages:
                return {'song': song_model.model_validate(row), 'changed': False}
            match = {'id': song_id, 'score_file': row['score_file'] if 'score_file' in row else {'$exists': False}}
            result = await db.songs.update_one(match, {'$set': {'score_file': name, 'score_pages': pages, 'updated_at': datetime.now(timezone.utc).isoformat()}})
            if not result.matched_count:
                raise HTTPException(409, 'Song changed while attaching PDF. Retry after reloading.')
            return {'song': song_model.model_validate(await get_song(song_id)), 'changed': True}
        finally:
            temp.unlink(missing_ok=True)

    @router.get('/{song_id}/download')
    async def download(song_id: str):
        path = existing_path(await get_song(song_id))
        return FileResponse(path, media_type='application/pdf', filename=path.name, headers={'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'})

    @router.get('/{song_id}/page/{page}')
    async def page_image(song_id: str, page: int):
        row = await get_song(song_id); path = existing_path(row)
        if not 1 <= page <= min(row.get('score_pages', 0), MAX_PAGES):
            raise HTTPException(404, 'Page not found.')
        # Serializing render work limits memory use on the 1 GB Fly machine.
        async with render_lock:
            try:
                data = await asyncio.to_thread(render_page, path, page)
            except (PdfError, OSError) as e:
                raise HTTPException(422, 'Original PDF page could not be rendered.') from e
        return Response(data, media_type='image/png', headers={'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'})

    return router
