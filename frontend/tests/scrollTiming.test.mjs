import test from 'node:test';
import assert from 'node:assert/strict';
import {scrollFrameSeconds} from '../src/scrollTiming.mjs';
test('normal frames retain elapsed time',()=>assert.equal(scrollFrameSeconds(100,116,'visible'),.016));
test('suspension does not catch up',()=>assert.equal(scrollFrameSeconds(100,60100,'visible'),0));
test('hidden frames do not scroll',()=>assert.equal(scrollFrameSeconds(100,116,'hidden'),0));
test('invalid or reversed timestamps are ignored',()=>{for(const t of [NaN,Infinity,99,100])assert.equal(scrollFrameSeconds(100,t,'visible'),0)});
test('normal scrolling resumes on next frame',()=>assert.equal(scrollFrameSeconds(60100,60120,'visible'),.02));
