import { fetchInstituteAccess } from '../../../lib/instituteAccess.js';
import { fetchPaginatedRows } from '../../../lib/paginatedRows.js';
import { fetchOrganizationDirectory } from '../../../lib/organizationLifecycle.js';
import { inviteTeamMember, removeTeamMember } from './TeamData.js';

export async function fetchSystemAdminMembers(client) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('System admin access required.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before viewing the team.');
  // Keep this separate from the institution directory, which hides system admins.
  // The caller's token and existing profile RLS enforce database access.
  const members = await fetchPaginatedRows(() => client.from('profile')
    .select('id,full_name,email,role,suspended_at').eq('role', 'checkit_admin')
    .order('full_name').order('id'), 10000);
  const [pending, statuses] = await Promise.all([client.rpc('pending_team_invitations'), client.rpc('team_member_access_status')]);
  // Missing status setup never guesses that an invitation was accepted.
  if (pending.error || statuses.error || !Array.isArray(pending.data) || !Array.isArray(statuses.data)) throw new Error('Team invitation status setup is not finished for this platform.');
  return members.filter(member => member.role === 'checkit_admin').map(member => {
    const invite = pending.data.find(entry => entry.id === member.id);
    const status = statuses.data.find(entry => entry.id === member.id)?.access_status;
    return { ...member, access_status: invite ? 'pending_invite' : ['joined', 'awaiting_sign_in'].includes(status) ? status : 'unknown',
      invitation_sent_at: invite?.invitation_sent_at || null, invitation_expires_at: invite?.invitation_expires_at || null };
  });
}

async function readSystemAdminRemoval(client, memberId, allowPending = false) {
  if (!client || typeof memberId !== 'string' || !memberId) throw new Error('Choose a team member to remove.');
  const identity = await client.auth.getUser();
  if (identity.error) throw identity.error;
  const actorId = identity.data?.user?.id;
  if (!actorId) throw new Error('Sign in before removing a team member.');
  const actor = await client.from('profile').select('id,role').eq('id', actorId).maybeSingle();
  if (actor.error) throw actor.error;
  if (actor.data?.id !== actorId || actor.data.role !== 'checkit_admin') throw new Error('Only system admins can remove team members.');
  if (memberId === actorId) throw new Error('You cannot remove yourself.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before removing a team member.');
  const target = await client.from('profile').select('id,full_name,email,role').eq('id', memberId).maybeSingle();
  if (target.error) throw target.error;
  if (target.data?.id !== memberId) throw new Error('This system admin is no longer available. Refresh Team and try again.');
  if (target.data.role !== 'checkit_admin') {
    // Preparation revokes the target's global role before cleaning files. A
    // confirmed, authorized pending-removal journal permits a manual retry.
    if (!allowPending || target.data.role !== 'viewer') throw new Error('This system admin is no longer available. Refresh Team and try again.');
    const pending = await client.rpc('pending_team_account_removals');
    if (pending.error) throw pending.error;
    if (!Array.isArray(pending.data) || !pending.data.some(entry => entry.id === memberId)) throw new Error('This system admin is no longer available. Refresh Team and try again.');
  }
  const confirmationName = String(target.data.full_name || '').trim() || String(target.data.email || '').trim();
  if (!confirmationName) throw new Error('This member’s identity could not be confirmed.');
  return { ...target.data, confirmation_name: confirmationName };
}

export async function reviewSystemAdminRemoval(client, memberId) {
  return readSystemAdminRemoval(client, memberId);
}

export async function removeSystemAdminMember(client, review, confirmationName) {
  if (!review?.id || review.role !== 'checkit_admin' || !review.confirmation_name || confirmationName !== review.confirmation_name) {
    throw new Error('Type the member name exactly to confirm removal.');
  }
  const current = await readSystemAdminRemoval(client, review.id, true);
  if (current.confirmation_name !== review.confirmation_name || current.email !== review.email) {
    throw new Error('This member changed. Close this dialog and try again.');
  }
  // Use the complete account-removal API, including Auth and personal-file
  // cleanup and retained company-record transfer. Never delete only a profile.
  return removeTeamMember(client, review.id);
}

async function requireInvitationAuthority(client) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('Only system admins can invite system admins.');
  const identity = await client.auth.getUser();
  if (identity.error || !identity.data?.user?.id) throw new Error('Sign in before inviting system admins.');
  const [ready, permission] = await Promise.all([client.rpc('portal_account_ready'), client.rpc('team_permission_status')]);
  const authority = permission.data;
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before inviting system admins.');
  if (permission.error || authority?.profile_id !== identity.data.user.id || authority.role !== 'checkit_admin' || authority.access_version !== 2 || authority.invite_users_version !== 1 || !Array.isArray(authority.permissions) || !authority.permissions.includes('team.users.invite')) throw new Error('System admin invitation permissions could not be verified.');
  return access;
}
export async function fetchSystemAdminInvitationSetup(client) {
  const access = await requireInvitationAuthority(client);
  const rows = await fetchOrganizationDirectory(client);
  return { institutions: rows.filter(row => !row.archived_at), assignedInstitute: access.instituteId || null };
}
export async function inviteSystemAdmin(client, { email, assigned_institute, resendId = null }) {
  await requireInvitationAuthority(client);
  const normalized = String(email || '').trim().toLowerCase();
  if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error('Enter a valid email address.');
  // Existing members keep their current roles. A System Admin invite is never
  // a role-change shortcut, including on an older invitation API release.
  const target = await client.from('profile').select('id,email,role,assigned_institute').eq('email', normalized).maybeSingle();
  if (target.error) throw new Error('The recipient could not be checked.');
  if (target.data && target.data.role !== 'checkit_admin') throw new Error('This email already belongs to a member. Change their role through their member profile.');
  if (resendId) {
    if (target.data?.id !== resendId) throw new Error('This invitation changed. Refresh Team.');
    const pending = await client.rpc('pending_team_invitations');
    if (pending.error || !Array.isArray(pending.data) || !pending.data.some(entry => entry.id === resendId)) throw new Error('This invitation is no longer pending. Refresh Team.');
  } else {
    if (target.data) throw new Error('This system admin is already in Team. Use Resend for a pending invitation.');
    if (typeof assigned_institute !== 'string' || !assigned_institute) throw new Error('Choose a home organization.');
    const organizations = await fetchOrganizationDirectory(client);
    if (!organizations.some(row => row.institute_id === assigned_institute && !row.archived_at)) throw new Error('Choose an active home organization.');
  }
  const response = await inviteTeamMember(client, { email: normalized, role: 'checkit_admin', assigned_institute: target.data?.assigned_institute || assigned_institute || null, access_mode: 'all', locations: [], groups: [] });
  if (response?.role !== 'checkit_admin') throw new Error('The System Admin invitation could not be confirmed. Refresh Team.');
  return response;
}
