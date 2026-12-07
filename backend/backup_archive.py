"""Bounded, portable, checksummed Stagehand archives; no secrets or executable payloads."""
import hashlib
import json
import re
import shutil
import stat
import sys
import zipfile
from datetime import date, datetime, timezone
from pathlib import Path
from song_identity import find_same

COLLECTIONS = ('songs', 'setlists', 'stagehand_bands', 'stagehand_venues', 'stagehand_gigs', 'stagehand_rehearsals')
SCOPES = {'all': COLLECTIONS, 'library': COLLECTIONS[:2], 'audio': ()}
MAX_BYTES = 1024 * 1024 * 1024
MAX_UPLOAD = MAX_BYTES + 8 * 1024 * 1024
MAX_JSON = 16 * 1024 * 1024
MAX_ROWS = 20000
MAX_AUDIO = 5000
CHUNK = 1024 * 1024
EXTENSIONS = {'.mp3', '.wav', '.m4a', '.mp4', '.ogg', '.flac', '.aac'}

class ArchiveError(ValueError):
    pass

def require(condition, message):
    if not condition:
        raise ArchiveError(message)

def safe_audio(name):
    return isinstance(name, str) and bool(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_. -]{0,199}', name)) and '..' not in name and Path(name).suffix.lower() in EXTENSIONS

def safe_score(name):
    return isinstance(name, str) and bool(re.fullmatch(r"score-[a-f0-9]{64}\.pdf", name))

def safe_media(name):
    return safe_audio(name) or safe_score(name)

def validate_score_hash(name, entry):
    if safe_score(name):
        require(entry["sha256"] == name[6:-4] and 0 < entry["size"] <= 15*1024*1024, "Invalid original PDF checksum or size")

def safe_file(root, name):
    require(safe_media(name), 'Unsafe media filename')
    path = root / name
    require(not path.is_symlink(), 'Audio symlinks are not supported')
    return path

def json_default(value):
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    raise TypeError('Unsupported data type in library')

def encoded(value):
    return json.dumps(value, default=json_default, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(',', ':')).encode('utf-8')

def decode(data):
    def pairs(items):
        out = {}
        for k, v in items:
            require(k not in out, 'Duplicate JSON key')
            out[k] = v
        return out
    def invalid(_):
        raise ArchiveError('Non-finite JSON number')
    return json.loads(data, object_pairs_hook=pairs, parse_constant=invalid)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def hash_stream(stream, limit=MAX_BYTES):
    h = hashlib.sha256(); size = 0
    while True:
        part = stream.read(CHUNK)
        if not part:
            break
        size += len(part)
        require(size <= limit, 'Archive or entry exceeds size limit')
        h.update(part)
    return {'size': size, 'sha256': h.hexdigest()}

def hash_file(path, limit=MAX_BYTES):
    with path.open('rb') as stream:
        return hash_stream(stream, limit)

def validate_library(library):
    require(isinstance(library, dict) and set(library) == set(COLLECTIONS), 'Unsupported collection set')
    def fields(value, depth=0):
        require(depth <= 24, 'Record is nested too deeply')
        if isinstance(value, dict):
            for key, child in value.items():
                require(not key.startswith('$') and '.' not in key and '\x00' not in key and key != '_id', 'Invalid document field')
                fields(child, depth+1)
        elif isinstance(value, list):
            for child in value:
                fields(child, depth+1)
    for collection, rows in library.items():
        require(isinstance(rows, list) and len(rows) <= MAX_ROWS, 'Invalid record count')
        ids = set()
        for row in rows:
            require(isinstance(row, dict), 'Invalid record')
            record_id = row.get('id')
            # Song ids become recording file names on upload: letters, digits, '-' and '_' only.
            require(isinstance(record_id, str) and 0 < len(record_id) <= 100 and record_id not in ids and re.fullmatch(r'[A-Za-z0-9_-]+', record_id), 'Duplicate or invalid record ID')
            ids.add(record_id)
            fields(row)
            label = 'title' if collection in ('stagehand_gigs', 'stagehand_rehearsals') else 'name'
            require(isinstance(row.get(label), str), 'Record label is missing')
            if collection == 'songs':
                ref = row.get('audio_file', '')
                require(isinstance(ref, str) and (not ref or safe_audio(ref)), 'Invalid song audio reference')
                score = row.get('score_file', '')
                pages = row.get('score_pages', 0)
                require(isinstance(score, str) and (not score or safe_score(score)) and type(pages) is int and ((not score and pages == 0) or (bool(score) and 1 <= pages <= 6)), 'Invalid original PDF reference')
            if collection in ('setlists', 'stagehand_rehearsals'):
                require(isinstance(row.get('song_ids', []), list) and all(isinstance(x, str) for x in row.get('song_ids', [])), 'Invalid song references')
    require(sum(map(len, library.values())) <= MAX_ROWS, 'Too many records')

