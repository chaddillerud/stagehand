import test from 'node:test';
import assert from 'node:assert/strict';
import {expectedSeconds,scrollSeconds,learnFromPlay,DEFAULT_SONG_SECONDS} from '../src/scrollTiming.mjs';

test('song length: band plays beat the written length once repeated, unknown is 0',()=>{
  assert.equal(expectedSeconds({duration:'3:20'}),200);
  assert.equal(expectedSeconds({duration:'3:20',observed_seconds:{seconds:230,plays:1}}),200);
  assert.equal(expectedSeconds({duration:'3:20',observed_seconds:{seconds:230,plays:2}}),230);
  assert.equal(expectedSeconds({observed_seconds:{seconds:240,plays:1}}),240);
  assert.equal(expectedSeconds({}),0);
  assert.equal(expectedSeconds({observed_seconds:{seconds:5,plays:9}}),0);
});

test('scroll time leaves out solo pauses and has one shared default',()=>{
  assert.equal(scrollSeconds({duration:'4:00'},40),200);
  assert.equal(scrollSeconds({},0),DEFAULT_SONG_SECONDS);
  assert.equal(scrollSeconds({duration:'1:00'},500),15);
});

test('Next pressed before the lyrics finished: scroll was too slow, speed goes up',()=>{
  const song={duration:'3:00'};
  const r=learnFromPlay(song,{playingSeconds:150,scrollingSeconds:150,autoSeconds:150,pauseSeconds:0},1);
  assert.equal(r.scroll.speed,1.1); // needed 1.2, moved 40% of the way
  assert.equal(r.scroll.plays,1);
  assert.deepEqual(r.observed,{seconds:150,plays:1});
});

test('lyrics reached the bottom early: speed goes down, and repeated plays converge',()=>{
  let song={duration:'3:00'},speed=1.5;
  for(let i=0;i<8;i++){const r=learnFromPlay(song,{playingSeconds:180,scrollingSeconds:180,autoSeconds:180},speed);if(!r.scroll)break;speed=r.scroll.speed;song={...song,scroll_learned:r.scroll};}
  assert.ok(Math.abs(speed-1)<0.11,String(speed));
});

test('skipped, abandoned, manual or wildly off plays teach nothing',()=>{
  const song={duration:'3:00'};
  assert.deepEqual(learnFromPlay(song,{playingSeconds:15,scrollingSeconds:15,autoSeconds:15},1),{});
  assert.equal(learnFromPlay(song,{playingSeconds:170,scrollingSeconds:170,autoSeconds:30},1).scroll,undefined);
  assert.equal(learnFromPlay(song,{playingSeconds:600,scrollingSeconds:600,autoSeconds:600},1).observed,undefined);
  assert.equal(learnFromPlay(song,{playingSeconds:178,scrollingSeconds:178,autoSeconds:178},1).scroll,undefined); // close enough already
});

test('observed length is a moving average',()=>{
  const r=learnFromPlay({observed_seconds:{seconds:200,plays:3}},{playingSeconds:240,scrollingSeconds:0,autoSeconds:0},1);
  assert.deepEqual(r.observed,{seconds:212,plays:4});
});

test('set length estimates use learned song lengths',async()=>{
  const {estimateSet}=await import('../src/gigs.mjs');
  const a={duration:'3:00'},b={duration:'3:00',observed_seconds:{seconds:240,plays:3}};
  assert.equal(estimateSet([a,b],0).total,420);
});
