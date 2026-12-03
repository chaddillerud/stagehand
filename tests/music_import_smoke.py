from runtime_smoke import request,verify_target,wait_ready
from uuid import uuid4

def main():
    verify_target();wait_ready()
    s=request('POST','/api/songs',{'name':'Music import '+uuid4().hex,'lyrics':'Keep existing','chord_chart':'[G]Existing','chart_key':'G'},expected=201)
    route='/api/music-import/'+s['id']; path='/api/songs/'+s['id']
    try:
        body={'expected_updated_at':s['updated_at'],'tab_text':'G   D\nSynthetic text','tab_source_url':'https://tabs.ultimate-guitar.com/tab/test/song-chords-123'}
        request('PUT',route,body,auth=False,expected=401,raw=True)
        request('PUT',route,{**body,'lyrics':'Overwrite'},expected=409)
        assert request('GET',path)['tab_text']==''
        result=request('PUT',route,body);assert result['changed']; saved=result['song'];assert saved['lyrics']=='Keep existing' and saved['chord_chart']=='[G]Existing'
        request('PUT',route,body,expected=409)
        body['expected_updated_at']=saved['updated_at'];assert not request('PUT',route,body)['changed']
        request('PUT',route,{**body,'tab_text':'Different'},expected=409)
        assert request('GET',path)['tab_text']==body['tab_text']
        pref=request('PUT',path,{'performance_display':'pdf'});assert pref['performance_display']=='pdf'
        request('PUT',path,{'performance_display':'unknown'},expected=422)
        request('PUT',route,{'expected_updated_at':pref['updated_at'],'lyrics':'Overwrite'},expected=409)
        empty=request('POST','/api/songs',{'name':'Direct import '+uuid4().hex},expected=201)
        try:
            direct=request('PUT','/api/music-import/'+empty['id'],{'expected_updated_at':empty['updated_at'],'lyrics':'Synthetic lyric'})['song']
            assert direct['lyrics']=='Synthetic lyric' and direct['tab_text']==''
        finally:request('DELETE','/api/songs/'+empty['id'])
    finally: request('DELETE',path)
    print('PASS: authenticated add-only music import, stale update rejection, idempotence and existing content protection')
if __name__=='__main__':main()
