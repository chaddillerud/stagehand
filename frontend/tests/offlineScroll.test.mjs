import test from 'node:test';
import assert from 'node:assert/strict';
import {offlineScrollStep as step} from '../src/offlineScroll.mjs';
test('normal scrolling',()=>assert.deepEqual(step(0,1000,10,1,.02),{pixels:2,remainder:0}));
test('fractional accumulation',()=>assert.deepEqual(step(.5,100,10,1,.05),{pixels:1,remainder:0}));
test('hidden or suspended frame discards remainder',()=>assert.deepEqual(step(.8,1000,10,1,0),{pixels:0,remainder:0}));
test('invalid timing and dimensions fail closed',()=>{for(const args of [[0,100,0,1,.1],[0,100,10,1,2],[0,NaN,10,1,.1],[0,-10,10,1,.1]])assert.deepEqual(step(...args),{pixels:0,remainder:0})});
