from fastapi import FastAPI, APIRouter, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field, ConfigDict
from typing import List, Optional
import uuid
from datetime import datetime, timezone
import aiohttp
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


# Define Models
class Song(BaseModel):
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
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class SongCreate(BaseModel):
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

class SetList(BaseModel):
    model_config = ConfigDict(extra="ignore")
    
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    song_ids: List[str] = []
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

class SetListCreate(BaseModel):
    name: str
    song_ids: Optional[List[str]] = []

class SetListUpdate(BaseModel):
    name: Optional[str] = None
    song_ids: Optional[List[str]] = None

class AudioTranscribeRequest(BaseModel):
    url: Optional[str] = None
    song_name: Optional[str] = None
    artist: Optional[str] = None


# Song Routes
@api_router.post("/songs", response_model=Song, status_code=201)
async def create_song(input: SongCreate):
    song_dict = input.model_dump()
    song_obj = Song(**song_dict)
    
    doc = song_obj.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    doc['updated_at'] = doc['updated_at'].isoformat()
    
    await db.songs.insert_one(doc)
    return song_obj

@api_router.get("/songs", response_model=List[Song])
async def get_songs():
    songs = await db.songs.find({}, {"_id": 0}).to_list(1000)
    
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
    if update_data:
        update_data['updated_at'] = datetime.now(timezone.utc).isoformat()
        await db.songs.update_one({"id": song_id}, {"$set": update_data})
    
    updated_song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if isinstance(updated_song['created_at'], str):
        updated_song['created_at'] = datetime.fromisoformat(updated_song['created_at'])
    if isinstance(updated_song['updated_at'], str):
        updated_song['updated_at'] = datetime.fromisoformat(updated_song['updated_at'])
    
    return updated_song

