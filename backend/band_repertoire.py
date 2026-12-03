"""Owner-only band-specific planning metadata, embedded in existing song records."""
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import uuid4
from fastapi import APIRouter, HTTPException, Path as ApiPath
from pydantic import BaseModel, ConfigDict, Field

BandId = Annotated[str, Field(pattern=r'^[A-Za-z0-9_-]{1,100}$')]

class ProfileFields(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    status: Literal['active','learning','inactive'] = 'active'
    readiness: Literal['auto','unrated','needs-work','developing','gig-ready'] = 'auto'
    preferred_key: str = Field(default='', max_length=30)
    notes: str = Field(default='', max_length=4000)

class BandProfile(ProfileFields):
    revision: str = Field(pattern=r'^[a-f0-9]{32}$')
    updated_at: str = Field(min_length=1, max_length=40)

class ProfileUpdate(ProfileFields):
    expected_revision: str = Field(default='', pattern=r'^$|^[a-f0-9]{32}$')


def revision_query(song_id, band_id, expected):
    field = f'band_repertoire.{band_id}'
    return {'id': song_id, field+'.revision': expected} if expected else {'id': song_id, field: {'$exists': False}}


def build_band_repertoire_router(db):
    router = APIRouter(prefix='/api/band-repertoire')

    @router.put('/{band_id}/{song_id}')
    async def save_profile(band_id: Annotated[str, ApiPath(pattern=r'^[A-Za-z0-9_-]{1,100}$')], song_id: str, body: ProfileUpdate):
        # The app's existing owner middleware guards this entire namespace;
        # neither profile presence nor status grants member access.
        if not await db.stagehand_bands.find_one({'id':band_id},{'_id':1}):
            raise HTTPException(404, 'Band not found')
        song = await db.songs.find_one({'id':song_id},{'_id':0,'band_repertoire':1})
        if song is None:
            raise HTTPException(404, 'Song not found')
        profiles = song.get('band_repertoire', {})
        if band_id not in profiles and len(profiles)>=100:
            raise HTTPException(409, 'Song already has 100 band profiles')
        stamp = datetime.now(timezone.utc).isoformat()
        profile = BandProfile(**body.model_dump(exclude={'expected_revision'}), revision=uuid4().hex, updated_at=stamp)
        # The app already serializes writes; CAS also detects a stale per-band draft.
        result = await db.songs.update_one(revision_query(song_id,band_id,body.expected_revision),
            {'$set': {f'band_repertoire.{band_id}':profile.model_dump(), 'updated_at':stamp}})
        if result.matched_count != 1:
            raise HTTPException(409, 'Band profile changed elsewhere. Reload before saving.')
        return {'song_id':song_id,'band_id':band_id,'profile':profile,'updated_at':stamp}
    return router
