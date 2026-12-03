"""Run only against Stagehand's disposable validation Compose project."""
import io,json,uuid,zipfile,urllib.request
from runtime_smoke import BASE,AUTH,OPENER,request,verify_target,wait_ready

def main():
    verify_target();wait_ready()
    name='repertoire-validation-'+uuid.uuid4().hex
    a=request('POST','/api/gig-management/bands',{'name':name+' A'},expected=201)
    b=request('POST','/api/gig-management/bands',{'name':name+' B'},expected=201)
    song=request('POST','/api/songs',{'name':name,'lyrics':'Shared synthetic lyrics','key':'G'},expected=201)
    sid=song['id']; pa='/api/band-repertoire/'+a['id']+'/'+sid; pb='/api/band-repertoire/'+b['id']+'/'+sid
    try:
        assert song['band_repertoire']=={}
        request('PUT',pa,{},expected=401,auth=False,raw=True)
        request('PUT','/api/band-repertoire/missing/'+sid,{},expected=404)
        request('PUT',pa,{'status':'invalid'},expected=422)
        x=request('PUT',pa,{'status':'learning','readiness':'needs-work','preferred_key':'A','notes':'Band A only'})['profile']
        y=request('PUT',pb,{'status':'active','readiness':'gig-ready','preferred_key':'G','notes':'Band B only'})['profile']
        request('PUT',pa,{'notes':'stale'},expected=409)
        z=request('PUT',pa,{'status':'inactive','readiness':'auto','expected_revision':x['revision'],'notes':'Archive A'})['profile']
        request('PUT',pa,{'expected_revision':x['revision']},expected=409)
        assert z['revision']!=x['revision']
        current=request('GET','/api/songs/'+sid)
        assert current['band_repertoire']=={a['id']:z,b['id']:y}
        assert current['key']=='G' and current['lyrics']=='Shared synthetic lyrics'
        current=request('PUT','/api/songs/'+sid,{'name':name+' edited'})
        assert current['band_repertoire']=={a['id']:z,b['id']:y}
        # A generic song edit must not bypass the profile revision endpoint.
        current=request('PUT','/api/songs/'+sid,{'band_repertoire':{}})
        assert current['band_repertoire']=={a['id']:z,b['id']:y}
        variant=request('POST','/api/repertoire/variants/'+sid,{'name':name+' variant','band':a['name']},expected=201)
        try: assert variant['band_repertoire']=={}
        finally: request('DELETE','/api/songs/'+variant['id'])
        with OPENER.open(urllib.request.Request(BASE+'/api/backup/export',headers={'Authorization':AUTH}),timeout=60) as response:
            with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
                rows=json.loads(archive.read('library.json'))['songs']
                assert next(r for r in rows if r['id']==sid)['band_repertoire']=={a['id']:z,b['id']:y}
        print('PASS: owner-only per-band profiles, independent revisions, master song preserved, generic edit and variant safety, ZIP persistence')
    finally: request('DELETE','/api/songs/'+sid)
if __name__=='__main__': main()