def missing_audio(library, names):
    return [{'song_id': s['id'], 'song': s['name'], 'filename': s[field]} for s in library['songs'] for field in ('audio_file', 'score_file') if s.get(field) and s[field] not in names]

def free_space(path, needed):
    require(shutil.disk_usage(path).free >= needed + 64*1024*1024, 'Insufficient temporary disk space; choose a smaller backup or free space')

def create_archive(path, library, audio_root, identity):
    # Round-trip to the portable representation before generating checksums.
    raw = encoded(library)
    require(len(raw) <= MAX_JSON, 'Library JSON exceeds 16 MiB limit')
    library = decode(raw); validate_library(library)
    files = []
    ignored = []
    # Only files a song uses: replaced recordings and files of deleted songs no longer ride along in every backup.
    used = {s.get(k) for s in library.get('songs', []) for k in ('audio_file', 'score_file') if s.get(k)}
    unused = []
    for f in sorted(audio_root.iterdir(), key=lambda p:p.name):
        if f.is_symlink() or not f.is_file() or not safe_media(f.name):
            if f.is_file() or f.is_symlink():
                ignored.append(f.name)
            continue
        if f.name not in used:
            unused.append(f.name)
            continue
        files.append(f)
    require(len(files) <= MAX_AUDIO, 'Too many audio files')
    require(len({f.name.casefold() for f in files}) == len(files), 'Audio filenames collide on case-insensitive systems')
    total = len(raw) + sum(f.stat().st_size for f in files)
    require(total <= MAX_BYTES, 'Backup exceeds the 1 GiB archive limit')
    free_space(path.parent, total + 8*1024*1024)
    entries = {}
    with zipfile.ZipFile(path, 'x', compression=zipfile.ZIP_STORED, allowZip64=True) as z:
        z.writestr('library.json', raw)
        for f in files:
            h=hashlib.sha256(); size=0
            with f.open('rb') as src, z.open('audio/'+f.name, 'w', force_zip64=True) as dest:
                while True:
                    chunk=src.read(CHUNK)
                    if not chunk: break
                    size+=len(chunk); require(size <= MAX_BYTES and size <= f.stat().st_size, 'Audio changed during backup')
                    h.update(chunk); dest.write(chunk)
            require(size == f.stat().st_size, 'Audio changed during backup')
            entries[f.name]={'size':size,'sha256':h.hexdigest()}
            validate_score_hash(f.name, entries[f.name])
        manifest={'format':'stagehand-portable','schema':1,'created_at':datetime.now(timezone.utc).isoformat(), 'application':identity,
                  'library':{'size':len(raw),'sha256':digest(raw)},'counts':{k:len(v) for k,v in library.items()},'audio':entries,
                  'missing_audio':missing_audio(library, entries),'ignored_files':ignored,'unused_files':len(unused)}
        metadata=encoded(manifest)
        require(len(metadata)<=MAX_JSON and len(raw)+sum(v['size'] for v in entries.values())+len(metadata)<=MAX_BYTES, 'Backup exceeds size limit')
        z.writestr('manifest.json',metadata)
    return manifest

