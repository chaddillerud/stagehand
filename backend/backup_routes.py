"""Authenticated through the existing nginx API boundary. Add-only restores, no deletes."""
import asyncio
import hashlib
import logging
import shutil
import tempfile
from pathlib import Path
from typing import Literal
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from datetime import datetime, timezone
from backup_archive import (safe_audio, COLLECTIONS, SCOPES, MAX_ROWS, MAX_UPLOAD, MAX_JSON, ArchiveError, encoded,
    create_archive, verify_archive, plan_records, plan_audio, restore_audio, free_space)

log=logging.getLogger(__name__)

def build_backup_router(db, audio_root, identity, validate_records):
    router=APIRouter(prefix='/api/backup',tags=['backup'])
    async def read_library(keys=COLLECTIONS):
        library={}; size=0; count=0
        for key in keys:
            library[key]=[]
            async for row in db[key].find({}, {'_id':0}).limit(MAX_ROWS+1):
                size+=len(encoded(row))+2; count+=1
                if size>MAX_JSON or count>MAX_ROWS:
                    raise ArchiveError('Library exceeds archive metadata limit')
                library[key].append(row)
        return library

    @router.get('/status')
    async def backup_status():
        """Last complete backup, and recordings a backup made now would contain or miss."""
        last=await db.backup_log.find_one({},{'_id':0},sort=[('created_at',-1)])
        names=[s['audio_file'] async for s in db.songs.find({'audio_file':{'$nin':[None,'']}},{'_id':0,'audio_file':1})]
        present=sum(1 for n in names if safe_audio(n) and (audio_root/n).is_file())
        return {'last_backup':last,'recordings':present,'missing_recordings':len(names)-present,
                'checked_at':datetime.now(timezone.utc).isoformat()}

    @router.get('/export')
    async def export_backup():
        scratch=Path(tempfile.mkdtemp(prefix='stagehand-backup-'))
        try:
            library=await read_library()
            path=scratch/'stagehand.zip'
            manifest=await asyncio.to_thread(create_archive,path,library,audio_root,identity())
            await asyncio.to_thread(verify_archive,path)
            # Remembered so the app can show when the last complete backup was made (and remind when it is old).
            await db.backup_log.insert_one({'created_at':manifest['created_at'],'recordings':sum(1 for n in manifest['audio'] if safe_audio(n)),
                                            'songs':manifest['counts'].get('songs',0),'missing_recordings':sum(1 for m in manifest['missing_audio'] if safe_audio(m['filename'])),
                                            'bytes':path.stat().st_size})
            return FileResponse(path,media_type='application/zip',filename='stagehand-'+manifest['created_at'][:19].replace(':','-')+'.zip',headers={'Cache-Control':'no-store'},background=BackgroundTask(shutil.rmtree,scratch,ignore_errors=True))
        except (ArchiveError,ValueError,OSError,TypeError) as exc:
            shutil.rmtree(scratch,ignore_errors=True)
            raise HTTPException(422,detail=str(exc)) from exc
        except BaseException:
            shutil.rmtree(scratch,ignore_errors=True)
            raise

    @router.post('/import')
    async def import_backup(request:Request,mode:Literal['preview','restore']='preview',scope:Literal['all','library','audio']='all',expected_sha:str=''):
        scratch=Path(tempfile.mkdtemp(prefix='stagehand-import-'))
        path=scratch/'upload.zip'; h=hashlib.sha256(); size=0
        try:
            length=request.headers.get('content-length')
            if length:
                if int(length)>MAX_UPLOAD: raise ArchiveError('Archive exceeds upload limit')
                free_space(scratch,int(length))
            with path.open('xb') as dest:
                async for chunk in request.stream():
                    size+=len(chunk)
                    if size>MAX_UPLOAD: raise ArchiveError('Archive exceeds upload limit')
                    if chunk:
                        free_space(scratch,len(chunk)); h.update(chunk); dest.write(chunk)
            sha=h.hexdigest()
            manifest,library=await asyncio.to_thread(verify_archive,path)
            # Validate actual application record schemas before any write.
            validate_records(library)
            existing=await read_library(SCOPES[scope])
            pending,unchanged,conflicts=plan_records(library,existing,scope)
            audio_pending,audio_same,audio_conflicts=await asyncio.to_thread(plan_audio,audio_root,manifest)
            report={'archive_sha256':sha,'created_at':manifest.get('created_at'),'counts':manifest['counts'],
                    'new_records':{k:len(v) for k,v in pending.items()},'unchanged_records':unchanged,'conflicts':conflicts[:100],
                    'conflict_count':len(conflicts),'new_audio':len(audio_pending),'unchanged_audio':audio_same,'audio_conflicts':audio_conflicts[:100],
                    'audio_conflict_count':len(audio_conflicts),'missing_audio':manifest['missing_audio'][:100],
                    'missing_audio_count':len(manifest['missing_audio']),'ignored_files':manifest.get('ignored_files',[])[:100],
                    'scope':scope,'can_restore':not conflicts and not audio_conflicts}
            if mode=='preview': return report
            if expected_sha!=sha: raise HTTPException(409,detail='Archive differs from preview; preview again')
            if not report['can_restore']: raise HTTPException(409,detail='Existing records or recordings differ. Nothing overwritten. Preview again.')
            # Files first, then parent records and dependent records. Existing content is never replaced.
            # A storage outage can leave a partial additive import; retry safely after preview.
            await asyncio.to_thread(restore_audio,path,audio_root,audio_pending,manifest)
            for key,rows in pending.items():
                for row in rows:
                    result=await db[key].update_one({'id':row['id']},{'$setOnInsert':row},upsert=True)
                    if result.upserted_id is None: raise HTTPException(409,detail='Target changed during restore. No records overwritten; preview again.')
            return {**report,'restored':True}
        except (ArchiveError,ValueError,OSError,TypeError) as exc:
            raise HTTPException(422,detail=str(exc)[:500]) from exc
        except HTTPException: raise
        except Exception as exc:
            log.exception('Backup import interrupted')
            raise HTTPException(500,detail='Import interrupted. Existing records were not overwritten; preview again to check for partial additions.') from exc
        finally:
            shutil.rmtree(scratch,ignore_errors=True)
    return router
