from fastapi import FastAPI, APIRouter, HTTPException, UploadFile, File, Query, Request
from media_response import ranged_file, audio_type
from fastapi.responses import FileResponse, JSONResponse
from build_version import build_version
import chord_detect
import link_import
import song_identity
import song_lookup
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, ConfigDict
from typing import List, Optional, Tuple
import uuid
import re
from datetime import datetime, timedelta, timezone
import aiohttp
import asyncio
import tempfile
import shutil
try:
    from openai import AsyncOpenAI
except ImportError:
    class AsyncOpenAI:
        def __init__(self, *args, **kwargs):
            raise HTTPException(
                status_code=503,
                detail="Audio transcription is not configured."
            )
from mutagen import File as AudioFile

# Audio files storage directory
AUDIO_STORAGE_DIR = Path("/app/backend/audio_files")
AUDIO_STORAGE_DIR.mkdir(exist_ok=True)


ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Create the main app without a prefix
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")


from band_repertoire import BandId, BandProfile, build_band_repertoire_router

# Define Models
class LyricRevision(BaseModel):
    lyrics: str = Field(max_length=100000)
    saved_at: datetime

class ScrollLearned(BaseModel):
    speed: float = Field(ge=0.5, le=3)
    plays: int = Field(ge=0, le=100000)
    at: str = Field(default="", max_length=40)


class ObservedLength(BaseModel):
    seconds: int = Field(ge=30, le=1800)
    plays: int = Field(ge=0, le=100000)
    at: str = Field(default="", max_length=40)


class ChordDraft(BaseModel):
    chart: str = Field(default="", max_length=100000)
    key: str = Field(default="", max_length=20)
    at: str = Field(default="", max_length=40)


class Song(BaseModel):
    band_repertoire: dict[BandId, BandProfile] = Field(default_factory=dict, max_length=100)
    performance_display: str = Field(default="lyrics", pattern=r"^(auto|lyrics|chart|pdf|tab)$")
    score_file: str = Field(default="", pattern=r"^$|^score-[a-f0-9]{64}\.pdf$")
    score_pages: int = Field(default=0, ge=0, le=6)
    tab_text: str = Field(default="", max_length=100000)
    tab_source_url: str = Field(default="", max_length=2000, pattern=r"^$|^https://(?:[A-Za-z0-9-]+\.)*ultimate-guitar\.com(?:/[^\s]*)?$")
    chord_chart: str = Field(default="", max_length=100000)
    chart_key: str = Field(default="", max_length=8, pattern=r"^$|^[A-G][#b]?m?$")
    bands: List[str] = Field(default_factory=list, max_length=30)
    tags: List[str] = Field(default_factory=list, max_length=50)
    tuning: str = Field(default="", max_length=100)
    capo: str = Field(default="", max_length=30)
    time_signature: str = Field(default="", max_length=30)
    readiness: str = Field(default="unrated", max_length=30)
    arrangement_of: str = Field(default="", max_length=100)
    source_url: str = Field(default="", max_length=2000)  # Song link: Bandcamp track or YouTube video (YouTube plays in Practice Mode)
    lyric_history: List[LyricRevision] = Field(default_factory=list, max_length=10)
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    artist: str = ""
    key: str = ""
    tempo: str = ""
    duration: str = ""
    notes: str = ""
    lyrics: str = ""
    audio_file: str = ""  # Path to uploaded practice audio file
    scroll_speed: float = 1.0  # Legacy: single scroll speed (kept for backwards compat)
    scroll_speeds: dict = Field(default_factory=lambda: {"small": 1.0, "medium": 1.0, "large": 1.0, "xlarge": 1.0})  # Per font-size scroll speeds
    auto_scroll: bool = True  # Per-song auto-scroll setting
    # Learned from use (teleprompter): scroll speed corrections and the band's real length of the song.
    scroll_learned: Optional[ScrollLearned] = None
    observed_seconds: Optional[ObservedLength] = None
    # The automatic chord chart as detected, kept to measure how much it gets corrected.
    chord_draft: Optional[ChordDraft] = None
    # When each sung word starts in the song's recording ([word, seconds]): lyric lines scroll in time with it.
    word_times: List[Tuple[str, float]] = Field(default_factory=list, max_length=6000)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class SongCreate(BaseModel):
    performance_display: str = Field(default="lyrics", pattern=r"^(auto|lyrics|chart|pdf|tab)$")
    tab_text: str = Field(default="", max_length=100000)
    tab_source_url: str = Field(default="", max_length=2000, pattern=r"^$|^https://(?:[A-Za-z0-9-]+\.)*ultimate-guitar\.com(?:/[^\s]*)?$")
    chord_chart: str = Field(default="", max_length=100000)
    chart_key: str = Field(default="", max_length=8, pattern=r"^$|^[A-G][#b]?m?$")
    bands: List[str] = Field(default_factory=list, max_length=30)
    tags: List[str] = Field(default_factory=list, max_length=50)
    tuning: str = Field(default="", max_length=100)
    capo: str = Field(default="", max_length=30)
    time_signature: str = Field(default="", max_length=30)
    readiness: str = Field(default="unrated", max_length=30)
    arrangement_of: str = Field(default="", max_length=100)
    name: str
    artist: Optional[str] = ""
    key: Optional[str] = ""
    tempo: Optional[str] = ""
    duration: Optional[str] = ""
    notes: Optional[str] = ""
    lyrics: Optional[str] = ""
    audio_file: Optional[str] = ""
    scroll_speed: Optional[float] = 1.0
    scroll_speeds: Optional[dict] = None
    auto_scroll: Optional[bool] = True

class SongUpdate(BaseModel):
    performance_display: Optional[str] = Field(default=None, pattern=r"^(auto|lyrics|chart|pdf|tab)$")
    tab_text: Optional[str] = Field(default=None, max_length=100000)
    tab_source_url: Optional[str] = Field(default=None, max_length=2000, pattern=r"^$|^https://(?:[A-Za-z0-9-]+\.)*ultimate-guitar\.com(?:/[^\s]*)?$")
    chord_chart: Optional[str] = Field(default=None, max_length=100000)
    chart_key: Optional[str] = Field(default=None, max_length=8, pattern=r"^$|^[A-G][#b]?m?$")
    bands: Optional[List[str]] = Field(default=None, max_length=30)
    tags: Optional[List[str]] = Field(default=None, max_length=50)
    tuning: Optional[str] = Field(default=None, max_length=100)
    capo: Optional[str] = Field(default=None, max_length=30)
    time_signature: Optional[str] = Field(default=None, max_length=30)
    readiness: Optional[str] = Field(default=None, max_length=30)
    name: Optional[str] = None
    artist: Optional[str] = None
    key: Optional[str] = None
    tempo: Optional[str] = None
    duration: Optional[str] = None
    notes: Optional[str] = None
    lyrics: Optional[str] = None
    audio_file: Optional[str] = None
    scroll_speed: Optional[float] = None
    scroll_speeds: Optional[dict] = None
    auto_scroll: Optional[bool] = None
    scroll_learned: Optional[ScrollLearned] = None
    observed_seconds: Optional[ObservedLength] = None
    word_times: Optional[List[Tuple[str, float]]] = Field(default=None, max_length=6000)

class SetList(BaseModel):
    band: str = Field(default="", max_length=100)
    venue: str = Field(default="", max_length=200)
    gig_date: str = Field(default="", max_length=30)
    show_notes: str = Field(default="", max_length=4000)
    model_config = ConfigDict(extra="ignore")

    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    song_ids: List[str] = []
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class SetListCreate(BaseModel):
    band: str = Field(default="", max_length=100)
    venue: str = Field(default="", max_length=200)
    gig_date: str = Field(default="", max_length=30)
    show_notes: str = Field(default="", max_length=4000)
    name: str
    song_ids: Optional[List[str]] = []

class SetListUpdate(BaseModel):
    expected_updated_at: Optional[datetime] = None
    band: Optional[str] = Field(default=None, max_length=100)
    venue: Optional[str] = Field(default=None, max_length=200)
    gig_date: Optional[str] = Field(default=None, max_length=30)
    show_notes: Optional[str] = Field(default=None, max_length=4000)
    name: Optional[str] = None
    song_ids: Optional[List[str]] = None