@api_router.delete("/songs/{song_id}")
async def delete_song(song_id: str):
    result = await db.songs.delete_one({"id": song_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Song not found")
    
    # Remove from all setlists
    await db.setlists.update_many({}, {"$pull": {"song_ids": song_id}})
    
    return {"message": "Song deleted successfully"}

@api_router.post("/songs/import", status_code=201)
async def import_song(file: UploadFile = File(...)):
    if not file.filename.endswith('.txt'):
        raise HTTPException(status_code=400, detail="Only .txt files are supported")
    
    content = await file.read()
    text = content.decode('utf-8')
    
    lines = text.strip().split('\n')
    
    # Try to parse first line as "Title - Artist" or just "Title"
    if lines:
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


# Create song from audio file (upload, transcribe, extract duration - all in one)
@api_router.post("/songs/from-audio")
async def create_song_from_audio(file: UploadFile = File(...)):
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
    content = await file.read()
    
    # Check file size (50MB limit)
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large. Maximum size: 50MB")
    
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
    
    # Transcribe audio
    transcribed_lyrics = ""
    try:
        stt = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
        with open(audio_path, "rb") as audio_file:
            response = await stt.audio.transcriptions.create(
                file=audio_file,
                model="whisper-1",
                response_format="text"
            )
        # Extract text from response
        if isinstance(response, str):
            transcribed_lyrics = response
        else:
            transcribed_lyrics = getattr(response, 'text', str(response))
        logger.info(f"Transcribed audio for new song {song_id}")
    except Exception as e:
        logger.warning(f"Could not transcribe audio: {e}")
    
    # Use filename (without extension) as default song name
    default_name = os.path.splitext(file.filename)[0]
    
    # Create song document
    song_doc = {
        "id": song_id,
        "name": default_name,
        "artist": "",
        "key": "",
        "tempo": "",
        "duration": extracted_duration,
        "notes": "",
        "lyrics": transcribed_lyrics,
        "audio_file": audio_filename,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    
    await db.songs.insert_one(song_doc)
    
    # Return without _id
    if "_id" in song_doc:
        del song_doc["_id"]
    
    return song_doc


# Audio file upload for practice mode with optional transcription
@api_router.post("/songs/{song_id}/audio")
async def upload_song_audio(song_id: str, transcribe: bool = False, file: UploadFile = File(...)):
    """Upload a practice audio file for a song, extract duration, and optionally transcribe to lyrics"""
    
    # Check song exists
    song = await db.songs.find_one({"id": song_id}, {"_id": 0})
    if not song:
        raise HTTPException(status_code=404, detail="Song not found")
    
    # Validate file type
    allowed_extensions = ['.mp3', '.wav', '.m4a', '.mp4', '.ogg', '.flac', '.aac']
    file_ext = os.path.splitext(file.filename)[1].lower()
    if file_ext not in allowed_extensions:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type. Allowed: {', '.join(allowed_extensions)}"
        )
    
    # Read file content
    content = await file.read()
    
    # Check file size (50MB limit for practice tracks)
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large. Maximum size: 50MB")
    
    # Delete old audio file if exists
    if song.get('audio_file'):
        old_path = AUDIO_STORAGE_DIR / song['audio_file']
        if old_path.exists():
            old_path.unlink()
    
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
    if transcribe:
        try:
            stt = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
            with open(audio_path, "rb") as audio_file:
                response = await stt.audio.transcriptions.create(
                    file=audio_file,
                    model="whisper-1",
                    response_format="text"
                )
            # Extract text from response
            if isinstance(response, str):
                transcribed_lyrics = response
            else:
                transcribed_lyrics = getattr(response, 'text', str(response))
            logger.info(f"Transcribed audio for song {song_id}")
        except Exception as e:
            logger.warning(f"Could not transcribe audio: {e}")
    
    # Update song with audio file reference and duration if extracted
    update_data = {
        "audio_file": audio_filename,
        "updated_at": datetime.now(timezone.utc).isoformat()
    }
    if extracted_duration:
        update_data["duration"] = extracted_duration
    if transcribed_lyrics:
        update_data["lyrics"] = transcribed_lyrics
    
    await db.songs.update_one({"id": song_id}, {"$set": update_data})
    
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
async def get_audio_file(filename: str):
    """Stream an audio file"""
    
    # Validate filename (prevent path traversal)
    if "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    
    audio_path = AUDIO_STORAGE_DIR / filename
    
    if not audio_path.exists():
        raise HTTPException(status_code=404, detail="Audio file not found")
    
    # Determine media type
    ext = audio_path.suffix.lower()
    media_types = {
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.m4a': 'audio/mp4',
        '.mp4': 'audio/mp4',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
        '.aac': 'audio/aac'
    }
    media_type = media_types.get(ext, 'audio/mpeg')
    
    return FileResponse(
        path=audio_path,
        media_type=media_type,
        filename=filename
    )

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
    content = await file.read()
    if len(content) > 25 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large. Maximum size: 25MB")
    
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
        
        # Clean up temp file
        os.unlink(tmp_path)
        
        # Extract text from response (handle both string and object)
        if isinstance(response, str):
            transcribed_text = response
        else:
            # If it's an object, try to get the text attribute
            transcribed_text = getattr(response, 'text', str(response))
        
        # Parse filename for song name (remove extension)
        song_name = os.path.splitext(file.filename)[0]
        
        # Create song with transcribed lyrics
        song_data = SongCreate(
            name=song_name,
            artist="",
            lyrics=transcribed_text
        )
        
        return await create_song(song_data)
        
    except Exception as e:
        logger.error(f"Transcription error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")

@api_router.post("/songs/transcribe-url", status_code=201)
async def transcribe_audio_url(request: AudioTranscribeRequest):
    """Download audio from URL and transcribe to lyrics"""
    
    if not request.url:
        raise HTTPException(status_code=400, detail="URL is required")
    
    # Validate URL format
    if not request.url.startswith(('http://', 'https://')):
        raise HTTPException(status_code=400, detail="URL must start with http:// or https://")
    
    try:
        # Download audio file
        async with aiohttp.ClientSession() as session:
            async with session.get(request.url, timeout=aiohttp.ClientTimeout(total=30)) as resp:
                if resp.status != 200:
                    raise HTTPException(
                        status_code=400, 
                        detail=f"Failed to download audio from URL. HTTP Status: {resp.status}. Make sure the URL is a direct link to an audio file, not a webpage."
                    )
                
                # Check content type
                content_type = resp.headers.get('content-type', '').lower()
                
                # Check if it's HTML (common mistake)
                if 'text/html' in content_type or 'text/plain' in content_type:
                    raise HTTPException(
                        status_code=400,
                        detail="URL points to a webpage, not an audio file. Please provide a direct link to an audio file (e.g., https://example.com/song.mp3)"
                    )
                
                chunks = bytearray()
                async for chunk in resp.content.iter_chunked(65536):
                    if len(chunks) + len(chunk) > 25 * 1024 * 1024:
                        raise HTTPException(status_code=400, detail="File too large. Maximum size: 25MB")
                    chunks.extend(chunk)
                content = bytes(chunks)
                
                # Check file size
                if len(content) > 25 * 1024 * 1024:
                    raise HTTPException(status_code=400, detail="File too large. Maximum size: 25MB")
                
                # Check if content is too small (likely not audio)
                if len(content) < 1024:  # Less than 1KB
                    raise HTTPException(
                        status_code=400,
                        detail="File too small to be a valid audio file. Make sure the URL points directly to an audio file."
                    )
                
                # Determine file extension from URL or content-type
                if 'audio/mpeg' in content_type or 'audio/mp3' in content_type:
                    file_ext = '.mp3'
                elif 'audio/wav' in content_type or 'audio/x-wav' in content_type:
                    file_ext = '.wav'
                elif 'audio/mp4' in content_type or 'audio/m4a' in content_type:
                    file_ext = '.m4a'
                elif 'audio/webm' in content_type:
                    file_ext = '.webm'
                elif 'audio/ogg' in content_type:
                    file_ext = '.ogg'
                elif 'audio/flac' in content_type:
                    file_ext = '.flac'
                else:
                    # Try to get from URL
                    url_ext = os.path.splitext(request.url)[1].lower()
                    if url_ext in ['.mp3', '.wav', '.m4a', '.mp4', '.mpeg', '.mpga', '.webm', '.ogg', '.flac']:
                        file_ext = url_ext
                    else:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Unable to determine audio format. Content-Type: {content_type}. URL must end with a supported audio extension (.mp3, .wav, .m4a, etc.)"
                        )
        
        # Initialize OpenAI STT
        stt = AsyncOpenAI(api_key=os.getenv("OPENAI_API_KEY"))
        
        # Save to temp file
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext) as tmp_file:
            tmp_file.write(content)
            tmp_path = tmp_file.name
        
        # Transcribe
        try:
            with open(tmp_path, "rb") as audio_file:
                response = await stt.audio.transcriptions.create(
                    file=audio_file,
                    model="whisper-1",
                    response_format="text"
                )
        except Exception as transcribe_error:
            # Clean up temp file
            os.unlink(tmp_path)
            error_msg = str(transcribe_error)
            if "Invalid file format" in error_msg:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid audio file format. The file must be a valid audio file in one of these formats: mp3, wav, m4a, mp4, mpeg, mpga, webm, ogg, flac. Make sure the URL points to a direct audio file, not a webpage or streaming service."
                )
            raise
        
        # Clean up temp file
        os.unlink(tmp_path)
        
        # Extract text from response (handle both string and object)
        if isinstance(response, str):
            transcribed_text = response
        else:
            # If it's an object, try to get the text attribute
            transcribed_text = getattr(response, 'text', str(response))
        
        # Create song with transcribed lyrics
        song_data = SongCreate(
            name=request.song_name or "Transcribed Song",
            artist=request.artist or "",
            lyrics=transcribed_text
        )
        
        return await create_song(song_data)
        
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Transcription error: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Transcription failed: {str(e)}")


