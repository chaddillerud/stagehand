export const FONT_PIXELS=Object.freeze({small:24,medium:30,large:36,xlarge:48});
export const FONT_KEY='stagehand.display.fontSize';
export function readStageFont(storage){try{const value=(storage??globalThis.localStorage).getItem(FONT_KEY);return Object.hasOwn(FONT_PIXELS,value)?value:'large';}catch{return 'large';}}
export function writeStageFont(value,storage){if(!Object.hasOwn(FONT_PIXELS,value))return false;try{(storage??globalThis.localStorage).setItem(FONT_KEY,value);return true;}catch{return false;}}
