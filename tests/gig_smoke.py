"""Integration checks, restricted to the same disposable Compose environment."""
import uuid
from urllib.parse import urlencode
from runtime_smoke import request, verify_target, wait_ready


def main():
    verify_target()
    wait_ready()
    base = '/api/gig-management'
    marker = 'gig-validation-' + uuid.uuid4().hex
    request('GET', base, expected=401, auth=False, raw=True)
    assert b'Stagehand' in request('GET', '/stagehand.webmanifest', auth=False, raw=True)
    request('GET', '/stagehand-icon-192.png', auth=False, raw=True)
    request('GET', '/api/songs', auth=False, expected=401, raw=True)
    band = request('POST', base+'/bands', {'name': marker, 'members':'Guitar / vocal'}, expected=201)
    request('POST', base+'/venues', {'name': marker, 'booking_email':'not-an-email'}, expected=422)
    venue = request('POST', base+'/venues', {'name': marker, 'address':'Test address','sound':'Test PA','booking_email':'booking@example.com','booking_url':'https://example.com/book'}, expected=201)
    assert venue['booking_email']=='booking@example.com'
    edited = request('PUT', base+'/venues/'+venue['id'], {'name':marker+' edited','address':'Test address','sound':'Updated PA'})
    assert edited['booking_email']=='booking@example.com'
    assert edited['booking_url']=='https://example.com/book'
    assert next(v for v in request('GET',base)['venues'] if v['id']==venue['id'])['booking_email']=='booking@example.com'
    a = request('POST','/api/songs',{'name':marker+' A','duration':'3:20'},expected=201)
    b = request('POST','/api/songs',{'name':marker+' B'},expected=201)
    sl = request('POST','/api/setlists',{'name':marker,'song_ids':[a['id'],b['id'],a['id']]},expected=201)
    payload = {'title':marker,'date':'2027-01-02','band_id':band['id'],'venue_id':venue['id'],'sets':[{'setlist_id':sl['id'],'label':'Set 1','start_time':'22:00'},{'setlist_id':sl['id'],'label':'Encore'}]}
    request('POST',base+'/gigs',{**payload,'date':'not-a-date'},expected=422)
    request('POST',base+'/gigs',{**payload,'band_id':'missing'},expected=404)
    request('POST',base+'/gigs',{**payload,'sets':[{'setlist_id':'missing'}]},expected=404)
    g=request('POST',base+'/gigs',payload,expected=201)
    assert g['venue_name']==marker+' edited'
    route=base+'/gigs/'+g['id']
    request('PUT',route,{**payload,'expected_updated_at':'stale'},expected=409)
    g=request('PUT',route,{**payload,'expected_updated_at':g['updated_at'],'notes':'Soundcheck at 8'})
    wrong={'expected_updated_at':g['updated_at'],'played':[{'setlist_id':sl['id'],'song_ids':[b['id'],b['id']]},{'setlist_id':sl['id'],'song_ids':[]}]}
    request('POST',route+'/complete',wrong,expected=409)
    correct={**wrong,'played':[{'setlist_id':sl['id'],'song_ids':[a['id'],a['id']]},{'setlist_id':sl['id'],'song_ids':[b['id']]}],'post_notes':'Actual show'}
    done=request('POST',route+'/complete',correct)
    assert done['status']=='completed' and [s['id'] for s in done['performed_sets'][0]['songs']]==[a['id'],a['id']]
    request('POST',route+'/complete',correct,expected=409)
    request('PUT',route,{**payload,'expected_updated_at':done['updated_at']},expected=409)
    request('DELETE',route+'?'+urlencode({'expected_updated_at':done['updated_at']}),expected=409)
    request('PUT','/api/songs/'+a['id'],{'name':'Renamed later'})
    request('DELETE','/api/setlists/'+sl['id'])
    request('DELETE','/api/songs/'+a['id'])
    request('DELETE','/api/songs/'+b['id'])
    saved=next(x for x in request('GET',base)['gigs'] if x['id']==g['id'])
    assert saved['performed_sets'][0]['songs'][0]['name']==marker+' A'
    updated=request('PUT',route+'/post-notes',{'expected_updated_at':saved['updated_at'],'post_notes':'Edited notes'})
    assert updated['post_notes']=='Edited notes'
    draft=request('POST',base+'/gigs',{'title':marker+' draft','date':'2027-01-03'},expected=201)
    request('DELETE',base+'/gigs/'+draft['id']+'?'+urlencode({'expected_updated_at':draft['updated_at']}))
    print('PASS: public manifest, private API, band/venue/gig CRUD, stale writes, performed song validation, immutable history, post-gig notes')

if __name__=='__main__':
    main()
