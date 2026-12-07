"""Run only against Stagehand's disposable validation Compose project (through nginx, as the public sees it)."""
import io,re,uuid,wave,urllib.error,urllib.request
from runtime_smoke import AUTH,BASE,OPENER,request,verify_target,wait_ready

def wav(seconds=1.0,rate=8000):
    buf=io.BytesIO()
    with wave.open(buf,'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(rate);w.writeframes(b'\x00\x01'*int(seconds*rate))
    return buf.getvalue()

def upload(song_id,blob):
    b='stagehand-test-'+uuid.uuid4().hex
    body=(f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="take.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode()+blob+f'\r\n--{b}--\r\n'.encode())
    req=urllib.request.Request(f'{BASE}/api/songs/{song_id}/audio',data=body,method='POST',headers={'Authorization':AUTH,'Content-Type':'multipart/form-data; boundary='+b})
    with OPENER.open(req,timeout=60) as r: assert r.status==200

def public(path,headers=None,method='GET'):
    """No owner credentials: exactly what someone holding the link gets."""
    req=urllib.request.Request(BASE+path,headers=headers or {},method=method)
    try:
        with OPENER.open(req,timeout=15) as r: return r.status,r.headers,r.read()
    except urllib.error.HTTPError as r: return r.code,r.headers,r.read()

def main():
    verify_target();wait_ready()
    tag='share-validation-'+uuid.uuid4().hex
    a=request('POST','/api/songs',{'name':tag+' <Opener>','artist':'Synthetic','key':'G','tempo':'120','lyrics':'Line one'},expected=201)
    b=request('POST','/api/songs',{'name':tag+' Closer'},expected=201)
    sl=request('POST','/api/setlists',{'name':tag,'band':'Synthetic Band','song_ids':[a['id'],b['id']]},expected=201)
    route='/api/setlists/'+sl['id']+'/share'
    try:
        blob=wav();upload(a['id'],blob)
        # The practice track from a link: YouTube is stored in one form and plays from YouTube (no network needed here).
        r=request('PUT','/api/songs/'+b['id']+'/practice-link',{'url':'https://youtu.be/NOtrf8Hb8Ag?si=share'})
        b=r['song'];assert b['source_url']=='https://www.youtube.com/watch?v=NOtrf8Hb8Ag' and not r['audio_present'] and 'YouTube' in r['message'],r
        for bad in ('https://open.spotify.com/track/x','https://example.com/song','not a link'):
            request('PUT','/api/songs/'+b['id']+'/practice-link',{'url':bad},expected=422)
        assert request('GET','/api/songs/'+b['id'])['source_url']==b['source_url']
        # A recording whose file is gone is reported, so Practice Mode and the library fall back to the link.
        c=request('POST','/api/songs',{'name':tag+' Lost recording'},expected=201)
        request('PUT','/api/songs/'+c['id'],{'audio_file':'gone_'+uuid.uuid4().hex[:8]+'.mp3'})
        assert c['id'] in request('GET','/api/song-audio-status')['missing'] and a['id'] not in request('GET','/api/song-audio-status')['missing']
        cleared=request('PUT','/api/songs/'+c['id']+'/practice-link',{'url':''})['song'];assert cleared['source_url']==''
        request('DELETE','/api/songs/'+c['id'])
        request('POST',route,auth=False,expected=401,raw=True)
        assert request('GET',route)['path']==''
        link=request('POST',route)['path'];assert re.fullmatch(r'/share/[A-Za-z0-9_-]{32}',link),link
        assert request('POST',route)['path']==link and request('GET',route)['path']==link
        code,h,page=public(link);text=page.decode()
        assert code==200 and h.get('Referrer-Policy')=='no-referrer' and 'noindex' in h.get('X-Robots-Tag',''),(code,h)
        assert '&lt;Opener&gt;' in text and '<Opener>' not in text and 'Key G' in text and 'Synthetic Band' in text and 'Line one' in text
        assert text.count('<audio')==1 and link+'/audio/0' in text and 'WWW-Authenticate' not in h
        assert text.count('<iframe')==1 and 'src="https://www.youtube-nocookie.com/embed/NOtrf8Hb8Ag"' in text and 'referrerpolicy="strict-origin"' in text
        assert 'frame-src https://www.youtube-nocookie.com;' in h.get('Content-Security-Policy','') and text.count('Open on YouTube')==1
        perf=request('GET','/api/setlists/'+sl['id']+'/performance');assert perf['missing_audio']==[]
        code,h,data=public(link+'/audio/0');assert code==200 and len(data)>0 and h.get('Accept-Ranges')=='bytes'
        size=len(data)
        code,h,part=public(link+'/audio/0',{'Range':'bytes=0-99'})
        assert code==206 and len(part)==100 and h['Content-Range']==f'bytes 0-99/{size}' and part==data[:100],(code,h)
        code,h,_=public(link+'/audio/0?download=1');assert code==200 and 'attachment' in h.get('Content-Disposition','')
        assert public(link+'/audio/0',{'Range':f'bytes={size+5}-'})[0]==416
        # The owner's own player (library, Practice Mode) gets byte ranges too: seeking without re-downloading, and iOS playback.
        name=request('GET','/api/songs/'+a['id'])['audio_file']
        code,h,whole=public('/api/audio/'+name,{'Authorization':AUTH});assert code==200 and whole==data and h.get('Accept-Ranges')=='bytes',(code,h)
        code,h,part=public('/api/audio/'+name,{'Authorization':AUTH,'Range':'bytes=100-199'})
        assert code==206 and part==data[100:200] and h['Content-Range']==f'bytes 100-199/{size}',(code,h)
        assert public('/api/audio/'+name,{'Authorization':AUTH,'Range':f'bytes={size}-'})[0]==416
        assert public('/api/audio/'+name)[0]==401 and public('/api/audio/..%2Fserver.py',{'Authorization':AUTH})[0]==404
        for path in (link+'/audio/1',link+'/audio/2',link+'/audio/-1'): assert public(path)[0] in (404,422),path
        assert public(link,method='POST')[0] in (403,405)
        assert public('/share/'+'A'*32)[0]==404 and public('/share/short')[0]==404
        assert public('/api/setlists')[0]==401
        assert request('DELETE',route)['removed']
        assert public(link)[0]==404 and public(link+'/audio/0')[0]==404
        again=request('POST',route)['path'];assert again!=link and public(again)[0]==200
    finally:
        request('DELETE','/api/setlists/'+sl['id'])
        for s in (a,b): request('DELETE','/api/songs/'+s['id'])
    assert public(again)[0]==404
    print('PASS: set list share link: public page and recordings without login, ranges, download, escaping, turn off, delete')
if __name__=='__main__':main()
