import test from 'node:test';
import assert from 'node:assert/strict';
import {connectionNotice} from '../src/connection.mjs';
test('silent while online; offline notice says what still works and offers the saved copy',()=>{
  assert.equal(connectionNotice(true,{savedCopy:true}),null);
  const cur=connectionNotice(false,{savedCopy:true,current:true});assert.match(cur.text,/current/);assert.equal(cur.action,'Switch to saved copy');
  assert.match(connectionNotice(false,{savedCopy:true}).text,/may be older/);
  const none=connectionNotice(false);assert.equal(none.action,null);assert.match(none.text,/No saved offline copy/);
  for(const n of [cur,none])assert.match(n.text,/PDFs may not/);
});
