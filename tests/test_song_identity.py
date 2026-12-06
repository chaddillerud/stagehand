"""One song per title and artist (backend/song_identity.py); runs without a database."""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'backend'))
import song_identity as si  # noqa: E402


def test_same_song():
    key = si.song_key("Don't Listen To Me", 'The Drunk Uncles')
    assert si.same_song(key, si.song_key('dont listen to me ', 'the drunk  uncles'))
    assert si.same_song(key, si.song_key('Don’t Listen To Me!', 'THE DRUNK UNCLES'))
    assert si.same_song(key, si.song_key("Don't Listen To Me", ''))          # no artist: cannot be told apart
    assert not si.same_song(key, si.song_key("Don't Listen To Me", 'Someone Else'))  # a cover is a different song
    assert not si.same_song(key, si.song_key("Don't Listen To Me (acoustic)", 'The Drunk Uncles'))
    assert not si.same_song(si.song_key('', ''), si.song_key('', ''))


def test_find_same_and_groups():
    songs = [{'id': '1', 'name': 'Banditos', 'artist': 'The Refreshments'}, {'id': '2', 'name': 'Hang Me ', 'artist': ''},
             {'id': '3', 'name': 'banditos', 'artist': 'the refreshments'}, {'id': '4', 'name': 'Hang Me', 'artist': 'Folk Singer'}]
    assert si.find_same('BANDITOS', 'The Refreshments', songs)['id'] == '1'
    assert si.find_same('Banditos', 'The Refreshments', songs, exclude_id='1')['id'] == '3'
    assert si.find_same('Banditos', 'Other', songs) is None
    groups = si.duplicate_groups(songs)
    assert [[s['id'] for s in g] for g in groups] == [['1', '3']]  # blank artist is never merged on a guess


def test_merge_fields_and_ids():
    keep = {'id': 'k', 'name': 'S', 'lyrics': '', 'key': 'G', 'bands': ['A'], 'tags': [], 'audio_file': 'gone.mp3',
            'band_repertoire': {'b1': {'status': 'active'}}}
    other = {'id': 'o', 'name': 'S', 'lyrics': 'Words', 'key': 'D', 'bands': ['B', 'A'], 'tags': ['t'], 'audio_file': 'here.mp3',
             'source_url': 'https://www.youtube.com/watch?v=NOtrf8Hb8Ag', 'band_repertoire': {'b1': {'status': 'inactive'}, 'b2': {'status': 'learning'}}}
    changes = si.merged_fields(keep, [other], lambda s: s.get('audio_file') == 'here.mp3')
    assert changes['lyrics'] == 'Words' and 'key' not in changes and changes['audio_file'] == 'here.mp3'
    assert changes['bands'] == ['A', 'B'] and changes['tags'] == ['t'] and changes['source_url'].endswith('NOtrf8Hb8Ag')
    assert changes['band_repertoire'] == {'b1': {'status': 'active'}, 'b2': {'status': 'learning'}}
    assert si.replace_ids(['o', 'x', 'k', 'o'], {'o': 'k'}) == ['k', 'x']
    ranked = sorted([other, keep], key=lambda s: si.keeper_rank(s, s is other, 0), reverse=True)
    assert ranked[0] is other  # the copy with a working recording is kept


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
    print('PASS: one song per title and artist; merge rules')
