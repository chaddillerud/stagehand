import test from 'node:test';
import assert from 'node:assert/strict';
import {FONT_PIXELS,FONT_KEY,readStageFont,writeStageFont} from '../src/displayPreferences.mjs';
test('shared online font preference is read unchanged',()=>{for(const key of Object.keys(FONT_PIXELS))assert.equal(readStageFont({getItem:k=>{assert.equal(k,FONT_KEY);return key;}}),key);});
test('invalid or absent preference falls back',()=>{for(const v of [null,'72','constructor','__proto__',''])assert.equal(readStageFont({getItem:()=>v}),'large');});
test('only valid font names are persisted',()=>{const values=[];const s={setItem:(...v)=>values.push(v)};assert.equal(writeStageFont('xlarge',s),true);assert.equal(writeStageFont('invalid',s),false);assert.deepEqual(values,[[FONT_KEY,'xlarge']]);});
test('denied storage does not interrupt performance',()=>{const s={getItem(){throw Error()},setItem(){throw Error()}};assert.equal(readStageFont(s),'large');assert.equal(writeStageFont('small',s),false);});
