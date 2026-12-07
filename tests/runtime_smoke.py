"""Smoke test ONLY the disposable Stagehand validation Compose project."""
import base64
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

BASE = 'http://127.0.0.1:18080'
AUTH = 'Basic ' + base64.b64encode(b'validation:local-validation-only').decode()
ROOT = Path(__file__).resolve().parents[1]
COMPOSE = ['docker', 'compose', '-p', 'stagehand-validation', '-f', 'compose.validation.yml']

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def request(method, path, body=None, expected=200, auth=True, raw=False):
    headers = {'Authorization': AUTH} if auth else {}
    if body is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(BASE + path, data=None if body is None else json.dumps(body).encode(), headers=headers, method=method)
    try:
        with OPENER.open(req, timeout=8) as r:
            code, content = r.status, r.read()
    except urllib.error.HTTPError as r:
        code, content = r.code, r.read()
    if code != expected:
        raise AssertionError(f'{method} {path}: expected {expected}, got {code}: {content[:300]!r}')
    return content if raw else (json.loads(content) if content else None)

def verify_target():
    # Verify the exact local Compose service and its isolated database before writes.
    cid = subprocess.check_output(COMPOSE + ['ps', '-q', 'web'], cwd=ROOT, text=True).strip()
    if not cid:
        raise RuntimeError('Validation web container is not running.')
    obj = json.loads(subprocess.check_output(['docker', 'inspect', cid], text=True))[0]
    labels = obj['Config']['Labels']
    env = set(obj['Config']['Env'])
    if labels.get('com.docker.compose.project') != 'stagehand-validation' or not {'DB_NAME=stagehand_validation_only','MONGO_URL=mongodb://mongodb:27017','STAGEHAND_USERNAME=validation','STAGEHAND_PASSWORD=local-validation-only'} <= env:
        raise RuntimeError('Refusing to test an unexpected container.')
    ports = obj['NetworkSettings']['Ports'].get('8080/tcp') or []
    if not any(p['HostIp'] == '127.0.0.1' and p['HostPort'] == '18080' for p in ports):
        raise RuntimeError('Unexpected validation port mapping.')

def wait_ready():
    deadline = time.monotonic() + 150
    while time.monotonic() < deadline:
        try:
            assert request('GET', '/healthz', auth=False) == {'status': 'ok'}
            return
        except (OSError, AssertionError, ValueError):
            time.sleep(2)
    raise RuntimeError('Validation server did not become healthy.')