class AudioTranscribeRequest(BaseModel):
    url: Optional[str] = None
    song_name: Optional[str] = None
    artist: Optional[str] = None


async def library_songs():
    return await db.songs.find({}, {"_id": 0, "id": 1, "name": 1, "artist": 1}).to_list(length=None)


async def ensure_new_song(name, artist, exclude_id=None, hint="Open it from the library instead."):
    """409 when the library already has this song (one song per title and artist; see song_identity)."""
    same = song_identity.find_same(name, artist, await library_songs(), exclude_id)
    if same:
        what = "Another song" if exclude_id else song_identity.describe(same)
        detail = (f"{what}, {song_identity.describe(same)}, already has this title and artist. Change the title or artist."
                  if exclude_id else f"{what} is already in the library. {hint}")
        raise HTTPException(status_code=409, detail=detail, headers={"X-Existing-Song": same["id"]})


# Tempo and length from the public catalogue (song_lookup): filled only where the song has none.
_lookup_tasks: set = set()


async def fill_song_details(song_id: str) -> dict:
    """Look up a song's tempo and length and set whichever is still blank. Returns what was filled."""
    song = await db.songs.find_one({"id": song_id}, {"_id": 0, "name": 1, "artist": 1, "tempo": 1, "duration": 1})
    if not song or (song.get("tempo") and song.get("duration")):
        return {}
    found = await song_lookup.lookup(song.get("name") or "", song.get("artist") or "")
    filled = {}
    for field in ("tempo", "duration"):
        if found.get(field) and not song.get(field):
            # Only if still blank now: the player may have typed one meanwhile.
            outcome = await db.songs.update_one({"id": song_id, field: {"$in": [None, ""]}},
                                                {"$set": {field: found[field], "updated_at": datetime.now(timezone.utc).isoformat()}})
            if outcome.modified_count:
                filled[field] = found[field]
    return filled


def schedule_details_lookup(song: dict) -> None:
    """After a song is added: fill a blank tempo or length in the background (never delays or fails the add)."""
    if not (song.get("artist") or "").strip() or (song.get("tempo") and song.get("duration")):
        return

    async def run():
        try:
            await fill_song_details(song["id"])
        except Exception as e:
            logger.info(f"Song details lookup skipped for {song['id']}: {e}")
    task = asyncio.create_task(run())
    _lookup_tasks.add(task)
    task.add_done_callback(_lookup_tasks.discard)


_lookup_all: dict = {"task": None, "checked": 0, "tempos": 0, "lengths": 0, "total": 0}


@api_router.post("/songs/lookup-details", status_code=202)
async def lookup_missing_details():
    """Every song with an artist and a blank tempo or length: look both up in the background and fill the blanks."""
    if _lookup_all["task"] and not _lookup_all["task"].done():
        return {"running": True, "total": _lookup_all["total"], "message": "Already looking up tempos and lengths."}
    songs = await db.songs.find({"artist": {"$nin": [None, ""]}, "$or": [{"tempo": {"$in": [None, ""]}}, {"duration": {"$in": [None, ""]}}]},
                                {"_id": 0, "id": 1}).to_list(length=None)

    async def run():
        for song in songs:
            try:
                filled = await fill_song_details(song["id"])
            except Exception as e:
                logger.info(f"Song details lookup stopped: {e}")
                return
            _lookup_all["checked"] += 1
            _lookup_all["tempos"] += "tempo" in filled
            _lookup_all["lengths"] += "duration" in filled
            await asyncio.sleep(0.25)  # stay well inside Deezer's request limit
    _lookup_all.update(checked=0, tempos=0, lengths=0, total=len(songs), task=asyncio.create_task(run()))
    return {"running": True, "total": len(songs),
            "message": f"Looking up {len(songs)} songs. Tempos and lengths fill in over the next minute or two."}


@api_router.get("/songs/lookup-details")
async def lookup_missing_details_status():
    task = _lookup_all["task"]
    return {"running": bool(task and not task.done()), **{k: _lookup_all[k] for k in ("checked", "tempos", "lengths", "total")}}


@api_router.post("/songs/{song_id}/lookup-details")
async def lookup_song_details(song_id: str):
    if not await db.songs.find_one({"id": song_id}, {"_id": 1}):
        raise HTTPException(status_code=404, detail="Song not found")
    try:
        filled = await fill_song_details(song_id)
    except link_import.LinkError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"filled": filled}


@api_router.post("/songs/{song_id}/time-lyrics")
async def time_song_lyrics(song_id: str):
    """Word timings from the song's recording (lyrics are not changed), so its lyric lines scroll in time."""
    song = await db.songs.find_one({"id": song_id}, {"_id": 0, "audio_file": 1})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")
    path = AUDIO_STORAGE_DIR / (song.get("audio_file") or "")
    if not song.get("audio_file") or not path.is_file():
        raise HTTPException(status_code=422, detail="Attach a recording of the song first.")
    if not os.getenv("OPENAI_API_KEY"):
        raise HTTPException(status_code=503, detail="Transcription is not set up on this server.")
    _text, words, _lines = await transcribe_timed(path, f"song {song_id} timing")
    times = word_times_from(words)
    if not times:
        raise HTTPException(status_code=422, detail="No singing was found in the recording.")
    await db.songs.update_one({"id": song_id}, {"$set": {"word_times": times, "updated_at": datetime.now(timezone.utc).isoformat()}})
    return {"words": len(times)}


# Song Routes
@api_router.post("/songs", response_model=Song, status_code=201)
async def create_song(input: SongCreate):
    song_dict = input.model_dump(exclude_none=True)
    song_obj = Song(**song_dict)
    await ensure_new_song(song_obj.name, song_obj.artist)

    doc = song_obj.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    doc['updated_at'] = doc['updated_at'].isoformat()

    await db.songs.insert_one(doc)
    schedule_details_lookup(doc)
    return song_obj

@api_router.get("/songs", response_model=List[Song])
async def get_songs(history: bool = False):
    """Every song. Past lyric revisions (up to 10 per song) are left out unless ?history=1: only Repertoire shows them."""
    songs = await db.songs.find({}, {"_id": 0} if history else {"_id": 0, "lyric_history": 0}).to_list(length=None)

    for song in songs:
        if isinstance(song['created_at'], str):
            song['created_at'] = datetime.fromisoformat(song['created_at'])
        if isinstance(song['updated_at'], str):
            song['updated_at'] = datetime.fromisoformat(song['updated_at'])

    return songs

@api_router.get("/songs/{song_id}", response_model=Song)
async def get_song(song_id: str):
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")

    if isinstance(song['created_at'], str):
        song['created_at'] = datetime.fromisoformat(song['created_at'])
    if isinstance(song['updated_at'], str):
        song['updated_at'] = datetime.fromisoformat(song['updated_at'])

    return song

@api_router.put("/songs/{song_id}", response_model=Song)
async def update_song(song_id: str, input: SongUpdate):
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")

    update_data = {k: v for k, v in input.model_dump().items() if v is not None}
    if ("name" in update_data and update_data["name"] != song.get("name")) or ("artist" in update_data and update_data["artist"] != song.get("artist")):
        await ensure_new_song(update_data.get("name", song.get("name")), update_data.get("artist", song.get("artist")), exclude_id=song_id)
    if update_data:
        update_data['updated_at'] = datetime.now(timezone.utc).isoformat()
        query = {"id": song_id}
        update = {"$set": update_data}
        if "lyrics" in update_data and update_data["lyrics"] != song.get("lyrics", ""):
            previous = song.get("lyrics", "")
            query["lyrics"] = previous if "lyrics" in song else {"$exists": False}
            if isinstance(previous, str) and len(previous) <= 100000:
                update["$push"] = {"lyric_history": {"$each": [{"lyrics": previous, "saved_at": update_data["updated_at"]}], "$slice": -10}}
        result = await db.songs.update_one(query, update)
        if not result.matched_count:
            raise HTTPException(status_code=409, detail="Song changed while saving; reload and retry")

    updated_song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if isinstance(updated_song['created_at'], str):
        updated_song['created_at'] = datetime.fromisoformat(updated_song['created_at'])
    if isinstance(updated_song['updated_at'], str):
        updated_song['updated_at'] = datetime.fromisoformat(updated_song['updated_at'])

    return updated_song

