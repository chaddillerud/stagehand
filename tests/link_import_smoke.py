"""Run only against Stagehand's disposable validation Compose project.

Validation checks need no network. The live check adds a real public Bandcamp track
(without audio) and is skipped, not failed, when Bandcamp cannot be reached from CI.
"""
import json,uuid,urllib.error,urllib.request
from runtime_smoke import BASE,AUTH,OPENER,request,verify_target,wait_ready

TRACK='https://jeastmanandthedrunkuncles.bandcamp.com/track/not-the-liquor'
VIDEO='https://www.youtube.com/watch?v=NOtrf8Hb8Ag'

def post(body,timeout=60):
    req=urllib.request.Request(BASE+'/api/songs/from-link',data=json.dumps(body).encode(),headers={'Authorization':AUTH,'Content-Type':'application/json'},method='POST')
    try:
        with OPENER.open(req,timeout=timeout) as r: return r.status,json.loads(r.read())
    except urllib.error.HTTPError as r: return r.code,json.loads(r.read() or b'null')

def main():
    verify_target();wait_ready()
    request('POST','/api/songs/from-link',{'url':TRACK},expected=401,auth=False,raw=True)
    assert post({'url':'https://www.youtube.com/playlist?list=x'})[0]==422
    for url in ('https://example.com/track/x','https://169.254.169.254/latest','https://x.bandcamp.com/album/y','https://bandcamp.com.evil.test/track/x'):
        code,body=post({'url':url,'audio':False})
        assert code==422 and 'Bandcamp' in body['detail'],(url,code,body)
    assert post({'url':TRACK,'band_id':'../x'})[0]==422
    assert post({'url':TRACK,'extra':1})[0]==422
    code,first=post({'url':TRACK,'audio':False})
    if code==422 and any(w in first['detail'] for w in ('reach','download','answered')):
        print('SKIP live Bandcamp check: '+first['detail']);print('PASS: link import validation');return
    assert code==200,(code,first)
    song=first['song'];sid=song['id']
    try:
        assert song['name']=='Not The Liquor' and song['artist']=='J Eastman and the Drunk Uncles' and song['duration']=='3:16'
        assert song['source_url']==TRACK and 'Album: No Capo Required' in song['notes'] and not song['audio_file']
        band=request('POST','/api/gig-management/bands',{'name':'link-validation-'+uuid.uuid4().hex},expected=201)
        assert post({'url':TRACK,'band_id':'missing-band'})[0]==404
        code,again=post({'url':TRACK+'/','band_id':band['id'],'audio':False})
        assert code==200 and not again['created'] and again['added_to_band'] and again['song']['id']==sid,(code,again)
        assert again['song']['band_repertoire'][band['id']]['status']=='active' and band['name'] in again['song']['bands']
        code,third=post({'url':TRACK,'band_id':band['id'],'audio':False})
        assert code==200 and not third['created'] and not third['added_to_band'] and third['song']['bands'].count(band['name'])==1
        assert sum(1 for s in request('GET','/api/songs') if s.get('source_url')==TRACK)==1
        # A Bandcamp link set as the practice track becomes a real MP3 recording on the server.
        req=urllib.request.Request(BASE+'/api/songs/'+sid+'/practice-link',data=json.dumps({'url':TRACK}).encode(),headers={'Authorization':AUTH,'Content-Type':'application/json'},method='PUT')
        with OPENER.open(req,timeout=90) as resp: r=json.loads(resp.read())
        assert r['audio_present'] and r['song']['audio_file'].endswith('.mp3') and sid not in request('GET','/api/song-audio-status')['missing'],r
    finally: request('DELETE','/api/songs/'+sid)
    code,yt=post({'url':'https://youtu.be/NOtrf8Hb8Ag?si=share','audio':True})
    if code==422: print('SKIP live YouTube check: '+yt['detail'])
    else:
        assert code==200 and yt['created'] and yt['site']=='YouTube',(code,yt)
        try:
            v=yt['song'];assert v['name']=='Never Take the Place of Your Man' and v['artist']=='Goo Goo Dolls' and v['source_url']==VIDEO
            assert not v['audio_file'] and not v['chord_chart'] and not yt['warnings']
            assert not post({'url':VIDEO,'audio':False})[1]['created']
        finally: request('DELETE','/api/songs/'+v['id'])
    print('PASS: link import validation, Bandcamp and YouTube library add, reuse of an existing song and band repertoire add')
if __name__=='__main__':main()
