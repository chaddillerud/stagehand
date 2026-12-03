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
    password_matches, active_account, visible_song_ids, future, stamp, email_key, page, install_account_boundary)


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

if __name__ == '__main__': unittest.main()