def verify_archive(path):
    require(path.stat().st_size <= MAX_UPLOAD, 'Archive exceeds upload limit')
    try:
        with zipfile.ZipFile(path) as z:
            infos=z.infolist(); names=[i.filename for i in infos]
            require(len(infos)<=MAX_AUDIO+2 and len(names)==len(set(names)), 'Too many or duplicate archive entries')
            require(len({n.casefold() for n in names})==len(names), 'Case-insensitive archive name collision')
            require('manifest.json' in names and 'library.json' in names, 'Not a Stagehand portable backup')
            require(sum(i.file_size for i in infos)<=MAX_BYTES, 'Uncompressed archive exceeds 1 GiB')
            for i in infos:
                require(not i.is_dir() and not stat.S_ISLNK(i.external_attr >> 16) and not (i.flag_bits & 1), 'Unsupported ZIP entry')
                require(i.compress_type in (zipfile.ZIP_STORED,zipfile.ZIP_DEFLATED), 'Unsupported compression')
                require(i.filename in ('manifest.json','library.json') or (i.filename.startswith('audio/') and safe_media(i.filename[6:])), 'Unexpected or unsafe ZIP path')
            require(z.getinfo('manifest.json').file_size<=MAX_JSON and z.getinfo('library.json').file_size<=MAX_JSON,'Archive metadata too large')
            manifest=decode(z.read('manifest.json'))
            require(isinstance(manifest,dict) and manifest.get('format')=='stagehand-portable' and manifest.get('schema')==1,'Unsupported backup format')
            require(isinstance(manifest.get('created_at'),str) and isinstance(manifest.get('ignored_files'),list) and all(isinstance(n,str) for n in manifest['ignored_files']),'Invalid archive metadata')
            raw=z.read('library.json'); library=decode(raw); validate_library(library)
            require(manifest.get('library')=={'size':len(raw),'sha256':digest(raw)},'Library checksum mismatch')
            require(manifest.get('counts')=={k:len(v) for k,v in library.items()},'Record count mismatch')
            audio=manifest.get('audio')
            require(isinstance(audio,dict) and set(names)=={'manifest.json','library.json'}|{'audio/'+n for n in audio},'Audio inventory mismatch')
            for name, expected in audio.items():
                require(safe_media(name),'Unsafe media filename')
                validate_score_hash(name, expected)
                with z.open('audio/'+name) as src:
                    require(hash_stream(src)==expected,'Audio checksum mismatch: '+name)
            require(manifest.get('missing_audio')==missing_audio(library,audio),'Missing audio inventory mismatch')
            return manifest, library
    except ArchiveError:
        raise
    except (OSError,zipfile.BadZipFile,RuntimeError,KeyError,TypeError,ValueError,UnicodeError,RecursionError,OverflowError) as exc:
        raise ArchiveError('Invalid or corrupt archive') from exc

def plan_records(library, existing, scope):
    pending={}; conflicts=[]; unchanged={}
    for key in SCOPES[scope]:
        by_id={r['id']:r for r in existing[key]}
        require(len(by_id)==len(existing[key]),'Duplicate IDs in target database')
        pending[key]=[]; unchanged[key]=0
        for row in library[key]:
            old=by_id.get(row['id'])
            if old is None and key=='songs':
                # One song per title and artist: a different record of a song already here would be a duplicate.
                same=find_same(row.get('name'),row.get('artist'),existing[key]+pending[key])
                if same: conflicts.append({'collection':key,'id':row['id'],'name':row.get('name',''),'reason':'Same title and artist as a song already in the library'})
                else: pending[key].append(row)
            elif old is None: pending[key].append(row)
            elif encoded(old)==encoded(row): unchanged[key]+=1
            else: conflicts.append({'collection':key,'id':row['id'],'name':row.get('name',row.get('title',''))})
    return pending,unchanged,conflicts

def plan_audio(root, manifest):
    pending=[]; same=0; conflicts=[]
    on_disk={p.name.casefold():p.name for p in root.iterdir()}
    for name, expected in manifest['audio'].items():
        if name.casefold() in on_disk and on_disk[name.casefold()]!=name:
            conflicts.append(name); continue
        path=root/name
        if path.is_symlink() or (path.exists() and not path.is_file()): conflicts.append(name)
        elif path.exists():
            if hash_file(path)==expected: same+=1
            else: conflicts.append(name)
        else: pending.append(name)
    return pending,same,conflicts

def restore_audio(path, root, names, manifest):
    if names: free_space(root,sum(manifest['audio'][n]['size'] for n in names))
    with zipfile.ZipFile(path) as z:
        for name in names:
            dest=safe_file(root,name)
            # Write to a new hidden file, verify, and publish atomically without overwrite.
            import tempfile, os
            fd,temp=tempfile.mkstemp(prefix='.stagehand-restore-',dir=root)
            temp=Path(temp)
            try:
                with os.fdopen(fd,'wb') as out, z.open('audio/'+name) as src:
                    shutil.copyfileobj(src,out,CHUNK)
                require(hash_file(temp)==manifest['audio'][name],'Audio changed during restore')
                os.link(temp,dest)
            finally:
                temp.unlink(missing_ok=True)

if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1]!='verify':
        raise SystemExit('Usage: python backup_archive.py verify BACKUP.zip')
    manifest,_=verify_archive(Path(sys.argv[2]))
    print(json.dumps({'verified':True,'counts':manifest['counts'],'audio_files':len(manifest['audio']),'missing_audio':manifest['missing_audio']},indent=2))
