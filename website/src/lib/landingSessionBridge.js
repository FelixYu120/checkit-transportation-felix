import { readMfaStatus, needsMfa } from '../components/authentication/mfa.js';
import { hasPortalAccess } from './portalAccess.js';
import { withProfilePhotos, PROFILE_UPDATED_EVENT } from '../components/Header/ProfilePhoto.js';

export function landingOrigins(configuredOrigin, development = false) {
  const origins = new Set(['https://checkit.dev', 'https://www.checkit.dev']);
  if (configuredOrigin) {
    const url = new URL(configuredOrigin);
    if (url.protocol === 'https:' || (development && ['localhost', '127.0.0.1'].includes(url.hostname))) origins.add(url.origin);
  }
  return origins;
}

// Presentation only. Dashboard routes still perform their own authorization.
export async function readLandingProfile(client) {
  if (!client) return null;
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth?.user?.id) return null;
  const user = auth.user;
  const [record, status, readiness] = await Promise.all([
    client.from('profile').select('id,full_name,role,assigned_institute,avatar_path').eq('id', user.id).maybeSingle(),
    readMfaStatus(client),
    client.rpc('portal_account_ready'),
  ]);
  if (record.error || readiness.error || readiness.data !== true || record.data?.id !== user.id
      || !hasPortalAccess(record.data) || status.user_id !== user.id || !status.ready || needsMfa(status)) return null;
  const [profile] = await withProfilePhotos(client, [record.data], { viewerId: user.id });
  const name = String(profile.full_name || '').trim();
  const words = name.split(/\s+/).filter(Boolean);
  const initials = words.length
    ? [words[0], ...(words.length > 1 ? [words.at(-1)] : [])].map(word => Array.from(word)[0]).join('').toUpperCase()
    : String(user.email || '?').slice(0, 2).toUpperCase();
  // Never share Auth sessions, user IDs, email addresses, roles or location scope.
  return { name: name || 'Your profile', initials, avatarUrl: profile.avatar_url || '' };
}

export function startLandingSessionBridge(client, { origins, host = window } = {}) {
  if (host.parent === host) return () => {};
  let parentOrigin;
  try { parentOrigin = new URL(host.document.referrer).origin; } catch { return () => {}; }
  if (!origins?.has(parentOrigin)) return () => {};
  let generation = 0;
  let active = true;
  const announce = () => {
    generation++;
    if (active) host.parent.postMessage({ type: 'checkit:session-ready' }, parentOrigin);
  };
  const receive = async event => {
    if (event.source !== host.parent || event.origin !== parentOrigin || event.data?.type !== 'checkit:session-request'
        || typeof event.data.requestId !== 'string' || event.data.requestId.length > 100) return;
    const request = ++generation;
    let profile = null;
    try { profile = await readLandingProfile(client); } catch { /* Unavailable sessions render as signed out. */ }
    if (active && request === generation) host.parent.postMessage({
      type: 'checkit:session-status', requestId: event.data.requestId, profile,
    }, parentOrigin);
  };
  host.addEventListener('message', receive);
  host.addEventListener(PROFILE_UPDATED_EVENT, announce);
  // Defer work out of Supabase's auth callback/lock.
  const subscription = client?.auth.onAuthStateChange(() => { host.setTimeout(announce, 0); }).data?.subscription;
  announce();
  return () => {
    active = false;
    generation++;
    subscription?.unsubscribe();
    host.removeEventListener('message', receive);
    host.removeEventListener(PROFILE_UPDATED_EVENT, announce);
  };
}
