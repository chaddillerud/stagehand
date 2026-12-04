// Match a recording's file name to songs already in the library ("32. bad-ink-v4.mp3" -> "Bad Ink").
const VERSION_WORDS=/\b(?:v(?:er(?:sion)?)?\s*\d+|take\s*\d+|demo|final|mix(?:down)?|master(?:ed)?|rough|live|edit|remaster(?:ed)?|copy)\b/g;

export function normalizeTitle(name){
  let s=String(name||'').toLowerCase().replace(/\.[a-z0-9]{2,5}$/,'');
  s=s.replace(/^\s*(?:track\s*)?\d{1,3}\s*[-._)]*\s+/,'').replace(/^\s*\d{1,3}\s*[-._)]+\s*/,'');
  s=s.replace(/[\u2019']/g,'').replace(/[_\-.()[\]]+/g,' ');
  s=s.replace(VERSION_WORDS,' ');
  return s.replace(/[^a-z0-9& ]+/g,' ').replace(/\s+/g,' ').trim();
}

// Songs whose title matches the file name; songs that already have lyrics first.
export function matchingSongs(fileName,songs){
  const want=normalizeTitle(fileName);
  if(!want)return [];
  return (songs||[]).filter(s=>s&&normalizeTitle(s.name)===want)
    .sort((a,b)=>Number(!!b.lyrics?.trim())-Number(!!a.lyrics?.trim())||String(a.name).localeCompare(String(b.name)));
}
