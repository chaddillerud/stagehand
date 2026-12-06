"""Unit tests for backend/link_import.py (synthetic pages, no network)."""
import html
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'backend'))
import link_import as li  # noqa: E402


def page(tralbum, album='Synthetic Album'):
    blob = html.escape(json.dumps(tralbum), quote=True)
    return (f'<html><head><meta property="og:description" content=" from the album {album} ">'
            f'</head><body><script data-tralbum="{blob}"></script></body></html>')


TRACK = {
    'item_type': 'track',
    'artist': 'Synthetic Band',
    'current': {'title': 'Test Song', 'credits': 'Words and music by Nobody\r\nRecorded somewhere', 'lyrics': None},
    'trackinfo': [{'title': 'Test Song', 'artist': None, 'duration': 195.587, 'lyrics': 'Line one\r\nLine two',
                   'file': {'mp3-128': 'https://t4.bcbits.com/stream/abc/mp3-128/1?p=0&token=x'}}],
}
URL = 'https://synthetic.bandcamp.com/track/test-song'


def rejects(url, fragment):
    try:
        li.normalize_link(url)
    except li.LinkError as e:
        assert fragment in str(e), (url, str(e))
        return
    raise AssertionError(f'accepted {url}')


def test_normalize():
    assert li.normalize_link(' https://Synthetic.bandcamp.com/track/test-song/ ') == URL
    assert li.normalize_link('http://synthetic.bandcamp.com/track/test-song') == URL
    assert li.normalize_link('synthetic.bandcamp.com/track/test-song?from=x#y') == URL
    rejects('https://synthetic.bandcamp.com/album/test', 'album link')
    for bad in ('https://evil.com/track/x', 'https://bandcamp.com.evil.com/track/x', 'https://a.b.bandcamp.com/track/x',
                'https://user@synthetic.bandcamp.com/track/x', 'https://synthetic.bandcamp.com:8443/track/x',
                'https://synthetic.bandcamp.com/track/../../admin', 'https://synthetic.bandcamp.com/', 'ftp://x.bandcamp.com/track/x',
                'https://127.0.0.1/track/x', ''):
        rejects(bad, 'Bandcamp track link')


def test_parse():
    d = li.parse_bandcamp(page(TRACK), URL)
    assert d['title'] == 'Test Song' and d['artist'] == 'Synthetic Band' and d['album'] == 'Synthetic Album'
    assert d['duration'] == '3:16' and d['lyrics'] == 'Line one\nLine two'
    assert d['credits'] == 'Words and music by Nobody\nRecorded somewhere'
    assert d['audio_url'].startswith('https://t4.bcbits.com/') and d['source_url'] == URL
    notes = li.describe(d)
    assert notes.startswith('Added from ' + URL) and 'Album: Synthetic Album' in notes


def test_parse_untrusted_audio_and_missing():
    evil = json.loads(json.dumps(TRACK))
    evil['trackinfo'][0]['file'] = {'mp3-128': 'http://169.254.169.254/latest'}
    evil['trackinfo'][0]['lyrics'] = None
    d = li.parse_bandcamp(page(evil), URL)
    assert d['audio_url'] == '' and d['lyrics'] == ''
    for bad in ('<html>no data</html>', page({**TRACK, 'item_type': 'album'}), page({**TRACK, 'trackinfo': []})):
        try:
            li.parse_bandcamp(bad, URL)
        except li.LinkError:
            continue
        raise AssertionError('parsed a page that is not a track')


def test_audio_hosts():
    assert li.is_allowed_audio_url('https://t4.bcbits.com/stream/x')
    for bad in ('http://t4.bcbits.com/x', 'https://bcbits.com.evil.com/x', 'https://evil.com/x', 'https://u@t4.bcbits.com/x', 'not a url'):
        assert not li.is_allowed_audio_url(bad), bad


