import { fetchInstituteAccess } from './instituteAccess.js';
import { fetchPaginatedRows } from './paginatedRows.js';

export async function fetchInstituteCatalog(client) {
  const access = await fetchInstituteAccess(client);
  if (!access.global) throw new Error('CheckIt administrator access required.');
  const ready = await client.rpc('portal_account_ready');
  if (ready.error || ready.data !== true) throw new Error('Complete sign-in before viewing institutes.');

  const result = await client.rpc('checkit_admin_institutes');
  let directory;
  if (!result.error) {
    if (!Array.isArray(result.data)) throw new Error('Invalid institute directory.');
    directory = result.data;
  } else {
    // A newly published website can precede the reviewed count RPC migration.
    // Only a missing endpoint may use the existing RLS-protected, name-only
    // directory. Never retry permission/session/service errors through a bypass.
    if (result.error.code !== 'PGRST202') throw result.error;
    directory = await fetchPaginatedRows(() => client.from('institutes').select('institute_id,full_name').order('full_name').order('institute_id'), 10000);
    directory = directory.map(({ institute_id, full_name }) => ({ institute_id, full_name }));
  }
  // Optional directory metadata uses the same caller token and RLS. An unavailable
  // preview never replaces a known count with an assumed zero.
  try {
    const locations = await fetchPaginatedRows(() => client.from('sensors').select('sensor_id,institute_id,area_name').order('sensor_id'), 100000);
    if (locations.some(location => !location.sensor_id || !location.institute_id)) throw new Error('Invalid location directory.');
    return directory.map(institute => {
      const matching = locations.filter(location => location.institute_id === institute.institute_id);
      const names = [...new Set(matching.map(location => location.area_name?.trim() || 'Unassigned Area').filter(Boolean))].sort((a, b) => a.localeCompare(b));
      return { ...institute, area_count: institute.area_count ?? names.length, area_names: names.slice(0, 3), location_count: institute.location_count ?? matching.length, location_label: 'Corridors' };
    });
  } catch {
    return directory;
  }
}
