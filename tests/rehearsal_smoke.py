"""Integration tests restricted to disposable Compose, never production."""
from uuid import uuid4
from urllib.parse import urlencode
from runtime_smoke import request, verify_target, wait_ready


def main():
    verify_target()
    wait_ready()
    path = '/api/rehearsals'
    marker = 'rehearsal-test-' + uuid4().hex
    request('GET', path, expected=401, auth=False, raw=True)
    band = request('POST', '/api/gig-management/bands', {'name': marker}, expected=201)
    a = request('POST', '/api/songs', {'name': marker, 'duration': '3:20'}, expected=201)
    b = request('POST', '/api/songs', {'name': marker+' B'}, expected=201)
    g = request('POST', '/api/gig-management/gigs', {'title':marker,'date':'2027-06-20','band_id':band['id']}, expected=201)
    plan = {'title':marker,'date':'2027-06-19','band_id':band['id'],'gig_id':g['id'],'song_ids':[a['id'],b['id']]}
    request('POST', path, {**plan,'song_ids':[a['id'],a['id']]}, expected=422)
    request('POST', path, {**plan,'song_ids':['missing']}, expected=422)
    request('POST', path, {**plan,'date':'2027-06-21'}, expected=422)
    request('POST', path, {**plan,'band_id':''}, expected=422)
    p = request('POST', path, plan, expected=201)
    url = path+'/'+p['id']
    assert p['status']=='planned' and p['band_name']==marker
    request('PUT',url,{**plan,'expected_updated_at':'stale'},expected=409)
    p = request('PUT',url,{**plan,'notes':'Test plan','expected_updated_at':p['updated_at']})
    done = {'expected_updated_at':p['updated_at'],'outcomes':[{'song_id':a['id'],'result':'gig-ready','minutes':12},{'song_id':b['id'],'result':'skipped'}],'notes':'Test results'}
    request('POST',url+'/complete',{**done,'outcomes':done['outcomes'][::-1]},expected=422)
    request('POST',url+'/complete',{**done,'outcomes':[{'song_id':a['id'],'result':'skipped','minutes':1},done['outcomes'][1]]},expected=422)
    final=request('POST',url+'/complete',done)
    assert final['status']=='completed' and final['outcomes'][0]['name']==marker and final['outcomes'][0]['minutes']==12
    request('POST',url+'/complete',done,expected=409)
    request('DELETE',url+'?'+urlencode({'expected_updated_at':final['updated_at']}),expected=409)
    request('PUT','/api/songs/'+a['id'],{'name':'Renamed later'})
    request('DELETE','/api/songs/'+a['id'])
    request('DELETE','/api/songs/'+b['id'])
    saved=next(x for x in request('GET',path) if x['id']==p['id'])
    assert saved['outcomes'][0]['name']==marker
    draft=request('POST',path,{'title':marker+' draft','date':'2027-06-19'},expected=201)
    request('DELETE',path+'/'+draft['id']+'?'+urlencode({'expected_updated_at':draft['updated_at']}))
    print('PASS: rehearsal planning, band/gig checks, stale writes, results, immutable history and draft deletion')

if __name__=='__main__':
    main()
