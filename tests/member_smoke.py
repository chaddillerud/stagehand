"""Integration test: ONLY the disposable Stagehand validation deployment."""
import re
import uuid
import urllib.error
import urllib.parse
import urllib.request
from runtime_smoke import BASE, AUTH, OPENER, request, verify_target, wait_ready
from score_smoke import attach
from pdf_smoke import fixture

ORIGIN = BASE


def form(path, data, expected, owner=False, cookie=None, origin=ORIGIN):
    return call('POST', path, expected, owner, cookie, data, origin)


def call(method, path, expected, owner=False, cookie=None, data=None, origin=ORIGIN):
    headers = {}
    if owner: headers['Authorization'] = AUTH
    if cookie: headers['Cookie'] = cookie
    if data is not None:
        headers.update({'Content-Type':'application/x-www-form-urlencoded', 'Origin':origin})
    payload = urllib.parse.urlencode(data, doseq=True).encode() if data is not None else None
    req = urllib.request.Request(BASE+path,data=payload,headers=headers,method=method)
    try:
        with OPENER.open(req,timeout=15) as r: status, body, rh = r.status,r.read(),r.headers
    except urllib.error.HTTPError as r: status,body,rh = r.code,r.read(),r.headers
    if status != expected: raise AssertionError(f'{method} {path}: expected {expected}, got {status}; {body[:200]!r}')
    return body, rh


def token(body):
    m=re.search(rb'/members/accept#([A-Za-z0-9_-]{43})',body)
    assert m, 'Invitation link missing'
    return m[1].decode()


def session(headers):
    cookie = headers.get('Set-Cookie','')
    assert 'HttpOnly' in cookie and 'Secure' in cookie and 'SameSite=strict' in cookie and 'Path=/members/' in cookie, 'Unsafe member session cookie'
    return cookie.split(';',1)[0]


