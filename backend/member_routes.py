"""Invite-only, read-only member pilot. The legacy owner API remains Basic-auth protected.

A band membership never confers implicit access to a legacy song. The owner explicitly
shares saved setlist IDs; access to their current songs is checked on EVERY request.
No credentials or member records are included in portable library backups.
"""
import asyncio
import base64
import binascii
import hashlib
import hmac
import html
import os
import re
import secrets
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError
from uuid import uuid4
from fastapi.responses import HTMLResponse, RedirectResponse, FileResponse, JSONResponse
from email_validator import validate_email, EmailNotValidError

COOKIE = '__Secure-stagehand-member'
INVITE_SECONDS = 7 * 86400
SESSION_SECONDS = 12 * 3600
MAX_GRANTS = 100
TOKEN = re.compile(r'[A-Za-z0-9_-]{43}\Z')
SECURITY_HEADERS = {'Cache-Control': 'no-store, private', 'Pragma': 'no-cache',
                    'Referrer-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff',
                    'X-Frame-Options': 'DENY'}


def utcnow():
    return datetime.now(timezone.utc)


def stamp():
    # Fixed-length UTC strings are comparable in MongoDB.
    return utcnow().strftime('%Y-%m-%dT%H:%M:%S.%fZ')


def future(seconds):
    return (utcnow() + timedelta(seconds=seconds)).strftime('%Y-%m-%dT%H:%M:%S.%fZ')


def token_digest(token):
    if not isinstance(token, str) or not TOKEN.fullmatch(token):
        return ''
    return hashlib.sha256(token.encode('ascii')).hexdigest()


def email_key(value):
    try:
        if not isinstance(value, str) or len(value) > 254:
            raise ValueError()
        return validate_email(value.strip(), check_deliverability=False).normalized.casefold()
    except (EmailNotValidError, ValueError):
        raise HTTPException(400, 'Enter a valid email address.')


def owner_authorized(header, username, password):
    if not username or not password or not isinstance(header, str) or len(header) > 8192:
        return False
    scheme, _, encoded = header.partition(' ')
    if scheme.lower() != 'basic':
        return False
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        return False
    return hmac.compare_digest(raw, (username + ':' + password).encode('utf-8'))


def password_valid(password):
    return isinstance(password, str) and 12 <= len(password) <= 128 and len(password.encode('utf-8')) <= 512


def password_hash(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode('utf-8'), salt=salt, n=2**15, r=8, p=1, maxmem=64*1024*1024, dklen=32)
    return 'scrypt-v1$' + salt.hex() + '$' + key.hex()


def password_matches(password, encoded):
    if not password_valid(password):
        return False
    try:
        version, salt, expected = encoded.split('$')
        if version != 'scrypt-v1' or len(salt) != 32 or len(expected) != 64:
            return False
        return hmac.compare_digest(password_hash(password, bytes.fromhex(salt)), encoded)
    except (ValueError, AttributeError, TypeError):
        return False


def unique_ids(values):
    # Only strings received through form fields, never arbitrary query objects.
    if len(values) > MAX_GRANTS or any(not isinstance(v, str) or not 1 <= len(v) <= 201 for v in values):
        raise HTTPException(400, 'Invalid selection.')
    return list(dict.fromkeys(values))


def portal_enabled():
    return os.environ.get('STAGEHAND_MEMBER_PORTAL_ENABLED', '').lower() in ('1', 'true')


def install_account_boundary(app):
    """Fail closed for all legacy owner routes, independently of nginx routing.

    Only the new /members/ namespace is eligible for member authentication.
    Never treat a member session or band label as owner authentication.
    """
    @app.middleware('http')
    async def account_boundary(request, call_next):
        path = request.scope.get('path', '')
        if path == '/healthz':
            return await call_next(request)
        is_member = path.startswith('/members/')
        if path.startswith('/share/'):
            # Shared set list pages: the share router checks the secret link token on every request.
            return await call_next(request)
        if is_member:
            if not portal_enabled():
                return JSONResponse({'detail':'Member sign-in is disabled.'}, status_code=503, headers=SECURITY_HEADERS)
        elif not owner_authorized(request.headers.get('authorization',''), os.environ.get('STAGEHAND_USERNAME',''), os.environ.get('STAGEHAND_PASSWORD','')):
            return JSONResponse({'detail':'Owner authentication required.'}, status_code=401, headers={**SECURITY_HEADERS,'WWW-Authenticate':'Basic realm="Stagehand"'})
        elif request.method not in ('GET','HEAD','OPTIONS') and request.headers.get('sec-fetch-site','') == 'cross-site':
            # The browser re-sends the owner's saved login to any site that posts a form here; refuse changes started elsewhere.
            return JSONResponse({'detail':'Changes must come from Stagehand itself.'}, status_code=403, headers=SECURITY_HEADERS)
        response = await call_next(request)
        if is_member or path.startswith('/api/member-admin'):
            response.headers.update(SECURITY_HEADERS)
        return response


