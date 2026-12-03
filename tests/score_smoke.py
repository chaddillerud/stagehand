"""Original PDF API tests against the isolated validation Compose project only."""
import json
import hashlib
import urllib.request
import urllib.error
import uuid
import io
import zipfile
from runtime_smoke import BASE, AUTH, OPENER, verify_target, wait_ready, request
from pdf_smoke import fixture

def attach(song, data, expected=200, auth=True):
    headers={'Content-Type':'application/pdf'}
    if auth: headers['Authorization']=AUTH
    req=urllib.request.Request(BASE+'/api/scores/'+song, data=data, headers=headers, method='PUT')
    try:
        with OPENER.open(req,timeout=60) as response: code,body=response.status,response.read()
    except urllib.error.HTTPError as response: code,body=response.status,response.read()
    assert code==expected,(code,body[:300])
    return json.loads(body) if code==200 else None

def main():
    verify_target();wait_ready()
    song=request('POST','/api/songs',{'name':'score-fixture-'+uuid.uuid4().hex,'lyrics':'Original test lyrics','chord_chart':'[G]test','chart_key':'G'},expected=201)
    sid=song['id'];data=fixture()
    try:
        attach(sid,data,401,False);attach(sid,b'not a pdf',422)
        saved=attach(sid,data);expected='score-'+hashlib.sha256(data).hexdigest()+'.pdf'
        assert saved['song']['score_file']==expected and saved['song']['score_pages']==1
        assert saved['song']['lyrics']==song['lyrics'] and saved['song']['chord_chart']==song['chord_chart']
        assert attach(sid,data)['changed'] is False
        attach(sid,data+b'\n% alternative original\n',409)
        assert request('GET',f'/api/scores/{sid}/download',raw=True)==data
        assert request('GET',f'/api/scores/{sid}/page/1',raw=True).startswith(b'\x89PNG')
        request('GET',f'/api/scores/{sid}/page/2',expected=404)
        request('GET',f'/api/scores/{sid}/download',auth=False,expected=401,raw=True)
        request('GET','/api/audio/'+expected,expected=404)
        with OPENER.open(urllib.request.Request(BASE+'/api/backup/export',headers={'Authorization':AUTH}),timeout=60) as response:
            with zipfile.ZipFile(io.BytesIO(response.read())) as z:
                assert z.read('audio/'+expected)==data
                manifest=json.loads(z.read('manifest.json'));assert manifest['audio'][expected]['sha256']==hashlib.sha256(data).hexdigest()
                records=json.loads(z.read('library.json'))['songs'];assert any(s['id']==sid and s['score_file']==expected for s in records)
        print('PASS: original PDF auth, idempotence, no overwrite, preserved lyrics/chart, raster, portable archive')
    finally:
        request('DELETE','/api/songs/'+sid)
        # The immutable fixture file remains in the disposable volume; Compose teardown removes it.
if __name__=='__main__':main()
