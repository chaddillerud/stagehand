export const TAB_LIMIT=100000;
export const UG_SOURCE=/^$|^https:\/\/(?:[A-Za-z0-9-]+\.)*ultimate-guitar\.com(?:\/[^\s]*)?$/;
export function normalizeTab(text){
  if(typeof text!=='string'||text.includes('\0'))throw new Error('Choose a plain UTF-8 text tab, not a binary Guitar Pro file.');
  const value=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if([...value].length>TAB_LIMIT)throw new Error('Tab exceeds 100,000 characters.');
  return value;
}
export function validSource(url){return typeof url==='string'&&url.length<=2000&&UG_SOURCE.test(url);}
export function tabStats(text){const lines=text.split('\n');return {lines:lines.length,strings:lines.filter(line=>/^\s*[A-Ga-g]?[#b]?\s*\|[-\d]/.test(line)).length};}
