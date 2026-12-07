"""Run only against Stagehand's disposable validation Compose project: deleted songs are restorable and leave nothing broken."""
import json,urllib.error,urllib.parse,urllib.request,uuid
from runtime_smoke import AUTH,BASE,OPENER,request,verify_target,wait_ready

def raw(method,path,headers):
    req=urllib.request.Request(BASE+path,data=b'{}' if method!='GET' else None,method=method,headers={'Authorization':AUTH,'Content-Type':'application/json',**headers})
    try:
        with OPENER.open(req,timeout=15) as r: return r.status
    except urllib.error.HTTPError as r: return r.code

def main():
    verify_target();wait_ready()
    tag='recycle-validation-'+uuid.uuid4().hex[:12]
    songs,lists,gigs=[],[],[]
    band=request('POST','/api/gig-management/bands',{'name':tag},expected=201)
    try:
        a=request('POST','/api/songs',{'name':tag+' Keeper'},expected=201);songs.append(a['id'])
        b=request('POST','/api/songs',{'name':tag+' Gone','lyrics':'Typed words'},expected=201);songs.append(b['id'])
        c=request('POST','/api/songs',{'name':tag+' Closer'},expected=201);songs.append(c['id'])
        v=request('POST','/api/repertoire/variants/'+b['id'],{'name':tag+' Gone (acoustic)'},expected=201);songs.append(v['id'])
        sl=request('POST','/api/setlists',{'name':tag,'song_ids':[a['id'],b['id'],c['id']]},expected=201);lists.append(sl['id'])
        g=request('POST','/api/gig-management/gigs',{'title':tag,'date':'2027-06-20','band_id':band['id'],'sets':[{'setlist_id':sl['id'],'label':'Set 1'}]},expected=201);gigs.append(g)
        r=request('POST','/api/rehearsals',{'title':tag,'date':'2027-06-19','band_id':band['id'],'song_ids':[a['id'],b['id']]},expected=201)
        # Delete: gone from the set list, the rehearsal plan and the arrangement link; listed in Recently deleted.
        assert 'restore' in request('DELETE','/api/songs/'+b['id'])['message']
        assert request('GET','/api/setlists/'+sl['id'])['song_ids']==[a['id'],c['id']]
        assert b['id'] not in next(x for x in request('GET','/api/rehearsals') if x['id']==r['id'])['song_ids']
        assert request('GET','/api/songs/'+v['id'])['arrangement_of']==''
        row=next(x for x in request('GET','/api/deleted-songs') if x['id']==b['id']);assert row['setlists']==1 and row['name']==tag+' Gone',row
        # Restore: back in the library and in the set list at its old position.
        out=request('POST','/api/deleted-songs/'+b['id']+'/restore');assert out['setlists']==1,out
        assert request('GET','/api/songs/'+b['id'])['lyrics']=='Typed words'
        assert request('GET','/api/setlists/'+sl['id'])['song_ids']==[a['id'],b['id'],c['id']]
        assert all(x['id']!=b['id'] for x in request('GET','/api/deleted-songs'))
        request('POST','/api/deleted-songs/'+b['id']+'/restore',expected=404)
        # A set list an upcoming show uses can't be deleted (the show would become uneditable).
        assert 'Remove it from the show' in request('DELETE','/api/setlists/'+sl['id'],expected=409)['detail']
        # Changes started by another web site are refused, even with the owner's saved login.
        assert raw('POST','/api/song-duplicates/merge',{'Sec-Fetch-Site':'cross-site'})==403
        assert raw('DELETE','/api/songs/'+a['id'],{'Sec-Fetch-Site':'cross-site'})==403
        assert raw('GET','/api/songs',{'Sec-Fetch-Site':'cross-site'})==200
        request('GET','/api/songs/'+a['id'])
        # The song list leaves out lyric revisions unless asked for.
        request('PUT','/api/songs/'+b['id'],{'lyrics':'New words'})
        assert 'lyric_history' not in next(s for s in request('GET','/api/songs') if s['id']==b['id']) or not next(s for s in request('GET','/api/songs') if s['id']==b['id']).get('lyric_history')
        assert next(s for s in request('GET','/api/songs?history=1') if s['id']==b['id'])['lyric_history'][-1]['lyrics']=='Typed words'
        print('PASS: delete to Recently deleted, references cleaned, restore into set lists, show-used set list kept, cross-site writes refused, light song list')
    finally:
        for g in gigs:
            cur=next((x for x in request('GET','/api/gig-management')['gigs'] if x['id']==g['id']),None)
            if cur: request('DELETE','/api/gig-management/gigs/'+g['id']+'?expected_updated_at='+urllib.parse.quote(cur['updated_at']))
        for sid in lists:
            try: request('DELETE','/api/setlists/'+sid)
            except AssertionError: pass
        for sid in songs:
            try: request('DELETE','/api/songs/'+sid)
            except AssertionError: pass
        for row in request('GET','/api/deleted-songs'):
            if row['name'].startswith(tag): pass  # left to expire; the validation database is disposable

if __name__=='__main__':
    main()
