"""Additive gig management; existing song and setlist documents are untouched."""
from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, ConfigDict


def now():
    return datetime.now(timezone.utc).isoformat()


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class BandInput(Input):
    name: str = Field(min_length=1, max_length=150)
    members: str = Field(default='', max_length=3000)
    notes: str = Field(default='', max_length=4000)


class VenueInput(Input):
    name: str = Field(min_length=1, max_length=200)
    address: str = Field(default='', max_length=500)
    contact: str = Field(default='', max_length=500)
    booking_email: str = Field(default='', max_length=254, pattern=r'^$|^[^\s@]+@[^\s@]+\.[^\s@]+$')
    booking_contact: str = Field(default='', max_length=200)
    booking_url: str = Field(default='', max_length=1000, pattern=r'^$|^https?://[^\s]+$')
    website: str = Field(default='', max_length=1000, pattern=r'^$|^https?://[^\s]+$')
    phone: str = Field(default='', max_length=100)
    capacity: str = Field(default='', max_length=100)
    venue_type: str = Field(default='', max_length=100)
    load_in: str = Field(default='', max_length=1000)
    stage: str = Field(default='', max_length=1000)
    sound: str = Field(default='', max_length=2000)
    notes: str = Field(default='', max_length=4000)


class SetSlot(Input):
    setlist_id: str = Field(min_length=1, max_length=100)
    label: str = Field(default='', max_length=100)
    start_time: str = Field(default='', pattern=r'^$|^([01]\d|2[0-3]):[0-5]\d$')


class GigInput(Input):
    title: str = Field(min_length=1, max_length=200)
    date: date
    band_id: str = Field(default='', max_length=100)
    venue_id: str = Field(default='', max_length=100)
    doors: str = Field(default='', pattern=r'^$|^([01]\d|2[0-3]):[0-5]\d$')
    load_in: str = Field(default='', pattern=r'^$|^([01]\d|2[0-3]):[0-5]\d$')
    gap_seconds: int = Field(default=15, ge=0, le=120)
    notes: str = Field(default='', max_length=6000)
    status: Literal['scheduled', 'cancelled'] = 'scheduled'
    sets: list[SetSlot] = Field(default_factory=list, max_length=20)


class GigUpdate(GigInput):
    expected_updated_at: str = Field(min_length=1, max_length=64)


class PlayedSet(Input):
    setlist_id: str = Field(min_length=1, max_length=100)
    song_ids: list[str] = Field(max_length=500)


class Completion(Input):
    expected_updated_at: str = Field(min_length=1, max_length=64)
    played: list[PlayedSet] = Field(min_length=1, max_length=20)
    post_notes: str = Field(default='', max_length=6000)


class PostNotes(Input):
    expected_updated_at: str = Field(min_length=1, max_length=64)
    post_notes: str = Field(default='', max_length=6000)


def reject(detail, status=422):
    raise HTTPException(status_code=status, detail=detail)


def is_subsequence(played, planned):
    iterator = iter(planned)
    return all(any(item == candidate for candidate in iterator) for item in played)


