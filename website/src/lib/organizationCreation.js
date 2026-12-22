import { fetchInstituteAccess } from './instituteAccess.js';

export function organizationSlug(name) {
  const slug = String(name || '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return (/^[0-9]/.test(slug) || slug === 'rvbd290f' ? `org-${slug}` : slug)
    .slice(0, 50).replace(/-+$/g, '');
}

export function validateOrganization({ name, slug }) {
  name = String(name || '').trim().replace(/\s+/g, ' ');
  slug = String(slug || '').trim().toLowerCase();
  if (name.length < 2 || name.length > 150) throw new Error('Enter an organization name between 2 and 150 characters.');
  if (slug.length < 2 || slug.length > 50 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error('Use 2–50 lowercase letters, numbers, or hyphens for the slug. Start with a letter.');
  }
  if (slug === 'rvbd290f') throw new Error('That organization slug is reserved. Choose another.');
  return { name, slug };
}

export async function createOrganization(client, draft) {
  const { name, slug } = validateOrganization(draft);
  if (!client) throw new Error('Sign in before creating an organization.');
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('Only system admins can create organizations.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before creating an organization.');
  let response;
  try {
    response = await client.rpc('create_system_admin_institute', { organization_name: name, organization_slug: slug });
  } catch {
    throw new Error('Creation could not be confirmed. Check Organizations before trying again.');
  }
  const { data, error } = response || {};
  if (error?.code === 'PGRST202') throw new Error('Organization creation is not set up for this platform yet.');
  if (error?.code === '23505') throw new Error('That organization slug is already in use. Choose another.');
  if (error?.code === '42501') throw new Error('Your system admin access changed. Sign in again.');
  if (error) throw new Error(error.code === '22023' ? error.message : 'Creation could not be confirmed. Check Organizations before trying again.');
  if (data?.institute_id !== slug || data?.full_name !== name) {
    throw new Error('Creation could not be confirmed. Check Organizations before trying again.');
  }
  return data;
}
