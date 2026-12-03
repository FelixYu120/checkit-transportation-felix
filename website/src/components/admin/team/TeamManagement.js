export const TEAM_ROLES = [
  { value: 'viewer', label: 'Viewer', description: 'View permitted dashboards and analytics. Cannot manage members or device settings.' },
  { value: 'field_operator', label: 'Field Operator', description: 'View analytics and use permitted operational tools within assigned locations. Cannot manage members.' },
  { value: 'admin', label: 'Admin', description: 'Manage custom roles within their institution and assigned locations. Invite Admins; protected admin levels remain System Admin-only.' },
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
export function parseTeamGroups(value, { allowMultiple = false } = {}) {
  const groups = [...new Set(String(value || '').split(',').map(group => group.trim()).filter(Boolean))];
  if (!allowMultiple && groups.length > 1) throw new Error('Choose one group.');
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
  { value: 'devices.operate', label: 'Manage sensor setup' },
  { value: 'assistant.use', label: 'Use AI assistant' },
  { value: 'team.roles.manage', label: 'Manage roles', capabilities: ['team.roles.assign', 'team.roles.manage'] },
  { value: 'team.groups.manage', label: 'Manage groups' },
  { value: 'team.users.invite', label: 'Invite users' },
];
export const permissionCapabilities = permission => permission.capabilities || [permission.value];
export const hasRolePermission = (permissions, option) => permissionCapabilities(option).every(value => permissions.includes(value));
export function toggleRolePermission(permissions, option, selected) {
  const capabilities = permissionCapabilities(option);
  return selected ? [...new Set([...permissions, ...capabilities])] : permissions.filter(value => !capabilities.includes(value));
}

export function customRoleForMember(workspace, memberId) {
  const assignment = workspace?.assignmentById?.get(memberId) || workspace?.role_assignments?.find(member => member.id === memberId);
  return workspace?.roleById?.get(assignment?.custom_role_id) || workspace?.custom_roles?.find(role => role.id === assignment?.custom_role_id) || null;
}
export function teamRoleChoices(workspace, instituteId, actorRole) {
  if (!instituteId || !workspace?.actor_permissions?.includes('team.roles.assign')) return [];
  const roles = (workspace?.custom_roles || []).filter(role => role.institute_id === instituteId &&
    (!workspace?.grantable_permissions || (role.permissions || []).every(permission => workspace.grantable_permissions.includes(permission))))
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
  if (!chosen.includes('analytics.read') || chosen.some(permission => !TEAM_PERMISSIONS.some(option => permissionCapabilities(option).includes(permission)))) {
    throw new Error('Choose supported role permissions. View analytics is required.');
  }
  return { name: clean, permissions: chosen };
}

export const canInviteUsers = workspace => workspace?.invite_users_version === 1 && workspace.actor_permissions?.includes('team.users.invite') === true;
export function teamInviteRoleChoices(actorRole, workspace, instituteId) {
  if (workspace && !canInviteUsers(workspace)) return [];
  const protectedChoices = actorRole === 'checkit_admin' ? [{ value: 'admin', label: 'Admin' }, { value: 'checkit_admin', label: 'System Admin' }] : actorRole === 'admin' ? [{ value: 'admin', label: 'Admin' }] : [];
  if (!workspace || actorRole === 'admin') return protectedChoices;
  const custom = (workspace.custom_roles || []).filter(role => role.institute_id === instituteId &&
    (actorRole === 'checkit_admin' || (role.permissions || []).every(permission => workspace.actor_permissions.includes(permission))))
    .map(role => ({value:`custom:${role.id}`,label:role.name}));
  return [...protectedChoices, ...custom];
}


function canManageScopedMember(actorRole, actorId, member, workspace, capability) {
  if (!member?.id || member.id === actorId || member.removal_pending || !workspace) return false;
  if (actorRole === 'checkit_admin') return true;
  if (!workspace.actor_permissions?.includes(capability) || !['viewer', 'user', 'field_operator'].includes(member.role) ||
    !workspace.institutes.some(institute => institute.id === member.assigned_institute)) return false;
  const targetPermissions = customRoleForMember(workspace, member.id)?.permissions ||
    (['viewer', 'user'].includes(member.role) ? ['analytics.read', 'reports.manage'] : ['analytics.read', 'locations.manage', 'reports.manage', 'devices.operate', 'assistant.use']);
  if (!targetPermissions.every(permission => workspace.actor_permissions.includes(permission))) return false;
  const grant = workspace.members.find(entry => entry.id === member.id);
  if (!grant) return false;
  if (workspace.can_grant_all) return true;
  const available = new Set(workspace.locations.map(place => `${place.kind}:${place.id}`));
  return grant.access_mode === 'selected' && Boolean(grant.locations?.length) &&
    grant.locations.every(place => available.has(`${place.kind}:${place.id}`));
}

export const canAssignCustomRole = (role,id,member,workspace) => canManageScopedMember(role,id,member,workspace,'team.roles.assign');
export const canManageMemberGroups = (role,id,member,workspace) => canManageScopedMember(role,id,member,workspace,'team.groups.manage');

export function memberLocationScope(member, workspace, platform = 'occupancy') {
  if (member?.role === 'checkit_admin') return { summary: 'All customer locations', locations: [], global: true };
  if (!workspace) return { summary: 'Loading location access…', locations: [], unavailable: true };
  const grant = workspace.memberById?.get(member?.id) || workspace.members?.find(entry => entry.id === member?.id);
  if (!grant || !['all', 'selected'].includes(grant.access_mode)) return { summary: 'Scope unavailable', locations: [], unavailable: true };
  const institution = workspace.institutes?.find(entry => entry.id === member.assigned_institute)?.name;
  if (grant.access_mode === 'all') return { summary: 'All locations', institution, locations: [] };
  if (!Array.isArray(grant.locations)) return { summary: 'Selected locations', locations: [], unavailable: true };
  const unique = [...new Map((grant.locations || []).map(place => [`${place.kind}:${place.id}`, place])).values()];
  const locations = unique.map(place => {
    const option = workspace.locationByKey?.get(`${member.assigned_institute}:${place.kind}:${place.id}`) || workspace.locations?.find(entry => entry.institute_id === member.assigned_institute && entry.kind === place.kind && entry.id === place.id);
    const kind = place.kind === 'campus' ? (platform === 'traffic' ? 'Area' : 'Campus') : place.kind === 'building' ? 'Building' : place.kind === 'room' ? 'Room' : 'Lane';
    return { key: `${place.kind}:${place.id}`, label: option?.label || 'Location unavailable', kind };
  });
  return { summary: locations.length ? `${locations.length} ${locations.length === 1 ? 'location' : 'locations'}` : 'No assigned locations', institution, locations };
}

export function locationParentId(place, options) {
  return place.kind === 'campus' ? place.id : options.find(option => option.kind === place.kind && option.id === place.id)?.parent_id || null;
}
export function locationAreaOptions(options) {
  const areas=new Map(options.filter(place=>place.kind==='campus').map(place=>[place.id,place]));
  for(const place of options) if(place.parent_id && !areas.has(place.parent_id)) areas.set(place.parent_id,{kind:'campus',id:place.parent_id,label:place.parent_label || 'Area'});
  return [...areas.values()].sort((a,b)=>a.label.localeCompare(b.label));
}
export function retainLocationsInAreas(locations, areaIds, options) {
  return locations.filter(place=>areaIds.includes(locationParentId(place,options)));
}


// Compare persisted fields; ordering does not change a permission or location set.
export function definitionDraftKey({ name = '', permissions = [], access_mode, locations = [] }) {
  return JSON.stringify({name,permissions:[...new Set(permissions)].sort(),access_mode,
    locations:[...new Set(locations.map(place => `${place.kind}:${place.id}`))].sort()});
}
