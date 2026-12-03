"""Run only against the disposable Compose validation environment."""
from uuid import uuid4
from runtime_smoke import request, verify_target, wait_ready


def main():
    verify_target(); wait_ready()
    marker='arrangement-validation-'+uuid4().hex
    ids=[]; lists=[]
    try:
        a=request('POST','/api/gig-management/bands',{'name':marker+' A'},expected=201)
        b=request('POST','/api/gig-management/bands',{'name':marker+' B'},expected=201)
        original=request('POST','/api/songs',{'name':marker,'key':'G','lyrics':'Synthetic lyric','chord_chart':'[G]Synthetic lyric','chart_key':'G','tab_text':'Synthetic tab','readiness':'gig-ready','performance_display':'chart'},expected=201)
        ids.append(original['id']); route='/api/repertoire/variants/'+original['id']
        request('POST',route,{'name':'unauthorized','band_id':a['id']},auth=False,expected=401,raw=True)
        request('POST',route,{'name':'bad','band_id':'missing-band'},expected=404)
        request('POST',route,{'name':'bad','band_id':a['id'],'band':'Wrong band'},expected=422)
        va=request('POST',route,{'name':marker+' A variant','band_id':a['id']},expected=201)
        ids.append(va['id']); assert va['arrangement_of']==original['id']
        assert va['band_repertoire'][a['id']]['status']=='learning'
        assert b['id'] not in va['band_repertoire'] and va['readiness']=='unrated'
        assert va['audio_file']=='' and va['score_file']=='' and va['lyrics']==original['lyrics']
        vb=request('POST','/api/repertoire/variants/'+va['id'],{'name':marker+' B variant','band_id':b['id']},expected=201)
        ids.append(vb['id']); assert vb['arrangement_of']==original['id'] and list(vb['band_repertoire'])==[b['id']]
        va=request('PUT','/api/songs/'+va['id'],{'key':'A','chord_chart':'[A]Alternate synthetic lyric','chart_key':'A','performance_display':'lyrics','scroll_speed':1.5})
        saved=request('GET','/api/songs/'+original['id']); assert saved['key']=='G' and saved['chord_chart']=='[G]Synthetic lyric' and saved['performance_display']=='chart'
        sl=request('POST','/api/setlists',{'name':marker,'band':a['name'],'song_ids':[original['id'],original['id']]},expected=201)
        lists.append(sl['id']); path='/api/setlists/'+sl['id']
        updated=request('PUT',path,{'song_ids':[va['id'],original['id']],'expected_updated_at':sl['updated_at']})
        request('PUT',path,{'name':'stale writer','expected_updated_at':sl['updated_at']},expected=409)
        p=request('GET',path+'/performance'); assert [s['id'] for s in p['songs']]==[va['id'],original['id']]
        assert [s['key'] for s in p['songs']]==['A','G'] and [s['performance_display'] for s in p['songs']]==['lyrics','chart']
        assert p['songs'][0]['scroll_speed']==1.5 and p['setlist']['name']==marker
        request('DELETE','/api/songs/'+original['id']); ids.remove(original['id'])
        request('PUT',path,{'name':'stale after song deletion','expected_updated_at':updated['updated_at']},expected=409)
        assert request('GET',path)['song_ids']==[va['id']]
        print('PASS: owner-only stable band variants, isolation, explicit saved order, performance settings and stale setlist edits')
    finally:
        for sid in lists: request('DELETE','/api/setlists/'+sid)
        for sid in ids: request('DELETE','/api/songs/'+sid)

if __name__=='__main__': main()