def main():
    verify_target()
    if '--database-down' in sys.argv:
        request('GET', '/healthz', expected=503, auth=False)
        print('PASS: health check detects unavailable database')
        return
    wait_ready()
    assert b'Stagehand' in request('GET', '/', raw=True)
    request('GET', '/api/songs', expected=401, auth=False, raw=True)
    request('GET', '/offline', raw=True)
    assert b'stagehand-shell-' in request('GET', '/stagehand-sw.js', raw=True)
    print('PASS: authenticated application, offline shell and unauthorized API rejection')
    # These endpoints must reject operations, even with valid application credentials.
    request('DELETE', '/api/clear-all', expected=403)
    request('POST', '/api/songs/transcribe-url', {'url':'https://example.invalid/test.mp3'}, expected=403)
    print('PASS: bulk-delete and remote-download guards')
    marker = 'validation-' + uuid.uuid4().hex
    song_ids, setlist_ids = [], []
    try:
        a = request('POST', '/api/songs', {'name': marker+' A', 'lyrics':'Synthetic lyric', 'key':'G', 'tempo':'120'}, expected=201)
        song_ids.append(a['id'])
        b = request('POST', '/api/songs', {'name': marker+' B'}, expected=201)
        song_ids.append(b['id'])
        request('PUT', '/api/songs/'+a['id'], {'lyrics':'Updated synthetic lyric'})
        assert request('GET', '/api/songs/'+a['id'])['lyrics'] == 'Updated synthetic lyric'
        missing = str(uuid.uuid4())
        s = request('POST', '/api/setlists', {'name':marker,'song_ids':[b['id'],a['id'],b['id'],missing]}, expected=201)
        setlist_ids.append(s['id'])
        p = request('GET', '/api/setlists/'+s['id']+'/performance')
        assert [x['id'] for x in p['songs']] == [b['id'],a['id'],b['id']]
        assert p['missing_song_ids'] == [missing]
        print('PASS: song CRUD, ordered performance endpoint, duplicates and missing-song reporting')
        request('POST','/api/restore',{'version':'1.0','songs':[{'id':'old-song','name':marker+' restored','scroll_speeds':{'small':1.4,'medium':1.0,'large':1.0,'xlarge':1.0}}],'setlists':[{'name':marker+' restored','song_ids':['old-song']}]})
        restored = [x for x in request('GET','/api/songs') if x['name'] == marker+' restored']
        restored_lists = [x for x in request('GET','/api/setlists') if x['name'] == marker+' restored']
        song_ids.extend(x['id'] for x in restored)
        setlist_ids.extend(x['id'] for x in restored_lists)
        assert len(restored) == len(restored_lists) == 1
        assert restored[0]['scroll_speeds']['small'] == 1.4
        assert restored_lists[0]['song_ids'] == [restored[0]['id']]
        print('PASS: restore remaps IDs and preserves scroll settings')
        # v1.3 additive metadata, copy isolation, bounded history and backup relationships.
        request('PUT','/api/songs/'+a['id'],{'bands':['Test band'],'tags':['original'],'tuning':'Open G','capo':'2','time_signature':'6/8','readiness':'gig-ready'})
        song = request('GET','/api/songs/'+a['id'])
        assert song['bands']==['Test band'] and song['lyric_history'][-1]['lyrics']=='Synthetic lyric'
        v = request('POST','/api/repertoire/variants/'+a['id'],{'name':marker+' variant','band':'Other band'},expected=201)
        song_ids.append(v['id'])
        assert v['arrangement_of']==a['id'] and v['bands']==['Other band'] and not v['audio_file'] and not v['lyric_history']
        assert v['lyrics']==song['lyrics'] and v['tuning']=='Open G'
        for _ in range(2):
            assert request('POST','/api/repertoire/bulk-labels',{'song_ids':[a['id'],b['id']],'tag':'rehearse'})['matched']==2
        assert request('GET','/api/songs/'+a['id'])['tags'].count('rehearse')==1
        request('PUT','/api/setlists/'+s['id'],{'band':'Test band','venue':'Test venue','gig_date':'2027-01-01','show_notes':'Test only'})
        assert request('GET','/api/setlists/'+s['id'])['venue']=='Test venue'
        p=request('GET','/api/setlists/'+s['id']+'/performance')
        assert p['setlist']['band']=='Test band' and not p['songs'][1]['lyric_history']
        request('POST','/api/restore',{'version':'1.0','songs':[{'id':'orig','name':marker+' parent','tags':['keep']},{'id':'var','name':marker+' child','arrangement_of':'orig','lyric_history':[{'lyrics':'old','saved_at':'2026-01-01T00:00:00Z'}]}],'setlists':[{'name':marker+' planned','song_ids':['var','orig'],'venue':'Test venue'}]})
        exported=request('GET','/api/songs?history=1'); imported=[x for x in exported if x['name'] in [marker+' parent',marker+' child']]; song_ids.extend(x['id'] for x in imported)
        planned=[x for x in request('GET','/api/setlists') if x['name']==marker+' planned'];setlist_ids.extend(x['id'] for x in planned)
        parent=next(x for x in imported if x['name'].endswith('parent')); child=next(x for x in imported if x['name'].endswith('child'))
        assert child['arrangement_of']==parent['id'] and child['lyric_history'][0]['lyrics']=='old' and parent['tags']==['keep']
        assert planned[0]['song_ids']==[child['id'],parent['id']] and planned[0]['venue']=='Test venue'
        request('POST','/api/restore',{'version':'1.0','songs':[{'id':'duplicate','name':marker+' must not exist'},{'id':'duplicate','name':'invalid'}],'setlists':[]},expected=422)
        assert not any(x['name']==marker+' must not exist' for x in request('GET','/api/songs'))
        print('PASS: metadata, arrangement copy, lyric history, idempotent labels and backup relationships')
    finally:
        for sid in setlist_ids:
            request('DELETE','/api/setlists/'+sid)
        for sid in song_ids:
            request('DELETE','/api/songs/'+sid)
    print('PASS: all runtime smoke checks; synthetic fixtures removed')

if __name__ == '__main__':
    main()
