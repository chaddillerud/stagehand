import sys, tempfile, unittest, zipfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from backup_archive import *

class BackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.root=Path(self.tmp.name); self.audio=self.root/'audio'; self.audio.mkdir(); self.target=self.root/'target'; self.target.mkdir(); self.path=self.root/'backup.zip'
        self.lib={k:[] for k in COLLECTIONS};self.lib['songs']=[{'id':'a','name':'test','audio_file':'test.mp3','tab_text':'e|--0--|'}, {'id':'b','name':'missing','audio_file':'missing.mp3'}];self.lib['setlists']=[{'id':'s','name':'set','song_ids':['a','b','a']}];(self.audio/'test.mp3').write_bytes(b'synthetic recording');(self.audio/'orphan.wav').write_bytes(b'orphan');self.manifest=create_archive(self.path,self.lib,self.audio,{'version':'1.8.0'})
    def tearDown(self): self.tmp.cleanup()
    def test_archive_roundtrip(self):
        m,lib=verify_archive(self.path);self.assertEqual(lib,self.lib);self.assertEqual(m['missing_audio'][0]['song_id'],'b');self.assertEqual(set(m['audio']),{'test.mp3'});self.assertEqual(m['unused_files'],1);self.assertEqual(m['counts']['setlists'],1)
    def test_restore_audio_no_overwrite(self):
        pending,same,conflicts=plan_audio(self.target,self.manifest);self.assertEqual(len(pending),1);restore_audio(self.path,self.target,pending,self.manifest);self.assertEqual((self.target/'test.mp3').read_bytes(),b'synthetic recording');self.assertEqual(plan_audio(self.target,self.manifest),([],1,[]));(self.target/'test.mp3').write_bytes(b'other');self.assertEqual(plan_audio(self.target,self.manifest)[2],['test.mp3']);self.assertRaises(FileExistsError,restore_audio,self.path,self.target,['test.mp3'],self.manifest);self.assertEqual((self.target/'test.mp3').read_bytes(),b'other')
    def test_record_plan_and_conflict(self):
        empty={k:[] for k in COLLECTIONS};p,u,c=plan_records(self.lib,empty,'all');self.assertEqual(len(p['songs']),2);self.assertFalse(c);p,u,c=plan_records(self.lib,self.lib,'all');self.assertEqual(u['songs'],2);self.assertFalse(c);empty['songs']=[{'id':'a','name':'edited'}];p,u,c=plan_records(self.lib,empty,'library');self.assertEqual(c[0]['id'],'a');self.assertEqual(plan_records(self.lib,{},'audio'),({},{},[]))
    def rewrite(self,modify):
        bad=self.root/'bad.zip'
        with zipfile.ZipFile(self.path) as z: entries={n:z.read(n) for n in z.namelist()}
        modify(entries)
        with zipfile.ZipFile(bad,'w') as z:
            for n,b in entries.items(): z.writestr(n,b)
        return bad
    def test_checksum_and_paths(self):
        self.assertRaises(ArchiveError,verify_archive,self.rewrite(lambda e:e.update({'audio/test.mp3':b'changed'})))
        self.assertRaises(ArchiveError,verify_archive,self.rewrite(lambda e:e.update({'../escape':b'x'})))
    def test_duplicate_and_invalid_fields(self):
        invalid={k:list(v) for k,v in self.lib.items()};invalid['songs'].append(invalid['songs'][0]);self.assertRaises(ArchiveError,validate_library,invalid);self.assertFalse(safe_audio('../secret.mp3'));self.assertFalse(safe_audio('x.exe'));self.assertFalse(safe_audio('x\\secret.mp3'))
    def test_record_ids_are_file_name_safe(self):
        bad={k:list(v) for k,v in self.lib.items()};bad['songs']=[{'id':'../../etc/x','name':'evil'}];self.assertRaises(ArchiveError,validate_library,bad)
    def test_zip_size_and_inventory(self):
        self.assertRaises(ArchiveError,verify_archive,self.rewrite(lambda e:e.pop('audio/test.mp3')))
        self.assertRaises(ArchiveError,verify_archive,self.rewrite(lambda e:e.update({'library.json':b'{}'})))

if __name__=='__main__': unittest.main()
