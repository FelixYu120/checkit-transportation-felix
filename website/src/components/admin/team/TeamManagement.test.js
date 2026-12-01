import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInviteEmails, parseTeamGroups, sendInviteBatch } from './TeamManagement.js';
test('bulk parsing normalizes emails and removes duplicates before applying the limit', () => {
  assert.deepEqual(parseInviteEmails(' A@Example.test, a@example.test; b@example.test\n'), ['a@example.test','b@example.test']);
  assert.throws(() => parseInviteEmails('ok@example.test, invalid'));
  assert.throws(() => parseInviteEmails(Array.from({length:26},(_,i)=>`${i}@example.test`).join(',')), /25/);
});
test('a malformed batch sends no mail', async () => {
  const calls=[];
  await assert.rejects(sendInviteBatch(invitation=>calls.push(invitation),['a@example.test','invalid'],{}));
  assert.equal(calls.length,0);
});
test('a rate limit stops the remaining batch and preserves per-email results', async () => {
  const calls=[];
  const results=await sendInviteBatch(async invitation=>{
    calls.push(invitation);
    if(calls.length===2) throw Object.assign(new Error('Wait before retrying.'),{status:429});
  },['a@example.test','b@example.test','c@example.test'],{role:'viewer',groups:['Library']});
  assert.equal(calls.length,2);assert.equal(results[0].sent,true);
  assert.equal(results[1].sent,undefined);assert.match(results[2].error,/Not sent/);
  assert.deepEqual(calls[0].groups,['Library']);
});
test('organizational group labels are trimmed, deduplicated and bounded', () => {
  assert.deepEqual(parseTeamGroups('Library, Facilities, Library'),['Library','Facilities']);
  assert.throws(()=>parseTeamGroups('a'.repeat(41)));
});

test('a delivery-service failure stops the batch rather than consuming every recipient budget', async () => {
  let calls=0;
  const results=await sendInviteBatch(async()=>{calls++;throw Object.assign(new Error('Sender unavailable'),{status:503});},['a@example.test','b@example.test'],{});
  assert.equal(calls,1);assert.match(results[1].error,/Not sent/);
});
