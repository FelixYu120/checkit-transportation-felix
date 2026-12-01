// Navigation is filtered as well as database access. Roles come from the
// verified account's current profile, never URL parameters or user metadata.
export async function fetchInstituteAccess(client) {
  const { data: identity, error: authError } = await client.auth.getUser();
  if (authError || !identity?.user?.id) throw new Error('Sign in to view institutes.');
  const { data: profile, error } = await client.from('profile')
    .select('id,role,assigned_institute').eq('id', identity.user.id).maybeSingle();
  if (error || profile?.id !== identity.user.id) throw new Error('Institute access could not be verified.');
  const global = profile.role === 'checkit_admin';
  const instituteId = String(profile.assigned_institute || '').trim();
  if (!global && (!['viewer', 'user', 'admin', 'field_operator', 'checkit_field_operator'].includes(profile.role) || !instituteId)) {
    throw new Error('Your account has no institute access.');
  }
  return { global, instituteId };
}

export function scopeInstituteRows(access, rows = []) {
  return rows.filter(row => row.institute_id && (access.global || row.institute_id === access.instituteId));
}
