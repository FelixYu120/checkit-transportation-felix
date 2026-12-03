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
  assert.deepEqual(parseTeamGroups(' Library, Library '),['Library']);
  assert.deepEqual(parseTeamGroups(''),[]);
  assert.throws(()=>parseTeamGroups('Library, Facilities'),/Choose one group/);
  assert.deepEqual(parseTeamGroups('Library, Facilities', {allowMultiple:true}),['Library','Facilities']);
  assert.throws(()=>parseTeamGroups('a'.repeat(41)));
});

test('a delivery-service failure stops the batch rather than consuming every recipient budget', async () => {
  let calls=0;
  const results=await sendInviteBatch(async()=>{calls++;throw Object.assign(new Error('Sender unavailable'),{status:503});},['a@example.test','b@example.test'],{});
  assert.equal(calls,1);assert.match(results[1].error,/Not sent/);
});

test('custom role choices are scoped to one institution and only system admins receive admin-level options', async () => {
  const { teamRoleChoices, invitationRole, validateRoleDefinition } = await import('./TeamManagement.js');
  const workspace = { actor_permissions: ['team.roles.assign'], custom_roles: [{ id: 'a-role', institute_id: 'a', name: 'Library Manager' }, { id: 'b-role', institute_id: 'b', name: 'Road Analyst' }] };
  assert.deepEqual(teamRoleChoices(workspace, 'a', 'admin'), [{value:'custom:a-role',label:'Library Manager'}]);
  assert.equal(teamRoleChoices(workspace, 'a', 'checkit_admin').length, 3);
  assert.equal(teamRoleChoices(workspace, '', 'checkit_admin').length, 0);
  assert.deepEqual(invitationRole('custom:a-role'), { role: 'field_operator', custom_role_id: 'a-role' });
  assert.throws(() => invitationRole('field_operator'));
  assert.throws(() => validateRoleDefinition('System Admin', ['analytics.read']));
  assert.throws(() => validateRoleDefinition('Forged', ['analytics.read', 'team.manage']));
  assert.deepEqual(validateRoleDefinition(' Library Analyst ', ['analytics.read','analytics.read']), { name: 'Library Analyst', permissions: ['analytics.read'] });
});

test('invitation levels are fixed to Admin for regular admins and selectable only by System Admins', async () => {
  const { teamInviteRoleChoices } = await import('./TeamManagement.js');
  assert.deepEqual(teamInviteRoleChoices('admin'), [{value:'admin',label:'Admin'}]);
  assert.deepEqual(teamInviteRoleChoices('checkit_admin').map(role => role.value), ['admin','checkit_admin']);
  assert.deepEqual(teamInviteRoleChoices('field_operator'), []);
});


test('scope summaries preserve exact labels and never present an unknown scope as full access', async () => {
 const { memberLocationScope }=await import('./TeamManagement.js');
 const member={id:'m',role:'viewer',assigned_institute:'a'};
 assert.equal(memberLocationScope(member,null).unavailable,true);
 assert.equal(memberLocationScope(member,{members:[]}).summary,'Scope unavailable');
 const workspace={institutes:[{id:'a',name:'First'}],members:[{id:'m',access_mode:'selected',locations:[{kind:'corridor',id:'s1'}]}],locations:[{kind:'corridor',id:'s1',institute_id:'a',label:'Main / North'}]};
 assert.equal(memberLocationScope(member,workspace,'traffic').locations[0].kind,'Lane');
 assert.equal(memberLocationScope(member,workspace,'traffic').locations[0].label,'Main / North');
 workspace.locations=[];
 assert.equal(memberLocationScope(member,workspace).locations[0].label,'Location unavailable');
 assert.equal(memberLocationScope({...member,role:'checkit_admin'},null).summary,'All customer locations');
});
