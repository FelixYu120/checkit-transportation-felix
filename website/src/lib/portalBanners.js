import { fetchInstituteAccess } from './instituteAccess.js';

export const BANNER_STATUSES = ['all', 'live', 'scheduled', 'ended', 'off'];
export const BUTTON_TYPES = { none: 'None', link: 'Open a link', book_call: 'Book a call', changelog: 'Changelog' };
const FIELDS = ['internal_name','tag','title','body','button_type','button_label','button_url','audience_mode','institute_ids','starts_at','ends_at','priority','enabled','dismissible','repeat_sign_in'];
export function newBanner() {
  return { id: crypto.randomUUID(), version: '0', internal_name: '', tag: '', title: '', body: '', button_type: 'none', button_label: '', button_url: '', audience_mode: 'everyone', institute_ids: [], starts_at: null, ends_at: null, priority: 0, enabled: true, dismissible: true, repeat_sign_in: false };
}
export function safeBannerUrl(value) {
  if (typeof value !== 'string' || !value || /[\\\s]/.test(value) || [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) return null;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && /^[a-z0-9.-]+$/i.test(url.hostname) ? url.href : null; } catch { return null; }
}
export function normalizeBanner(draft) {
  const clean = Object.fromEntries(FIELDS.map(key => [key, draft[key]]));
  for (const [key, limit, required] of [['internal_name',150,true],['tag',40,false],['title',60,true],['body',220,true],['button_label',60,false],['button_url',2000,false]]) {
    if (typeof clean[key] !== 'string') throw new Error('Check the banner content.');
    clean[key] = clean[key].trim();
    if (clean[key].length > limit || required && !clean[key]) throw new Error(`Check ${key.replaceAll('_',' ')}.`);
  }
  if (!Object.hasOwn(BUTTON_TYPES, clean.button_type)) throw new Error('Choose a button type.');
  if (clean.button_type === 'none') { clean.button_label = ''; clean.button_url = ''; }
  else { clean.button_url = safeBannerUrl(clean.button_url); if (!clean.button_label || !clean.button_url) throw new Error('Enter a button label and an HTTPS or internal URL.'); }
  if (!['everyone','selected'].includes(clean.audience_mode) || !Array.isArray(clean.institute_ids) || clean.institute_ids.some(id => typeof id !== 'string' || !id || id === 'rvbd290f')) throw new Error('Choose valid organizations.');
  clean.institute_ids = clean.audience_mode === 'everyone' ? [] : [...new Set(clean.institute_ids)].sort();
  if (clean.institute_ids.length > 500 || clean.audience_mode === 'selected' && !clean.institute_ids.length) throw new Error('Choose at least one organization.');
  for (const key of ['enabled','dismissible','repeat_sign_in']) if (typeof clean[key] !== 'boolean') throw new Error('Check banner settings.');
  if (!Number.isInteger(clean.priority) || Math.abs(clean.priority) > 100000) throw new Error('Enter a whole priority between -100000 and 100000.');
  for (const key of ['starts_at','ends_at']) {
    if (clean[key] === null || clean[key] === '') clean[key] = null;
    else if (typeof clean[key] !== 'string' || !Number.isFinite(Date.parse(clean[key]))) throw new Error('Enter valid schedule dates.');
    else clean[key] = new Date(clean[key]).toISOString();
  }
  if (clean.starts_at && clean.ends_at && clean.ends_at <= clean.starts_at) throw new Error('Until must be after From.');
  return clean;
}
export function bannerStatus(banner, now = Date.now()) {
  if (!banner.enabled) return 'off';
  if (banner.ends_at && Date.parse(banner.ends_at) <= now) return 'ended';
  if (banner.starts_at && Date.parse(banner.starts_at) > now) return 'scheduled';
  return 'live';
}
export function scheduleLabel(banner) {
  if (!banner.starts_at && !banner.ends_at) return 'Always';
  const format = value => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `${banner.starts_at ? format(banner.starts_at) : 'Right away'} – ${banner.ends_at ? format(banner.ends_at) : 'No end'}`;
}
async function call(client, name, input, admin = false) {
  if (admin && !(await fetchInstituteAccess(client)).global) throw new Error('System Admin access required.');
  const { data, error } = await client.rpc(name, input);
  if (error?.code === 'PGRST202') throw new Error(admin ? 'Banner setup is not finished for this platform.' : 'Announcements are unavailable.');
  if (error?.code === '40001') throw Object.assign(new Error('This banner changed. Reload before trying again.'), { code: 'RECORD_CHANGED' });
  if (error?.code === '42501') throw Object.assign(new Error(admin ? 'Active System Admin access is required.' : 'This announcement is unavailable.'), { code: 'ACCESS_DENIED' });
  if (error?.code === '22023') throw new Error('Check the banner content, audience, link and schedule.');
  if (error) throw new Error('The request could not be confirmed. Reload before trying again.');
  return data;
}
export async function fetchBanners(client) {
  const data = await call(client, 'system_admin_banners', {}, true);
  if (!Array.isArray(data?.banners) || !Array.isArray(data.organizations) || !Number.isFinite(Date.parse(data.server_now)) || data.banners.some(b => typeof b.id !== 'string' || typeof b.version !== 'string')) throw new Error('Banners could not be verified.');
  return data;
}
export async function saveBanner(client, banner) {
  const clean = normalizeBanner(banner);
  if (!banner.id || typeof banner.version !== 'string') throw new Error('Reload this banner before saving.');
  const data = await call(client, 'save_system_admin_banner', { target_banner: banner.id, expected_version: banner.version, draft: clean }, true);
  if (data?.id !== banner.id || typeof data.version !== 'string' || data.version === banner.version || JSON.stringify(normalizeBanner(data)) !== JSON.stringify(clean)) throw new Error('Saved banner could not be confirmed. Reload before trying again.');
  return data;
}
export async function removeBanner(client, banner) {
  const data = await call(client, 'remove_system_admin_banner', { target_banner: banner.id, expected_version: banner.version }, true);
  if (data?.id !== banner.id || data.removed !== true) throw new Error('Banner removal could not be confirmed. Reload before trying again.');
}
function validCustomerBanner(b) {
  return b && typeof b.id === 'string' && typeof b.version === 'string' && typeof b.title === 'string' && typeof b.body === 'string' && typeof b.tag === 'string' && typeof b.dismissible === 'boolean' && Object.hasOwn(BUTTON_TYPES,b.button_type) && (b.button_type === 'none' || typeof b.button_label === 'string' && !!safeBannerUrl(b.button_url));
}
export function verifyBannerState(data, profileId, instituteId) {
  if (data?.profile_id !== profileId || String(data.institute_id) !== String(instituteId) || !Number.isFinite(Date.parse(data.server_now)) || data.active !== null && !validCustomerBanner(data.active) || !Array.isArray(data.closed) || data.closed.some(b => !validCustomerBanner(b)) || data.next_change_at !== null && !Number.isFinite(Date.parse(data.next_change_at))) throw new Error('Announcements could not be verified.');
  return data;
}
export const fetchPortalBanners = client => call(client, 'portal_banner_state', {});
export const setBannerClosed = (client, banner, closed) => call(client, 'set_portal_banner_closed', { target_banner: banner.id, expected_version: banner.version, closed });
