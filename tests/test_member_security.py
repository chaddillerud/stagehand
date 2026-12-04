"""Pure security helper tests. No live DB or owner credentials required."""
import base64
import sys
import unittest
from unittest.mock import patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pathlib import Path
from secrets import token_urlsafe
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from member_routes import (owner_authorized, token_digest, password_valid, password_hash,
    password_matches, active_account, visible_song_ids, future, stamp, email_key, page, install_account_boundary,
    member_schedule, recently_changed)


class MemberSecurity(unittest.TestCase):
    def test_owner_credentials(self):
        def basic(s): return 'Basic ' + base64.b64encode(s.encode()).decode()
        self.assertTrue(owner_authorized(basic('owner:secret'), 'owner', 'secret'))
        for wrong in ['', 'Bearer x', 'Basic !!!!!', basic('member:secret'), basic('owner:wrong')]:
            self.assertFalse(owner_authorized(wrong, 'owner', 'secret'))
        self.assertFalse(owner_authorized(basic(':'), '', ''))

    def test_http_owner_boundary_and_disabled_portal(self):
        app=FastAPI()
        @app.get('/healthz')
        async def health(): return {'status':'ok'}
        @app.get('/api/songs')
        async def songs(): return {'private':'owner data'}
        @app.get('/api/member-admin')
        async def admin(): return {'private':'admin data'}
        @app.get('/members/')
        async def members(): return {'public':'login only'}
        install_account_boundary(app)
        with patch.dict('os.environ', {'STAGEHAND_USERNAME':'owner','STAGEHAND_PASSWORD':'test-secret','STAGEHAND_MEMBER_PORTAL_ENABLED':'0'}):
            with TestClient(app) as client:
                assert client.get('/healthz').status_code==200
                assert client.get('/members/').status_code==503
                assert client.get('/api/songs').status_code==401
                assert client.get('/api/member-admin',headers={'Cookie':'__Secure-stagehand-member=fake'}).status_code==401
                assert client.get('/api/songs',auth=('owner','test-secret')).status_code==200
                with patch.dict('os.environ', {'STAGEHAND_MEMBER_PORTAL_ENABLED':'1'}):
                    response=client.get('/members/')
                    assert response.status_code==200 and 'no-store' in response.headers['cache-control']
                    assert client.get('/api/songs',headers={'Cookie':'__Secure-stagehand-member=fake'}).status_code==401

    def test_invite_digest(self):
        token = token_urlsafe(32)
        self.assertEqual(len(token_digest(token)), 64)
        self.assertNotEqual(token, token_digest(token))
        self.assertEqual(token_digest('invalid'), '')
        self.assertNotEqual(token_digest(token), token_digest(token_urlsafe(32)))

    def test_password_hash(self):
        password = 'example-passphrase-123'
        a, b = password_hash(password), password_hash(password)
        self.assertNotEqual(a, b)
        self.assertTrue(password_matches(password, a))
        self.assertFalse(password_matches('wrong-password-123', a))
        self.assertFalse(password_matches(password, 'invalid'))
        self.assertFalse(password_valid('short'))
        self.assertFalse(password_valid('x' * 129))

    def test_session_state_and_expiry(self):
        now = stamp()
        self.assertTrue(active_account({'status':'active','session_expires':future(3600)}, now))
        for row in [None, {'status':'revoked','session_expires':future(3600)}, {'status':'pending','session_expires':future(3600)}, {'status':'active','session_expires':now}]:
            self.assertFalse(active_account(row, now))

    def test_visible_songs(self):
        self.assertEqual(visible_song_ids([{'song_ids':['a','b','a']}, {'song_ids':['c']}]), {'a','b','c'})
        self.assertEqual(visible_song_ids([]), set())

    def test_email_and_html(self):
        self.assertEqual(email_key('  Musician@EXAMPLE.com '), 'musician@example.com')
        response = page('<script>bad</script>', '<p>trusted template</p>')
        self.assertIn(b'&lt;script&gt;bad&lt;/script&gt;', response.body)
        self.assertIn('no-store',response.headers['cache-control'])
        self.assertIn("frame-ancestors 'none'", response.headers['content-security-policy'])

class MemberSchedule(unittest.TestCase):
    gigs = [
        {'band_id':'du','status':'scheduled','date':'2027-01-01','title':'NYD','band_name':'Drunk Uncles','venue_name':'Bar','venue_address':'1 Main','load_in':'18:00','doors':'19:00',
         'sets':[{'setlist_id':'shared','label':'Early','start_time':'20:00'},{'setlist_id':'secret-set','label':'Late'}]},
        {'band_id':'other','status':'scheduled','date':'2026-12-20','title':'Other band show','sets':[{'setlist_id':'shared'}]},
        {'band_id':'du','status':'cancelled','date':'2026-12-21','title':'Cancelled','sets':[]},
        {'band_id':'du','status':'scheduled','date':'2026-11-01','title':'Past','sets':[]},
        {'band_id':'du','status':'scheduled','date':'bad','title':'Malformed','sets':[]},
    ]
    plans = [{'band_id':'du','status':'planned','date':'2026-12-30','title':'Run-through','location':'Garage','notes':'private','song_ids':['x']},
             {'band_id':'other','status':'planned','date':'2026-12-29','title':'Not yours'},
             {'band_id':'du','status':'completed','date':'2026-12-28','title':'Done'}]

    def test_only_own_bands_and_only_shared_sets_are_named(self):
        shows, practice = member_schedule({'du'}, [{'id':'shared','name':'Main Set'}], self.gigs, self.plans, '2026-12-04')
        self.assertEqual([g['title'] for g in shows], ['NYD'])
        self.assertEqual(shows[0]['sets'], [{'id':'shared','name':'Main Set','label':'Early','start':'20:00'}])
        self.assertNotIn('secret-set', repr(shows)); self.assertNotIn('Late', repr(shows))
        self.assertEqual(practice, [{'date':'2026-12-30','title':'Run-through','location':'Garage'}])
        self.assertNotIn('private', repr(practice))

    def test_no_bands_or_removed_bands_see_nothing(self):
        self.assertEqual(member_schedule(set(), [{'id':'shared','name':'Main Set'}], self.gigs, self.plans, '2026-12-04'), ([], []))

    def test_show_without_shared_sets_lists_no_sets(self):
        shows, _ = member_schedule({'du'}, [], self.gigs, [], '2026-12-04')
        self.assertEqual(shows[0]['sets'], [])

    def test_recently_changed(self):
        now = '2026-12-04T12:00:00Z'
        self.assertTrue(recently_changed('2026-12-01T00:00:00+00:00', now))
        self.assertTrue(recently_changed('2026-12-04T11:00:00', now))
        self.assertFalse(recently_changed('2026-11-01T00:00:00Z', now))
        self.assertFalse(recently_changed('2026-12-05T00:00:00Z', now))
        for bad in [None, '', 'yesterday', 5]:
            self.assertFalse(recently_changed(bad, now))


if __name__ == '__main__': unittest.main()
