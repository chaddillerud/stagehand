"""Integration validation on the disposable Compose project only."""
import json
import os
from pathlib import Path
from uuid import uuid4
from runtime_smoke import request, verify_target, wait_ready


def main():
    verify_target()
    wait_ready()
    expected = json.loads((Path(__file__).resolve().parents[1] / 'frontend/src/buildInfo.json').read_text())['version']
    identity = request('GET', '/api/version')
    assert identity['version'] == expected
    assert identity['commit'] == os.environ.get('STAGEHAND_BUILD_SHA', 'unknown')
    request('GET', '/api/version', auth=False, expected=401, raw=True)
    marker = 'chart-test-' + uuid4().hex
    ids, lists = [], []
    try:
        a = request('POST', '/api/songs', {'name': marker, 'lyrics': 'Original lyrics', 'key':'G'}, expected=201)
        ids.append(a['id'])
        assert a['chord_chart'] == '' and a['chart_key'] == ''
        route = '/api/songs/' + a['id']
        chart = '{soc}\n[G]First line [D/F#]second\n{eoc}\n[Solo:8]'
        request('PUT', route, {'chord_chart': chart, 'chart_key':'G'})
        saved = request('GET', route)
        assert saved['lyrics'] == 'Original lyrics' and saved['key'] == 'G'
        assert saved['chord_chart'] == chart and saved['chart_key'] == 'G'
        request('PUT', route, {'chart_key':'Dorian'}, expected=422)
        request('PUT', route, {'chord_chart':'x'*100001}, expected=422)
        request('PUT', route, {'lyrics':'Edited lyrics'})
        assert request('GET', route)['chord_chart'] == chart
        v = request('POST','/api/repertoire/variants/'+a['id'], {'name':marker+' arrangement','band':'Test'}, expected=201)
        ids.append(v['id'])
        assert v['chord_chart'] == chart and v['chart_key'] == 'G'
        request('PUT', '/api/songs/'+v['id'], {'chord_chart':'[Am]Alternate','chart_key':'Am'})
        assert request('GET', route)['chord_chart'] == chart
        sl = request('POST','/api/setlists',{'name':marker,'song_ids':[a['id'],v['id'],a['id']]},expected=201)
        lists.append(sl['id'])
        p=request('GET','/api/setlists/'+sl['id']+'/performance')
        assert [x['chord_chart'] for x in p['songs']]==[chart,'[Am]Alternate',chart]
        request('POST','/api/restore', {'version':'1.0','songs':[{'id':'old','name':marker+' restored','lyrics':'Keep me','chord_chart':chart,'chart_key':'G'}],'setlists':[]})
        restored=next(s for s in request('GET','/api/songs') if s['name']==marker+' restored')
        ids.append(restored['id'])
        assert restored['chord_chart']==chart and restored['chart_key']=='G' and restored['lyrics']=='Keep me'
        request('PUT', route, {'chord_chart':'','chart_key':''})
        assert request('GET', route)['lyrics']=='Edited lyrics'
    finally:
        for sid in lists:
            request('DELETE','/api/setlists/'+sid)
        for sid in ids:
            request('DELETE','/api/songs/'+sid)
    print('PASS: build identity, authentication, chart CRUD, input bounds, lyric isolation, variants, ordered performance and restore')

if __name__=='__main__':
    main()