def active_account(account, now):
    return bool(account and account.get('status') == 'active' and account.get('session_expires', '') > now)


def visible_song_ids(setlists):
    return {sid for row in setlists for sid in row.get('song_ids', []) if isinstance(sid, str)}


def member_schedule(band_ids, shared_sets, gigs, rehearsals, today, limit=10):
    """What a member may see of upcoming events. Pure, so the authorization rules are unit-tested.

    Only events of the member's own (still existing) bands. A show lists only the sets that are
    explicitly shared with this member; unshared sets are not named or counted. Rehearsals show
    date, title and location only; notes and song plans stay owner-only.
    """
    bands = set(band_ids)
    shared = {s['id']: s for s in shared_sets}
    dated = lambda r: isinstance(r.get('date'), str) and len(r['date']) == 10 and r['date'] >= today  # noqa: E731
    shows = []
    for g in sorted((g for g in gigs if g.get('band_id') in bands and g.get('status') == 'scheduled' and dated(g)), key=lambda g: (g['date'], str(g.get('title', '')))):
        sets = [{'id': slot['setlist_id'], 'name': shared[slot['setlist_id']]['name'], 'label': slot.get('label') or f'Set {i + 1}', 'start': slot.get('start_time', '')}
                for i, slot in enumerate(g.get('sets') or []) if slot.get('setlist_id') in shared]
        shows.append({'date': g['date'], 'title': g.get('title', ''), 'band': g.get('band_name', ''), 'venue': g.get('venue_name', ''),
                      'address': g.get('venue_address', ''), 'load_in': g.get('load_in', ''), 'doors': g.get('doors', ''), 'sets': sets})
    practice = [{'date': r['date'], 'title': r.get('title', ''), 'location': r.get('location', '')}
                for r in sorted((r for r in rehearsals if r.get('band_id') in bands and r.get('status') == 'planned' and dated(r)), key=lambda r: (r['date'], str(r.get('title', ''))))]
    return shows[:limit], practice[:limit]


def recently_changed(updated_at, now, days=7):
    """True when a record changed within `days` of `now` (both ISO strings or datetimes)."""
    try:
        when = updated_at if isinstance(updated_at, datetime) else datetime.fromisoformat(str(updated_at).replace('Z', '+00:00'))
        now = now if isinstance(now, datetime) else datetime.fromisoformat(str(now).replace('Z', '+00:00'))
        when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
        now = now if now.tzinfo else now.replace(tzinfo=timezone.utc)
        return timedelta(0) <= now - when <= timedelta(days=days)
    except (TypeError, ValueError):
        return False


def e(value):
    return html.escape(str(value if value is not None else ''), quote=True)


def path_id(value):
    return quote(str(value), safe='')


STYLE = """*{box-sizing:border-box}body{margin:0;background:#09090b;color:#e4e4e7;font:16px system-ui,sans-serif;line-height:1.5}main{max-width:960px;margin:auto;padding:24px}header{border-bottom:1px solid #3f3f46;padding-bottom:12px;margin-bottom:20px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}header strong{color:#fbbf24;font-size:20px;letter-spacing:.08em}h1{font-size:28px;margin:0 0 12px}h2{font-size:19px;margin:0 0 8px}section,fieldset{border:1px solid #3f3f46;border-radius:8px;padding:16px;margin:14px 0;min-width:0}a{color:#fbbf24}button,.button{display:inline-block;background:#27272a;color:#fafafa;border:1px solid #52525b;border-radius:6px;padding:9px 14px;font:inherit;text-decoration:none;cursor:pointer}button.primary,.button.primary{background:#166534;border-color:#15803d}input[type=email],input[type=password],input[type=text]{display:block;width:100%;max-width:100%;background:#18181b;color:white;border:1px solid #52525b;border-radius:6px;padding:10px;font:inherit;margin:4px 0 12px}label{display:block;margin:6px 0}small,.muted{color:#a1a1aa}li{margin:7px 0}.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.grow{flex:1;min-width:0}.break{overflow-wrap:anywhere}.sheet{white-space:pre;overflow:auto;background:#18181b;padding:16px;font:16px/1.55 monospace;border:1px solid #3f3f46;border-radius:8px}.lyrics{white-space:pre-wrap;font-size:clamp(18px,3vw,30px)}audio{width:100%;max-width:480px}.danger{color:#fca5a5}form.inline{display:inline-block}input[type=checkbox]{margin-right:8px}details{margin:12px 0}summary{cursor:pointer;color:#fbbf24}@media(max-width:600px){main{padding:14px}}"""


