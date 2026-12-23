import { normalizeCommercialDetails, commercialDetailsMatch } from './organizationCommercial.js';
import { fetchInstituteAccess } from './instituteAccess.js';

async function call(client, endpoint, input) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('System Admin access required.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before managing the platform.');
  const response = await client.rpc(endpoint, input);
  if (response.error?.code === 'PGRST202') throw new Error('System admin management setup is not finished for this platform.');
  if (response.error?.code === '40001') throw Object.assign(new Error('This record changed. Reload it before trying again.'), { code: 'RECORD_CHANGED' });
  if (response.error?.code === '42501') throw new Error('Active System Admin access is required. This action may be protected.');
  if (response.error?.code === '22023') throw new Error('Check the information and confirmation before saving.');
  if (response.error) throw new Error('The request could not be confirmed. Reload before trying again.');
  return response.data;
}
export const ONBOARDING_STATUSES = { not_started: 'Not started', in_progress: 'In progress', ready: 'Ready', on_hold: 'On hold' };
function validDetails(data, id) {
  return data?.institute_id === id && typeof data.full_name === 'string' && typeof data.version === 'string'
    && Object.hasOwn(ONBOARDING_STATUSES, data.onboarding_status) && Array.isArray(data.contacts) && Array.isArray(data.members);
}
export async function fetchOrganizationDetails(client, id) {
  const data = await call(client, 'system_admin_organization_details', { target_institute: id });
  if (!validDetails(data, id)) throw new Error('Organization details could not be verified.');
  return data;
}
export async function saveOrganizationDetails(client, details, contacts, onboardingStatus, commercial) {
  if (!validDetails(details, details?.institute_id) || !Object.hasOwn(ONBOARDING_STATUSES, onboardingStatus) || !Array.isArray(contacts) || contacts.length > 20) throw new Error('Check the organization details.');
  const clean = contacts.map(contact => ({ name: String(contact.name || '').trim(), email: String(contact.email || '').trim().toLowerCase(), phone: String(contact.phone || '').trim(), title: String(contact.title || '').trim() }));
  if (clean.some(contact => !contact.name || contact.name.length > 150 || contact.email.length > 254 || contact.phone.length > 40 || contact.title.length > 100 || (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)))) throw new Error('Each contact needs a name and valid contact details.');
  const cleanCommercial = commercial === undefined ? undefined : normalizeCommercialDetails(commercial);
  const data = await call(client, cleanCommercial === undefined ? 'save_system_admin_organization_details' : 'save_system_admin_organization_commercial', { target_institute: details.institute_id, expected_version: details.version, contacts: clean, onboarding_status: onboardingStatus, ...(cleanCommercial === undefined ? {} : { commercial: cleanCommercial }) });
  if (!validDetails(data, details.institute_id) || data.onboarding_status !== onboardingStatus || JSON.stringify(data.contacts) !== JSON.stringify(clean)) {
    // JSON object key order is not significant in the database response.
    if (!validDetails(data, details.institute_id) || data.onboarding_status !== onboardingStatus || JSON.stringify(data.contacts.map(contact => [contact.name, contact.email, contact.phone, contact.title])) !== JSON.stringify(clean.map(contact => [contact.name, contact.email, contact.phone, contact.title]))) throw new Error('Saved details could not be confirmed. Reload before trying again.');
  }
  if (cleanCommercial !== undefined && (!data.commercial || !commercialDetailsMatch(normalizeCommercialDetails(data.commercial), cleanCommercial))) throw new Error('Saved billing and contract details could not be confirmed. Reload before trying again.');
  return data;
}
function validMember(data, id) {
  return data?.id === id && typeof data.version === 'string' && typeof data.confirmation_name === 'string' && !!data.confirmation_name
    && typeof data.is_self === 'boolean' && (data.suspended_at === null || (typeof data.suspended_at === 'string' && Number.isFinite(Date.parse(data.suspended_at))));
}
export async function reviewMemberStatus(client, id) {
  const data = await call(client, 'system_admin_member_status', { target_profile_id: id });
  if (!validMember(data, id)) throw new Error('Member status could not be verified.');
  return data;
}
export async function setMemberSuspended(client, review, name, suspend) {
  if (!validMember(review, review?.id) || review.is_self || name !== review.confirmation_name || typeof suspend !== 'boolean' || suspend === Boolean(review.suspended_at)) throw new Error('Check the member and type their name exactly.');
  const data = await call(client, 'set_system_admin_member_suspended', { target_profile_id: review.id, confirmation_name: name, expected_version: review.version, suspend });
  if (!validMember(data, review.id) || Boolean(data.suspended_at) !== suspend) throw new Error('The status change could not be confirmed. Reload before trying again.');
  return data;
}
export async function fetchAdminActivity(client, { cursor = null, search = '' } = {}) {
  const data = await call(client, 'system_admin_activity', { page_size: 50, before_at: cursor?.at || null, before_key: cursor?.key || null, search: search.trim().slice(0, 150) });
  if (!Array.isArray(data?.entries) || typeof data.auth_history_available !== 'boolean' || data.entries.some(entry => typeof entry.key !== 'string' || !Number.isFinite(Date.parse(entry.occurred_at)) || typeof entry.action !== 'string')) throw new Error('Activity history could not be verified.');
  if (data.next_cursor !== null && (!data.next_cursor?.key || !Number.isFinite(Date.parse(data.next_cursor.at)))) throw new Error('Activity history page could not be verified.');
  return data;
}
export const ACTIVITY_LABELS = {
  banner_created: 'Created banner', banner_updated: 'Updated banner', banner_removed: 'Removed banner',
  organization_commercial_updated: 'Updated billing and contract', organization_created: 'Created organization', organization_removed: 'Removed organization', organization_archived: 'Archived organization', organization_restored: 'Restored organization', organization_updated: 'Updated organization', organization_details_updated: 'Updated organization details',
  invitation_revoked: 'Revoked invitation', member_created: 'Created member', member_removed: 'Removed member', member_invited: 'Sent invitation', member_suspended: 'Suspended member', member_reactivated: 'Reactivated member', member_access_changed: 'Changed member access', member_scope_changed: 'Changed location access', member_role_changed: 'Changed member role', role_changed: 'Changed role definition', group_changed: 'Changed group access',
  auth_login: 'Sign-in event', auth_logout: 'Signed out', auth_mfa_code_login: 'Authenticator sign-in event', auth_invite_accepted: 'Accepted invitation', auth_user_signedup: 'Signed up', auth_user_invited: 'Auth invitation event', auth_user_deleted: 'Auth account removed', auth_user_modified: 'Auth account updated', auth_user_updated_password: 'Changed password', auth_user_recovery_requested: 'Requested password reset', auth_token_revoked: 'Revoked session',
};
