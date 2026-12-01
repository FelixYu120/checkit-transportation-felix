import { withProfilePhotos } from "../../Header/ProfilePhoto.js";
import { resolveTeamInviteUrl } from "./TeamInviteUrl.js";

const PROFILE_COLUMNS = ['id', 'full_name', 'email', 'role', 'department', 'assigned_institute', 'avatar_path'];

const readProfilesWithFallback = async (supabase, applyFilters) => {
  let columns = [...PROFILE_COLUMNS];
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await applyFilters(supabase.from("profile").select(columns.join(', ')));
    if (!response.error) return response;
    const missing = ['department', 'avatar_path'].find(column =>
      columns.includes(column) && String(response.error.message || '').toLowerCase().includes(column)
    );
    if (!missing) return response;
    columns = columns.filter(column => column !== missing);
    if (attempt === 2) return response;
  }
};

const normalizeRole = (role) => {
  const normalized = String(role || "viewer").trim().toLowerCase();
  return normalized === "user" ? "viewer" : normalized;
};

export const fetchInstitutionTeamMembers = async (supabase) => {
  if (!supabase) {
    throw new Error("The team directory is not available right now.");
  }

  const { data: userResult, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;

  const user = userResult?.user;
  if (!user?.id) {
    throw new Error("You must be signed in to view your team.");
  }

  const currentProfileResponse = await readProfilesWithFallback(
    supabase,
    (query) => query.eq("id", user.id).maybeSingle()
  );

  if (currentProfileResponse.error) throw currentProfileResponse.error;

  const institutionId = currentProfileResponse.data?.assigned_institute;
  const currentRole = normalizeRole(currentProfileResponse.data?.role);
  const isCheckItAdmin = currentRole === "checkit_admin";
  if (!institutionId && !isCheckItAdmin) {
    return { institutionId: null, members: [] };
  }

  const membersResponse = await readProfilesWithFallback(
    supabase,
    (query) => {
      // Only active institution assignments belong in the directory.
      const scopedQuery = isCheckItAdmin
        ? query.not("assigned_institute", "is", null)
        : query.eq("assigned_institute", institutionId);
      return scopedQuery.order("full_name", { ascending: true });
    }
  );

  if (membersResponse.error) throw membersResponse.error;
  const [pending, invitations, access] = await Promise.all([
    supabase.rpc("pending_team_account_removals"),
    ["admin", "checkit_admin"].includes(currentRole)
      ? supabase.rpc("pending_team_invitations")
      : Promise.resolve({ data: [], error: null }),
    ["admin", "checkit_admin"].includes(currentRole)
      ? supabase.rpc("team_member_access_status")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pending.error) throw pending.error;
  if (invitations.error) throw invitations.error;
  if (access.error) throw access.error;
  const members = [...(membersResponse.data || [])];
  for (const member of pending.data || []) {
    if (!members.some(existing => existing.id === member.id)) members.push({ ...member, removal_pending: true });
  }

  const pendingInvitations = new Map((invitations.data || []).map(invitation => [invitation.id, invitation]));
  const accessByMember = new Map((access.data || []).map(item => [item.id, item]));
  const directory = members.map(member => {
    const invitation = pendingInvitations.get(member.id);
    return {
      ...member,
      access_status: member.removal_pending ? null : accessByMember.get(member.id)?.access_status || (invitation ? "pending_invite" : null),
      first_signed_in_at: accessByMember.get(member.id)?.first_signed_in_at || null,
      invitation_pending: Boolean(invitation && !member.removal_pending),
      invitation_sent_at: invitation?.invitation_sent_at || null,
      invitation_expires_at: invitation?.invitation_expires_at || null,
    };
  });

  return {
    institutionId: isCheckItAdmin ? "all" : institutionId,
    currentUserId: user.id,
    currentUserRole: currentRole,
    members: await withProfilePhotos(supabase, directory)
  };
};

export const updateTeamMemberRole = async (supabase, memberId, role) => {
  if (!supabase || !memberId) throw new Error("Choose a member to update.");
  const customRoleId = String(role || "").startsWith("custom:") ? role.slice(7) : null;
  if (!customRoleId && !["admin", "checkit_admin"].includes(role)) {
    throw new Error("Choose a role you can assign.");
  }
  const { data, error } = await supabase.rpc(customRoleId ? "assign_team_custom_role" : "update_team_member_role", {
    target_profile_id: memberId,
    ...(customRoleId ? { target_role_id: customRoleId } : { new_role: role })
  });

  if (error) throw error;
  if (data?.id !== memberId || (customRoleId ? data.custom_role_id !== customRoleId || data.role !== "field_operator" : data.role !== role)) {
    throw new Error("Role change could not be confirmed. Refresh and try again.");
  }
  return data;
};

export const removeTeamMember = async (supabase, memberId) => {
  if (!supabase || !memberId) throw new Error("Choose a member to remove.");

  const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const token = sessionResult?.session?.access_token;
  if (!token) throw new Error("Sign in before removing a member.");
  const response = await fetch(resolveTeamInviteUrl(import.meta.env?.VITE_TEAM_API_URL).replace(/\/invite$/, "/remove"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ memberId }),
  });
  let result;
  try { result = await response.json(); } catch { /* A missing endpoint may serve HTML. */ }
  if (!response.ok) throw new Error(result?.error || "Account removal is unavailable. Refresh and try again.");
  if (result?.ok !== true || result?.removed !== true || result?.memberId !== memberId) {
    throw new Error("Removal could not be confirmed. Refresh and try again.");
  }
  return result;
};

