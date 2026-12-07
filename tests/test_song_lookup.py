import asyncio
import json
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))
import song_lookup  # noqa: E402


def entry(id_, title, artist, duration=200):
    return {'id': id_, 'title': title, 'artist': {'name': artist}, 'duration': duration}


class PickTest(unittest.TestCase):
    def test_same_title_and_artist_studio_first(self):
        results = [entry(1, 'Valerie (Live At BBC Radio 1)', 'Amy Winehouse'), entry(2, 'Valerie', 'Amy Winehouse'),
                   entry(3, 'Valerie', 'Someone Else'), entry(4, 'Valerie Remix', 'Amy Winehouse')]
        self.assertEqual([r['id'] for r in song_lookup.pick(results, 'Valerie', 'Amy Winehouse')], [2, 1])

    def test_the_and_decorations_are_ignored(self):
        results = [entry(5, 'Wagon Wheel - Remastered 2011', 'Old Crow Medicine Show')]
        self.assertEqual(len(song_lookup.pick(results, 'Wagon Wheel', 'The Old Crow Medicine Show')), 1)
        self.assertEqual(song_lookup.pick(results, 'Wagon', 'Old Crow Medicine Show'), [])
        self.assertEqual(song_lookup.pick(results, 'Wagon Wheel', ''), [])

    def test_value_ranges(self):
        self.assertEqual(song_lookup.duration_text(232), '3:52')
        self.assertEqual(song_lookup.duration_text(5), '')
        self.assertEqual(song_lookup.tempo_text(111.4), '111')
        self.assertEqual(song_lookup.tempo_text(0), '')
        self.assertEqual(song_lookup.tempo_text('x'), '')


class LookupTest(unittest.TestCase):
    def test_falls_back_to_plain_search_and_skips_missing_bpm(self):
        pages = {
            '/search?q=artist%3A%22Amy+Winehouse%22+track%3A%22Valerie%22&limit=15': {'data': []},
            '/search?q=Amy+Winehouse+Valerie&limit=15': {'data': [entry(2, 'Valerie', 'Amy Winehouse', 233), entry(1, 'Valerie (Live)', 'Amy Winehouse')]},
            '/track/2': {'bpm': 0}, '/track/1': {'bpm': 96.4},
        }

        async def fake_get(url, max_bytes, sink=None, site=''):
            return json.dumps(pages[url.removeprefix(song_lookup.API)]).encode()

        with mock.patch.object(song_lookup.link_import, '_get', fake_get):
            found = asyncio.run(song_lookup.lookup('Valerie', 'Amy Winehouse'))
        self.assertEqual(found, {'duration': '3:53', 'tempo': '96', 'title': 'Valerie', 'source': 'Deezer'})

    def test_no_artist_means_no_request(self):
        async def fail(*args, **kwargs):
            raise AssertionError('no request expected')
        with mock.patch.object(song_lookup.link_import, '_get', fail):
            self.assertEqual(asyncio.run(song_lookup.lookup('Valerie', ''))['tempo'], '')


if __name__ == '__main__':
    unittest.main()