async def read_upload(file: UploadFile, limit: int, label: str) -> bytes:
    """The upload's bytes, refusing anything over limit before it is read into memory."""
    if file.size is not None and file.size > limit:
        raise HTTPException(status_code=400, detail=f"File too large. Maximum size: {label}")
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status_code=400, detail=f"File too large. Maximum size: {label}")
    return content


@api_router.delete("/songs/{song_id}")
async def delete_song(song_id: str):
    """Moves the song to Recently deleted (restorable for 30 days; its recording file is kept) and cleans up references:
    set lists (positions remembered for restore), planned rehearsals, and arrangements made from it."""
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")
    now = datetime.now(timezone.utc).isoformat()
    placements = [{"id": s["id"], "index": s["song_ids"].index(song_id)}
                  for s in await db.setlists.find({"song_ids": song_id}, {"_id": 0, "id": 1, "song_ids": 1}).to_list(length=None)]
    await db.deleted_songs.insert_one({"song": song, "deleted_at": now, "setlists": placements})
    await db.songs.delete_one({"id": song_id})
    await db.setlists.update_many({"song_ids": song_id}, {"$pull": {"song_ids": song_id}, "$set": {"updated_at": now}})
    # Planned (not yet held) rehearsals drop it, so the plan stays editable; past outcomes are history and stay.
    await db.stagehand_rehearsals.update_many({"song_ids": song_id, "status": {"$ne": "completed"}}, {"$pull": {"song_ids": song_id}})
    await db.songs.update_many({"arrangement_of": song_id}, {"$set": {"arrangement_of": ""}})
    return {"message": "Song deleted. You can restore it from Backup > Recently deleted for 30 days."}


@api_router.get("/chord-accuracy")
async def chord_accuracy():
    """How well automatic chord detection does on this band's songs: each detected draft compared with the chart
    as it is now (after the musician's corrections). Used to tune chord_detect against real recordings."""
    rows = await db.songs.find({"chord_draft.chart": {"$nin": [None, ""]}}, {"_id": 0, "id": 1, "name": 1, "chord_chart": 1, "chord_draft": 1}).to_list(length=None)
    songs = []
    for r in rows:
        stats = chord_detect.draft_agreement(r["chord_draft"]["chart"], r.get("chord_chart") or "")
        if stats["score"] is not None:
            songs.append({"id": r["id"], "name": r.get("name", ""), "detected_at": r["chord_draft"].get("at", ""), **stats})
    scores = [s["score"] for s in songs]
    return {"songs": sorted(songs, key=lambda s: s["score"]), "count": len(songs),
            "average": round(sum(scores) / len(scores), 3) if scores else None,
            "untouched": sum(1 for s in songs if s["score"] == 1.0)}


@api_router.get("/deleted-songs")
async def list_deleted_songs():
    """Recently deleted songs, newest first. Older than 30 days are removed from the list (their files stay until cleanup)."""
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    await db.deleted_songs.delete_many({"deleted_at": {"$lt": cutoff}})
    rows = await db.deleted_songs.find({}, {"_id": 0}).sort("deleted_at", -1).to_list(length=200)
    return [{"id": r["song"]["id"], "name": r["song"].get("name", ""), "artist": r["song"].get("artist", ""),
             "deleted_at": r["deleted_at"], "setlists": len(r.get("setlists") or []),
             "recording": bool(r["song"].get("audio_file"))} for r in rows]


@api_router.post("/deleted-songs/{song_id}/restore")
async def restore_deleted_song(song_id: str):
    row = await db.deleted_songs.find_one({"song.id": song_id}, {"_id": 0})
    if not row:
        raise HTTPException(status_code=404, detail="Not in Recently deleted")
    song = row["song"]
    await ensure_new_song(song.get("name"), song.get("artist"), exclude_id=song_id)
    if await db.songs.find_one({"id": song_id}, {"_id": 1}):
        raise HTTPException(status_code=409, detail="That song is already in the library")
    song["updated_at"] = datetime.now(timezone.utc).isoformat()
    await db.songs.insert_one(dict(song))
    put_back = 0
    for place in row.get("setlists") or []:
        sl = await db.setlists.find_one({"id": place["id"]}, {"_id": 0, "song_ids": 1})
        if sl is None or song_id in sl["song_ids"]:
            continue
        ids = list(sl["song_ids"])
        ids.insert(min(int(place.get("index", len(ids))), len(ids)), song_id)
        await db.setlists.update_one({"id": place["id"]}, {"$set": {"song_ids": ids, "updated_at": song["updated_at"]}})
        put_back += 1
    await db.deleted_songs.delete_many({"song.id": song_id})
    return {"message": f"Restored {song.get('name', 'the song')}" + (f" and put it back in {put_back} set list{'s' if put_back != 1 else ''}" if put_back else ""),
            "id": song_id, "setlists": put_back}

@api_router.post("/songs/import", status_code=201)
async def import_song(file: UploadFile = File(...)):
    if not file.filename.endswith('.txt'):
        raise HTTPException(status_code=400, detail="Only .txt files are supported")

    content = await read_upload(file, 2 * 1024 * 1024, "2MB")
    try:
        text = content.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = content.decode('cp1252', errors='replace')  # Older Windows/Notepad lyric files

    lines = [line.rstrip('\r') for line in text.strip().split('\n')]

    # Try to parse first line as "Title - Artist" or just "Title"
    if lines and lines[0].strip():
        first_line = lines[0].strip()
        if ' - ' in first_line:
            parts = first_line.split(' - ', 1)
            name = parts[0].strip()
            artist = parts[1].strip()
            lyrics = '\n'.join(lines[1:]).strip()
        else:
            name = first_line
            artist = ""
            lyrics = '\n'.join(lines[1:]).strip()
    else:
        raise HTTPException(status_code=400, detail="Empty file")

    song_data = SongCreate(name=name, artist=artist, lyrics=lyrics)
    return await create_song(song_data)


NO_LYRICS_NOTE = "Lyrics could not be transcribed, so chords are not placed over words. Lyric transcription needs the OPENAI_API_KEY server secret."
DRAFT_CHORD_NOTE = "Chords, key and tempo were auto-detected from the recording as a draft. Verify by ear before performing."

whisper_timings = chord_detect.whisper_timings
AUDIO_EXTENSIONS = ['.mp3', '.wav', '.m4a', '.mp4', '.ogg', '.flac', '.aac']


def word_times_from(words) -> list:
    """Whisper words ({'word','start'}) as stored on a song: [[word, seconds], ...]."""
    out = []
    for w in words or []:
        word = str(w.get('word', '')).strip()[:40]
        if word:
            out.append([word, round(float(w.get('start', 0) or 0), 2)])
    return out[:6000]


async def transcribe_timed(path, label: str):
    """Whisper with word timings: (text, words, lines). Never raises; skipped when no key is configured."""
    if not os.getenv("OPENAI_API_KEY"):
        logger.warning(f"Could not transcribe audio for {label}: OPENAI_API_KEY is not set")
        return "", [], []
    try:
        stt = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
        with open(path, "rb") as audio_file:
            response = await stt.audio.transcriptions.create(
                file=audio_file,
                model="whisper-1",
                response_format="verbose_json",
                timestamp_granularities=["word", "segment"],
            )
        logger.info(f"Transcribed audio for {label}")
        return whisper_timings(response)
    except Exception as e:
        logger.warning(f"Could not transcribe audio: {e}")
        return "", [], []


async def detect_chords_in(path):
    try:
        return await asyncio.wait_for(asyncio.to_thread(lambda: chord_detect.analyze(chord_detect.decode(str(path)))), timeout=180)
    except Exception as e:
        logger.warning(f"Could not detect chords: {e}")
        return None