def test_youtube_links():
    want = 'https://www.youtube.com/watch?v=NOtrf8Hb8Ag'
    for url in ('https://www.youtube.com/watch?v=NOtrf8Hb8Ag', 'youtube.com/watch?feature=share&v=NOtrf8Hb8Ag&t=30',
                'https://youtu.be/NOtrf8Hb8Ag?si=x', 'https://m.youtube.com/watch?v=NOtrf8Hb8Ag',
                'https://music.youtube.com/watch?v=NOtrf8Hb8Ag&list=x', 'https://www.youtube.com/shorts/NOtrf8Hb8Ag'):
        assert li.classify(url) == ('youtube', want), url
    assert li.classify(URL) == ('bandcamp', URL)
    for bad in ('https://www.youtube.com/playlist?list=x', 'https://www.youtube.com/@band', 'https://youtu.be/short',
                'https://www.youtube.com/watch?v=NOtrf8Hb8Ag/../x', 'https://youtube.com.evil.test/watch?v=NOtrf8Hb8Ag'):
        try:
            li.classify(bad)
        except li.LinkError:
            continue
        raise AssertionError(f'accepted {bad}')


def test_youtube_titles():
    src = 'https://www.youtube.com/watch?v=NOtrf8Hb8Ag'
    d = li.parse_youtube({'title': 'Goo Goo Dolls - Never Take the Place of Your Man [Official Audio]', 'author_name': 'Goo Goo Dolls'}, src, 228)
    assert (d['title'], d['artist'], d['duration'], d['audio_url'], d['site']) == ('Never Take the Place of Your Man', 'Goo Goo Dolls', '3:48', '', 'YouTube')
    d = li.parse_youtube({'title': 'Slow Ride (Official Music Video) HD', 'author_name': 'FoghatVEVO'}, src)
    assert (d['title'], d['artist'], d['duration']) == ('Slow Ride HD', 'Foghat', '')
    d = li.parse_youtube({'title': 'Not The Liquor', 'author_name': 'J Eastman and the Drunk Uncles - Topic'}, src)
    assert (d['title'], d['artist']) == ('Not The Liquor', 'J Eastman and the Drunk Uncles')
    d = li.parse_youtube({'title': 'Wagon Wheel (Live at the Fillmore)', 'author_name': 'Some Channel'}, src)
    assert d['title'] == 'Wagon Wheel'


def test_players():
    assert li.parse_bandcamp(page({**TRACK, 'trackinfo': [{**TRACK['trackinfo'][0], 'id': 3383768254}]}), URL)['track_id'] == '3383768254'
    cases = {
        'https://youtu.be/NOtrf8Hb8Ag': 'https://www.youtube-nocookie.com/embed/NOtrf8Hb8Ag',
        'https://music.apple.com/us/album/never-take-the-place/123456?i=789&ls=1': 'https://embed.music.apple.com/us/album/never-take-the-place/123456?i=789',
        'https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=x': 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC',
        'https://soundcloud.com/some-band/some-song': 'https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fsome-band%2Fsome-song&visual=false&color=%23fbbf24',
        'https://example.com/song': '', 'http://youtu.be/NOtrf8Hb8Ag': 'https://www.youtube-nocookie.com/embed/NOtrf8Hb8Ag', 'https://open.spotify.com/artist/x': '',
        'https://music.apple.com/us/artist/x/1': '', 'https://soundcloud.com/band': '',
    }
    for url, want in cases.items():
        assert li.embed_for(url) == want, (url, li.embed_for(url))
    assert li.embed_for(URL) == ''
    assert li.embed_for(URL, '3383768254').startswith('https://bandcamp.com/EmbeddedPlayer/track=3383768254/')
    assert li.embed_for(URL, '12/../x') == ''
    assert li.listen_site('https://open.spotify.com/track/x') == 'Spotify' and li.listen_site('https://example.com') == ''
    assert li.embed_height(li.embed_for(URL, '1')) == 120 and li.embed_height('https://www.youtube-nocookie.com/embed/x') == 0


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_'):
            fn()
    print('PASS: link import parsing and host validation')
