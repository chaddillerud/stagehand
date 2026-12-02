"""Local-only PDF preview. No provider requests, no persistent files, no DB writes."""
import csv
import io
import os
import re
import statistics
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path

MAX_BYTES = 15 * 1024 * 1024
MAX_PAGES = 6
TITLE = re.compile(r'^(.+?)\s+(?:chords|tab|tabs|bass tab|ukulele chords)\s+by\s+(.+)$', re.I)
SECTION = re.compile(r'^\s*(?:\[?(?:intro|into|verse|chorus|bridge|solo|outro|instrumental|interlude|pre[- ]?chorus)\b|capo\s+on\b)', re.I)
CHORD = re.compile(r'^[A-Ga-g][#b]?(?:maj|min|m|sus|add|dim|aug)?\d{0,2}(?:/[A-Ga-g][#b]?)?$')

class PdfError(ValueError):
    pass

def command(args, timeout=25):
    try:
        r = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
                           check=False, env={**os.environ, 'LC_ALL':'C', 'OMP_THREAD_LIMIT':'1'})
    except (subprocess.TimeoutExpired, FileNotFoundError) as exc:
        raise PdfError('PDF renderer/OCR unavailable or timed out.') from exc
    if r.returncode:
        raise PdfError('PDF could not be processed. Check the export and file permissions.')
    return r.stdout.decode('utf-8', errors='replace')

def row_text(row):
    return ' '.join(w['text'] for w in sorted(row, key=lambda w:w['left']))

def ocr_rows(tsv):
    groups = defaultdict(list)
    width = height = 0
    for r in csv.DictReader(io.StringIO(tsv), delimiter='\t', quoting=csv.QUOTE_NONE):
        if r['level']=='1': width,height=int(r['width']),int(r['height'])
        if r['level']!='5' or not r['text'].strip(): continue
        word = {k:int(r[k]) for k in ('left','top','width','height')}
        word.update(text=r['text'],conf=float(r['conf']))
        groups[tuple(r[k] for k in ('block_num','par_num','line_num'))].append(word)
    rows = sorted(groups.values(),key=lambda g:min(w['top'] for w in g))
    # Remove provider page-number footer, not musical rows.
    return [g for g in rows if not (min(w['top'] for w in g)>height*.93 and re.fullmatch(r'Page\s+\d+\s*/\s*\d+',row_text(g),re.I))],width

def header_and_body(rows,width,first):
    meta={}
    if not first: return rows,meta,[]
    warnings=[]
    if rows:
        # Logo sometimes OCRs as a stray character at the far right.
        head=row_text([w for w in rows[0] if w['left']<width*.86])
        m=TITLE.fullmatch(head)
        if m: meta.update(title=m[1].strip(),artist=m[2].strip())
    # Read structured header fields only before musical body.
    for row in rows[:12]:
        s=row_text(row)
        m=re.match(r'^(Tuning|Capo|Key)\s*:\s*(.+)$',s,re.I)
        if m: meta[m[1].lower()]=m[2].strip()
    for i,g in enumerate(rows):
        if SECTION.match(row_text(g)):
            if i>0: return rows[i:],meta,warnings
            break
    # Do not silently drop unknown layouts: keep text, flag review.
    warnings.append('No recognizable first music section; remove header/diagram text in review if needed.')
    return rows,meta,warnings

