const getEnv = (...keys) => keys.map((key) => String(process.env[key] || "").trim()).find(Boolean) || "";

const SUPABASE_URL = getEnv("SUPABASE_URL", "VITE_SUPABASE_URL", "VITE_TRANSPORTATION_SUPABASE_URL").replace(/\/$/, "");
const SUPABASE_SERVICE_KEY = getEnv(
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY",
  "SUPABASE_SERVICE_ROLE",
  "SUPABASE_KEY"
);


const APP_PUBLIC_URL = (
  getEnv("APP_PUBLIC_URL", "TRANSPORTATION_APP_PUBLIC_URL") ||
  (getEnv("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${getEnv("VERCEL_PROJECT_PRODUCTION_URL")}` : "https://checkit-transportation-felix.vercel.app")
).replace(/\/$/, "");

const normalizeRole = (role) => {
  const normalized = String(role || "viewer").trim().toLowerCase();
  return normalized === "user" ? "viewer" : normalized;
};




const getBearerToken = (req) => {
  const header = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] || "";
};

const readJsonBody = async (req) => {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body) > 32768) throw Object.assign(new Error("Invitation request is too large."), { status: 413 });
    try { return JSON.parse(req.body || "{}"); } catch { throw Object.assign(new Error("Invalid invitation request."), { status: 400 }); }
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += data.length;
    if (bytes > 32768) throw Object.assign(new Error("Invitation request is too large."), { status: 413 });
    chunks.push(data);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  try { return raw ? JSON.parse(raw) : {}; } catch { throw Object.assign(new Error("Invalid invitation request."), { status: 400 }); }
};

export async function callSupabase(path, { method = "GET", token = SUPABASE_SERVICE_KEY, body, query, headers = {} } = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    throw new Error("Supabase admin configuration is missing.");
  }

  const url = new URL(`${SUPABASE_URL}${path}`);
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, value);
  });

  const response = await fetch(url, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  if (!response.ok) {
    const message = payload?.msg || payload?.message || payload?.error_description || payload?.error || "Supabase request failed.";
    const error = new Error(message);
    error.status = response.status;
    error.code = payload?.code;
    throw error;
  }

  return payload;
}

async function getProfileById(userId) {
  const rows = await callSupabase("/rest/v1/profile", {
    query: {
      id: `eq.${userId}`,
      select: "id,email,role,assigned_institute",
      limit: "1",
    },
  });

  return Array.isArray(rows) ? rows[0] : null;
}

async function getProfileByEmail(email) {
  const rows = await callSupabase("/rest/v1/profile", {
    query: {
      email: `ilike.${email.replace(/[\\%_]/g, "\\$&")}`,
      select: "id,email,role,assigned_institute",
      limit: "1",
    },
  });

  return Array.isArray(rows) ? rows[0] : null;
}

async function upsertInviteProfile({ userId, email, role, assignedInstitute }) {
  return callSupabase("/rest/v1/profile", {
    method: "POST",
    query: { on_conflict: "id" },
    headers: {
      Prefer: "resolution=merge-duplicates,return=representation",
    },
    body: [{
      id: userId,
      email,
      role,
      assigned_institute: assignedInstitute || null,
    }],
  });
}

async function getInviteAuthUser(profile, email) {
  const payload = await callSupabase(`/auth/v1/admin/users/${encodeURIComponent(profile.id)}`);
  const user = payload?.user || payload;
  if (user?.id !== profile.id || String(user.email || "").toLowerCase() !== email) {
    const error = new Error("The member's login does not match their profile. Contact an administrator.");
    error.status = 409;
    throw error;
  }
  return user;
}

