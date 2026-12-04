"""Run only against the disposable Compose validation environment (no OpenAI key there).

Uploads a synthesized G-C-D-G recording to /api/songs/from-audio and checks that the
song is created with draft chords, key and tempo even when lyric transcription fails.
Pure standard library: the runtime CI job has no numpy.
"""
import io
import json
import math
import re
import struct
import urllib.error
import urllib.request
import uuid
import wave

from runtime_smoke import AUTH, BASE, OPENER, request, verify_target, wait_ready

SR = 11025
NOTE = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def synth(chords, seconds=2.5):
    samples = []
    for name in chords:
        root = NOTE[name]
        midis = [60 + root, 64 + root, 67 + root, 36 + root]
        freqs = [440 * 2 ** ((m - 69) / 12) for m in midis]
        for i in range(int(SR * seconds)):
            t = i / SR
            env = max(0.4, math.exp(-t % seconds * 0.8))
            v = sum(math.sin(2 * math.pi * f * h * t) / h for f in freqs for h in (1, 2, 3) if f * h < SR / 2)
            samples.append(v * env)
    peak = max(abs(s) for s in samples) or 1
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b''.join(struct.pack('<h', int(s / peak * 26000)) for s in samples))
    return buf.getvalue()


def upload(path, filename, blob, expected):
    boundary = 'stagehand-test-' + uuid.uuid4().hex
    if filename is None:  # no file part: the endpoint uses the song's attached recording
        body = f'--{boundary}--\r\n'.encode()
    else:
        body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: audio/wav\r\n\r\n'.encode()
                + blob + f'\r\n--{boundary}--\r\n'.encode())
    req = urllib.request.Request(BASE + path, data=body, method='POST',
                                 headers={'Authorization': AUTH, 'Content-Type': 'multipart/form-data; boundary=' + boundary})
    try:
        with OPENER.open(req, timeout=180) as r:
            status, data = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, data = e.code, e.read()
    assert status == expected, (path, status, data[:300])
    return json.loads(data) if data else None


def main():
    verify_target()
    wait_ready()
    marker = 'chord-validation-' + uuid.uuid4().hex[:12]
    song = existing = None
    try:
        upload('/api/songs/from-audio', marker + '.txt', b'not audio', 400)
        song = upload('/api/songs/from-audio', marker + '.wav', synth(['G', 'C', 'D', 'G']), 200)
        chart = song.get('chord_chart', '')
        found = [c.strip('[]') for c in chart.split()]
        assert found == ['G', 'C', 'D', 'G'], chart
        assert song['key'] in ('G', 'Em') and song['chart_key'] == song['key'], song['key']
        assert 'auto-detected' in song['notes'] and 'Verify by ear' in song['notes']
        assert song['tempo'] == '' or song['tempo'].isdigit()
        saved = request('GET', '/api/songs/' + song['id'])
        assert saved['chord_chart'] == chart and saved['audio_file']
        print('PASS: audio upload creates a song with draft chords, key and a verify-by-ear note without transcription')

        # Chords for a song that already has lyrics: merged into one chart, proposal first, then applied.
        lyrics = '[Verse 1]\nHello old friend of mine\n\nChorus:\nSing it back to me'
        existing = request('POST', '/api/songs', {'name': marker + ' existing', 'lyrics': lyrics}, expected=201)
        path = '/api/songs/' + existing['id'] + '/chords-from-audio'
        upload(path, marker + '.txt', b'not audio', 400)
        upload(path, None, None, 400)  # no file and no attached recording
        blob = synth(['G', 'C', 'D', 'G'])
        proposal = upload(path, marker + '.wav', blob, 200)
        assert proposal['applied'] is False and proposal['lyrics_source'] == 'song', proposal
        assert proposal['placement'] == 'approximate', proposal  # CI has no transcription key
        text = proposal['chord_chart']
        plain = re.sub(r'\[[^\]]+\]', '', text)
        assert 'Hello old friend of mine' in plain and 'Sing it back to me' in plain, text
        assert '{c: Verse 1}' in text and '{c: Chorus}' in text and '[G]' in text, text
        assert not request('GET', '/api/songs/' + existing['id']).get('chord_chart'), 'a proposal must not save'
        applied = upload(path + '?apply=true', marker + '.wav', blob, 200)
        saved = request('GET', '/api/songs/' + existing['id'])
        assert applied['applied'] and saved['chord_chart'] == applied['chord_chart'] and saved['lyrics'] == lyrics
        assert saved['performance_display'] == 'chart' and saved['chart_key'] == applied['chart_key']
        assert 'auto-detected' in saved['notes']
        upload(path + '?apply=true', marker + '.wav', blob, 409)  # never overwrites a chart silently
        upload(path + '?apply=true&replace=true', marker + '.wav', blob, 200)
        # The new song's attached recording can be reused without uploading again.
        reused = upload('/api/songs/' + song['id'] + '/chords-from-audio', None, None, 200)
        assert reused['placement'] == 'chords-only' and reused['chord_chart'] == chart, reused
        print("PASS: chords from a recording merge with an existing song's lyrics; proposal, apply and replace guard")
    finally:
        for s in (song, existing):
            if s:
                request('DELETE', '/api/songs/' + s['id'])


if __name__ == '__main__':
    main()