# Create song from audio file (upload, transcribe, extract duration - all in one)
@api_router.post("/songs/from-audio")
async def create_song_from_audio(file: UploadFile = File(...), band: str = Query(default="", max_length=150)):
    """Create a new song from an audio file - transcribes lyrics and extracts duration"""

    # Validate file type
    allowed_extensions = ['.mp3', '.wav', '.m4a', '.mp4', '.ogg', '.flac', '.aac']
    file_ext = os.path.splitext(file.filename)[1].lower()
    if file_ext not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type. Allowed: {', '.join(allowed_extensions)}"
        )

    # Read file content
    content = await read_upload(file, 50 * 1024 * 1024, "50MB")

    default_name = os.path.splitext(file.filename)[0]
    await ensure_new_song(default_name, "", hint="Open it and upload this recording on its Audio tab.")

    # Generate song ID and filename
    song_id = str(uuid.uuid4())
    audio_filename = f"{song_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    audio_path = AUDIO_STORAGE_DIR / audio_filename

    # Save file
    with open(audio_path, "wb") as f:
        f.write(content)

    # Extract duration from audio file using mutagen
    extracted_duration = ""
    try:
        audio = AudioFile(str(audio_path))
        if audio and audio.info:
            duration_seconds = int(audio.info.length)
            mins = duration_seconds // 60
            secs = duration_seconds % 60
            extracted_duration = f"{mins}:{secs:02d}"
    except Exception as e:
        logger.warning(f"Could not extract duration from audio: {e}")

    # Transcribe lyrics (with word timings) and detect draft chords concurrently; either may fail independently.
    (transcribed_lyrics, words, lines), analysis = await asyncio.gather(transcribe_timed(audio_path, f"new song {song_id}"), detect_chords_in(audio_path))
    detected = {}
    if analysis is not None:
        chart = chord_detect.chordpro(analysis, words, lines)
        if chart:
            detected['chord_chart'] = chart[:100000]
            detected['notes'] = DRAFT_CHORD_NOTE if transcribed_lyrics else DRAFT_CHORD_NOTE + " " + NO_LYRICS_NOTE
        if analysis.key:
            detected['key'] = analysis.key
            detected['chart_key'] = analysis.key
        if analysis.tempo:
            detected['tempo'] = str(analysis.tempo)

    # Create song document
    song_doc = {
        "id": song_id,
        "name": default_name,
        "artist": "",
        "bands": [band.strip()] if band.strip() else [],
        "key": "",
        "tempo": "",
        "duration": extracted_duration,
        "notes": "",
        "lyrics": transcribed_lyrics,
        "word_times": word_times_from(words),
        "audio_file": audio_filename,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    song_doc.update(detected)

    await db.songs.insert_one(song_doc)

    # Return without _id
    if "_id" in song_doc:
        del song_doc["_id"]

    return song_doc


PLACEMENT_NOTES = {
    "timed": "Chords follow the singing in the recording.",
    "approximate": "Chords are spread evenly over the lyrics because the recording could not be transcribed. Move them to the right words.",
    "chords-only": "The song has no lyrics, so only the chord sequence is shown.",
}


# Detect chords in a recording and place them over this song's own lyrics.
@api_router.post("/songs/{song_id}/chords-from-audio")
async def chords_from_audio(song_id: str, apply: bool = False, replace: bool = False, file: Optional[UploadFile] = File(default=None)):
    """Propose (or, with apply, save) a ChordPro chart: the song's lyrics with chords detected from a recording.

    Uses the uploaded file, otherwise the song's attached practice audio. Without apply nothing is saved.
    apply never overwrites an existing chart unless replace is set, and never if the chart changed meanwhile.
    """
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")
    temp_path = None
    try:
        if file is not None and file.filename:
            ext = os.path.splitext(file.filename)[1].lower()
            if ext not in AUDIO_EXTENSIONS:
                raise HTTPException(status_code=400, detail=f"Unsupported file type. Allowed: {', '.join(AUDIO_EXTENSIONS)}")
            content = await read_upload(file, 50 * 1024 * 1024, "50MB")
            with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
                tmp.write(content)
                temp_path = tmp.name
            audio_path = temp_path
        else:
            from backup_archive import safe_audio
            stored = song.get("audio_file") or ""
            if not safe_audio(stored) or not (AUDIO_STORAGE_DIR / stored).exists():
                raise HTTPException(status_code=400, detail="Choose a recording: this song has no practice audio attached.")
            audio_path = AUDIO_STORAGE_DIR / stored

        lyrics = song.get("lyrics") or ""
        (text, words, _lines), analysis = await asyncio.gather(transcribe_timed(audio_path, f"song {song_id}"), detect_chords_in(audio_path))
        if analysis is None or not any(s.root is not None for s in analysis.segments):
            raise HTTPException(status_code=422, detail="No chords could be detected in this recording.")
        chart, placement = chord_detect.merge_lyrics(analysis, lyrics, words)
        result = {
            "chord_chart": chart[:100000],
            "chart_key": analysis.key or "",
            "key": analysis.key or "",
            "tempo": str(analysis.tempo) if analysis.tempo else "",
            "placement": placement,
            "lyrics_source": "song" if lyrics.strip() else ("recording" if words else "none"),
            "message": PLACEMENT_NOTES[placement],
            "applied": False,
        }
        if not apply:
            return result

        existing = song.get("chord_chart")
        if (existing or "").strip() and not replace:
            raise HTTPException(status_code=409, detail="This song already has a chord chart. Confirm replacing it.")
        note = f"{DRAFT_CHORD_NOTE} {PLACEMENT_NOTES[placement]}"
        notes = song.get("notes") or ""
        update = {
            "chord_chart": result["chord_chart"],
            "chart_key": result["chart_key"],
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        update["chord_draft"] = {"chart": result["chord_chart"], "key": result["chart_key"], "at": update["updated_at"]}
        if DRAFT_CHORD_NOTE not in notes:
            update["notes"] = f"{notes}\n\n{note}".strip()[:10000]
        if not (song.get("key") or "").strip() and result["key"]:
            update["key"] = result["key"]
        if not (song.get("tempo") or "").strip() and result["tempo"]:
            update["tempo"] = result["tempo"]
        # Asking for chords over the lyrics means wanting them on stage: lyrics-only display becomes Chords & lyrics.
        if placement != "chords-only" and (song.get("performance_display") or "lyrics") == "lyrics":
            update["performance_display"] = "chart"
            result["performance_display"] = "chart"
        guard = {"id": song_id, "chord_chart": existing} if "chord_chart" in song else {"id": song_id, "chord_chart": {"$exists": False}}
        outcome = await db.songs.update_one(guard, {"$set": update})
        if outcome.matched_count != 1:
            raise HTTPException(status_code=409, detail="The song changed while chords were detected. Try again.")
        result["applied"] = True
        return result
    finally:
        if temp_path:
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def audio_present(name) -> bool:
    """True when the song's recording file is really on the audio volume (48 restored songs point at missing files)."""
    from backup_archive import safe_audio
    return bool(name) and safe_audio(name) and (AUDIO_STORAGE_DIR / name).is_file()


async def save_link_mp3(song_id: str, audio_url: str):
    """Download a Bandcamp MP3 as a new practice recording file. Returns (filename, 'm:ss' or '')."""
    audio_filename = f"{song_id}_{uuid.uuid4().hex[:8]}.mp3"
    audio_path = AUDIO_STORAGE_DIR / audio_filename
    try:
        with open(audio_path, "wb") as sink:
            await link_import.download_audio(audio_url, sink)
    except BaseException:
        audio_path.unlink(missing_ok=True)
        raise
    length = ""
    try:
        seconds = int(AudioFile(str(audio_path)).info.length)
        length = f"{seconds // 60}:{seconds % 60:02d}"
    except Exception:
        pass
    return audio_filename, length


class PracticeLink(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(default="", max_length=2000)


# The song's practice track from a link: Bandcamp becomes a real MP3 recording; YouTube plays from YouTube.
@api_router.put("/songs/{song_id}/practice-link")
async def set_practice_link(song_id: str, body: PracticeLink):
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")
    url = body.url.strip()
    stamp = datetime.now(timezone.utc).isoformat()
    update = {"updated_at": stamp}
    if not url:
        update["source_url"] = ""
        message = "Link removed."
    else:
        try:
            kind, canonical = link_import.classify(url)
        except link_import.LinkError:
            raise HTTPException(status_code=422, detail="Use a Bandcamp track link or a YouTube video link, or upload the recording. Other sites cannot play in Practice Mode.")
        update["source_url"] = canonical
        if kind == "bandcamp":
            try:
                details = await link_import.fetch_details(canonical)
                if not details["audio_url"]:
                    raise link_import.LinkError("Bandcamp has no playable audio for this track.")
                filename, length = await save_link_mp3(song_id, details["audio_url"])
            except link_import.LinkError as e:
                raise HTTPException(status_code=422, detail=str(e))
            update["audio_file"] = filename  # The previous file is kept on disk, as for uploads.
            if length and not (song.get("duration") or "").strip():
                update["duration"] = length
            message = "Bandcamp recording saved as this song's practice track."
        else:
            message = "YouTube link saved. Practice Mode plays it when the song has no recording (needs internet)."
    await db.songs.update_one({"id": song_id}, {"$set": update})
    updated = await db.songs.find_one({"id": song_id}, {"_id": 0})
    return {"song": Song.model_validate(updated).model_dump(mode="json"), "message": message,
            "audio_present": audio_present(updated.get("audio_file"))}


@api_router.get("/song-audio-status")  # Not under /songs/: that would be read as a song id
async def audio_status():
    """Songs whose recording file is missing from the server, so the app can say so and use the YouTube link."""
    rows = await db.songs.find({"audio_file": {"$nin": [None, ""]}}, {"_id": 0, "id": 1, "audio_file": 1}).to_list(length=None)
    return {"missing": [r["id"] for r in rows if not audio_present(r["audio_file"])]}


class LinkImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(min_length=1, max_length=2000)
    band_id: str = Field(default="", pattern=r"^$|^[A-Za-z0-9_-]{1,100}$")
    audio: bool = True


async def duplicate_plan():
    """Each group of songs with the same title and artist: the song to keep, and the copies to fold into it."""
    songs = await db.songs.find({}, {"_id": 0}).to_list(length=None)
    groups = song_identity.duplicate_groups(songs)
    if not groups:
        return []
    uses = {}
    for row in await db.setlists.find({}, {"_id": 0, "song_ids": 1}).to_list(length=None):
        for sid in set(row.get("song_ids") or []):
            uses[sid] = uses.get(sid, 0) + 1
    for row in await db.stagehand_rehearsals.find({}, {"_id": 0, "song_ids": 1}).to_list(length=None):
        for sid in set(row.get("song_ids") or []):
            uses[sid] = uses.get(sid, 0) + 1
    plan = []
    for group in groups:
        ranked = sorted(group, key=lambda s: song_identity.keeper_rank(s, audio_present(s.get("audio_file")), uses.get(s["id"], 0)), reverse=True)
        plan.append({"keep": ranked[0], "remove": ranked[1:]})
    return plan


def _brief(song):
    return {"id": song["id"], "name": song.get("name", ""), "artist": song.get("artist", "")}


@api_router.get("/song-duplicates")  # Not under /songs/: that would be read as a song id
async def song_duplicates():
    """Songs that are in the library more than once (same title and artist)."""
    plan = await duplicate_plan()
    return {"groups": [{"keep": _brief(g["keep"]), "remove": [_brief(s) for s in g["remove"]]} for g in plan],
            "extra_copies": sum(len(g["remove"]) for g in plan)}


@api_router.post("/song-duplicates/merge")
async def merge_song_duplicates():
    """Fold each duplicate into the song kept: blanks filled from the copies, labels and band profiles combined,
    set lists, rehearsal plans and arrangements pointed at the kept song. Removed copies are kept in merged_songs."""
    plan = await duplicate_plan()
    mapping = {}
    stamp = datetime.now(timezone.utc).isoformat()
    for group in plan:
        keep, others = group["keep"], group["remove"]
        changes = song_identity.merged_fields(keep, others, lambda s: audio_present(s.get("audio_file")))
        if changes:
            changes["updated_at"] = stamp
            await db.songs.update_one({"id": keep["id"]}, {"$set": changes})
        for other in others:
            mapping[other["id"]] = keep["id"]
            await db.merged_songs.insert_one({**other, "merged_into": keep["id"], "merged_at": stamp})
    if not mapping:
        return {"merged": 0, "message": "No duplicate songs."}
    removed = list(mapping)
    for row in await db.setlists.find({"song_ids": {"$in": removed}}, {"_id": 0, "id": 1, "song_ids": 1}).to_list(length=None):
        await db.setlists.update_one({"id": row["id"]}, {"$set": {"song_ids": song_identity.replace_ids(row["song_ids"], mapping), "updated_at": stamp}})
    for row in await db.stagehand_rehearsals.find({"$or": [{"song_ids": {"$in": removed}}, {"outcomes.song_id": {"$in": removed}}]}, {"_id": 0}).to_list(length=None):
        changes = {"song_ids": song_identity.replace_ids(row.get("song_ids"), mapping)}
        if row.get("outcomes"):
            seen, outcomes = set(), []
            for outcome in row["outcomes"]:
                outcome = {**outcome, "song_id": mapping.get(outcome.get("song_id"), outcome.get("song_id"))}
                if outcome["song_id"] not in seen:
                    seen.add(outcome["song_id"])
                    outcomes.append(outcome)
            changes["outcomes"] = outcomes
        await db.stagehand_rehearsals.update_one({"id": row["id"]}, {"$set": changes})
    for old, new in mapping.items():
        await db.songs.update_many({"arrangement_of": old}, {"$set": {"arrangement_of": new}})
    await db.songs.delete_many({"id": {"$in": removed}})
    return {"merged": len(removed), "message": f"Merged {len(removed)} duplicate songs into {len(plan)} songs."}


# Add a song from a public link (Bandcamp track or YouTube video): to the library, and optionally to a band's repertoire.
@api_router.post("/songs/from-link")
async def create_song_from_link(request: LinkImportRequest):
    """Library: reuses a song already added from this link (or with the same title and artist), else creates it
    with title, artist, duration, album/credits and any published lyrics; with audio, also keeps the Bandcamp
    preview as practice audio and drafts chords from it. YouTube gives details only (no audio is downloaded). Repertoire: with band_id, adds the song to that band."""
    try:
        details = await link_import.fetch_details(request.url)
    except link_import.LinkError as e:
        raise HTTPException(status_code=422, detail=str(e))
    band = None
    if request.band_id:
        band = await db.stagehand_bands.find_one({"id": request.band_id}, {"_id": 0, "id": 1, "name": 1})
        if not band:
            raise HTTPException(status_code=404, detail="Band not found")
    warnings = []
    song = await db.songs.find_one({"source_url": details["source_url"]}, {"_id": 0})
    if song is None:
        same = song_identity.find_same(details["title"], details["artist"], await library_songs())
        song = await db.songs.find_one({"id": same["id"]}, {"_id": 0}) if same else None
    created = song is None
    audio_attached = False
    lyrics_source = ""
    if created:
        song_id = str(uuid.uuid4())
        fields = {"id": song_id, "name": details["title"], "artist": details["artist"], "duration": details["duration"],
                  "lyrics": details["lyrics"], "notes": link_import.describe(details), "source_url": details["source_url"]}
        if details["lyrics"]:
            lyrics_source = "bandcamp"
        if request.audio and details["audio_url"]:
            try:
                audio_filename, audio_length = await save_link_mp3(song_id, details["audio_url"])
                audio_attached = True
            except link_import.LinkError as e:
                warnings.append(f"Audio was not added: {e}")
            if audio_attached:
                audio_path = AUDIO_STORAGE_DIR / audio_filename
                fields["audio_file"] = audio_filename
                fields["duration"] = fields["duration"] or audio_length
                (text, words, lines), analysis = await asyncio.gather(transcribe_timed(audio_path, f"new song {song_id}"), detect_chords_in(audio_path))
                fields["word_times"] = word_times_from(words)
                if not fields["lyrics"] and text:
                    fields["lyrics"] = text
                    lyrics_source = "transcribed"
                if analysis is not None and any(s.root is not None for s in analysis.segments):
                    if details["lyrics"]:
                        chart, _placement = chord_detect.merge_lyrics(analysis, details["lyrics"], words)
                    else:
                        chart = chord_detect.chordpro(analysis, words, lines)
                    if chart:
                        fields["chord_chart"] = chart[:100000]
                        fields["chord_draft"] = {"chart": chart[:100000], "key": analysis.key or "", "at": datetime.now(timezone.utc).isoformat()}
                        note = DRAFT_CHORD_NOTE if fields["lyrics"] else DRAFT_CHORD_NOTE + " " + NO_LYRICS_NOTE
                        fields["notes"] = f"{fields['notes']}\n\n{note}"[:10000]
                    if analysis.key:
                        fields["key"] = analysis.key
                        if fields.get("chord_chart"):
                            fields["chart_key"] = analysis.key
                    if analysis.tempo:
                        fields["tempo"] = str(analysis.tempo)
        elif request.audio and details.get("site") == "Bandcamp":
            warnings.append("Bandcamp has no playable audio for this track, so no practice audio or chords were added.")
        if band:
            fields["bands"] = [band["name"]]
        song_obj = Song(**fields)
        song = song_obj.model_dump()
        song["created_at"] = song["created_at"].isoformat()
        song["updated_at"] = song["updated_at"].isoformat()
        await db.songs.insert_one(song)
        song.pop("_id", None)
        schedule_details_lookup(song)
    if not created and not song.get("source_url"):
        # An existing song without a link gets this one (a YouTube link then plays in Practice Mode).
        await db.songs.update_one({"id": song["id"], "source_url": {"$in": [None, ""]}}, {"$set": {"source_url": details["source_url"]}})
        song = await db.songs.find_one({"id": song["id"]}, {"_id": 0})
    added_to_band = False
    if band:
        stamp = datetime.now(timezone.utc).isoformat()
        profile = BandProfile(status="active", readiness="auto", revision=uuid.uuid4().hex, updated_at=stamp).model_dump()
        field = f"band_repertoire.{band['id']}"
        outcome = await db.songs.update_one({"id": song["id"], field: {"$exists": False}}, {"$set": {field: profile, "updated_at": stamp}})
        added_to_band = outcome.modified_count == 1
        if not any(str(n).strip().lower() == band["name"].strip().lower() for n in song.get("bands") or []):
            await db.songs.update_one({"id": song["id"]}, {"$push": {"bands": band["name"]}, "$set": {"updated_at": stamp}})
        song = await db.songs.find_one({"id": song["id"]}, {"_id": 0})
    return {"song": Song.model_validate(song).model_dump(mode="json"), "site": details.get("site", ""), "created": created, "added_to_band": added_to_band,
            "audio_attached": audio_attached, "lyrics_source": lyrics_source, "warnings": warnings}


# Audio file upload for practice mode with optional transcription
@api_router.post("/songs/{song_id}/audio")
async def upload_song_audio(song_id: str, transcribe: bool = False, replace_existing: bool = True, file: UploadFile = File(...)):
    """Upload a practice audio file for a song, extract duration, and optionally transcribe to lyrics"""

    # Check song exists
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")

    if not replace_existing and song.get("audio_file"):
        raise HTTPException(status_code=409, detail="A practice recording already exists. Use the song editor to replace it explicitly.")

    # Validate file type
    allowed_extensions = ['.mp3', '.wav', '.m4a', '.mp4', '.ogg', '.flac', '.aac']
    file_ext = os.path.splitext(file.filename)[1].lower()
    if file_ext not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type. Allowed: {', '.join(allowed_extensions)}"
        )

    # Read file content
    content = await read_upload(file, 50 * 1024 * 1024, "50MB")

    # Preserve the previous recording during replacement. Orphans are retained for safety.

    # Generate unique filename
    audio_filename = f"{song_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    audio_path = AUDIO_STORAGE_DIR / audio_filename

    # Save file
    with open(audio_path, "wb") as f:
        f.write(content)

    # Extract duration from audio file using mutagen
    extracted_duration = None
    try:
        audio = AudioFile(str(audio_path))
        if audio and audio.info:
            duration_seconds = int(audio.info.length)
            mins = duration_seconds // 60
            secs = duration_seconds % 60
            extracted_duration = f"{mins}:{secs:02d}"
    except Exception as e:
        logger.warning(f"Could not extract duration from audio: {e}")

    # Transcribe audio if requested
    transcribed_lyrics = None
    words = []
    if transcribe:
        text, words, _lines = await transcribe_timed(audio_path, f"song {song_id}")
        transcribed_lyrics = text or None

    # Update song with audio file reference and duration if extracted
    update_data = {
        "audio_file": audio_filename,
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    # Timings belong to one recording: a new recording gets its own (when transcribed) or none.
    update_data["word_times"] = word_times_from(words) if transcribe else []
    if extracted_duration and (replace_existing or not song.get("duration")):
        update_data["duration"] = extracted_duration
    update = {"$set": update_data}
    if transcribed_lyrics:
        update_data["lyrics"] = transcribed_lyrics
        previous = song.get("lyrics") or ""
        # Typed lyrics are kept in Lyric history (restorable), never silently replaced.
        if previous.strip() and previous != transcribed_lyrics and len(previous) <= 100000:
            update["$push"] = {"lyric_history": {"$each": [{"lyrics": previous, "saved_at": update_data["updated_at"]}], "$slice": -10}}

    await db.songs.update_one({"id": song_id}, update)

    return {
        "message": "Audio uploaded successfully",
        "audio_file": audio_filename,
        "duration": extracted_duration,
        "lyrics": transcribed_lyrics
    }


@api_router.delete("/songs/{song_id}/audio")
async def delete_song_audio(song_id: str):
    """Delete a song's practice audio file"""

    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")

    if not song.get('audio_file'):
        raise HTTPException(status_code=404, detail="No audio file to delete")

    # PDF originals cannot be removed through the audio endpoint.
    from backup_archive import safe_audio
    if not safe_audio(song['audio_file']):
        raise HTTPException(status_code=400, detail="Invalid audio reference")
    # Delete file
    audio_path = AUDIO_STORAGE_DIR / song['audio_file']
    if audio_path.exists():
        audio_path.unlink()

    # Update song
    await db.songs.update_one(
        {"id": song_id},
        {"$set": {"audio_file": "", "updated_at": datetime.now(timezone.utc).isoformat()}}
    )

    return {"message": "Audio deleted successfully"}


@api_router.get("/audio/{filename}")
async def get_audio_file(filename: str, request: Request):
    """Stream an audio file, with byte ranges so players can seek (and iOS will play it)."""
    from backup_archive import safe_audio
    if not safe_audio(filename):
        raise HTTPException(status_code=404, detail="Audio file not found")
    audio_path = AUDIO_STORAGE_DIR / filename
    if audio_path.is_symlink() or not audio_path.is_file():
        raise HTTPException(status_code=404, detail="Audio file not found")
    return ranged_file(request, audio_path, audio_type(filename),
                       {'Content-Disposition': f'inline; filename="{filename}"'})

@api_router.post("/songs/transcribe-audio", status_code=201)
async def transcribe_audio(file: UploadFile = File(...)):
    """Transcribe audio file (.mp3, .wav, etc.) to lyrics using OpenAI Whisper"""

    # Validate file type
    allowed_extensions = ['.mp3', '.wav', '.m4a', '.mp4', '.mpeg', '.mpga', '.webm']
    file_ext = os.path.splitext(file.filename)[1].lower()
    if file_ext not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type. Allowed: {', '.join(allowed_extensions)}"
        )

    # Check file size (25MB limit)
    content = await read_upload(file, 25 * 1024 * 1024, "25MB")
    song_name = os.path.splitext(file.filename)[0]
    await ensure_new_song(song_name, "")  # 409 with the existing song, before paying for transcription
    tmp_path = None
    try:
        # Initialize OpenAI transcription client
        stt = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))

        # Save to temp file
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext) as tmp_file:
            tmp_file.write(content)
            tmp_path = tmp_file.name

        # Transcribe
        with open(tmp_path, "rb") as audio_file:
            response = await stt.audio.transcriptions.create(
                file=audio_file,
                model="whisper-1",
                response_format="text"
            )

        # Extract text from response (handle both string and object)
        if isinstance(response, str):
            transcribed_text = response
        else:
            # If it's an object, try to get the text attribute
            transcribed_text = getattr(response, 'text', str(response))

        # Create song with transcribed lyrics
        song_data = SongCreate(
            name=song_name,
            artist="",
            lyrics=transcribed_text
        )

        return await create_song(song_data)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Transcription error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

