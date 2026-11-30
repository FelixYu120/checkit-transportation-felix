# Password sign-in attempt limit

Status: implemented and tested locally; the migration and Auth hook have not been applied or enabled on either hosted project. Website changes are also unpublished. This feature is inactive until server activation. Supabase currently offers Password Verification Attempt hooks on Teams and Enterprise; verify each project's support before release. Do not purchase or upgrade a plan automatically.

## Policy

- Five incorrect passwords for one account within a 15-minute window start a 15-minute cooldown on the fifth failure.
- The failure window begins with its first failure. Old failures expire automatically. The cooldown ends 15 minutes after the fifth failure, including when it spans the end of the original window.
- Attempts during the cooldown are rejected and do not extend it. A correct password is also rejected during that period. After expiration the next attempt starts fresh; a correct password outside the cooldown clears the count.
- The database owns the counter and clock. Refreshing, clearing browser storage, using another browser, or calling the password endpoint directly does not bypass an enabled hook. Email aliases/case resolve to Supabase's user ID before counting.
- Existing sessions are preserved: every hook rejection explicitly sets `should_logout_user: false`. Recovery emails and authenticator verification have separate existing controls. A password reset does not shorten an active cooldown.
- Unknown emails retain Supabase's normal invalid-credentials response. There is no public API for querying attempt counts or resetting them. Network errors are not counted because only Auth's verified password result enters the hook.

The website displays a short error and a `Try again in 15:00` button based on the server's remaining seconds. It re-enables automatically when the timer expires and requires another explicit submission. A newly opened page learns any remaining wait from its next server response. This display is supplemental; enforcement is entirely in Supabase.

An account-wide cooldown can temporarily block a legitimate owner when someone deliberately submits wrong passwords. The fixed 15-minute duration cannot be extended by requests during the lock. Supabase's existing IP rate limits remain in place. This feature does not replace MFA or bot protection.

## Release

1. Verify Teams/Enterprise password-hook support on each project and review any existing password-verification hook. The configuration script refuses to replace a different active hook. Do not change unrelated Auth hooks or rate limits.
2. Apply only `supabase/migrations/20261130020000_password_attempt_limit.sql` to the intended project using the established migration process. Do not apply unrelated pending migrations. The migration creates an Auth-only function and private counter table; it is dormant until the hook is enabled.
3. Felix publishes the updated website bundle. No new frontend environment variables are needed. The backend hook also covers any other clients using this Supabase project, including older website builds; those clients show the hook's plain error message.
4. Enable **Authentication → Hooks → Password Verification Attempt** using the Postgres function `public.checkit_password_verification_attempt`. Its URI is `pg-functions://postgres/public/checkit_password_verification_attempt`.

Alternatively, with a Supabase management token already supplied securely in the environment, inspect the two-field Auth configuration change before applying it:

```sh
node supabase/scripts/configure-password-attempt-limit.mjs --project-ref <project-ref>
node supabase/scripts/configure-password-attempt-limit.mjs --project-ref <project-ref> --apply
```

The script reads `SUPABASE_ACCESS_TOKEN`, changes only the password-hook enablement and URI, and verifies the saved settings. It does not apply the migration, upgrade billing, print credentials, or modify email/session/MFA settings. A dry run does not verify plan entitlement or that the SQL migration exists. Do not report protection as active until both the migration and hook configuration are verified. Keep controlled sign-in checks in a staging project; do not intentionally lock real members out as a test.

To roll back enforcement, disable only this password-verification hook. Leave the private table/function in place until dependent configuration is removed. Do not clear sessions or modify users.

## Local verification

```sh
python3 supabase/tests/run_password_attempt_limit.py
node --test supabase/tests/password_attempt_configuration.test.mjs
# From the website directory:
node --test src/components/authentication/*.test.js
```

The SQL runner creates a fresh PostgreSQL cluster in a temporary local directory, listens only on a local Unix socket, and shuts it down/removes it afterward. It accepts `--postgres-bin` when PostgreSQL is installed elsewhere. It has no hosted credentials or network database target. Tests cover the threshold, window expiration, automatic cooldown reset, successful verification, unextended locks, cross-account isolation, restricted permissions, malformed events, account deletion, and 12 simultaneous failures. Website tests cover countdown expiration, suppression of retries, email normalization, a different account, returning to sign-in, and network errors. Configuration tests cover dry runs, conflicting hooks, verified writes and activation failures.

References: [Supabase Auth Hooks and plan availability](https://supabase.com/docs/guides/auth/auth-hooks), [Password Verification Hook](https://supabase.com/docs/guides/auth/auth-hooks/password-verification-hook), [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits).
