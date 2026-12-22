import { fetchInstituteAccess } from './instituteAccess.js';

async function requireSystemAdmin(client) {
  if (!client) throw new Error('Sign in before removing an organization.');
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('Only system admins can remove organizations.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before removing an organization.');
}

function removalError(error) {
  if (error?.code === 'PGRST202') return new Error('Organization removal is not set up for this platform yet.');
  if (error?.code === '42501') return new Error('System admin access is required, and protected organizations cannot be removed.');
  if (error?.code === 'P0002') return new Error('This organization is no longer available.');
  if (error?.code === '23503') return new Error('This organization still has linked data. Only empty organizations can be removed.');
  if (error?.code === '40001') return Object.assign(new Error('This organization changed. Check it again before removing it.'), { code: 'ORGANIZATION_CHANGED' });
  if (['55P03', '40P01'].includes(error?.code)) return new Error('This organization is being updated. Try checking it again.');
  if (error?.code === '22023') return new Error('Type the organization name exactly to confirm removal.');
  return new Error('Removal could not be confirmed. Refresh Organizations before trying again.');
}

function validReview(review, id) {
  return Boolean(review && typeof id === 'string' && id.length > 0 && review.institute_id === id && typeof review.confirmation_name === 'string' && review.confirmation_name.length > 0
    && typeof review.version === 'string' && review.version.length > 0
    && Array.isArray(review.blockers) && review.blockers.every(value => typeof value === 'string' && value.length > 0)
    && review.can_remove === (review.blockers.length === 0));
}

export async function reviewOrganizationRemoval(client, instituteId) {
  if (typeof instituteId !== 'string' || !instituteId) throw new Error('Choose an organization to remove.');
  await requireSystemAdmin(client);
  let response;
  try { response = await client.rpc('system_admin_institute_removal_status', { target_institute: instituteId }); }
  catch { throw new Error('The organization could not be checked. Try again.'); }
  if (response?.error) throw removalError(response.error);
  if (!validReview(response?.data, instituteId)) throw new Error('Organization removal checks could not be confirmed.');
  return response.data;
}

export async function removeOrganization(client, review, confirmationName) {
  if (!validReview(review, review?.institute_id) || !review?.institute_id || !review.can_remove) {
    throw new Error('Check that the organization is empty before removing it.');
  }
  if (confirmationName !== review.confirmation_name) throw new Error('Type the organization name exactly to confirm removal.');
  await requireSystemAdmin(client);
  let response;
  try {
    response = await client.rpc('remove_system_admin_institute', {
      target_institute: review.institute_id, confirmation_name: confirmationName, expected_version: review.version,
    });
  } catch { throw removalError(); }
  if (response?.error) throw removalError(response.error);
  if (response?.data?.removed !== true || response.data.institute_id !== review.institute_id) throw removalError();
  return response.data;
}
