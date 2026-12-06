"""Run only against Stagehand's disposable validation Compose project: one song per title and artist."""
import json,subprocess,urllib.error,urllib.request,uuid
from runtime_smoke import AUTH,BASE,COMPOSE,OPENER,ROOT,request,verify_target,wait_ready

def refused(method,path,body):
    req=urllib.request.Request(BASE+path,data=json.dumps(body).encode(),method=method,headers={'Authorization':AUTH,'Content-Type':'application/json'})
    try:
        with OPENER.open(req,timeout=15) as r: raise AssertionError(f'{path} accepted a duplicate: {r.status}')
    except urllib.error.HTTPError as r:
        assert r.code==409,r.code
        return r.headers.get('X-Existing-Song'),json.loads(r.read())['detail']

def mongo(script):
    subprocess.check_call(COMPOSE+['exec','-T','mongodb','mongosh','stagehand_validation_only','--quiet','--eval',script],cwd=ROOT)

def main():
    verify_target();wait_ready()
    tag='dup-validation-'+uuid.uuid4().hex[:12]
    songs,lists=[],[]
    try:
        a=request('POST','/api/songs',{'name':tag+" Don't Stop",'artist':'Synthetic Band'},expected=201);songs.append(a['id'])
        existing,detail=refused('POST','/api/songs',{'name':tag.upper()+' dont stop!','artist':'synthetic  band'})
        assert existing==a['id'] and 'already in the library' in detail,detail
        assert refused('POST','/api/songs',{'name':tag+" Don't Stop"})[0]==a['id']  # no artist: same song
        cover=request('POST','/api/songs',{'name':tag+" Don't Stop",'artist':'Other Band'},expected=201);songs.append(cover['id'])
        existing,detail=refused('PUT','/api/songs/'+cover['id'],{'artist':'Synthetic Band'})
        assert existing==a['id'] and 'Another song' in detail,detail
        request('PUT','/api/songs/'+a['id'],{'name':tag+" Don't Stop",'lyrics':''})  # unchanged title is fine
        refused('POST','/api/repertoire/variants/'+a['id'],{'name':tag+" Don't Stop"})
        v=request('POST','/api/repertoire/variants/'+a['id'],{'name':tag+" Don't Stop (acoustic)"},expected=201);songs.append(v['id'])
        print('PASS: duplicate songs refused on create, rename and arrangement; covers and arrangements allowed')

        r=request('POST','/api/restore',{'version':'1.0','songs':[{'id':'old','name':tag+" don't stop",'artist':'Synthetic Band','lyrics':'Old'}],'setlists':[{'name':tag+' restored','song_ids':['old']}]})
        assert r['songs_imported']==0 and r['songs_reused']==1,r
        restored=[s for s in request('GET','/api/setlists') if s['name']==tag+' restored'];lists+=[s['id'] for s in restored]
        assert restored[0]['song_ids']==[a['id']]
        print('PASS: restore reuses a song already in the library instead of adding it again')

        # Existing duplicates (made before this rule) are merged into one song.
        dup=str(uuid.uuid4());songs.append(dup)
        mongo(f"const s=db.songs.findOne({{id:'{a['id']}'}});delete s._id;s.id='{dup}';s.lyrics='Only the copy has these';s.tags=['from-copy'];db.songs.insertOne(s)")
        sl=request('POST','/api/setlists',{'name':tag+' both','song_ids':[dup,a['id'],cover['id']]},expected=201);lists.append(sl['id'])
        report=request('GET','/api/song-duplicates')
        group=next(g for g in report['groups'] if g['keep']['name']==tag+" Don't Stop")
        assert group['keep']['id']==a['id'] and [s['id'] for s in group['remove']]==[dup],group  # a is in more set lists
        assert request('POST','/api/song-duplicates/merge')['merged']>=1
        kept=request('GET','/api/songs/'+a['id'])
        assert kept['lyrics']=='Only the copy has these' and 'from-copy' in kept['tags']
        request('GET','/api/songs/'+dup,expected=404)
        assert request('GET','/api/setlists/'+sl['id'])['song_ids']==[a['id'],cover['id']]
        assert request('GET','/api/songs/'+v['id'])['arrangement_of']==a['id']
        assert request('GET','/api/song-duplicates')['extra_copies']==0
        print('PASS: existing duplicates merged: blanks filled, set lists repointed, copy removed')
    finally:
        for sid in lists:
            try: request('DELETE','/api/setlists/'+sid)
            except Exception: pass
        for sid in songs:
            try: request('DELETE','/api/songs/'+sid)
            except Exception: pass

if __name__=='__main__':
    main()
