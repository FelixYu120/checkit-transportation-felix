export const TEAM_ROLES = [
  { value: 'viewer', label: 'Viewer', description: 'View permitted dashboards and analytics. Cannot manage members or device settings.' },
  { value: 'field_operator', label: 'Field Operator', description: 'View analytics and use permitted operational tools within assigned locations. Cannot manage members.' },
  { value: 'admin', label: 'Admin', description: 'Manage Viewer and Field Operator invitations, roles, groups and location access within their institution and their own access.' },
  { value: 'checkit_field_operator', label: 'CheckIt Field Operator', description: 'Use permitted CheckIt operational tools within the assigned institution and locations. Cannot invite or manage members.' },
  { value: 'checkit_admin', label: 'CheckIt Admin', description: 'Manage all roles and customer locations across institutions. Reserved for CheckIt administrators.' },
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
