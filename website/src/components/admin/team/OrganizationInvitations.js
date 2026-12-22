import { fetchInstituteAccess } from '../../../lib/instituteAccess.js';
import { fetchOrganizationDetails } from '../../../lib/systemAdminOperations.js';
import { fetchTeamWorkspace, inviteTeamMember } from './TeamData.js';
import { canInviteUsers, invitationRole, parseInviteEmails, parseTeamGroups, teamInviteRoleChoices } from './TeamManagement.js';

async function requireInviter(client) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('Only System Admins can invite members from organization details.');
  const identity = await client.auth.getUser();
  if (identity.error || !identity.data?.user?.id) throw new Error('Sign in before inviting members.');
  const [ready, permission] = await Promise.all([client.rpc('portal_account_ready'), client.rpc('team_permission_status')]);
  const authority = permission.data;
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before inviting members.');
  if (permission.error || authority?.profile_id !== identity.data.user.id || authority.role !== 'checkit_admin' || authority.access_version !== 2 || authority.invite_users_version !== 1 || !Array.isArray(authority.permissions) || !authority.permissions.includes('team.users.invite')) throw new Error('Invitation permissions could not be verified.');
}
export async function fetchOrganizationInvitationSetup(client, instituteId) {
  if (typeof instituteId !== 'string' || !instituteId) throw new Error('Choose an organization.');
  await requireInviter(client);
  const [organization, workspace] = await Promise.all([fetchOrganizationDetails(client, instituteId), fetchTeamWorkspace(client)]);
  if (organization.archived_at) throw new Error('Restore this organization before inviting members.');
  if (!workspace.institutes.some(row => row.id === instituteId) || !canInviteUsers(workspace) || workspace.groups_version !== 1 || !Array.isArray(workspace.group_catalog) || typeof workspace.can_grant_all !== 'boolean') throw new Error('Organization invitation setup could not be verified.');
  const roles = teamInviteRoleChoices('checkit_admin', workspace, instituteId).filter(role => role.value !== 'checkit_admin' && (role.value === 'admin' || role.value.startsWith('custom:')));
  return { organization, roles, groups: workspace.group_catalog.filter(group => group.institute_id === instituteId && !group.archived_at), locations: workspace.locations.filter(place => place.institute_id === instituteId), canGrantAll: workspace.can_grant_all };
}
const scopeKey = locations => JSON.stringify(locations.map(place => `${place.kind}:${place.id}`).sort());
export async function inviteOrganizationMember(client, instituteId, { email, roleValue, access }) {
  const recipients = parseInviteEmails(email);
  if (recipients.length !== 1) throw new Error('Send one recipient per invitation.');
  const setup = await fetchOrganizationInvitationSetup(client, instituteId);
  if (!setup.roles.some(role => role.value === roleValue)) throw new Error('Choose an available organization role.');
  if (!access || !['all', 'selected'].includes(access.access_mode) || !Array.isArray(access.locations)) throw new Error('Choose member location access.');
  const groups = parseTeamGroups(access.groupsText);
  if (groups.length) {
    const group = setup.groups.find(group => group.name === groups[0] && group.scope_configured && group.assignable !== false);
    if (!group || group.access_mode !== access.access_mode || scopeKey(group.locations || []) !== scopeKey(access.locations)) throw new Error('Group access changed or is unavailable. Reload invitations before trying again.');
  } else if (access.access_mode === 'selected' && (!access.locations.length || access.locations.some(place => !setup.locations.some(option => option.kind === place.kind && option.id === place.id && !option.navigationOnly && !option.disabled)))) throw new Error('Choose available locations in this organization.');
  if (access.access_mode === 'all' && !setup.canGrantAll) throw new Error('You cannot grant all locations.');
  const existing = await client.from('profile').select('id').eq('email', recipients[0]).maybeSingle();
  if (existing.error) throw new Error('The recipient could not be checked.');
  if (existing.data) throw new Error('This email already belongs to a member. Manage their access through their member profile.');
  const options = { email: recipients[0], ...invitationRole(roleValue), assigned_institute: instituteId, access_mode: access.access_mode,
    locations: access.access_mode === 'all' ? [] : access.locations.map(({ kind, id }) => ({ kind, id })), groups, new_member_only: true };
  const result = await inviteTeamMember(client, options);
  if (result.role !== options.role || result.email !== options.email) throw new Error('The member invitation could not be confirmed. Reload members before trying again.');
  return result;
}

function invitationError(error) {
  if (error?.code === 'PGRST202') return new Error('Pending invitation setup is not finished for this platform.');
  if (error?.code === '40001') return Object.assign(new Error('This invitation changed or signup is complete. Reload it before trying again.'), { code: 'INVITATION_CHANGED' });
  if (error?.code === '42501') return new Error('Active System Admin access is required for this invitation.');
  return new Error('The invitation could not be confirmed. Reload before trying again.');
}
function validInvitation(entry, instituteId) {
  return !!entry?.id && typeof entry.email === 'string' && !!entry.email && entry.assigned_institute === instituteId && entry.role !== 'checkit_admin'
    && ['pending', 'expired', 'revoked'].includes(entry.status) && Number.isFinite(Date.parse(entry.invitation_sent_at)) && Number.isFinite(Date.parse(entry.invitation_expires_at));
}
export async function fetchOrganizationInvitations(client, instituteId) {
  await requireInviter(client);
  const response = await client.rpc('system_admin_organization_invitations', { target_institute: instituteId });
  if (response.error) throw invitationError(response.error);
  if (!Array.isArray(response.data) || response.data.some(entry => !validInvitation(entry, instituteId))) throw new Error('Pending invitations could not be verified.');
  return response.data;
}
async function currentInvitation(client, instituteId, invitation) {
  if (!validInvitation(invitation, instituteId)) throw new Error('Choose a pending invitation.');
  const invitations = await fetchOrganizationInvitations(client, instituteId);
  const entry = invitations.find(entry => entry.id === invitation.id);
  if (!entry || entry.email !== invitation.email || entry.role !== invitation.role || entry.invitation_sent_at !== invitation.invitation_sent_at) throw invitationError({ code: '40001' });
  return entry;
}
export async function resendOrganizationInvitation(client, instituteId, invitation) {
  const [entry, organization] = await Promise.all([currentInvitation(client, instituteId, invitation), fetchOrganizationDetails(client, instituteId)]);
  if (organization.archived_at || entry.suspended_at) throw new Error('Restore access before resending this invitation.');
  const result = await inviteTeamMember(client, { email: entry.email, role: entry.role, assigned_institute: instituteId, resend_profile_id: entry.id });
  if (result.email !== entry.email || result.role !== (entry.role === 'user' ? 'viewer' : entry.role)) throw new Error('The resend could not be confirmed. Reload invitations before trying again.');
  return result;
}
export async function revokeOrganizationInvitation(client, instituteId, invitation, email) {
  if (!validInvitation(invitation, instituteId) || String(email || '').trim().toLowerCase() !== invitation.email.toLowerCase()) throw new Error('Type the invitation email to confirm.');
  await currentInvitation(client, instituteId, invitation);
  const response = await client.rpc('revoke_system_admin_organization_invitation', {
    target_institute: instituteId, target_profile_id: invitation.id, expected_issued_at: invitation.invitation_sent_at, confirmation_email: email.trim(),
  });
  if (response.error) throw invitationError(response.error);
  if (response.data?.id !== invitation.id || response.data.assigned_institute !== instituteId || response.data.status !== 'revoked' || Date.parse(response.data.invitation_sent_at) !== Date.parse(invitation.invitation_sent_at)) throw invitationError();
  return response.data;
}