# SetList Routes
@api_router.post("/setlists", response_model=SetList, status_code=201)
async def create_setlist(input: SetListCreate):
    setlist_dict = input.model_dump()
    setlist_obj = SetList(**setlist_dict)
    
    doc = setlist_obj.model_dump()
    doc['created_at'] = doc['created_at'].isoformat()
    doc['updated_at'] = doc['updated_at'].isoformat()
    
    await db.setlists.insert_one(doc)
    return setlist_obj

@api_router.get("/setlists", response_model=List[SetList])
async def get_setlists():
    setlists = await db.setlists.find({}, {"_id": 0}).to_list(1000)
    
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

@api_router.put("/setlists/{setlist_id}", response_model=SetList)
async def update_setlist(setlist_id: str, input: SetListUpdate):
    setlist = await db.setlists.find_one({"id": setlist_id}, {"_id": 0})
    if not setlist:
        raise HTTPException(status_code=404, detail="SetList not found")
    
    update_data = {k: v for k, v in input.model_dump().items() if v is not None}
    if update_data:
        update_data['updated_at'] = datetime.now(timezone.utc).isoformat()
        await db.setlists.update_one({"id": setlist_id}, {"$set": update_data})
    
    updated_setlist = await db.setlists.find_one({"id": setlist_id}, {"_id": 0})
    if isinstance(updated_setlist['created_at'], str):
        updated_setlist['created_at'] = datetime.fromisoformat(updated_setlist['created_at'])
    if isinstance(updated_setlist['updated_at'], str):
        updated_setlist['updated_at'] = datetime.fromisoformat(updated_setlist['updated_at'])
    
    return updated_setlist