def page(title, body, *, admin=False, script='', status=200):
    nonce = secrets.token_urlsafe(18)
    header = '<a href="/">Home</a> <a href="/backup">Settings</a>' if admin else '<a href="/members/">My music</a>'
    script_html = f'<script nonce="{nonce}">{script}</script>' if script else ''
    markup = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
              '<meta name="viewport" content="width=device-width, initial-scale=1">'
              f'<title>{e(title)} | Stagehand</title><style>{STYLE}</style></head><body><main>'
              f'<header><strong>STAGEHAND</strong>{header}<span class="muted">{"Owner · Users, bands &amp; venues" if admin else "Member workspace"}</span></header>'
              f'<h1>{e(title)}</h1>{body}</main>{script_html}</body></html>')
    csp = ("default-src 'none'; style-src 'unsafe-inline'; "
           f"script-src 'nonce-{nonce}'; img-src 'self'; media-src 'self'; "
           "form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'")
    return HTMLResponse(markup, status_code=status, headers={**SECURITY_HEADERS, 'Content-Security-Policy': csp})


class AuthThrottle:
    """Small bounded per-process limit; MongoDB account lockouts complement this.

    Global limit also bounds work for unknown usernames and resets on process restart.
    The existing Fly deployment runs one machine/worker. No trust in caller IP headers.
    """
    def __init__(self):
        self.attempts = deque()
        self.kdf = asyncio.Semaphore(1)

    def check(self):
        now = time.monotonic()
        while self.attempts and self.attempts[0] <= now - 60:
            self.attempts.popleft()
        if len(self.attempts) >= 30:
            raise HTTPException(429, 'Too many sign-in attempts. Try again shortly.')
        self.attempts.append(now)


async def form(request):
    # Exact configured browser origin; no wildcard, no null, no inferred host.
    allowed = {s.strip() for s in os.environ.get('CORS_ORIGINS', '').split(',') if s.strip() and s.strip() != '*'}
    if request.headers.get('origin') not in allowed:
        raise HTTPException(403, 'Request origin not allowed.')
    if request.headers.get('content-type', '').split(';')[0].strip() != 'application/x-www-form-urlencoded':
        raise HTTPException(415, 'Use the Stagehand form.')
    # nginx also enforces a 32 KB request limit on all member endpoints.
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 32768:
            raise HTTPException(413, 'Form too large.')
    from urllib.parse import parse_qsl
    from starlette.datastructures import FormData
    try:
        return FormData(parse_qsl(raw.decode('utf-8'), keep_blank_values=True, max_num_fields=220, errors='strict'))
    except (UnicodeError, ValueError):
        raise HTTPException(400, 'Invalid form.')


def new_session(response, token):
    response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, path='/members/', secure=True,
                        httponly=True, samesite='strict')
    return response


def redirect(url):
    return RedirectResponse(url, status_code=303, headers=SECURITY_HEADERS)