@api_router.post("/songs/transcribe-url", status_code=201)
async def transcribe_audio_url(request: AudioTranscribeRequest):
    """Download audio from URL and transcribe to lyrics."""
    # Disabled until a destination-validating downloader is implemented.
    raise HTTPException(status_code=403, detail="Remote audio downloads are disabled. Upload a local audio file instead.")


@api_router.post("/setlists", response_model=SetList, status_code=201)
async def create_setlist(input: SetListCreate):
    setlist_dict = input.model_dump(exclude_none=True)
    setlist_obj = SetList(**setlist_dict)

    doc = setlist_obj.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    doc['updated_at'] = doc['updated_at'].isoformat()

    await db.setlists.insert_one(doc)
    return setlist_obj

@api_router.get("/setlists", response_model=List[SetList])
async def get_setlists():
    setlists = await db.setlists.find({}, {"_id": 0}).to_list(length=None)

    for setlist in setlists:
        if isinstance(setlist['created_at'], str):
            setlist['created_at'] = datetime.fromisoformat(setlist['created_at'])
        if isinstance(setlist['updated_at'], str):
            setlist['updated_at'] = datetime.fromisoformat(setlist['updated_at'])

    return setlists

@api_router.get("/setlists/{setlist_id}", response_model=SetList)
async def get_setlist(setlist_id: str):
    setlist = await db.setlists.find_one({"id": setlist_id}, {"_id": 0})
    if not setlist:
        raise HTTPException(status_code=404, detail="SetList not found")

    if isinstance(setlist['created_at'], str):
        setlist['created_at'] = datetime.fromisoformat(setlist['created_at'])
    if isinstance(setlist['updated_at'], str):
        setlist['updated_at'] = datetime.fromisoformat(setlist['updated_at'])

    return setlist

