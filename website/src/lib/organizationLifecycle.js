import { fetchInstituteAccess } from './instituteAccess.js';
import { fetchInstituteCatalog } from './instituteCatalog.js';

async function authorize(client) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('System admin access required.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before managing organizations.');
}
function lifecycleError(error) {
  if (error?.code === 'PGRST202') return new Error('Organization archive setup is not finished for this platform.');
  if (error?.code === '40001') return Object.assign(new Error('This organization changed. Check it again.'), { code: 'ORGANIZATION_CHANGED' });
  if (error?.code === '42501') return new Error('System admin access is required. Protected organizations cannot be archived.');
  return new Error('The change could not be confirmed. Refresh Organizations before trying again.');
}
function validReview(data, id) {
  return !!data && data.institute_id === id && typeof id === 'string' && !!id && typeof data.confirmation_name === 'string' && !!data.confirmation_name
    && typeof data.version === 'string' && !!data.version && (data.archived_at === null || (typeof data.archived_at === 'string' && Number.isFinite(Date.parse(data.archived_at))));
}
export async function fetchOrganizationDirectory(client) {
  await authorize(client);
  const response = await client.rpc('system_admin_organization_directory');
  if (response.error?.code === 'PGRST202') return fetchInstituteCatalog(client);
  if (response.error) throw lifecycleError(response.error);
  if (!Array.isArray(response.data) || response.data.some(row => !row.institute_id || !row.full_name || !(row.archived_at === null || (typeof row.archived_at === 'string' && Number.isFinite(Date.parse(row.archived_at)))))) throw new Error('Organization directory could not be verified.');
  return response.data;
}
export async function reviewOrganizationLifecycle(client, id) {
  await authorize(client);
  const response = await client.rpc('system_admin_institute_lifecycle_status', { target_institute: id });
  if (response.error) throw lifecycleError(response.error);
  if (!validReview(response.data, id)) throw new Error('Organization status could not be verified.');
  return response.data;
}
export async function setOrganizationArchived(client, review, name, archive) {
  if (!validReview(review, review?.institute_id) || name !== review.confirmation_name || typeof archive !== 'boolean' || archive === Boolean(review.archived_at)) throw new Error('Check the organization and type its name exactly.');
  await authorize(client);
  const response = await client.rpc('set_system_admin_institute_archived', {
    target_institute: review.institute_id, confirmation_name: name, expected_version: review.version, archive,
  });
  if (response.error) throw lifecycleError(response.error);
  if (response.data?.institute_id !== review.institute_id || response.data?.archived !== archive || response.data?.full_name !== name) throw lifecycleError();
  return response.data;
}
