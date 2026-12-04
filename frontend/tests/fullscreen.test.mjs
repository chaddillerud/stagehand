import {test} from 'node:test';
import assert from 'node:assert/strict';
import {toggleFullscreen} from '../src/fullscreen.mjs';
test('entry preserves receiver and invokes synchronously', async()=>{let called=false;const el={requestFullscreen(){assert.equal(this,el);called=true;return Promise.resolve();}};const p=toggleFullscreen({documentElement:el});assert.equal(called,true);assert.equal(await p,true);});
test('exit preserves receiver',async()=>{const doc={fullscreenElement:{},exitFullscreen(){assert.equal(this,doc);}};assert.equal(await toggleFullscreen(doc),true);});
test('unsupported and disabled return false',async()=>{assert.equal(await toggleFullscreen({}),false);assert.equal(await toggleFullscreen({fullscreenEnabled:false,documentElement:{requestFullscreen(){throw Error('must not call');}}}),false);});
test('rejection and synchronous exception return false',async()=>{for(const fn of [()=>Promise.reject(Error()),()=>{throw Error();}])assert.equal(await toggleFullscreen({documentElement:{requestFullscreen:fn}}),false);});
