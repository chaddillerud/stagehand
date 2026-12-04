"""Run only against the disposable Compose validation environment (no OpenAI key there).

Uploads a synthesized G-C-D-G recording to /api/songs/from-audio and checks that the
song is created with draft chords, key and tempo even when lyric transcription fails.
Pure standard library: the runtime CI job has no numpy.
"""
import io
import json
import math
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
    song = None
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
    finally:
        if song:
            request('DELETE', '/api/songs/' + song['id'])


if __name__ == '__main__':
    main()
