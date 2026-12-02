// ChordPro subset: bracketed chord symbols, line-oriented metadata/section directives.
// Only recognized chord tokens are transposed; text, unknown tags and pause markers survive.
const SHARP = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FLAT = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const NATURAL = {C:0,D:2,E:4,F:5,G:7,A:9,B:11};
const mod = n => ((n % 12) + 12) % 12;
const ascii = s => String(s ?? '').replace(/♯/g,'#').replace(/♭/g,'b');
export const KEY_ROOTS = ['C','C#','Db','D','D#','Eb','E','F','F#','Gb','G','G#','Ab','A','A#','Bb','B'];
export const KEY_OPTIONS = KEY_ROOTS.flatMap(root=>[root,root+'m']);
function note(s) {
  const m = /^([A-G])([#b]?)$/.exec(ascii(s));
  return m ? mod(NATURAL[m[1]] + (m[2]==='#'?1:m[2]==='b'?-1:0)) : null;
}
export function parseKey(s) {
  const m = /^([A-Ga-g])([#b]?)\s*(major|maj|minor|min|m)?$/i.exec(ascii(s).trim());
  if (!m) return null;
  const root=m[1].toUpperCase()+m[2], minor=/^(m|min|minor)$/i.test(m[3]||'');
  return {root, pitch:note(root), minor, label:root+(minor?'m':''), flats:root.includes('b')||['F','Dm','Gm','Cm','Fm','Bbm','Ebm','Abm'].includes(root+(minor?'m':''))};
}
// Treat suffixes as musical grammar, not arbitrary text starting with A–G.
const SUFFIX = /^(?:(?:maj|min|dim|aug|sus|add|omit|no|alt|m|M|Δ|°|ø|\+|-|[#b]?\d|\(|\)|,|6\/9))*$/;
export function parseChord(value) {
  if(String(value||'').length>64)return null;
  const m=/^([A-G])([#b]?)(.*)$/.exec(ascii(value));
  if(!m)return null;
  let tail=m[3], bass=null;
  const slash=/\/([A-G][#b]?)$/.exec(tail);
  if(slash){bass=slash[1];tail=tail.slice(0,slash.index);}
  if(!SUFFIX.test(tail))return null;
  return {root:m[1]+m[2], suffix:tail, bass};
}
export function transposeChord(value, steps, flats=false) {
  const c=parseChord(value);
  if(!c||!Number.isInteger(steps))return value;
  // Preserve the author's spelling when not changing pitch.
  if(mod(steps)===0)return value;
  const names=flats?FLAT:SHARP;
  const shift=root=>names[mod(note(root)+steps)];
  return shift(c.root)+c.suffix+(c.bass?'/'+shift(c.bass):'');
}
export function normalizeKey(s){return parseKey(s)?.label||'';}
export function compatibleKeys(source,target){const a=parseKey(source),b=parseKey(target);return !!a&&!!b&&a.minor===b.minor;}
export function capoShapes(key,capo){
  const k=parseKey(key);if(!k||!Number.isInteger(capo)||capo<0||capo>12)return '';
  if(!capo)return k.label;
  const pitch=mod(k.pitch-capo);
  return (k.flats?FLAT:SHARP)[pitch]+(k.minor?'m':'');
}
const DEGREES=['1','b2','2','b3','3','4','#4','5','b6','6','b7','7'];
export function nashvilleChord(value,key){
  const c=parseChord(value),k=parseKey(key);if(!c||!k)return value;
  // Nashville convention: minor songs numbered relative to the relative major.
  const tonic=mod(k.pitch+(k.minor?3:0));
  const degree=root=>DEGREES[mod(note(root)-tonic)];
  const suffix=/^\d/.test(c.suffix)?`(${c.suffix})`:c.suffix;
  return degree(c.root)+suffix+(c.bass?'/'+degree(c.bass):'');
}
export function relativeMajor(key){const k=parseKey(key);return k?(k.minor?(k.flats?FLAT:SHARP)[mod(k.pitch+3)]:k.root):'';}
export function chartOptions(sourceKey,targetKey,capo=0,mode='chords'){
  const source=parseKey(sourceKey), target=parseKey(targetKey);
  const valid=!!source&&!!target&&source.minor===target.minor;
  const safeCapo=Number.isInteger(capo)&&capo>=0&&capo<=12?capo:0;
  return {valid,source,target,capo:safeCapo,mode,steps:valid?mod(target.pitch-source.pitch):0};
}
export function transformChord(token,options){
  if(!options.valid)return token;
  const {target,source,steps,capo,mode}=options;
  if(mode==='numbers')return nashvilleChord(token,source.label);
  const shift=steps-capo;
  const shape=capo?parseKey(capoShapes(target.label,capo)):target;
  return transposeChord(token,shift,shape?.flats||false);
}
export function chartLines(text,options){
  return String(text||'').replace(/\r\n?/g,'\n').split('\n').flatMap(line=>{
    const directive=/^\s*\{([\w-]+)(?::\s*(.*?))?\}\s*$/.exec(line);
    if(directive){
      const tag=directive[1].toLowerCase(), value=directive[2]||'';
      if(['title','t','subtitle','st','artist','key','capo','tempo','time','duration'].includes(tag))return [];
      const sections={start_of_chorus:'Chorus',soc:'Chorus',start_of_verse:'Verse',sov:'Verse',start_of_bridge:'Bridge',sob:'Bridge',start_of_tab:'Tab',sot:'Tab'};
      if(sections[tag])return [{section:true,parts:[{text:value||sections[tag],chord:false}]}];
      if(['end_of_chorus','eoc','end_of_verse','eov','end_of_bridge','eob','end_of_tab','eot'].includes(tag))return [];
      if(['comment','c','comment_italic','ci','comment_box','cb'].includes(tag))return [{section:true,parts:[{text:value,chord:false}]}];
      return [{section:false,parts:[{text:line,chord:false}]}];
    }
    const parts=[];let start=0;
    for(const m of line.matchAll(/\[([^\]\r\n]+)\]/g)){
      if(!parseChord(m[1]))continue;
      if(m.index>start)parts.push({text:line.slice(start,m.index),chord:false});
      parts.push({text:transformChord(m[1],options),chord:true});start=m.index+m[0].length;
    }
    if(start<line.length)parts.push({text:line.slice(start),chord:false});
    return [{section:false,parts}];
  });
}
export function importedKey(text){const m=/^[ \t]*\{key[ \t]*:[ \t]*([^}\r\n]+)\}[ \t]*$/mi.exec(String(text||''));return m?normalizeKey(m[1]):'';}
export function chordProExport(text,key){
  const body=String(text||'').replace(/^[ \t]*\{key[ \t]*:[^}\r\n]*\}[ \t]*(?:\r?\n|$)/gmi,'');
  return (normalizeKey(key)?`{key: ${normalizeKey(key)}}\n`:'')+body;
}