def build_gig_router(db):
    router = APIRouter(prefix='/api/gig-management', tags=['gig-management'])
    bands, venues, gigs = db.stagehand_bands, db.stagehand_venues, db.stagehand_gigs
    projection = {'_id': 0}

    async def get(collection, record_id, label):
        doc = await collection.find_one({'id': record_id}, projection)
        if doc is None:
            reject(f'{label} not found', 404)
        return doc

    async def create(collection, values):
        stamp = now()
        doc = {**values, 'id': str(uuid4()), 'created_at': stamp, 'updated_at': stamp}
        await collection.insert_one(dict(doc))
        return doc

    async def update_profile(collection, record_id, values):
        doc = await collection.find_one_and_update(
            {'id': record_id}, {'$set': {**values, 'updated_at': now()}},
            projection=projection, return_document=True)
        if not doc:
            reject('Profile not found', 404)
        return doc

    async def gig_values(data):
        values = data.model_dump(mode='json', exclude={'expected_updated_at'})
        band = await get(bands, data.band_id, 'Band') if data.band_id else None
        venue = await get(venues, data.venue_id, 'Venue') if data.venue_id else None
        values['band_name'] = band['name'] if band else ''
        values['venue_name'] = venue['name'] if venue else ''
        values['venue_address'] = venue.get('address', '') if venue else ''
        for slot in values['sets']:
            await get(db.setlists, slot['setlist_id'], 'Setlist')
        return values

    async def change_gig(record_id, expected, values, statuses):
        doc = await gigs.find_one_and_update(
            {'id': record_id, 'updated_at': expected, 'status': {'$in': statuses}},
            {'$set': {**values, 'updated_at': now()}}, projection=projection,
            return_document=True)
        if doc is None:
            reject('Gig changed or is no longer editable. Reload and try again.', 409)
        return doc

    @router.get('')
    async def workspace():
        return {
            'bands': await bands.find({}, projection).sort('name', 1).to_list(length=None),
            'venues': await venues.find({}, projection).sort('name', 1).to_list(length=None),
            'gigs': await gigs.find({}, projection).sort('date', -1).to_list(length=None),
        }

    @router.post('/bands', status_code=201)
    async def create_band(data: BandInput):
        return await create(bands, data.model_dump())

    @router.put('/bands/{record_id}')
    async def edit_band(record_id: str, data: BandInput):
        return await update_profile(bands, record_id, data.model_dump())

    @router.post('/venues', status_code=201)
    async def create_venue(data: VenueInput):
        return await create(venues, data.model_dump())

    @router.put('/venues/{record_id}')
    async def edit_venue(record_id: str, data: VenueInput):
        return await update_profile(venues, record_id, data.model_dump(exclude_unset=True))

    @router.post('/gigs', status_code=201)
    async def create_gig(data: GigInput):
        return await create(gigs, await gig_values(data))

    @router.put('/gigs/{record_id}')
    async def edit_gig(record_id: str, data: GigUpdate):
        return await change_gig(record_id, data.expected_updated_at, await gig_values(data), ['scheduled', 'cancelled'])

    @router.post('/gigs/{record_id}/complete')
    async def complete_gig(record_id: str, data: Completion):
        gig = await get(gigs, record_id, 'Gig')
        if gig['status'] != 'scheduled' or gig['updated_at'] != data.expected_updated_at:
            reject('Gig changed or is not scheduled. Reload and try again.', 409)
        if len(data.played) != len(gig['sets']):
            reject('Submit one performed-song list for each planned set, in order')
        if not any(slot.song_ids for slot in data.played):
            reject('At least one performed song is required; cancel a gig that did not happen')
        snapshots = []
        for slot, actual in zip(gig['sets'], data.played):
            if slot['setlist_id'] != actual.setlist_id:
                reject('Set order changed. Reload and try again.', 409)
            setlist = await get(db.setlists, actual.setlist_id, 'Setlist')
            if not is_subsequence(actual.song_ids, setlist.get('song_ids', [])):
                reject('Performed songs must follow the current setlist order. Edit the setlist first.', 409)
            ids = list(dict.fromkeys(actual.song_ids))
            found = await db.songs.find({'id': {'$in': ids}}, projection).to_list(length=None) if ids else []
            by_id = {s['id']: s for s in found}
            if any(i not in by_id for i in ids):
                reject('A performed song no longer exists. Reload and review the setlist.', 409)
            rows = [{k: by_id[i].get(k, '') for k in ('id', 'name', 'artist', 'key', 'tempo', 'duration')} for i in actual.song_ids]
            snapshots.append({**slot, 'setlist_name': setlist['name'], 'songs': rows})
        return await change_gig(record_id, data.expected_updated_at,
            {'status': 'completed', 'completed_at': now(), 'performed_sets': snapshots, 'post_notes': data.post_notes}, ['scheduled'])

    @router.put('/gigs/{record_id}/post-notes')
    async def edit_post_notes(record_id: str, data: PostNotes):
        return await change_gig(record_id, data.expected_updated_at, {'post_notes': data.post_notes}, ['completed'])

    @router.delete('/gigs/{record_id}')
    async def delete_gig(record_id: str, expected_updated_at: str):
        result = await gigs.delete_one({'id': record_id, 'updated_at': expected_updated_at, 'status': {'$in': ['scheduled', 'cancelled']}})
        if not result.deleted_count:
            reject('Gig changed or is completed. Reload; completed gigs are preserved.', 409)
        return {'deleted': True}

    return router