@api_router.get("/setlists/{setlist_id}/performance")
async def get_performance_setlist(setlist_id: str):
    setlist = await get_setlist(setlist_id)
    ids = setlist.get("song_ids") or []
    records = await db.songs.find({"id": {"$in": list(set(ids))}}, {"_id": 0, "lyric_history": 0}).to_list(length=None) if ids else []
    by_id = {record["id"]: record for record in records}
    return {
        "setlist": SetList.model_validate(setlist),
        "songs": [Song.model_validate(by_id[song_id]) for song_id in ids if song_id in by_id],
        "missing_song_ids": [song_id for song_id in ids if song_id not in by_id],
        "missing_audio": [r["id"] for r in records if r.get("audio_file") and not audio_present(r["audio_file"])],
    }


@api_router.put("/setlists/{setlist_id}", response_model=SetList)
async def update_setlist(setlist_id: str, input: SetListUpdate):
    setlist = await db.setlists.find_one({"id": setlist_id}, {"_id": 0})
    if not setlist:
        raise HTTPException(status_code=404, detail="SetList not found")

    query = {"id": setlist_id}
    if input.expected_updated_at is not None:
        raw_stamp = setlist.get('updated_at')
        try:
            current_stamp = datetime.fromisoformat(raw_stamp.replace('Z', '+00:00')) if isinstance(raw_stamp, str) else raw_stamp
            if not isinstance(current_stamp, datetime):
                raise ValueError('Missing setlist timestamp')
            expected = input.expected_updated_at
            current_stamp = current_stamp if current_stamp.tzinfo else current_stamp.replace(tzinfo=timezone.utc)
            expected = expected if expected.tzinfo else expected.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError, AttributeError):
            raise HTTPException(409, 'Setlist timestamp is invalid; reload before saving')
        if expected != current_stamp:
            raise HTTPException(409, 'Setlist changed elsewhere. Reload before saving.')
        query['updated_at'] = raw_stamp
    update_data = {k: v for k, v in input.model_dump(exclude={'expected_updated_at'}).items() if v is not None}
    if update_data:
        update_data['updated_at'] = datetime.now(timezone.utc).isoformat()
        result = await db.setlists.update_one(query, {"$set": update_data})
        if result.matched_count != 1:
            raise HTTPException(409, 'Setlist changed elsewhere. Reload before saving.')

    updated_setlist = await db.setlists.find_one({"id": setlist_id}, {"_id": 0})
    if isinstance(updated_setlist['created_at'], str):
        updated_setlist['created_at'] = datetime.fromisoformat(updated_setlist['created_at'])
    if isinstance(updated_setlist['updated_at'], str):
        updated_setlist['updated_at'] = datetime.fromisoformat(updated_setlist['updated_at'])

    return updated_setlist

