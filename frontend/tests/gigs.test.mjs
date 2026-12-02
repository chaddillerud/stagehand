import test from 'node:test';
import assert from 'node:assert/strict';
import {monthCells,shiftMonth,estimateSet,performanceHistory} from '../src/gigs.mjs';
test('calendar handles leap years and year boundaries',()=>{assert.equal(monthCells('2028-02').filter(Boolean).length,29);assert.equal(shiftMonth('2026-12',1),'2027-01');assert.equal(shiftMonth('2027-01',-1),'2026-12');});
test('estimate includes transitions, reports unknown duration and crosses midnight',()=>{assert.deepEqual(estimateSet([{duration:'3:20'},{duration:'4:30'}],10,'23:58'),{total:480,unknown:0,finish:'00:06 (+1d)'});assert.deepEqual(estimateSet([{duration:'3:20'},null],15,'22:00'),{total:215,unknown:1,finish:''});});
test('history counts actual performances, repeat songs, and band filters',()=>{const s={id:'a',name:'A',artist:'B'};const g={status:'completed',date:'2026-12-01',band_id:'b',performed_sets:[{songs:[s,s]}]};assert.deepEqual(performanceHistory([g,{...g,status:'scheduled'},{...g,band_id:'c',date:'2026-12-02'}],'b'),[{id:'a',name:'A',artist:'B',plays:2,gigs:1,last:'2026-12-01'}]);assert.equal(performanceHistory([g,{...g,date:'2026-12-02'}])[0].last,'2026-12-02');});
