"""Rehearsal plans and immutable practice history, separate from the song library."""
from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator


def stamp():
    return datetime.now(timezone.utc).isoformat()


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class Plan(Input):
    title: str = Field(min_length=1, max_length=200)
    date: date
    band_id: str = Field(default='', max_length=100)
    gig_id: str = Field(default='', max_length=100)
    location: str = Field(default='', max_length=300)
    notes: str = Field(default='', max_length=6000)
    song_ids: list[str] = Field(default_factory=list, max_length=100)

    @model_validator(mode='after')
    def unique_songs(self):
        if len(set(self.song_ids)) != len(self.song_ids):
            raise ValueError('A rehearsal plan cannot contain duplicate song IDs')
        return self


class EditPlan(Plan):
    expected_updated_at: str = Field(min_length=1, max_length=64)


class Outcome(Input):
    song_id: str = Field(min_length=1, max_length=100)
    result: Literal['skipped', 'needs-work', 'developing', 'gig-ready']
    minutes: int = Field(default=0, ge=0, le=600)
    notes: str = Field(default='', max_length=2000)

    @model_validator(mode='after')
    def skipped_has_no_time(self):
        if self.result == 'skipped' and self.minutes:
            raise ValueError('Skipped songs cannot have practice minutes')
        return self


class Complete(Input):
    expected_updated_at: str = Field(min_length=1, max_length=64)
    outcomes: list[Outcome] = Field(min_length=1, max_length=100)
    notes: str = Field(default='', max_length=6000)


def fail(status, detail):
    raise HTTPException(status_code=status, detail=detail)


def build_rehearsal_router(db):
    router = APIRouter(prefix='/api/rehearsals', tags=['rehearsals'])
    sessions = db.stagehand_rehearsals
    projection = {'_id': 0}

    async def get(collection, record_id, label):
        row = await collection.find_one({'id': record_id}, projection)
        if row is None:
            fail(404, f'{label} not found')
        return row

    async def values(data):
        row = data.model_dump(mode='json', exclude={'expected_updated_at'})
        band = await get(db.stagehand_bands, data.band_id, 'Band') if data.band_id else None
        gig = await get(db.stagehand_gigs, data.gig_id, 'Gig') if data.gig_id else None
        if gig and (gig['status'] != 'scheduled' or gig.get('band_id', '') != data.band_id):
            fail(422, 'Choose a scheduled gig for the same band')
        if gig and row['date'] > gig['date']:
            fail(422, 'Rehearsal date cannot follow its target gig')
        found = await db.songs.find({'id': {'$in': data.song_ids}}, {'id': 1, '_id': 0}).to_list(length=None)
        if set(data.song_ids) != {s['id'] for s in found}:
            fail(422, 'A planned song is missing from the library')
        row.update(band_name=band['name'] if band else '', gig_title=gig['title'] if gig else '')
        return row

    async def change(record_id, expected, row):
        result = await sessions.find_one_and_update(
            {'id': record_id, 'updated_at': expected, 'status': 'planned'},
            {'$set': {**row, 'updated_at': stamp()}}, projection=projection, return_document=True)
        if result is None:
            fail(409, 'Session changed or is completed. Reload before retrying.')
        return result

    @router.get('')
    async def list_sessions():
        return await sessions.find({}, projection).sort('date', -1).to_list(length=None)

    @router.post('', status_code=201)
    async def create_session(data: Plan):
        row = await values(data)
        now = stamp()
        row.update(id=str(uuid4()), status='planned', created_at=now, updated_at=now)
        await sessions.insert_one(dict(row))
        return row

    @router.put('/{record_id}')
    async def edit_session(record_id: str, data: EditPlan):
        return await change(record_id, data.expected_updated_at, await values(data))

    @router.delete('/{record_id}')
    async def delete_session(record_id: str, expected_updated_at: str):
        result = await sessions.delete_one({'id': record_id, 'updated_at': expected_updated_at, 'status': 'planned'})
        if not result.deleted_count:
            fail(409, 'Session changed or is completed; completed history is preserved')
        return {'deleted': True}

    @router.post('/{record_id}/complete')
    async def complete_session(record_id: str, data: Complete):
        session = await get(sessions, record_id, 'Session')
        if session['status'] != 'planned' or session['updated_at'] != data.expected_updated_at:
            fail(409, 'Session changed or is completed. Reload before retrying.')
        if [r.song_id for r in data.outcomes] != session['song_ids']:
            fail(422, 'Supply one outcome for each planned song, in plan order')
        if all(r.result == 'skipped' for r in data.outcomes):
            fail(422, 'Record at least one rehearsed song')
        songs = await db.songs.find({'id': {'$in': session['song_ids']}}, projection).to_list(length=None)
        by_id = {s['id']: s for s in songs}
        rows = []
        for r in data.outcomes:
            song = by_id.get(r.song_id)
            if song is None and r.result != 'skipped':
                fail(409, 'A rehearsed song is missing from the library; repair the plan first')
            rows.append({**r.model_dump(), 'name': (song or {}).get('name', 'Deleted song'),
                         'artist': (song or {}).get('artist', ''), 'key': (song or {}).get('key', '')})
        return await change(record_id, data.expected_updated_at, {
            'status': 'completed', 'completed_at': stamp(), 'outcomes': rows, 'session_notes': data.notes})

    return router
