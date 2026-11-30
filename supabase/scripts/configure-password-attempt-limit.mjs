import { pathToFileURL } from 'node:url';

const hookUri = 'pg-functions://postgres/public/checkit_password_verification_attempt';

export function buildPasswordAttemptConfiguration(config) {
  if (config.hook_password_verification_attempt_enabled && config.hook_password_verification_attempt_uri !== hookUri) {
    throw new Error('Review the existing password-verification hook before replacing it.');
  }
  return {
    hook_password_verification_attempt_enabled: true,
    hook_password_verification_attempt_uri: hookUri,
  };
}

export async function configurePasswordAttemptLimit({ projectRef, token, apply = false, request = fetch }) {
  if (!projectRef || !token) throw new Error('Project reference and Supabase access token are required.');
  const url = `https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/config/auth`;
  async function call(options = {}) {
    const response = await request(url, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`Password hook configuration HTTP ${response.status}. Confirm Teams/Enterprise hook support and the applied migration.`);
    return response.json();
  }
  const before = await call();
  const update = buildPasswordAttemptConfiguration(before);
  const changed = Object.keys(update).filter(key => update[key] !== before[key]);
  if (apply && changed.length) await call({ method: 'PATCH', body: JSON.stringify(update) });
  if (apply) {
    const after = await call();
    if (Object.keys(update).some(key => after[key] !== update[key])) throw new Error('Password hook configuration verification failed.');
  }
  return { project: projectRef, applied: apply, changed_fields: changed, attempts: 5, window_seconds: 900, cooldown_seconds: 900 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf('--project-ref');
  if (index < 0 || !process.argv[index + 1]) throw new Error('Use --project-ref <project>.');
  console.log(JSON.stringify(await configurePasswordAttemptLimit({
    projectRef: process.argv[index + 1], token: process.env.SUPABASE_ACCESS_TOKEN, apply: process.argv.includes('--apply'),
  })));
}