@api_router.delete("/setlists/{setlist_id}")
async def delete_setlist(setlist_id: str):
    result = await db.setlists.delete_one({"id": setlist_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="SetList not found")
    
    return {"message": "SetList deleted successfully"}


# Backup/Restore endpoints
class BackupData(BaseModel):
    version: str
    songs: List[dict]
    setlists: List[dict]

@api_router.post("/restore")
async def restore_backup(backup: BackupData):
    """Restore songs and setlists from backup, mapping old IDs to new IDs"""
    
    song_id_map = {}  # old_id -> new_id
    imported_songs = 0
    imported_setlists = 0
    
    # Import songs and build ID mapping
    for song_data in backup.songs:
        old_id = song_data.get('id')
        
        # Create new song with new ID
        new_song = Song(
            name=song_data.get('name', 'Untitled'),
            artist=song_data.get('artist', ''),
            key=song_data.get('key', ''),
            tempo=song_data.get('tempo', ''),
            duration=song_data.get('duration', ''),
            notes=song_data.get('notes', ''),
            lyrics=song_data.get('lyrics', ''),
            scroll_speed=song_data.get('scroll_speed', 1.0),
            auto_scroll=song_data.get('auto_scroll', True)
        )
        
        doc = new_song.model_dump()
        doc['created_at'] = doc['created_at'].isoformat()
        doc['updated_at'] = doc['updated_at'].isoformat()
        
        await db.songs.insert_one(doc)
        
        # Map old ID to new ID
        if old_id:
            song_id_map[old_id] = new_song.id
        
        imported_songs += 1
    
    # Import setlists with mapped song IDs
    for setlist_data in backup.setlists:
        old_song_ids = setlist_data.get('song_ids', [])
        
        # Map old song IDs to new ones
        new_song_ids = []
        for old_id in old_song_ids:
            new_id = song_id_map.get(old_id)
            if new_id:
                new_song_ids.append(new_id)
        
        new_setlist = SetList(
            name=setlist_data.get('name', 'Untitled'),
            song_ids=new_song_ids
        )
        
        doc = new_setlist.model_dump()
        doc['created_at'] = doc['created_at'].isoformat()
        doc['updated_at'] = doc['updated_at'].isoformat()
        
        await db.setlists.insert_one(doc)
        imported_setlists += 1
    
    return {
        "message": f"Restored {imported_songs} songs and {imported_setlists} setlists",
        "songs_imported": imported_songs,
        "setlists_imported": imported_setlists,
        "song_id_mappings": len(song_id_map)
    }

@api_router.delete("/clear-all")
async def clear_all_data():
    """Delete all songs and setlists only when explicitly enabled."""
    if os.getenv("STAGEHAND_ALLOW_CLEAR_ALL", "false").lower() != "true":
        raise HTTPException(status_code=403, detail="Bulk deletion is disabled by server configuration.")
    songs_result = await db.songs.delete_many({})
    setlists_result = await db.setlists.delete_many({})
    
    return {
        "message": "All data cleared",
        "songs_deleted": songs_result.deleted_count,
        "setlists_deleted": setlists_result.deleted_count
    }


# Include the router in the main app
app.include_router(api_router)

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