@api_router.delete("/setlists/{setlist_id}")
async def delete_setlist(setlist_id: str):
    gig = await db.stagehand_gigs.find_one({"sets.setlist_id": setlist_id, "status": {"$ne": "completed"}}, {"_id": 0, "date": 1, "venue_name": 1, "title": 1})
    if gig:
        # An upcoming show that uses it could no longer be edited or completed. (Completed shows keep their own copy.)
        where = " ".join(str(gig.get(k) or "") for k in ("date", "title", "venue_name")).strip() or "an upcoming show"
        raise HTTPException(status_code=409, detail=f"This set list is used by the show {where}. Remove it from the show first.")
    result = await db.setlists.delete_one({"id": setlist_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="SetList not found")
    await db.setlist_shares.delete_many({"setlist_id": setlist_id})  # Its share link stops working.
    return {"message": "SetList deleted successfully"}


# Backup/Restore endpoints
class BackupData(BaseModel):
    version: str
    songs: List[dict]
    setlists: List[dict]

@api_router.post("/restore")
async def restore_backup(backup: BackupData):
    """Validate first, then import as new records with remapped relationships.
    A song already in the library (same title and artist) is reused, never added a second time."""
    song_id_map = {}
    pending = []
    lists = []
    reused = 0
    known = await library_songs()
    try:
        for raw in backup.songs:
            old_id = raw.get("id")
            if old_id is not None and (not isinstance(old_id, str) or (old_id and old_id in song_id_map)):
                raise ValueError("Duplicate or invalid song ID")
            values = {k: raw[k] for k in Song.model_fields if k in raw and raw[k] is not None}
            for k in ("id", "created_at", "updated_at", "audio_file", "score_file", "score_pages", "band_repertoire"):
                values.pop(k, None)
            values.setdefault("name", "Untitled")
            song = Song(**values)
            same = song_identity.find_same(song.name, song.artist, known)
            if same:
                reused += 1
                if old_id:
                    song_id_map[old_id] = same["id"]
                continue
            known.append({"id": song.id, "name": song.name, "artist": song.artist})
            if old_id:
                song_id_map[old_id] = song.id
            pending.append(song)
        for song in pending:
            song.arrangement_of = song_id_map.get(song.arrangement_of, "")
            if song.arrangement_of == song.id:
                song.arrangement_of = ""
        for raw in backup.setlists:
            values = {k: raw[k] for k in SetList.model_fields if k in raw and raw[k] is not None}
            for k in ("id", "created_at", "updated_at"):
                values.pop(k, None)
            values.setdefault("name", "Untitled")
            ids = values.get("song_ids", [])
            if not isinstance(ids, list) or not all(isinstance(sid, str) for sid in ids):
                raise ValueError("Invalid setlist song IDs")
            values["song_ids"] = [song_id_map[sid] for sid in ids if sid in song_id_map]
            lists.append(SetList(**values))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail="Invalid backup records; no records imported") from exc
    # Validation errors cannot cause partial imports; storage failures still can on standalone MongoDB.
    if pending:
        await db.songs.insert_many([s.model_dump(mode="json") for s in pending])
    if lists:
        await db.setlists.insert_many([s.model_dump(mode="json") for s in lists])
    already = f" ({reused} already in the library were reused, not added again)" if reused else ""
    return {"message": f"Restored {len(pending)} songs{already} and {len(lists)} setlists",
            "songs_imported": len(pending), "songs_reused": reused, "setlists_imported": len(lists), "song_id_mappings": len(song_id_map)}

@api_router.delete("/clear-all")
async def clear_all_data():
    """Delete all songs and setlists only when explicitly enabled."""
    if os.getenv("STAGEHAND_ALLOW_CLEAR_ALL", "false").lower() != "true":
        raise HTTPException(status_code=403, detail="Bulk deletion is disabled by server configuration.")
    songs_result = await db.songs.delete_many({})
    setlists_result = await db.setlists.delete_many({})
    await db.setlist_shares.delete_many({})

    return {
        "message": "All data cleared",
        "songs_deleted": songs_result.deleted_count,
        "setlists_deleted": setlists_result.deleted_count
    }


