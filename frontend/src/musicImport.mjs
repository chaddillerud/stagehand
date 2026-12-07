import {normalizeTab} from './tabs.mjs';

// Match stable tab IDs, not song-title slugs. Never request the provider URL.
export function ugSource(value){
  try {const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.port||!['tabs.ultimate-guitar.com','www.ultimate-guitar.com','ultimate-guitar.com'].includes(u.hostname))return '';
    const m=u.pathname.match(/^\/tab\/[^/]+\/[^/]+-(\d+)\/?$/);return m?`https://${u.hostname}${u.pathname.replace(/\/$/,'')}`:'';
  }catch{return '';}
}
export const sourceId=url=>ugSource(url).match(/-(\d+)$/)?.[1]||'';
export function songSources(song){return [...new Set([song.tab_source_url,...(String(song.notes||'').match(/https:\/\/[^\s<>"']+/g)||[])].map(ugSource).filter(Boolean))];}
const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function matchFile(name,songs){const n=normalized(name.replace(/\.(txt|cho|chopro|chordpro|crd)$/i,''));const found=songs.filter(s=>[normalized(s.name),normalized(`${s.artist} ${s.name}`),normalized(`${s.name} ${s.artist}`)].includes(n));return found.length===1?found[0].id:'';}
// PDF header title/artist match is exact; ambiguous or inconsistent metadata requires manual selection.
export function matchPdf(metadata,filename,songs){
  const title=normalized(metadata?.title),artist=normalized(metadata?.artist);
  if(title&&artist){const found=songs.filter(s=>normalized(s.name)===title&&normalized(s.artist)===artist);return found.length===1?found[0].id:'';}
  if(title){const found=songs.filter(s=>normalized(s.name)===title);return found.length===1?found[0].id:'';}
  const name=filename.replace(/\.pdf$/i,'').replace(/\s+(?:chords|tabs?|bass tab)$/i,'');return matchFile(name+'.txt',songs);
}
export function matchSource(url,songs){const id=sourceId(url);if(!id)return '';const m=songs.filter(s=>songSources(s).some(u=>sourceId(u)===id));return m.length===1?m[0].id:'';}
export function readBundle(value){if(!Array.isArray(value)||value.length<1||value.length>500)throw new Error('Bundle must contain 1–500 entries.');return value.map((row,i)=>{const url=ugSource(row?.url||'');const text=normalizeTab(row?.text);if(!url||!text.trim())throw new Error(`Entry ${i+1}: valid tab URL and nonempty text required.`);return {url,text};});}
// Conservative chord-row conversion. Retain the original text regardless of conversion.
const CHORD=/^[A-G][#b]?(?:(?:maj|min|m|dim|aug|sus|add|M|\+|°|ø)?\d{0,2}(?:sus[24]|add\d{1,2}|[#b]\d{1,2})?)(?:\/[A-G][#b]?)?$/;
const stringLine=/^\s*[A-Ga-g]?[#b]?\s*\|[-\d]/;
const metaLine=/^\s*(?:key|capo|tuning|tempo|bpm|difficulty|artist|title)\s*:/i;
const sectionLine=/^\s*\[[^\]]+\]\s*$/;
const chordRow=line=>{const matches=[...line.matchAll(/\S+/g)];return matches.length&&matches.every(m=>CHORD.test(m[0]))?matches:[];};
export function chordDraft(raw){
  const text=normalizeTab(raw),lines=text.split('\n');let chart=[],lyrics=[],paired=0,unpaired=0;const key=lines.map(l=>l.match(/^\s*Key:\s*([A-G][#b]?m?)\s*$/i)).find(Boolean)?.[1]||'';
  if(lines.some(l=>stringLine.test(l)))return {chart:'',lyrics:'',key,paired:0,reason:'Fret tablature stays in its original format.'};
  for(let i=0;i<lines.length;i++){
    const line=lines[i].replace(/\t/g,'    ');const chords=chordRow(line);const next=(lines[i+1]||'').replace(/\t/g,'    ');
    if(metaLine.test(line)){continue;}
    if(chords.length){
      if(next.trim()&&!chordRow(next).length&&!sectionLine.test(next)&&!metaLine.test(next)&&!next.includes('|')&&!/[\[\]{}]/.test(next)){
        let output=next;for(const c of [...chords].reverse()){const pos=Math.min(c.index,next.length);output=output.slice(0,pos)+`[${c[0]}]`+output.slice(pos);}chart.push(output);lyrics.push(next);paired++;i++;
      }else{chart.push(chords.map(c=>`[${c[0]}]`).join(' '));unpaired++;}continue;
    }
    // Avoid pretending that existing bracket syntax or prose was successfully parsed.
    chart.push(line);lyrics.push(line);
  }
  if(!paired)return {chart:'',lyrics:'',key,paired,reason:'No unambiguous aligned chord/lyric lines found.'};
  return {chart:chart.join('\n'),lyrics:lyrics.join('\n'),key,paired,unpaired,reason:'Review the derived chart and lyrics before saving.'};
}
// A search on Ultimate Guitar for one song: a plain link the player opens; Stagehand never requests the site.
export function ugSearchUrl(name,artist){const q=[artist,name].map(v=>String(v||'').trim()).filter(Boolean).join(' ');return q?`https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}`:'';}
// The chart key when a pasted sheet names none: the first chord's root, minor if that chord is minor.
export function keyFromChart(chart){const first=[...String(chart||'').matchAll(/\[([^\]\s]+)\]/g)].map(m=>m[1]).find(c=>CHORD.test(c));const m=first&&first.match(/^([A-G][#b]?)(m(?!aj))?/);return m?m[1]+(m[2]||''):'';}
// A chords-over-lyrics sheet the player pasted: chart, lyrics and key for the song, or the reason it cannot be used.
export function pastedSheet(raw){const d=chordDraft(raw);if(!d.paired)return {ok:false,reason:d.reason};return {ok:true,chart:d.chart,lyrics:d.lyrics,key:d.key||keyFromChart(d.chart),lines:d.paired};}