async function sendPendingInvitationEmail(user, email, actorId, invitationPlanId) {
  const delivery = await callSupabase('/rest/v1/rpc/authorize_invitation_delivery', {
    method: 'POST', body: { actor_profile_id: actorId, target_profile_id: user.id, invitation_plan_id: invitationPlanId },
  });
  if (delivery.setup_required !== true) {
    throw Object.assign(new Error('User already has an account.'), {status: 409});
  }
  const confirmed = Boolean(user.email_confirmed_at);
  const sent = await callSupabase(confirmed ? "/auth/v1/otp" : "/auth/v1/invite", {
    method: "POST",
    query: { redirect_to: new URL("/signup", APP_PUBLIC_URL).href },
    body: confirmed ? { email, create_user: false } : { email },
  });
  if (!confirmed && (sent?.id || sent?.user?.id) !== user.id) {
    const error = new Error("The invitation service did not confirm an account. Please try again.");
    error.status = 502;
    throw error;
  }
  await callSupabase('/rest/v1/rpc/record_invitation_delivery', {
    method: 'POST', body: { actor_profile_id: actorId, target_profile_id: user.id, delivery_started_at: delivery.delivery_started_at },
  });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Allow", "POST, OPTIONS");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed." });
  }

  try {
    const accessToken = getBearerToken(req);
    if (!accessToken) {
      return res.status(401).json({ error: "Sign in before inviting team members." });
    }

    const body = await readJsonBody(req);
    if (Buffer.byteLength(JSON.stringify(body || {})) > 32768) return res.status(413).json({ error: "Invitation request is too large." });
    const email = String(body?.email || "").trim().toLowerCase();
    const requestedRole = normalizeRole(body?.role || 'admin');
    const requestedCustomRoleId = body?.custom_role_id || null;
    if (requestedCustomRoleId && (typeof requestedCustomRoleId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedCustomRoleId) || requestedRole !== 'field_operator')) {
      return res.status(400).json({ error: 'Choose a valid custom role.' });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address." });
    }

    const currentUser = await callSupabase("/auth/v1/user", { token: accessToken });
    if (await callSupabase("/rest/v1/rpc/portal_account_ready", {method:"POST", token:accessToken, body:{}}) !== true) {
      return res.status(403).json({ error: "Complete sign-in before inviting team members." });
    }
    const currentProfile = currentUser?.id ? await getProfileById(currentUser.id) : null;
    const currentRole = normalizeRole(currentProfile?.role);
    const isCheckItAdmin = currentRole === "checkit_admin";
    const isInstitutionAdmin = currentRole === "admin";
    const authority = await callSupabase('/rest/v1/rpc/team_permission_status', { method: 'POST', token: accessToken, body: {} });
    if (authority?.invite_users_version !== 1 || authority.access_version !== 2 || authority.profile_id !== currentUser?.id || normalizeRole(authority.role) !== currentRole || !Array.isArray(authority.permissions)) {
      return res.status(503).json({ error: 'Invitation permissions setup is not finished for this platform.' });
    }
    if (!authority.permissions.includes('team.users.invite')) {
      return res.status(403).json({ error: 'Invite users permission is required.' });
    }
    const isDelegate = !isCheckItAdmin && !isInstitutionAdmin;
    const allowedRoles = isCheckItAdmin
      ? new Set(["checkit_admin", "checkit_field_operator", "admin", "field_operator", "viewer"])
      : new Set(isInstitutionAdmin ? ['admin'] : ['field_operator', 'viewer']);
    if (!allowedRoles.has(requestedRole)) {
      return res.status(403).json({ error: "You cannot invite a member with that role." });
    }

    if (isInstitutionAdmin && requestedCustomRoleId) return res.status(403).json({ error: 'Only System Admins can assign custom roles.' });

    if (isDelegate && (!['viewer','field_operator'].includes(currentRole) || !['viewer','field_operator'].includes(requestedRole))) return res.status(403).json({ error: 'Choose an institution role within your invitation authority.' });

    const assignedInstitute = isCheckItAdmin
      ? (body?.assigned_institute || currentProfile?.assigned_institute || null)
      : currentProfile?.assigned_institute;
    if (!assignedInstitute && !isCheckItAdmin) {
      return res.status(400).json({ error: "Your profile is not assigned to an institution." });
    }

    const existingProfile = await getProfileByEmail(email);
    if (req.body?.resend_profile_id != null) {
      if (typeof req.body.resend_profile_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.body.resend_profile_id)) return res.status(400).json({ error: 'Choose a valid pending invitation.' });
      if (existingProfile?.id !== req.body.resend_profile_id || existingProfile.assigned_institute !== req.body.assigned_institute || normalizeRole(existingProfile.role) !== requestedRole) return res.status(409).json({ error: 'This invitation changed. Reload it before resending.' });
    }
    if (existingProfile?.id) {
      if (req.body?.new_member_only === true) return res.status(409).json({ error: 'This email already belongs to a member. Manage their access through their member profile.' });
      if (requestedRole === 'checkit_admin' && normalizeRole(existingProfile.role) !== 'checkit_admin') {
        return res.status(409).json({ error: 'This email already belongs to a member. Change their role through their member profile.' });
      }
      if (!isCheckItAdmin && (!assignedInstitute || (existingProfile.assigned_institute && existingProfile.assigned_institute !== assignedInstitute))) {
        return res.status(409).json({ error: "A user with that email already exists in the platform." });
      }

      if (!isCheckItAdmin && ["checkit_admin", "checkit_field_operator"].includes(normalizeRole(existingProfile.role))) {
        return res.status(403).json({ error: "You cannot change this account's team access." });
      }
      if (!existingProfile.assigned_institute && normalizeRole(existingProfile.role) !== 'checkit_admin') {
        return res.status(409).json({error: 'Finish removing this account before inviting again.'});
      }
      if (isInstitutionAdmin && normalizeRole(existingProfile.role) !== 'admin') return res.status(403).json({ error: 'Regular Admins can only send Admin invitations.' });
      const authUser = await getInviteAuthUser(existingProfile, email);
      const reservation = await callSupabase('/rest/v1/rpc/reserve_team_invitation', {
        method: 'POST', token: accessToken,
        body: { invite_email: email, invite_role: existingProfile.role, target_institute: existingProfile.assigned_institute,
          resend_profile_id: existingProfile.id },
      });
      if (!reservation?.id) return res.status(503).json({ error: 'Invitation access could not be verified.' });
      await sendPendingInvitationEmail(authUser, email, currentUser.id, reservation.id);
      return res.status(200).json({ok: true, email, role: normalizeRole(existingProfile.role), redirectTo: new URL('/signup', APP_PUBLIC_URL).href});
    }

    if (isDelegate && (requestedRole !== 'field_operator' || !requestedCustomRoleId)) return res.status(403).json({ error: 'Choose an institution role within your invitation authority.' });

    const reservation = await callSupabase('/rest/v1/rpc/reserve_team_invitation', {
      method: 'POST', token: accessToken,
      body: { invite_email: email, invite_role: requestedRole, target_institute: assignedInstitute,
        access_mode: body?.access_mode ?? 'all', locations: body?.locations ?? [], groups: body?.groups ?? [], ...(requestedCustomRoleId ? { custom_role_id: requestedCustomRoleId } : {}) },
    });
    if (!reservation?.id || (requestedCustomRoleId && (reservation.custom_role_id !== requestedCustomRoleId || reservation.role !== 'field_operator'))) return res.status(503).json({ error: 'Invitation access could not be verified.' });
    const delivery = await callSupabase('/rest/v1/rpc/authorize_invitation_delivery', {
      method: 'POST', body: { actor_profile_id: currentUser.id, target_profile_id: null, invitation_plan_id: reservation.id },
    });
    const redirectTo = new URL('/signup', APP_PUBLIC_URL).href;
    let invitedUser;
    try {
      invitedUser = await callSupabase('/auth/v1/invite', {
        method: 'POST', query: {redirect_to: redirectTo},
        body: {email, data: {role: requestedRole, assigned_institute: assignedInstitute, invited_by: currentUser.id, team_invitation_plan: reservation.id}},
      });
    } catch (error) {
      // An existing identity must be removed through the removal protocol,
      // never silently reattached to a new invitation.
      if (/already.*(?:registered|exists)/i.test(error.message || '')) {
        return res.status(409).json({error: 'Finish removing this account before inviting again.'});
      }
      throw error;
    }
    const user = invitedUser?.user || invitedUser;
    if (!user?.id || String(user.email || '').toLowerCase() !== email) {
      return res.status(502).json({error: 'Invitation could not be confirmed.'});
    }
    const savedProfiles = await upsertInviteProfile({userId: user.id, email, role: requestedRole, assignedInstitute});
    if (!savedProfiles?.some(profile => profile.id === user.id && profile.role === requestedRole && (profile.assigned_institute || null) === (assignedInstitute || null))) {
      return res.status(409).json({error: 'Invitation could not be confirmed.'});
    }
    await callSupabase('/rest/v1/rpc/record_invitation_delivery', {
      method: 'POST', body: {actor_profile_id: currentUser.id, target_profile_id: user.id, delivery_started_at: delivery.delivery_started_at},
    });
    return res.status(200).json({ok: true, email, role: requestedRole, redirectTo});
  } catch (err) {
    console.error("Transportation Invite Error:", err);
    if (err.code === 'PGRST202' || err.code === '42883') return res.status(503).json({ error: 'Invitation permissions setup is not finished for this platform.' });
    if (err.code === 'P0429') {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Invite limit reached. Wait before trying again.' });
    }
    const emailLimit = err.code === 'over_email_send_rate_limit';
    const senderMissing = err.code === 'email_address_not_authorized';
    return res.status(senderMissing ? 503 : err.status || 500).json({
      error: emailLimit ? 'Invite email limit reached. Try again later.'
        : senderMissing ? 'Invite email sending is not configured.'
        : err.message || "Invite could not be sent.",
    });
  }
}