@app.get("/healthz", include_in_schema=False)
async def health_check():
    try:
        await asyncio.wait_for(db.command("ping"), timeout=3)
    except Exception:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {"status": "ok"}


class VariantRequest(BaseModel):
    band_id: Optional[BandId] = None
    name: str = Field(min_length=1, max_length=200)
    band: str = Field(default="", max_length=100)

class BulkLabels(BaseModel):
    song_ids: List[str] = Field(min_length=1, max_length=100)
    band: str = Field(default="", max_length=100)
    tag: str = Field(default="", max_length=100)

@api_router.post("/repertoire/variants/{song_id}", response_model=Song, status_code=201)
async def create_variant(song_id: str, input: VariantRequest):
    source = await get_song(song_id)
    if not input.name.strip():
        raise HTTPException(status_code=422, detail="Arrangement name is required")
    values = {k: source[k] for k in SongCreate.model_fields if k in source and source[k] is not None}
    values.update(name=input.name.strip(), audio_file="", arrangement_of=source.get("arrangement_of") or song_id)
    await ensure_new_song(values["name"], values.get("artist", ""), hint="Give the arrangement its own name, like \"Song (acoustic)\".")
    values["readiness"] = "unrated"
    values["bands"] = [input.band.strip()] if input.band.strip() else []
    if input.band_id is None:
        return await create_song(SongCreate(**values))
    band = await db.stagehand_bands.find_one({"id": input.band_id}, {"_id": 0, "name": 1})
    if band is None:
        raise HTTPException(404, 'Band not found')
    name = band['name']
    if input.band.strip() and input.band.strip() != name:
        raise HTTPException(422, 'Band label does not match selected band ID')
    values["bands"] = [name] if len(name) <= 100 else []
    song = Song(**SongCreate(**values).model_dump(exclude_none=True))
    stamp = song.updated_at.isoformat()
    song.band_repertoire = {input.band_id: BandProfile(status='learning', readiness='auto', revision=uuid.uuid4().hex, updated_at=stamp)}
    doc = song.model_dump()
    doc['created_at'] = song.created_at.isoformat()
    doc['updated_at'] = stamp
    await db.songs.insert_one(doc)
    return song

@api_router.post("/repertoire/bulk-labels")
async def add_bulk_labels(input: BulkLabels):
    additions = {k: v.strip() for k, v in (("bands", input.band), ("tags", input.tag)) if v.strip()}
    if not additions:
        raise HTTPException(status_code=422, detail="Enter a band or tag")
    # Atomic per-song additions, with limits respected even when several requests overlap.
    changed = 0
    for song_id in dict.fromkeys(input.song_ids):
        updates = {"$set": {"updated_at": datetime.now(timezone.utc).isoformat()}, "$addToSet": additions}
        conditions = [{"id": song_id}]
        for field, value in additions.items():
            limit = 30 if field == "bands" else 50
            conditions.append({"$or": [{field: value}, {f"{field}.{limit-1}": {"$exists": False}}]})
        result = await db.songs.update_one({"$and": conditions}, updates)
        changed += result.matched_count
    return {"matched": changed, "requested": len(set(input.song_ids))}

@api_router.get("/version")
async def application_version():
    return JSONResponse(build_version(), headers={"Cache-Control": "no-store"})

# Include the router in the main app
from gig_routes import build_gig_router
app.include_router(api_router)
app.include_router(build_gig_router(db))
app.include_router(build_band_repertoire_router(db))
from rehearsal_routes import build_rehearsal_router
app.include_router(build_rehearsal_router(db))
from music_import_routes import build_music_import_router
app.include_router(build_music_import_router(db, Song))
from score_routes import build_score_router
app.include_router(build_score_router(db, AUDIO_STORAGE_DIR, Song))

# v1.8: protect a consistent archive against writes through this single app process.
from backup_routes import build_backup_router
from backup_archive import ArchiveError
from gig_routes import BandInput, VenueInput, GigInput, PlayedSet
from rehearsal_routes import Plan as RehearsalPlan, Outcome as RehearsalOutcome


def validate_backup_records(library):
    def input_values(model, row):
        return {k: row[k] for k in model.model_fields if k in row}
    for collection, rows in library.items():
        for row in rows:
            if not all(isinstance(row.get(k), str) and row[k] for k in ('created_at', 'updated_at')):
                raise ArchiveError('Record is missing timestamps: ' + collection)
            for k in ('created_at', 'updated_at'):
                datetime.fromisoformat(row[k].replace('Z', '+00:00'))
            if collection == 'songs': Song.model_validate(row)
            elif collection == 'setlists': SetList.model_validate(row)
            elif collection == 'stagehand_bands': BandInput.model_validate(input_values(BandInput, row))
            elif collection == 'stagehand_venues': VenueInput.model_validate(input_values(VenueInput, row))
            elif collection == 'stagehand_gigs':
                status = row.get('status')
                if status not in ('scheduled', 'cancelled', 'completed'):
                    raise ArchiveError('Invalid gig status')
                values = input_values(GigInput, row)
                if status == 'completed': values['status'] = 'scheduled'
                GigInput.model_validate(values)
                if status == 'completed':
                    slots = row.get('performed_sets')
                    if not isinstance(slots, list) or len(slots) != len(row.get('sets', [])) or not isinstance(row.get('completed_at'), str):
                        raise ArchiveError('Invalid completed gig')
                    for slot in slots:
                        songs = slot.get('songs') if isinstance(slot, dict) else None
                        if not isinstance(songs, list) or not all(isinstance(s, dict) and isinstance(s.get('id'), str) and isinstance(s.get('name'), str) for s in songs):
                            raise ArchiveError('Invalid performed song snapshot')
                        PlayedSet.model_validate({'setlist_id':slot.get('setlist_id'), 'song_ids':[s['id'] for s in songs]})
            elif collection == 'stagehand_rehearsals':
                RehearsalPlan.model_validate(input_values(RehearsalPlan, row))
                if row.get('status') not in ('planned','completed'):
                    raise ArchiveError('Invalid rehearsal status')
                if row['status'] == 'completed':
                    outcomes = row.get('outcomes')
                    if not isinstance(outcomes,list) or len(outcomes)!=len(row.get('song_ids',[])) or not isinstance(row.get('completed_at'),str):
                        raise ArchiveError('Invalid completed rehearsal')
                    for outcome in outcomes:
                        if not isinstance(outcome, dict): raise ArchiveError('Invalid rehearsal outcome')
                        RehearsalOutcome.model_validate(input_values(RehearsalOutcome, outcome))
                    if [o['song_id'] for o in outcomes] != row.get('song_ids'):
                        raise ArchiveError('Invalid rehearsal history order')


app.include_router(build_backup_router(db, AUDIO_STORAGE_DIR, build_version, validate_backup_records))
from member_routes import build_member_router, install_account_boundary
app.include_router(build_member_router(db, AUDIO_STORAGE_DIR))
from share_routes import build_share_router
app.include_router(build_share_router(db, AUDIO_STORAGE_DIR))
class _SharedExclusive:
    """Writes run side by side (shared); a backup export waits for them and holds writes off while it runs (exclusive).
    The old single lock made every save wait for any long upload, chord detection or import."""
    def __init__(self):
        self._cond = asyncio.Condition()
        self._writers = 0
        self._exclusive = False

    async def shared(self, call):
        async with self._cond:
            await self._cond.wait_for(lambda: not self._exclusive)
            self._writers += 1
        try:
            return await call()
        finally:
            async with self._cond:
                self._writers -= 1
                self._cond.notify_all()

    async def exclusive(self, call):
        async with self._cond:
            await self._cond.wait_for(lambda: not self._exclusive)
            self._exclusive = True
            await self._cond.wait_for(lambda: self._writers == 0)
        try:
            return await call()
        finally:
            async with self._cond:
                self._exclusive = False
                self._cond.notify_all()


_backup_write_lock = _SharedExclusive()

@app.middleware('http')
async def backup_consistency(request, call_next):
    path = request.url.path
    if path == '/api/backup/export' or path == '/api/backup/import':
        return await _backup_write_lock.exclusive(lambda: call_next(request))
    if path.startswith('/api/') and request.method in ('POST','PUT','PATCH','DELETE'):
        return await _backup_write_lock.shared(lambda: call_next(request))
    return await call_next(request)


install_account_boundary(app)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