def layout(rows):
    if not rows: return '',[]
    # Monospaced music: word ink width is slightly less than glyph advance.
    candidates=[(w['width']+2)/len(w['text']) for g in rows for w in g if len(w['text'])>=4 and re.search('[A-Za-z]',w['text'])]
    if len(candidates)<4: return '\n'.join(row_text(g) for g in rows),['Insufficient words to estimate spacing; review chord alignment.']
    pitch=statistics.median(candidates)
    if pitch<2: raise PdfError('Invalid OCR layout.')
    # Refine ink-width estimate using adjacent words with one ordinary space.
    advances=[]
    for g in rows:
        ws=sorted(g,key=lambda w:w['left'])
        for a,b in zip(ws,ws[1:]):
            gap=b['left']-a['left']-a['width']
            if len(a['text'])>=3 and pitch*.5<=gap<=pitch*1.65 and re.search('[A-Za-z]',a['text']):
                advances.append((b['left']-a['left'])/(len(a['text'])+1))
    if len(advances)>=4: pitch=statistics.median(advances)
    starts=sorted(min(w['left'] for w in g) for g in rows)
    origin=statistics.median(starts[:max(1,len(starts)//4)])
    # Derive line pitch from ordinary adjacent lyric/chord lines.
    tops=[statistics.median(w['top'] for w in g) for g in rows]
    deltas=[b-a for a,b in zip(tops,tops[1:]) if b-a>pitch*.7]
    step=statistics.median(deltas) if deltas else pitch*2
    output=[]; low=0; corrections=0
    for i,g in enumerate(rows):
        if i and tops[i]-tops[i-1]>step*1.65: output.append('')
        ws=sorted(g,key=lambda w:w['left']); tokens=[w['text'] for w in ws]
        # OCR confuses isolated C with c or Cc. Normalize only chord-only rows;
        # merged adjacent single-letter chords are split if geometry supports it.
        chord_only=all(CHORD.fullmatch(t) or re.fullmatch(r'[A-Ga-g]{2,4}',t) for t in tokens)
        line=''
        for w in ws:
            t=w['text']; low+=w['conf']<80
            col=max(0,round((w['left']-origin)/pitch))
            if chord_only:
                if re.fullmatch(r'[A-Ga-g]{2,4}',t):
                    if w['width']/pitch<1.55 and len(set(t.upper()))==1: t=t[0].upper()
                    elif w['width']/pitch>=len(t)*1.25: t=' '.join(t.upper())
                elif CHORD.fullmatch(t): t=t[0].upper()+t[1:]
                corrections+=t!=w['text']
            # Overlaps are unresolved OCR uncertainty; never erase text.
            if line and col<=len(line): col=len(line)+1
            line=line.ljust(col)+t
        output.append(line.rstrip())
    notes=[]
    if low: notes.append(f'{low} low-confidence OCR tokens; verify against PDF.')
    if corrections: notes.append(f'{corrections} chord-only OCR tokens normalized; verify chord names and positions.')
    return '\n'.join(output),notes

def native_body(text):
    lines=text.splitlines(); meta={}; warns=[]
    for line in lines[:15]:
        m=TITLE.fullmatch(line.strip())
        if m: meta.update(title=m[1],artist=m[2]); break
    for line in lines[:15]:
        m=re.match(r'^\s*(Tuning|Capo|Key)\s*:\s*(.+)$',line,re.I)
        if m: meta[m[1].lower()]=m[2].strip()
    start=next((i for i,line in enumerate(lines) if SECTION.match(line)),None)
    if start is not None: lines=lines[start:]
    else: warns.append('No recognizable first music section; review header text.')
    lines=[l for l in lines if not re.fullmatch(r'\s*Page\s+\d+\s*/\s*\d+\s*',l,re.I)]
    nonempty=[len(l)-len(l.lstrip()) for l in lines if l.strip()]
    indent=min(nonempty,default=0)
    return '\n'.join(l[indent:].rstrip() for l in lines).strip('\n'),meta,warns

def preview_pdf(data):
    if not data.startswith(b'%PDF-') or len(data)>MAX_BYTES: raise PdfError('Choose a valid PDF no larger than 15 MB.')
    with tempfile.TemporaryDirectory(prefix='stagehand-pdf-') as tmp:
        path=Path(tmp)/'input.pdf'; path.write_bytes(data)
        info=command(['pdfinfo',str(path)],10)
        m=re.search(r'^Pages:\s+(\d+)',info,re.M)
        if not m or not 1<=int(m[1])<=MAX_PAGES: raise PdfError('PDF must have 1–6 pages.')
        if re.search(r'^Encrypted:\s+yes',info,re.M): raise PdfError('Encrypted PDFs are not supported.')
        pages=int(m[1]); parts=[]; meta={}; warnings=[]; methods=[]
        for i in range(1,pages+1):
            text=command(['pdftotext','-f',str(i),'-l',str(i),'-layout','-nopgbrk',str(path),'-'],10)
            if len(re.sub(r'\s','',text))>=40:
                if i==1: body,meta,notes=native_body(text)
                else: body,notes=text.rstrip('\n'),[]
                # On continuation pages keep leading chord indentation, strip only common margin.
                if i>1:
                    lines=body.splitlines(); lines=[l for l in lines if not re.fullmatch(r'\s*Page\s+\d+\s*/\s*\d+\s*',l,re.I)]
                    margin=min((len(l)-len(l.lstrip()) for l in lines if l.strip()),default=0)
                    body='\n'.join(l[margin:].rstrip() for l in lines).strip('\n')
                methods.append('text')
            else:
                prefix=str(Path(tmp)/'page')
                command(['pdftoppm','-f',str(i),'-l',str(i),'-singlefile','-scale-to','2526','-gray','-png',str(path),prefix],10)
                tsv=command(['tesseract',prefix+'.png','stdout','--psm','6','-l','eng','tsv'],20)
                rows,width=ocr_rows(tsv); rows,page_meta,notes=header_and_body(rows,width,i==1)
                if i==1: meta=page_meta
                body,layout_notes=layout(rows); notes+=layout_notes
                methods.append('ocr')
            if not body.strip(): raise PdfError(f'No readable musical content on page {i}.')
            parts.append(body); warnings.extend(f'Page {i}: {n}' for n in notes)
        result='\n'.join(parts)
        if len(result)>100000: raise PdfError('Extracted text exceeds 100,000 characters.')
        if 'ocr' in methods: warnings.insert(0,'Image OCR draft: verify all words, fret numbers and chord positions against original PDF.')
        return {'text':result,'metadata':meta,'pages':pages,'methods':methods,'warnings':warnings}
