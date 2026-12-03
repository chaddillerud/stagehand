import sys
import unittest
from types import SimpleNamespace
from copy import deepcopy
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pathlib import Path
from pydantic import TypeAdapter, ValidationError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from band_repertoire import BandId, BandProfile, ProfileUpdate, revision_query, build_band_repertoire_router

class Tests(unittest.TestCase):
    def test_default_and_strict(self):
        p=ProfileUpdate(); self.assertEqual(p.status,'active'); self.assertEqual(p.readiness,'auto')
        for invalid in ({'status':'deleted'},{'readiness':'unknown'},{'expected_revision':'bad'},{'notes':'x'*4001},{'lyrics':'not a profile field'}):
            with self.assertRaises(ValidationError): ProfileUpdate(**invalid)
    def test_safe_keys(self):
        v=TypeAdapter(BandId); self.assertEqual(v.validate_python('abc-123'),'abc-123')
        for key in ('a.b','$set','../','', 'x'*101):
            with self.assertRaises(ValidationError): v.validate_python(key)
    def test_revision_queries(self):
        self.assertEqual(revision_query('s','a',''),{'id':'s','band_repertoire.a':{'$exists':False}})
        self.assertEqual(revision_query('s','b','f'*32),{'id':'s','band_repertoire.b.revision':'f'*32})
    def test_stored_profile_validation(self):
        p=BandProfile(revision='a'*32,updated_at='2026-12-02T20:00:00+00:00',notes='  Cue  ')
        self.assertEqual(p.notes,'Cue')
        self.assertEqual(p.model_dump()['revision'],'a'*32)

class FakeBands:
    async def find_one(self, query, projection):
        return {'_id':1} if query['id'] in ('a','b') else None

class FakeSongs:
    def __init__(self): self.doc={'id':'s','lyrics':'Master lyrics','band_repertoire':{}}
    async def find_one(self, query, projection):
        return deepcopy(self.doc) if query['id']=='s' else None
    async def update_one(self, query, update):
        field=next(k for k in query if k!='id')
        parts=field.split('.')
        existing=self.doc['band_repertoire'].get(parts[1])
        expected=query[field]
        if query['id']!='s' or (len(parts)==2 and existing is not None) or (len(parts)==3 and (not existing or existing['revision']!=expected)):
            return SimpleNamespace(matched_count=0)
        self.doc['band_repertoire'][parts[1]]=deepcopy(update['$set']['band_repertoire.'+parts[1]])
        self.doc['updated_at']=update['$set']['updated_at']
        return SimpleNamespace(matched_count=1)

class RouteTests(unittest.TestCase):
    def test_independent_writes_and_stale_revision(self):
        db=SimpleNamespace(stagehand_bands=FakeBands(),songs=FakeSongs())
        app=FastAPI();app.include_router(build_band_repertoire_router(db))
        with TestClient(app) as client:
            a='/api/band-repertoire/a/s';b='/api/band-repertoire/b/s'
            self.assertEqual(client.put('/api/band-repertoire/missing/s',json={}).status_code,404)
            self.assertEqual(client.put('/api/band-repertoire/a/missing',json={}).status_code,404)
            self.assertEqual(client.put('/api/band-repertoire/a.b/s',json={}).status_code,422)
            self.assertEqual(client.put(a,json={'readiness':'invalid'}).status_code,422)
            x=client.put(a,json={'status':'learning','preferred_key':'A'});self.assertEqual(x.status_code,200);x=x.json()['profile']
            y=client.put(b,json={'readiness':'gig-ready'});self.assertEqual(y.status_code,200);y=y.json()['profile']
            self.assertEqual(client.put(a,json={}).status_code,409)
            z=client.put(a,json={'expected_revision':x['revision'],'status':'inactive'});self.assertEqual(z.status_code,200);z=z.json()['profile']
            self.assertEqual(client.put(a,json={'expected_revision':x['revision']}).status_code,409)
            self.assertEqual(db.songs.doc['band_repertoire'],{'a':z,'b':y})
            self.assertEqual(db.songs.doc['lyrics'],'Master lyrics')

if __name__=='__main__':unittest.main()