export const inviteTeamMember = async (supabase, { email, role, assigned_institute, access_mode, locations, groups, custom_role_id }) => {
  if (!supabase) {
    throw new Error("The invite service is not available right now.");
  }

  const { data: sessionResult, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  const accessToken = sessionResult?.session?.access_token;
  if (!accessToken) {
    throw new Error("Sign in before inviting team members.");
  }

  const inviteUrl = resolveTeamInviteUrl(import.meta.env?.VITE_TEAM_API_URL);

  let response;
  try {
    response = await fetch(inviteUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({ email: email.trim().toLowerCase(), role, assigned_institute, access_mode, locations, groups, custom_role_id })
    });
  } catch {
    throw new Error("The invite service could not be reached. Make sure the transportation website was redeployed.");
  }

  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const responseDetail = responseText && !/<(?:!doctype|html)/i.test(responseText)
      ? responseText.slice(0, 180)
      : "";
    const error = new Error(
      payload?.error ||
      responseDetail ||
      `Invite service returned HTTP ${response.status}. Check VITE_TEAM_API_URL in Vercel.`
    );
    error.status = response.status;
    throw error;
  }

  if (payload?.ok !== true) {
    throw new Error("The invitation could not be confirmed. Please try again or contact your administrator.");
  }

  return payload;
};

export async function fetchTeamWorkspace(supabase, canManage = true) {
  const result = await supabase.rpc(canManage ? 'team_roles_workspace' : 'team_group_directory');
  const error = result.error;
  const data = canManage ? result.data : { institutes: [], locations: [], members: result.data, can_grant_all: false };
  if (error) {
    if (error.code === 'PGRST202') throw Object.assign(new Error('Team permissions setup is not finished for this platform.'), { code: 'TEAM_SETUP_REQUIRED' });
    if (error.code === '42501') throw Object.assign(new Error('Your session or permissions changed. Sign in again to load team controls.'), { code: 'TEAM_ACCESS_DENIED' });
    throw new Error('Team controls could not load. Try again.');
  }
  if (!data || !Array.isArray(data.institutes) || !Array.isArray(data.locations) || !Array.isArray(data.members)) throw new Error('Team access controls are unavailable.');
  if (canManage) {
    if (!Array.isArray(data.custom_roles) || !Array.isArray(data.role_assignments)) throw new Error('Reusable role setup is not finished for this platform.');
  } else {
    const directory = await supabase.rpc('team_role_directory');
    if (directory.error || !Array.isArray(directory.data?.roles) || !Array.isArray(directory.data?.assignments)) throw new Error('Reusable roles could not load.');
    data.custom_roles = directory.data.roles;
    data.role_assignments = directory.data.assignments;
  }
  return data;
}
export async function updateTeamMemberAccess(supabase, memberId, access) {
  const { data, error } = await supabase.rpc('update_team_member_access', {
    target_profile_id: memberId, access_mode: access.access_mode, locations: access.locations, groups: access.groups,
  });
  if (error) throw error;
  if (data?.id !== memberId || data.access_mode !== access.access_mode) throw new Error('Access change could not be confirmed.');
  return data;
}

export async function saveTeamRole(supabase, { id = null, institute_id, name, permissions, version = null }) {
  const { data, error } = await supabase.rpc('save_team_role', {
    target_role_id: id, target_institute: institute_id, role_name: name, role_permissions: permissions, expected_version: version,
  });
  if (error) throw error;
  if (!data?.id || data.institute_id !== institute_id || data.name !== name || (id && data.id !== id) || !Number.isInteger(data.version) || data.version <= (version || 0) || !Array.isArray(data.permissions) || JSON.stringify([...data.permissions].sort()) !== JSON.stringify([...permissions].sort())) throw new Error('Role could not be confirmed. Reload before retrying.');
  return data;
}
export async function archiveTeamRole(supabase, role) {
  const { data, error } = await supabase.rpc('archive_team_role', { target_role_id: role.id, expected_version: role.version });
  if (error) throw error;
  if (data?.id !== role.id || data.archived !== true) throw new Error('Role deletion could not be confirmed.');
}
