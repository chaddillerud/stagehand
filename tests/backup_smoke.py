"""Only run against the disposable, verified Compose validation environment."""
import io, json, hashlib, wave, urllib.request, urllib.error, uuid
from urllib.parse import urlencode
from runtime_smoke import BASE, AUTH, OPENER, request, verify_target, wait_ready

def raw(method,path,body=None,content_type='application/zip',expected=200):
    req=urllib.request.Request(BASE+path,data=body,headers={'Authorization':AUTH,'Content-Type':content_type},method=method)
    try:
        with OPENER.open(req,timeout=120) as r: status,data=r.status,r.read()
    except urllib.error.HTTPError as e: status,data=e.code,e.read()
    assert status==expected,(method,path,status,data[:500])
    return data

def preview(blob,scope='all'):
    return json.loads(raw('POST','/api/backup/import?'+urlencode({'scope':scope}),blob))

def restore(blob,sha,scope='all',expected=200):
    return raw('POST','/api/backup/import?'+urlencode({'mode':'restore','scope':scope,'expected_sha':sha}),blob,expected=expected)

def main():
    verify_target();wait_ready()
    request('GET','/api/backup/export',auth=False,expected=401,raw=True)
    request('POST','/api/backup/import',auth=False,expected=401,raw=True)
    raw('POST','/api/backup/import',b'not a zip',expected=422)
    marker='backup-validation-'+uuid.uuid4().hex
    tab='  e|--0--|\n  B|--1--|\n'
    a=request('POST','/api/songs',{'name':marker,'lyrics':'Original lyrics','chord_chart':'[G]Original chart','chart_key':'G','tab_text':tab,'tab_source_url':'https://tabs.ultimate-guitar.com/tab/example'},expected=201)
    aid=a['id']; sid=None; filename=None
    try:
        assert a['tab_text']==tab and a['lyrics']=='Original lyrics'
        request('PUT','/api/songs/'+aid,{'tab_source_url':'https://evil.test'},expected=422)
        s=request('POST','/api/setlists',{'name':marker,'song_ids':[aid,aid]},expected=201);sid=s['id']
        wav=io.BytesIO()
        with wave.open(wav,'wb') as w: w.setparams((1,2,8000,8000,'NONE','not compressed'));w.writeframes(b'\0\0'*8000)
        recording=wav.getvalue();boundary='stagehand-test-'+uuid.uuid4().hex
        upload=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="sample.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode()+recording+f'\r\n--{boundary}--\r\n'.encode())
        filename=json.loads(raw('POST','/api/songs/'+aid+'/audio',upload,'multipart/form-data; boundary='+boundary))['audio_file']
        request('GET','/api/backup/status',auth=False,expected=401,raw=True)
        before=request('GET','/api/backup/status');assert before['recordings']>=1
        blob=raw('GET','/api/backup/export');sha=hashlib.sha256(blob).hexdigest();p=preview(blob)
        # The complete backup is remembered, with the recordings it holds.
        last=request('GET','/api/backup/status')['last_backup']
        assert last and last['recordings']>=before['recordings'] and last['songs']>=1 and last['bytes']==len(blob),last
        assert p['can_restore'] and p['archive_sha256']==sha and p['unchanged_audio']>=1 and not any(p['new_records'].values())
        restore(blob,'wrong',expected=409)
        request('PUT','/api/songs/'+aid,{'lyrics':'Newer edit'})
        p=preview(blob);assert not p['can_restore'] and p['conflict_count']>=1
        restore(blob,sha,expected=409);assert request('GET','/api/songs/'+aid)['lyrics']=='Newer edit'
        request('DELETE','/api/songs/'+aid+'/audio');request('DELETE','/api/setlists/'+sid);request('DELETE','/api/songs/'+aid)
        p=preview(blob);assert p['can_restore'] and p['new_records']['songs']==1 and p['new_records']['setlists']==1 and p['new_audio']==1
        r=json.loads(restore(blob,sha));assert r['restored']
        restored=request('GET','/api/songs/'+aid);assert restored['lyrics']=='Original lyrics' and restored['tab_text']==tab and restored['chord_chart']=='[G]Original chart'
        assert request('GET','/api/setlists/'+sid)['song_ids']==[aid,aid]
        assert raw('GET','/api/audio/'+filename)==recording
        p=preview(blob);assert p['can_restore'] and p['new_audio']==0 and not any(p['new_records'].values())
        print('PASS: ZIP roundtrip, authentication, preview, hash guard, conflict protection, preserved IDs, recording bytes, tab isolation, idempotence')
    finally:
        if filename:
            try: request('DELETE','/api/songs/'+aid+'/audio')
            except AssertionError: pass
        if sid:
            try: request('DELETE','/api/setlists/'+sid)
            except AssertionError: pass
        try: request('DELETE','/api/songs/'+aid)
        except AssertionError: pass

if __name__=='__main__':main()
