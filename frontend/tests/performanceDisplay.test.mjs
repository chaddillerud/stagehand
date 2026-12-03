import {test} from 'node:test';import assert from 'node:assert/strict';
import {resolveDisplay} from '../src/performanceDisplay.mjs';
const song={lyrics:'words',chord_chart:'[G]words',tab_text:'e|--0--|',score_file:'score-fixture.pdf',score_pages:2};
test('legacy songs remain lyrics-first, saved preference and override are honored',()=>{assert.equal(resolveDisplay(song),'lyrics');assert.equal(resolveDisplay({...song,performance_display:'chart'}),'chart');assert.equal(resolveDisplay({...song,performance_display:'pdf'},'tab'),'tab');});
test('automatic chooses original, offline falls back, empty songs are safe',()=>{assert.equal(resolveDisplay(song,'auto'),'pdf');assert.equal(resolveDisplay(song,'auto',true),'chart');assert.equal(resolveDisplay({...song,performance_display:'pdf'},'song',true),'lyrics');assert.equal(resolveDisplay({tab_text:'e|--|'}),'tab');assert.equal(resolveDisplay(null),'lyrics');});
test('offline original is used only for an explicitly prepared score',()=>{assert.equal(resolveDisplay({...song,performance_display:'pdf',offline_score:true},'song',true),'pdf');});