def main():
    verify_target();wait_ready()
    marker='member-validation-'+uuid.uuid4().hex
    email=marker+'@example.com';password='Test-member-passphrase-123'
    call('GET','/api/member-admin',401)
    call('GET','/members/',200)
    call('GET','/members/setlist/nonexistent',401)
    call('GET','/members/media/nonexistent/audio',401)
    call('GET','/api/songs',401)
    admin,_=call('GET','/api/member-admin',200,owner=True)
    assert b'Create band' in admin and b'Create venue' in admin
    form('/api/member-admin/profile/band',{'name':marker+' A'},403,owner=True,origin='https://untrusted.invalid')
    form('/api/member-admin/profile/band',{'name':marker+' A'},303,owner=True)
    form('/api/member-admin/profile/band',{'name':marker+' A'},409,owner=True)
    form('/api/member-admin/profile/band',{'name':marker+' B'},303,owner=True)
    form('/api/member-admin/profile/venue',{'name':marker+' venue','address':'Test address','booking_email':'booking@example.com'},303,owner=True)
    workspace=request('GET','/api/gig-management')
    a=next(x for x in workspace['bands'] if x['name']==marker+' A')
    b=next(x for x in workspace['bands'] if x['name']==marker+' B')
    assert any(x['name']==marker+' venue' and x['booking_email']=='booking@example.com' for x in workspace['venues'])
    s1=request('POST','/api/songs',{'name':marker+' shared','lyrics':'shared synthetic lyrics'},expected=201)
    s2=request('POST','/api/songs',{'name':marker+' private','lyrics':'private synthetic lyrics'},expected=201)
    l1=request('POST','/api/setlists',{'name':marker+' set A','song_ids':[s1['id']]},expected=201)
    l2=request('POST','/api/setlists',{'name':marker+' set B','song_ids':[s2['id']]},expected=201)
    grant_a=a['id']+'|'+l1['id'];grant_b=b['id']+'|'+l2['id']
    variant=request('POST','/api/repertoire/variants/'+s1['id'],{'name':marker+' arrangement','band_id':a['id']},expected=201)
    request('PUT','/api/songs/'+variant['id'],{'lyrics':'arrangement-only synthetic lyrics','key':'A'})
    pdf=fixture();attach(s1['id'],pdf);attach(s2['id'],pdf);attach(variant['id'],pdf)
    # Upcoming events: band A's show uses a shared and an unshared set; band B's show and rehearsal must stay invisible.
    gig_a=request('POST','/api/gig-management/gigs',{'title':marker+' show A','date':'2098-12-31','band_id':a['id'],'sets':[{'setlist_id':l1['id'],'label':'Opening'},{'setlist_id':l2['id'],'label':'Hidden slot'}]},expected=201)
    gig_b=request('POST','/api/gig-management/gigs',{'title':marker+' show B','date':'2098-12-30','band_id':b['id']},expected=201)
    reh_a=request('POST','/api/rehearsals',{'title':marker+' rehearsal A','date':'2098-12-29','band_id':a['id'],'location':'Garage','notes':'owner-only rehearsal note','song_ids':[s1['id']]},expected=201)
    reh_b=request('POST','/api/rehearsals',{'title':marker+' rehearsal B','date':'2098-12-29','band_id':b['id'],'song_ids':[s2['id']]},expected=201)
    try:
        form('/api/member-admin/invite',{'email':email,'grant':'missing|missing'},409,owner=True)
        body,_=form('/api/member-admin/invite',{'email':email,'grant':grant_a},200,owner=True)
        first=token(body)
        body,_=form('/api/member-admin/resend',{'email':email},200,owner=True)
        latest=token(body);assert latest!=first
        form('/members/accept',{'email':email,'password':password,'token':first},400)
        form('/members/accept',{'email':email,'password':password,'token':latest},403,origin='https://untrusted.invalid')
        _,headers=form('/members/accept',{'email':email,'password':password,'token':latest},303)
        cookie=session(headers)
        form('/members/accept',{'email':email,'password':password,'token':latest},400)
        home,headers=call('GET','/members/',200,cookie=cookie)
        assert (marker+' set A').encode() in home and (marker+' set B').encode() not in home
        assert 'no-store' in headers.get('Cache-Control','')
        for visible in [' show A',' rehearsal A']: assert (marker+visible).encode() in home, visible
        for hidden in [' show B',' rehearsal B',' set B']: assert (marker+hidden).encode() not in home, hidden
        assert b'Opening' in home and b'Hidden slot' not in home and b'owner-only rehearsal note' not in home
        song,_=call('GET','/members/setlist/'+l1['id']+'/song/0',200,cookie=cookie)
        assert b'shared synthetic lyrics' in song and b'private synthetic lyrics' not in song
        call('GET','/members/setlist/'+l2['id'],404,cookie=cookie)
        call('GET','/members/media/'+s2['id']+'/audio',404,cookie=cookie)
        call('GET','/members/media/'+s2['id']+'/pdf',404,cookie=cookie)
        shared_pdf,headers=call('GET','/members/media/'+s1['id']+'/pdf',200,cookie=cookie)
        assert shared_pdf==pdf and 'attachment' in headers.get('Content-Disposition','')
        call('GET','/api/scores/'+s1['id']+'/download',401,cookie=cookie)
        call('GET','/api/songs',401,cookie=cookie)
        call('GET','/api/backup/export',401,cookie=cookie)
        call('GET','/api/member-admin',401,cookie=cookie)
        form('/api/member-admin/profile/band',{'name':'unauthorized'},401,cookie=cookie)
        # A shared setlist grants only its current explicit song IDs, not every related arrangement.
        call('GET','/members/media/'+variant['id']+'/pdf',404,cookie=cookie)
        call('POST','/api/repertoire/variants/'+s1['id'],401,cookie=cookie)
        request('PUT','/api/setlists/'+l1['id'],{'song_ids':[variant['id']],'expected_updated_at':l1['updated_at']})
        body,_=call('GET','/members/setlist/'+l1['id']+'/song/0',200,cookie=cookie)
        assert b'arrangement-only synthetic lyrics' in body and b'shared synthetic lyrics' not in body
        call('GET','/members/media/'+s1['id']+'/pdf',404,cookie=cookie)
        call('GET','/members/media/'+s2['id']+'/pdf',404,cookie=cookie)
        actual,_=call('GET','/members/media/'+variant['id']+'/pdf',200,cookie=cookie)
        assert actual==pdf
        form('/api/member-admin/grants',{'email':email,'band':b['id']},303,owner=True)
        body,_=call('GET','/members/',200,cookie=cookie)
        assert b'No setlists are currently shared' in body
        call('GET','/members/setlist/'+l1['id'],404,cookie=cookie)
        form('/api/member-admin/grants',{'email':email,'grant':grant_b},303,owner=True)
        call('GET','/members/setlist/'+l1['id'],404,cookie=cookie)
        body,_=call('GET','/members/setlist/'+l2['id']+'/song/0',200,cookie=cookie)
        assert b'private synthetic lyrics' in body
        form('/members/logout',{},303,cookie=cookie)
        call('GET','/members/setlist/'+l2['id'],401,cookie=cookie)
        form('/members/login',{'email':email,'password':'wrong-passphrase-123'},401)
        _,headers=form('/members/login',{'email':email,'password':password},303)
        cookie=session(headers)
        form('/api/member-admin/revoke',{'email':email,'confirm':'yes'},303,owner=True)
        call('GET','/members/setlist/'+l2['id'],401,cookie=cookie)
        form('/members/login',{'email':email,'password':password},401)
        print('PASS: shared profile creation, invitations, token rotation, replay denial, scoped content, owner boundary, origin checks, grant changes, logout, login and revocation')
    finally:
        # Validation project is disposable; clean the legacy library records too.
        for g in [gig_a,gig_b]: request('DELETE','/api/gig-management/gigs/'+g['id']+'?expected_updated_at='+urllib.parse.quote(g['updated_at']))
        for r in [reh_a,reh_b]: request('DELETE','/api/rehearsals/'+r['id']+'?expected_updated_at='+urllib.parse.quote(r['updated_at']))
        for row in [l1,l2]: request('DELETE','/api/setlists/'+row['id'])
        for row in [s1,s2,variant]: request('DELETE','/api/songs/'+row['id'])

if __name__=='__main__':main()
