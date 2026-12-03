import {normalizeTab} from './tabs.mjs';
import {chordDraft} from './musicImport.mjs';
export function fileKind(name){const n=String(name).toLowerCase();if(/\.pdf$/.test(n))return 'pdf';if(/\.(cho|chopro|chordpro|crd|pro)$/.test(n))return 'chart';if(/\.txt$/.test(n))return 'text';if(/\.json$/.test(n))return 'json';if(/\.(mp3|wav|m4a|mp4|ogg|flac|aac)$/.test(n))return 'audio';return '';}
export function filenameTitle(name){return String(name).replace(/\.[^.]+$/,'').replace(/\s+(chords|tabs?|bass tab)$/i,'').replace(/_/g,' ').trim();}
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function matchTitle(title,artist,songs){const t=norm(title),a=norm(artist);if(!t)return '';const matches=songs.filter(s=>norm(s.name)===t&&(!a||norm(s.artist)===a));return matches.length===1?matches[0].id:'';}
export function chartSource(raw,kind){const text=normalizeTab(raw);if(kind==='chart'||/\[[A-G][#b]?(?:m|maj|min|sus|dim|aug|add)?\d{0,2}(?:\/[A-G][#b]?)?\]/.test(text)){const key=text.match(/\{(?:key|k):\s*([A-G][#b]?m?)\s*\}/i)?.[1]||'';return {chart:text,lyrics:'',key};}return chordDraft(text);}
