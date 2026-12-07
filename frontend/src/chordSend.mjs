// "Send to Stagehand": a browser bookmark the player clicks on a chord page they are viewing (Ultimate Guitar,
// AZChords, any page with the sheet in a <pre> or a selection). It hands the sheet already on screen to Stagehand
// in the URL fragment, which never reaches a server. Stagehand never requests those sites itself.
import {byBand} from './bandScope.mjs';

export const SEND_PATH='/chord-import';
const MAX_TEXT=100000;

// The bookmarklet code. Selection first (for pages with no <pre>), else the longest <pre> on the page.
export function bookmarklet(origin){
  const target=JSON.stringify(String(origin).replace(/\/$/,'')+SEND_PATH+'#');
  return 'javascript:(()=>{const s=String(getSelection()).trim();let t=s.length>40?s:"";'
    +'if(!t){const p=[...document.querySelectorAll("pre")].sort((a,b)=>b.innerText.length-a.innerText.length)[0];t=p?p.innerText:"";}'
    +'if(!t.trim()){alert("No chord sheet found on this page. Select the chords and words, then click Send to Stagehand again.");return;}'
    +`const d={v:1,title:document.title,url:location.href,text:t.slice(0,${MAX_TEXT})};`
    +`window.open(${target}+encodeURIComponent(JSON.stringify(d)),"_blank");})();`;
}

// The sheet a bookmark sent, from location.hash, or null. Only plain strings are kept.
export function readSend(hash){
  const raw=String(hash||'').replace(/^#/,'');if(!raw)return null;
  let data;try{data=JSON.parse(decodeURIComponent(raw));}catch{return null;}
  if(!data||typeof data!=='object'||typeof data.text!=='string'||!data.text.trim())return null;
  const str=v=>typeof v==='string'?v.slice(0,2000):'';
  return {title:str(data.title),url:str(data.url),text:data.text.slice(0,MAX_TEXT)};
}

// Song and artist from a chord page's title: "Wagon Wheel Chords (ver 2) by Old Crow Medicine Show @ Ultimate-Guitar.Com",
// "Wagon Wheel Chords by Old Crow Medicine Show | Ultimate Guitar", "Old Crow Medicine Show - Wagon Wheel Chords | AZChords".
const KIND=String.raw`(?:official\s+)?(?:chords|tabs?|bass(?:\s+tabs?)?|ukulele(?:\s+chords)?|guitar\s+pro|lyrics)(?:\s*\((?:ver(?:sion)?\.?\s*\d+)\))?`;
export function songFromTitle(title){
  const t=String(title||'').replace(/\s+/g,' ').trim();
  let m=t.match(new RegExp(String.raw`^(.*?)\s+${KIND}\s+by\s+(.*?)\s*(?:[@|]|\s-\s|$)`,'i'));
  if(m)return {name:tidy(m[1]),artist:tidy(m[2])};
  m=t.match(new RegExp(String.raw`^(.*?)\s+[-–]\s+(.*?)\s+${KIND}\s*(?:[@|]|$)`,'i'));
  if(m)return {name:tidy(m[2]),artist:tidy(m[1])};
  return {name:'',artist:''};
}
// Sites shout titles ("WAGON WHEEL"); keep the player's casing when it matches, else title case shouted text.
const tidy=s=>{const v=String(s||'').trim();return v&&v===v.toUpperCase()&&/[A-Z]{2}/.test(v)?v.toLowerCase().replace(/(^|[\s(-])(\p{L})/gu,(a,b,c)=>b+c.toUpperCase()):v;};

const norm=v=>String(v||'').normalize('NFKC').toLowerCase().replace(/['’`]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/^the /,'');
// The library song a sent sheet belongs to: same title, and the same artist when both have one. '' if none or several.
export function matchSong(songs,name,artist){
  const n=norm(name),a=norm(artist);if(!n)return '';
  const titled=(songs||[]).filter(s=>norm(s.name)===n);
  const both=titled.filter(s=>a&&norm(s.artist)===a);
  if(both.length===1)return both[0].id;
  const open=titled.filter(s=>!a||!norm(s.artist)||norm(s.artist)===a);
  return open.length===1?open[0].id:'';
}

const has=v=>typeof v==='string'&&!!v.trim();
// Covers (artist set and not one of the player's bands) still missing lyrics or a chord chart, by artist then title.
export function coversNeeding(songs,bandNames=[]){
  return (songs||[])
    .filter(s=>has(s.artist)&&!bandNames.some(b=>byBand(s,b)))
    .map(s=>({song:s,lyrics:!has(s.lyrics),chart:!has(s.chord_chart)}))
    .filter(r=>r.lyrics||r.chart)
    .sort((x,y)=>String(x.song.artist).localeCompare(String(y.song.artist),undefined,{sensitivity:'base'})||String(x.song.name).localeCompare(String(y.song.name),undefined,{sensitivity:'base'}));
}