def build_member_router(db, media_root):
    from backup_archive import safe_audio, safe_score
    router = APIRouter()
    accounts = db.stagehand_member_accounts
    throttle = AuthThrottle()

    async def member(request):
        digest = token_digest(request.cookies.get(COOKIE, ''))
        if not digest:
            return None
        row = await accounts.find_one({'status':'active','session_hash':digest,'session_expires':{'$gt':stamp()}})
        return row if active_account(row, stamp()) else None

    async def require_member(request):
        row = await member(request)
        if not row:
            raise HTTPException(401, 'Sign in to your member account.')
        return row

    async def granted_sets(account):
        # Both membership AND explicit set shares are required. Deleting a band removes
        # all access to its associated grants, even if the setlist still exists.
        valid_bands = await member_bands(account)
        ids = list(dict.fromkeys(g['setlist_id'] for g in account.get('grants',[]) if g.get('band_id') in valid_bands))
        return await db.setlists.find({'id':{'$in':ids}},{'_id':0,'id':1,'name':1,'song_ids':1,'band':1,'updated_at':1}).to_list(length=MAX_GRANTS)

    async def member_bands(account):
        return {b['id'] for b in await db.stagehand_bands.find({'id':{'$in':account.get('band_ids',[])}},{'_id':0,'id':1}).to_list(length=MAX_GRANTS)}

    async def scoped_song(request, song_id, setlist_id=None):
        account = await require_member(request)
        sets = await granted_sets(account)
        if setlist_id is not None:
            sets = [s for s in sets if s['id'] == setlist_id]
        if song_id not in visible_song_ids(sets):
            raise HTTPException(404, 'Song not found.')
        row = await db.songs.find_one({'id':song_id},{'_id':0,'id':1,'name':1,'artist':1,'key':1,'tempo':1,'duration':1,'capo':1,'tuning':1,'lyrics':1,'chord_chart':1,'chart_key':1,'tab_text':1,'audio_file':1,'score_file':1,'score_pages':1,'updated_at':1})
        if not row:
            raise HTTPException(404, 'Song not found.')
        return row, sets

    async def admin_choices():
        bands = await db.stagehand_bands.find({}, {'_id':0,'id':1,'name':1}).sort('name',1).to_list(length=1000)
        lists = await db.setlists.find({}, {'_id':0,'id':1,'name':1,'band':1,'song_ids':1}).sort('name',1).to_list(length=2000)
        return bands, lists

    async def validated_grants(data):
        # Each explicit grant ties a stable band profile to a setlist ID. No fuzzy
        # matching from legacy free-text labels. The owner sees the saved label.
        raw = unique_ids(data.getlist('grant'))
        selected_bands = unique_ids(data.getlist('band'))
        if any(len(b) > 100 for b in selected_bands):
            raise HTTPException(400, 'Invalid band selection.')
        grants = []
        for value in raw:
            parts = value.split('|')
            if len(parts) != 2 or not all(1 <= len(p) <= 100 for p in parts):
                raise HTTPException(400, 'Invalid band/setlist selection.')
            grants.append({'band_id':parts[0],'setlist_id':parts[1]})
        band_ids = list(dict.fromkeys([*selected_bands, *(g['band_id'] for g in grants)]))
        if not band_ids or len(band_ids) > MAX_GRANTS:
            raise HTTPException(400, 'Select at least one band (maximum 100).')
        list_ids = list(dict.fromkeys(g['setlist_id'] for g in grants))
        found_bands = {r['id'] for r in await db.stagehand_bands.find({'id':{'$in':band_ids}},{'_id':0,'id':1}).to_list(length=MAX_GRANTS)}
        found_sets = {r['id'] for r in await db.setlists.find({'id':{'$in':list_ids}},{'_id':0,'id':1}).to_list(length=MAX_GRANTS)}
        if found_bands != set(band_ids) or found_sets != set(list_ids):
            raise HTTPException(409, 'A selected band or setlist was removed. Reload and review.')
        return band_ids, grants

    def login_page(message='', status=200):
        notice = f'<p role="alert" class="danger">{e(message)}</p>' if message else ''
        return page('Sign in',notice+'<p>For invited musicians. Use your individual email and password.</p>'
                    '<form method="post" action="/members/login"><label>Email<input type="email" name="email" required autocomplete="username" maxlength="254"></label>'
                    '<label>Password<input type="password" name="password" required autocomplete="current-password" maxlength="128"></label>'
                    '<button class="primary">Sign in</button></form><p class="muted">Need access or a new password? Contact your Stagehand owner for an invitation.</p>', status=status)

    def invite_result(account, token):
        origins = [s.strip() for s in os.environ.get('CORS_ORIGINS','').split(',') if s.strip().startswith('https://') or s.strip() == 'http://127.0.0.1:18080']
        # No host-header-controlled links. Production and CI each use one fixed origin.
        origin = origins[0].rstrip('/') if len(origins) == 1 else ''
        link = origin + '/members/accept#' + token
        mail = 'mailto:' + quote(account['_id'], safe='@') + '?' + urlencode({'subject':'Your Stagehand invitation','body':'You have been invited to Stagehand. Open this single-use link within seven days and create your password:\n\n'+link})
        return page('Invitation created',f'<p>Invite for <strong>{e(account["_id"])}</strong>. Valid for seven days, one use only.</p>'
                    '<p>Send this private link to the intended musician only. Anyone who obtains it before redemption can accept it.</p>'
                    f'<label>Invitation link<input type="text" readonly value="{e(link)}" aria-label="Invitation link"></label>'
                    f'<a class="button primary" href="{e(mail)}">Open email draft</a> <a class="button" href="/api/member-admin">Manage users</a>'
                    '<p class="muted">No email has been sent by Stagehand. The link is shown only now; resend rotates it.</p>',admin=True)

    @router.post('/api/member-admin/profile/{kind}')
    async def create_profile(request: Request, kind: str):
        from gig_routes import BandInput, VenueInput
        model, collection = (BandInput, db.stagehand_bands) if kind == 'band' else (VenueInput, db.stagehand_venues) if kind == 'venue' else (None, None)
        if model is None:
            raise HTTPException(404, 'Profile type not found.')
        data = await form(request)
        try:
            values = model.model_validate({k:data.get(k, '') for k in model.model_fields if k in data}).model_dump()
        except ValidationError:
            raise HTTPException(400, 'Check the name and other profile fields, then try again.')
        if await collection.find_one({'name':{'$regex':'^'+re.escape(values['name'])+'$','$options':'i'}}):
            raise HTTPException(409, 'A profile with that name already exists. Edit the existing profile in Gigs.')
        now = utcnow().isoformat()
        await collection.insert_one({**values,'id':str(uuid4()),'created_at':now,'updated_at':now})
        return redirect('/api/member-admin')

    @router.get('/api/member-admin', response_class=HTMLResponse)
    async def admin(request: Request):
        bands, lists = await admin_choices()
        rows = await accounts.find({}, {'password_hash':0,'invite_hash':0,'session_hash':0}).sort('_id',1).to_list(length=1000)
        band_names = {b['id']:b['name'] for b in bands}
        set_names = {s['id']:s['name'] for s in lists}
        def grant_inputs(selected=None, selected_bands=None):
            selected = selected or set()
            selected_bands = selected_bands or set()
            return ''.join(f'<details {"open" if b["id"] in selected_bands else ""}><summary>{e(b["name"])}</summary><label><input type="checkbox" name="band" value="{e(b["id"])}" {"checked" if b["id"] in selected_bands else ""}>Band membership (may have no shared setlists yet)</label><p class="muted">Optional setlists — selecting a setlist also grants membership in this band.</p>' + ''.join(
                f'<label><input type="checkbox" name="grant" value="{e(b["id"]+"|"+s["id"])}" {"checked" if (b["id"],s["id"]) in selected else ""}>{e(s["name"])} <small>{e(s.get("band") or "Unlabeled")} · {len(s.get("song_ids",[]))} songs</small></label>' for s in lists) + '</details>' for b in bands)
        body = '<p>Members have individual logins, explicit band memberships and read-only access to explicitly shared setlists and their current songs. The existing owner login stays separate. No new band or song is shared automatically.</p>'
        venues = await db.stagehand_venues.find({}, {'_id':0,'name':1,'address':1}).sort('name',1).to_list(length=2000)
        body += '<div class="row"><a class="button" href="/gigs">Edit band and venue profiles in Gigs</a><a class="button" href="/members/">Member sign-in</a></div>'
        body += '<section><h2>Bands</h2><p class="muted">Create a band here; it will be available in Gigs, Rehearsals and Home. Assign setlists explicitly when inviting musicians.</p><ul>' + ''.join(f'<li>{e(b["name"])}</li>' for b in bands) + '</ul><details><summary>+ Create band</summary><form method="post" action="/api/member-admin/profile/band"><label>Band name<input type="text" name="name" maxlength="150" required></label><label>Members / lineup<input type="text" name="members" maxlength="3000"></label><label>Description / notes<input type="text" name="notes" maxlength="4000"></label><button class="primary">Create band</button></form></details></section>'
        body += '<section><h2>Venues</h2><p class="muted">New venues are immediately available in Gig Management. Add or edit detailed logistics there.</p><ul>' + ''.join(f'<li>{e(v["name"])} <small>{e(v.get("address"))}</small></li>' for v in venues) + '</ul><details><summary>+ Create venue</summary><form method="post" action="/api/member-admin/profile/venue"><label>Venue name<input type="text" name="name" maxlength="200" required></label>'
        for field,label,limit in [('address','Address',500),('booking_contact','Booking contact',200),('booking_email','Booking email',254),('phone','Phone',100),('website','Website (https://)',1000),('booking_url','Booking page (https://)',1000),('venue_type','Venue type',100),('capacity','Capacity',100),('notes','Notes',4000)]:
            body += f'<label>{label}<input type="text" name="{field}" maxlength="{limit}"></label>'
        body += '<button class="primary">Create venue</button></form></details></section>'
        if not portal_enabled():
            body += '<p role="alert" class="danger">Member sign-in is disabled. Enable the pilot before distributing invitation links.</p>'
        if bands:
            body += '<section><h2>Invite user</h2><form method="post" action="/api/member-admin/invite"><label>Email<input type="email" name="email" required maxlength="254" autocomplete="off"></label><p>Select the band memberships and optional setlists to share. Review the saved band labels. Adding songs to a shared setlist grants access to those songs.</p>'+grant_inputs()+'<button class="primary">Create invitation</button></form></section>'
        else:
            body += '<section><h2>Invite user</h2><p>Create a band profile before inviting a member.</p><a href="/gigs">Bands &amp; venues</a> · <a href="/songs?newSetlist=1">New setlist</a></section>'
        body += '<section><h2>Users and pending invitations</h2>'
        if not rows:
            body += '<p class="muted">No invitations yet.</p>'
        for row in rows:
            key = e(row['_id']); status = row.get('status','unknown')
            label = 'expired' if status == 'pending' and row.get('invite_expires','') <= stamp() else status
            body += f'<section><div class="row"><strong class="grow break">{key}</strong><span>{e(label)} · Member</span></div><p class="muted">Bands: {e(" · ".join(band_names.get(i,"Removed band") for i in row.get("band_ids",[])))}</p><ul>'
            for grant in row.get('grants',[]):
                body += f'<li>{e(band_names.get(grant["band_id"],"Removed band"))} — {e(set_names.get(grant["setlist_id"],"Removed setlist"))}</li>'
            body += '</ul>'
            if status == 'pending':
                body += f'<form class="inline" method="post" action="/api/member-admin/resend"><input type="hidden" name="email" value="{key}"><button>Resend / new link</button></form> '
            if status in ('active','pending'):
                body += f'<form class="inline" method="post" action="/api/member-admin/revoke"><input type="hidden" name="email" value="{key}"><label><input type="checkbox" name="confirm" value="yes" required>Confirm revoke access</label><button class="danger">Revoke</button></form>'
                if status == 'active' and bands:
                    if request.query_params.get('edit') == row['_id']:
                        selected = {(g['band_id'],g['setlist_id']) for g in row.get('grants',[])}
                        body += f'<section id="edit-sharing"><h2>Change band access and shared setlists</h2><form method="post" action="/api/member-admin/grants"><input type="hidden" name="email" value="{key}">'+grant_inputs(selected,set(row.get('band_ids',[])))+'<button>Save sharing</button></form></section>'
                    else:
                        body += f'<a class="button" href="/api/member-admin?{e(urlencode({"edit":row["_id"]}))}#edit-sharing">Change band access</a>'
            else:
                body += '<p class="muted">Revoked. Use Invite user above to issue a new invitation.</p>'
            body += '</section>'
        return page('Users, Bands & Venues',body+'</section><p class="muted">Member accounts and sessions are not included in portable library backups. This pilot does not grant editing or administrator access.</p>',admin=True)

    @router.post('/api/member-admin/invite')
    async def invite(request: Request):
        data = await form(request)
        key = email_key(data.get('email',''))
        band_ids, grants = await validated_grants(data)
        token = secrets.token_urlsafe(32)
        row = {'_id':key,'status':'pending','role':'member','band_ids':band_ids,'grants':grants,
               'invite_hash':token_digest(token),'invite_expires':future(INVITE_SECONDS),'created_at':stamp(),'updated_at':stamp()}
        existing = await accounts.find_one({'_id':key})
        if existing:
            if existing.get('status') != 'revoked':
                raise HTTPException(409,'Account or invitation already exists. Manage it under Users, Bands & Venues.')
            result = await accounts.replace_one({'_id':key,'status':'revoked'},row)
            if not result.matched_count:
                raise HTTPException(409,'Account changed; reload.')
        else:
            # MongoDB _id is unique. The existing API write lock serializes owner writes.
            from pymongo.errors import DuplicateKeyError
            try:
                await accounts.insert_one(row)
            except DuplicateKeyError:
                raise HTTPException(409,'Account already exists.')
        return invite_result(row,token)

    @router.post('/api/member-admin/resend')
    async def resend(request: Request):
        data = await form(request); key = email_key(data.get('email',''))
        token = secrets.token_urlsafe(32)
        result = await accounts.update_one({'_id':key,'status':'pending'},{'$set':{'invite_hash':token_digest(token),'invite_expires':future(INVITE_SECONDS),'updated_at':stamp()}})
        if not result.matched_count:
            raise HTTPException(409,'Only pending invitations can be resent.')
        return invite_result({'_id':key},token)

    @router.post('/api/member-admin/revoke')
    async def revoke(request: Request):
        data = await form(request); key = email_key(data.get('email',''))
        if data.get('confirm') != 'yes':
            raise HTTPException(400,'Confirm revocation.')
        result = await accounts.update_one({'_id':key,'status':{'$in':['active','pending']}},{'$set':{'status':'revoked','updated_at':stamp(),'band_ids':[],'grants':[]},'$unset':{'invite_hash':'','invite_expires':'','password_hash':'','session_hash':'','session_expires':'','login_failures':'','login_locked_until':''}})
        if not result.matched_count:
            raise HTTPException(404,'Account not found.')
        return redirect('/api/member-admin')

    @router.post('/api/member-admin/grants')
    async def change_grants(request: Request):
        data = await form(request); key = email_key(data.get('email',''))
        band_ids, grants = await validated_grants(data)
        result = await accounts.update_one({'_id':key,'status':'active'},{'$set':{'band_ids':band_ids,'grants':grants,'updated_at':stamp()}})
        if not result.matched_count:
            raise HTTPException(404,'Active account not found.')
        return redirect('/api/member-admin')

    @router.get('/members/accept', response_class=HTMLResponse)
    async def accept_page():
        # Fragment is never sent in HTTP request logs or Referer. Remove it from browser history.
        script = "const token=location.hash.slice(1);history.replaceState(null,'',location.pathname);document.getElementById('token').value=token;"
        return page('Accept invitation','<p>Enter the email address the owner invited and choose a password of at least 12 characters.</p>'
                    '<form method="post" action="/members/accept"><input type="hidden" id="token" name="token"><label>Email<input type="email" name="email" required autocomplete="username" maxlength="254"></label>'
                    '<label>New password<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password"></label><button class="primary">Create my account</button></form>'
                    '<p class="muted">A valid one-time invitation proves possession of the private link. There is no public registration.</p>',script=script)

    @router.post('/members/accept')
    async def accept(request: Request):
        data = await form(request); throttle.check()
        digest = token_digest(data.get('token','')); password = data.get('password','')
        key = email_key(data.get('email',''))
        if not digest or not password_valid(password):
            return login_page('Invalid invitation or password. Request a new link if necessary.',400)
        query = {'_id':key,'status':'pending','invite_hash':digest,'invite_expires':{'$gt':stamp()}}
        row = await accounts.find_one(query)
        if not row:
            return login_page('Invalid, expired or already used invitation.',400)
        async with throttle.kdf:
            encoded = await asyncio.to_thread(password_hash,password)
        session = secrets.token_urlsafe(32)
        # Check expiry again after expensive KDF; one atomic update consumes the invite.
        query['invite_expires'] = {'$gt':stamp()}
        result = await accounts.update_one(query,{'$set':{'status':'active','password_hash':encoded,'session_hash':token_digest(session),'session_expires':future(SESSION_SECONDS),'accepted_at':stamp(),'updated_at':stamp(),'login_failures':0},'$unset':{'invite_hash':'','invite_expires':'','login_locked_until':''}})
        if not result.matched_count:
            return login_page('Invalid, expired or already used invitation.',400)
        return new_session(redirect('/members/'),session)

    @router.post('/members/login')
    async def login(request: Request):
        data = await form(request); throttle.check()
        key = email_key(data.get('email','')); password = data.get('password','')
        if not password_valid(password):
            return login_page('Email or password not accepted.',401)
        # Serialized verification on the small single-machine deployment. Durable per-account
        # failures and lockout also survive process restarts. Unknown emails run the same KDF.
        async with throttle.kdf:
            row = await accounts.find_one({'_id':key,'status':'active'})
            locked = bool(row and row.get('login_locked_until','') > stamp())
            stored = row.get('password_hash','') if row and not locked else 'scrypt-v1$'+'00'*16+'$'+'00'*32
            ok = await asyncio.to_thread(password_matches,password,stored)
            if not row or locked or not ok:
                if row and not locked:
                    failures = int(row.get('login_failures',0))+1 if not row.get('login_locked_until') else 1
                    updates = {'login_failures':failures}
                    if failures >= 5:
                        updates['login_locked_until']=future(300)
                    else:
                        updates['login_locked_until']=''
                    await accounts.update_one({'_id':key,'status':'active','password_hash':row.get('password_hash')},{'$set':updates})
                return login_page('Email or password not accepted. Try again later if locked.',401)
            session = secrets.token_urlsafe(32)
            result = await accounts.update_one({'_id':key,'status':'active','password_hash':row['password_hash']},{'$set':{'session_hash':token_digest(session),'session_expires':future(SESSION_SECONDS),'login_failures':0,'login_locked_until':'','last_login':stamp()}})
            if not result.matched_count:
                return login_page('Email or password not accepted.',401)
        return new_session(redirect('/members/'),session)

    @router.post('/members/logout')
    async def logout(request: Request):
        await form(request)
        digest = token_digest(request.cookies.get(COOKIE,''))
        if digest:
            await accounts.update_one({'session_hash':digest},{'$unset':{'session_hash':'','session_expires':''}})
        response = redirect('/members/')
        response.delete_cookie(COOKIE,path='/members/',secure=True,httponly=True,samesite='strict')
        return response

    @router.get('/members/', response_class=HTMLResponse)
    async def home(request: Request):
        account = await member(request)
        if not account:
            return login_page()
        sets = await granted_sets(account)
        bands = await db.stagehand_bands.find({'id':{'$in':account.get('band_ids',[])}},{'_id':0,'name':1}).sort('name',1).to_list(length=MAX_GRANTS)
        body = f'<div class="row"><p class="grow break">{e(account["_id"])} · Member<br><span class="muted">{e(" · ".join(b["name"] for b in bands))}</span></p><form method="post" action="/members/logout"><button>Sign out</button></form></div><section><h2>Shared setlists</h2>'
        if not sets:
            body += '<p>No setlists are currently shared with you. Contact your band owner.</p>'
        now = utcnow()
        for row in sorted(sets,key=lambda r:r['name'].casefold()):
            fresh = ' · <strong>Updated recently</strong>' if recently_changed(row.get('updated_at'), now) else ''
            body += f'<p><a href="/members/setlist/{path_id(row["id"])}">{e(row["name"])}</a> <small>· {len(row.get("song_ids",[]))} songs{fresh}</small></p>'
        body += '</section>'
        # Server-side scope: own bands only; only explicitly shared sets are named.
        bands_ok = await member_bands(account)
        today = (now - timedelta(hours=12)).date().isoformat()
        gigs = await db.stagehand_gigs.find({'band_id':{'$in':list(bands_ok)},'status':'scheduled','date':{'$gte':today}},{'_id':0}).to_list(length=200) if bands_ok else []
        plans = await db.stagehand_rehearsals.find({'band_id':{'$in':list(bands_ok)},'status':'planned','date':{'$gte':today}},{'_id':0,'date':1,'title':1,'location':1,'band_id':1,'status':1}).to_list(length=200) if bands_ok else []
        shows, practice = member_schedule(bands_ok, sets, gigs, plans, today)
        body += '<section><h2>Upcoming shows</h2>'
        if not shows:
            body += '<p class="muted">No upcoming shows.</p>'
        for g in shows:
            times = ' · '.join(x for x in [g['load_in'] and 'Load-in '+g['load_in'], g['doors'] and 'Doors '+g['doors']] if x)
            body += f'<div class="row"><p class="grow break"><strong>{e(g["date"])} · {e(g["title"])}</strong><br><span class="muted">{e(" · ".join(x for x in [g["band"], g["venue"], g["address"]] if x))}{"<br>"+e(times) if times else ""}</span></p></div>'
            if g['sets']:
                body += '<ul>' + ''.join(f'<li>{e(s["label"])}{" · "+e(s["start"]) if s["start"] else ""}: <a href="/members/setlist/{path_id(s["id"])}">{e(s["name"])}</a></li>' for s in g['sets']) + '</ul>'
        body += '</section><section><h2>Upcoming rehearsals</h2>'
        if not practice:
            body += '<p class="muted">No upcoming rehearsals.</p>'
        for r in practice:
            body += f'<p><strong>{e(r["date"])}</strong> · {e(r["title"])}{" · "+e(r["location"]) if r["location"] else ""}</p>'
        return page('Your music',body+'</section><p class="muted">Online, read-only member workspace. Do not share the owner login.</p>')

    @router.get('/members/setlist/{setlist_id}', response_class=HTMLResponse)
    async def setlist(request: Request,setlist_id: str):
        account = await require_member(request)
        row = next((s for s in await granted_sets(account) if s['id']==setlist_id),None)
        if not row:
            raise HTTPException(404,'Setlist not found.')
        ids = row.get('song_ids',[])
        songs = await db.songs.find({'id':{'$in':list(dict.fromkeys(ids))}},{'_id':0,'id':1,'name':1,'artist':1,'key':1,'updated_at':1}).to_list(length=len(ids) or 1)
        by_id = {s['id']:s for s in songs}
        now = utcnow()
        body = '<p class="muted">Updated recently = changed in the last 7 days. Review before rehearsal.</p><ol>'
        for i,sid in enumerate(ids):
            s = by_id.get(sid)
            if s:
                fresh = ' · <strong>Updated recently</strong>' if recently_changed(s.get('updated_at'), now) else ''
                body += f'<li><a href="/members/setlist/{path_id(setlist_id)}/song/{i}">{e(s["name"])}</a> <small>{e(s.get("artist",""))} · {e(s.get("key",""))}{fresh}</small></li>'
            else:
                body += '<li class="muted">Song unavailable</li>'
        return page(row['name'],body+'</ol>')

    @router.get('/members/setlist/{setlist_id}/song/{index}', response_class=HTMLResponse)
    async def song_view(request: Request,setlist_id: str,index: int):
        account = await require_member(request)
        row = next((s for s in await granted_sets(account) if s['id']==setlist_id),None)
        ids = row.get('song_ids',[]) if row else []
        if not 0 <= index < len(ids):
            raise HTTPException(404,'Song not found.')
        s,_ = await scoped_song(request,ids[index],setlist_id)
        base = '/members/setlist/'+path_id(setlist_id)+'/song/'
        fresh = '<p><strong>Updated recently</strong> — this song changed in the last 7 days.</p>' if recently_changed(s.get('updated_at'), utcnow()) else ''
        body = fresh + f'<p class="muted">{e(s.get("artist"))} · {index+1}/{len(ids)} · {e(s.get("key"))} · {e(s.get("tempo"))} BPM · Capo {e(s.get("capo") or "—")} · {e(s.get("tuning"))}</p><div class="row"><a class="button" href="/members/setlist/{path_id(setlist_id)}">Set order</a>'
        if index: body += f'<a class="button" href="{base}{index-1}">Previous</a>'
        if index+1<len(ids): body += f'<a class="button primary" href="{base}{index+1}">Next</a>'
        body += '</div>'
        if safe_score(s.get('score_file')):
            body += f'<p><a href="/members/media/{path_id(s["id"])}/pdf">Download original chord sheet (PDF)</a></p>'
        if safe_audio(s.get('audio_file')):
            body += f'<section><h2>Practice recording</h2><audio controls preload="none" src="/members/media/{path_id(s["id"])}/audio"></audio></section>'
        for field,title,css in [('lyrics','Lyrics','lyrics'),('chord_chart','Chord chart (original key)','sheet'),('tab_text','Original tab / chord text','sheet')]:
            if s.get(field):
                body += f'<section><h2>{title}</h2><div class="{css}">{e(s[field])}</div></section>'
        if not any(s.get(k) for k in ('lyrics','chord_chart','tab_text','score_file','audio_file')):
            body += '<p>No performance material is available for this song.</p>'
        return page(s['name'],body)

    @router.get('/members/media/{song_id}/{kind}')
    async def media(request: Request,song_id: str,kind: str):
        s,_ = await scoped_song(request,song_id)
        if kind=='pdf' and safe_score(s.get('score_file')):
            name=s['score_file'];mime='application/pdf';filename='chord-sheet.pdf'
        elif kind=='audio' and safe_audio(s.get('audio_file')):
            name=s['audio_file'];filename=None
            suffix=os.path.splitext(name)[1].lower();mime={'.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.mp4':'audio/mp4','.ogg':'audio/ogg','.flac':'audio/flac','.aac':'audio/aac'}[suffix]
        else:
            raise HTTPException(404,'Media not found.')
        path=media_root/name
        if path.is_symlink() or not path.is_file():
            raise HTTPException(404,'Media not found.')
        # Original PDFs are attachments, not same-origin executable documents.
        if kind=='audio':
            from media_response import ranged_file
            return ranged_file(request,path,mime,SECURITY_HEADERS)
        return FileResponse(path,media_type=mime,filename=filename,headers=SECURITY_HEADERS)

    return router
