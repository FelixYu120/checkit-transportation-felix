export const TEAM_ROLES = [
  { value: 'viewer', label: 'Viewer', description: 'View permitted dashboards and analytics. Cannot manage members or device settings.' },
  { value: 'field_operator', label: 'Field Operator', description: 'View analytics and use permitted operational tools within assigned locations. Cannot manage members.' },
  { value: 'admin', label: 'Admin', description: 'Invite Admins within their institution and assigned location access. Cannot manage member roles, groups or scope.' },
  { value: 'checkit_field_operator', label: 'CheckIt Field Operator', description: 'Use permitted CheckIt operational tools within the assigned institution and locations. Cannot invite or manage members.' },
  { value: 'checkit_admin', label: 'System Admin', description: 'Manage all roles and customer locations across institutions. Reserved for CheckIt administrators.' },
];
export const TEAM_INVITE_BATCH_LIMIT = 25;
export function parseInviteEmails(value) {
  const entries = String(value || '').split(/[\s,;]+/).map(email => email.trim().toLowerCase()).filter(Boolean);
  const emails = [...new Set(entries)];
  if (!emails.length) throw new Error('Enter at least one email address.');
  if (emails.length > TEAM_INVITE_BATCH_LIMIT) throw new Error('Invite up to 25 people at a time.');
  if (emails.some(email => email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new Error('Check every email address before sending.');
  return emails;
}
export function parseTeamGroups(value) {
  const groups = [...new Set(String(value || '').split(',').map(group => group.trim()).filter(Boolean))];
  if (groups.length > 10 || groups.some(group => group.length > 40)) throw new Error('Use up to 10 group names, each no longer than 40 characters.');
  return groups;
}
export async function sendInviteBatch(send, emails, options) {
  // Validate the whole batch before sending its first email. Sequential delivery
  // retains per-recipient results and respects the same server-side quotas.
  const validated = parseInviteEmails(emails.join('\n'));
  const results = [];
  let stopped = false;
  for (const email of validated) {
    if (stopped) { results.push({ email, error: 'Not sent. Wait before retrying.' }); continue; }
    try { await send({ ...options, email }); results.push({ email, sent: true }); }
    catch (error) {
      results.push({ email, error: error.message || 'Invite could not be sent.' });
      if ([401, 403, 429].includes(error.status) || error.status >= 500) stopped = true;
    }
  }
  return results;
}

export const TEAM_PERMISSIONS = [
  { value: 'analytics.read', label: 'View analytics' },
  { value: 'locations.manage', label: 'Manage locations' },
  { value: 'reports.manage', label: 'Create and edit reports' },
  { value: 'devices.operate', label: 'Provision sensors' },
  { value: 'assistant.use', label: 'Use AI assistant' },
];
export function customRoleForMember(workspace, memberId) {
  const assignment = workspace?.role_assignments?.find(member => member.id === memberId);
  return workspace?.custom_roles?.find(role => role.id === assignment?.custom_role_id) || null;
}
export function teamRoleChoices(workspace, instituteId, actorRole) {
  if (!instituteId || actorRole !== 'checkit_admin') return [];
  const roles = (workspace?.custom_roles || []).filter(role => role.institute_id === instituteId)
    .map(role => ({ value: `custom:${role.id}`, label: role.name }));
  if (actorRole === 'checkit_admin') roles.push({ value: 'admin', label: 'Admin' }, { value: 'checkit_admin', label: 'System Admin' });
  return roles;
}
export function invitationRole(value) {
  if (value.startsWith('custom:') && value.slice(7)) return { role: 'field_operator', custom_role_id: value.slice(7) };
  if (['admin', 'checkit_admin'].includes(value)) return { role: value };
  throw new Error('Choose a reusable custom role or an admin level.');
}
export function validateRoleDefinition(name, permissions) {
  const clean = String(name || '').trim();
  if (clean.length < 2 || clean.length > 60 || ['admin','systemadmin','checkitadmin','institutionadmin','regularadmin'].includes(clean.toLowerCase().replace(/[\s_-]+/g, ''))) {
    throw new Error('Use a role name of 2–60 characters. Admin names are reserved.');
  }
  const chosen = [...new Set(permissions)];
  if (!chosen.includes('analytics.read') || chosen.some(permission => !TEAM_PERMISSIONS.some(option => option.value === permission))) {
    throw new Error('Choose supported role permissions. View analytics is required.');
  }
  return { name: clean, permissions: chosen };
}

export function teamInviteRoleChoices(actorRole) {
  if (actorRole === 'checkit_admin') return [{ value: 'admin', label: 'Admin' }, { value: 'checkit_admin', label: 'System Admin' }];
  return actorRole === 'admin' ? [{ value: 'admin', label: 'Admin' }] : [];
}
