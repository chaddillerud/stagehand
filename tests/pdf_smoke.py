"""PDF preview test against the isolated validation application."""
import json
import urllib.request
import urllib.error
from runtime_smoke import BASE, AUTH, OPENER, verify_target, wait_ready

# Synthetic original music text, not a third-party song.
def fixture():
    lines=['Fixture Song Chords by Test Artist','Tuning: E A D G B E','Capo: 2nd fret','Verse 1','G       C','One two three four','D       G','Five six seven eight']
    stream='BT /F1 12 Tf 50 760 Td '+ ' '.join(('' if i==0 else '0 -18 Td ')+f'({l}) Tj' for i,l in enumerate(lines))+' ET'
    objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',b'<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',f'<< /Length {len(stream)} >>\nstream\n{stream}\nendstream'.encode()]
    pdf=bytearray(b'%PDF-1.4\n'); offsets=[0]
    for i,obj in enumerate(objects,1):
        offsets.append(len(pdf));pdf.extend(f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n')
    xref=len(pdf);pdf.extend(f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode())
    for off in offsets[1:]:pdf.extend(f'{off:010d} 00000 n \n'.encode())
    pdf.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode());return bytes(pdf)

def post(data, expected, auth=True):
    h={'Content-Type':'application/pdf'}
    if auth:h['Authorization']=AUTH
    req=urllib.request.Request(BASE+'/api/music-import/pdf-preview',data=data,headers=h,method='POST')
    try:
        with OPENER.open(req,timeout=240) as r:code,body=r.status,r.read()
    except urllib.error.HTTPError as r:code,body=r.code,r.read()
    assert code==expected,(code,body[:300]);return json.loads(body) if expected==200 else None

if __name__=='__main__':
    verify_target();wait_ready();post(fixture(),401,False);post(b'invalid',422)
    out=post(fixture(),200);assert out['metadata']['title']=='Fixture Song' and out['metadata']['artist']=='Test Artist';assert out['methods']==['text'];assert 'G       C' in out['text'];assert out['pages']==1
    print('PASS: PDF auth, invalid input rejection, native text layout and metadata preview')
