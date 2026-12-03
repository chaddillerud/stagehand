"""Add-only import of user-supplied musical content. No provider network requests."""
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
import asyncio
from pdf_music import preview_pdf, PdfError, MAX_BYTES
from pydantic import BaseModel, ConfigDict, Field
from datetime import datetime, timezone

class MusicImport(BaseModel):
    model_config = ConfigDict(extra='forbid')
    expected_updated_at: str = Field(min_length=1, max_length=64)
    tab_text: str | None = Field(default=None, min_length=1, max_length=100000)
    tab_source_url: str = Field(default='', max_length=2000, pattern=r'^$|^https://(?:tabs\.|www\.)?ultimate-guitar\.com/tab/[^/\s]+/[^/\s]+-\d+$')
    chord_chart: str | None = Field(default=None, max_length=100000)
    chart_key: str | None = Field(default=None, pattern=r'^[A-G][#b]?m?$', max_length=8)
    lyrics: str | None = Field(default=None, max_length=100000)
    tuning: str | None = Field(default=None, max_length=100)
    capo: str | None = Field(default=None, max_length=30)


def build_music_import_router(db, song_model):
    router = APIRouter(prefix='/api/music-import', tags=['music-import'])
    pdf_lock=asyncio.Lock()
    @router.post('/pdf-preview')
    async def pdf_preview(request: Request):
        # Preview only; authenticated by existing nginx boundary. Bound concurrency and input.
        if pdf_lock.locked(): raise HTTPException(429,'Another PDF is processing. Retry shortly.')
        async with pdf_lock:
            data=bytearray()
            async for chunk in request.stream():
                if len(data)+len(chunk)>MAX_BYTES: raise HTTPException(413,'PDF exceeds 15 MB.')
                data.extend(chunk)
            try:
                result=await asyncio.to_thread(preview_pdf,bytes(data))
            except PdfError as exc: raise HTTPException(422,str(exc)) from exc
            return JSONResponse(result,headers={'Cache-Control':'no-store'})
    @router.put('/{song_id}')
    async def import_music(song_id: str, data: MusicImport):
        row = await db.songs.find_one({'id': song_id}, {'_id':0})
        if row is None: raise HTTPException(404, 'Song not found')
        stamp = row.get('updated_at')
        try:
            expected = datetime.fromisoformat(data.expected_updated_at.replace('Z','+00:00'))
            stored = stamp if isinstance(stamp, datetime) else datetime.fromisoformat(stamp.replace('Z','+00:00'))
            # Mongo may return a naive BSON UTC datetime; existing API timestamps are UTC.
            if stored.tzinfo is None: stored = stored.replace(tzinfo=timezone.utc)
            if expected.tzinfo is None: expected = expected.replace(tzinfo=timezone.utc)
            if expected != stored: raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise HTTPException(409, 'Song changed after preview. Reload before importing.')
        if data.tab_text is not None and (not data.tab_text.strip() or '\x00' in data.tab_text):
            raise HTTPException(422, 'Supply nonempty plain text.')
        if bool(data.chord_chart) != bool(data.chart_key):
            raise HTTPException(422, 'A chord chart requires its confirmed key.')
        fields={}
        if data.tab_text: fields['tab_text']=data.tab_text
        if data.tab_source_url: fields['tab_source_url']=data.tab_source_url
        if data.chord_chart: fields.update(chord_chart=data.chord_chart, chart_key=data.chart_key)
        if data.lyrics: fields['lyrics']=data.lyrics
        if data.tuning: fields['tuning']=data.tuning
        if data.capo: fields['capo']=data.capo
        if any('\x00' in value for value in fields.values()): raise HTTPException(422, 'Invalid text content')
        if not fields: raise HTTPException(422, 'Choose at least one field to import.')
        # Existing nonblank content is never replaced, including source link and chart key.
        for key,value in fields.items():
            if row.get(key) not in (None,'',value):
                raise HTTPException(409, f'Existing {key} differs. Use the individual editor to make an explicit change.')
        changes={k:v for k,v in fields.items() if row.get(k)!=v}
        if not changes: return {'changed':False,'song':song_model.model_validate(row)}
        changes['updated_at']=datetime.now(timezone.utc).isoformat()
        match={'id':song_id,'updated_at':stamp}
        for key in fields: match[key]=row[key] if key in row else {'$exists':False}
        result=await db.songs.update_one(match,{'$set':changes})
        if not result.matched_count: raise HTTPException(409,'Song changed while saving. Reload and review.')
        updated=await db.songs.find_one({'id':song_id},{'_id':0})
        return {'changed':True,'song':song_model.model_validate(updated)}
    return router
