# Supabase migrations

These SQL files are additive and have not been applied to any database:

- `migrations/add_historical_archives.sql`
- `migrations/add_traffic_daily.sql`

The checkout had no prior migration history or declarative `supabase/schemas/` source of truth. Before production application, import/reconcile the authoritative history and create timestamped migration files with the installed Supabase CLI (`supabase migration new ...`) if your deployment workflow requires timestamp names. The CLI was not installed in this environment, so no filename timestamp was fabricated.

Apply only after review, preferably first to a local/staging database. Both tables enable RLS and revoke `anon`/`authenticated` table grants. No public policy is invented. A future API migration can grant narrowly scoped `SELECT` access and add matching RLS policies once the real authorization model is known.

Neither migration changes `traffic_passages`, deletes rows, or installs retention automation.

## Lean telemetry transition

See [3.1.0-lean rollout and compatibility](../docs/lean-telemetry-transition.md) for the staged schema transition, archive v1/v2 support, validation, and firmware upload commands. Migration 2 is deferred; do not apply all pending migrations automatically.


## Traffic firmware OTA (deployed December 14, 2026)

Migration `20261215025051_traffic_firmware_ota.sql` is applied to Transportation
project `tosyjcgpvmjlwubdarxl`. The UTC migration version matches hosted history.
The `traffic-device-api` Edge Function and private `traffic-firmware` bucket
are deployed. Its custom device-key authentication is implemented by the
function; `verify_jwt=false` permits those non-JWT device credentials, and
does not grant anonymous access to device commands or database RPCs.

See [Traffic OTA operations](../v2/firmware/OTA_NOTES.md) for enrollment, release
publication, assignments, windows, status reporting and the required device
bootstrap. A private SIM7080G `3.2.0-ota` release is ready; no sensor was enrolled,
assigned or updated. Device testing was explicitly deferred.

Tests: `node --test functions/traffic-device-api/handler.test.mjs` (from this
Supabase directory), `node --test tests/traffic_ota_publisher.test.mjs`, and the
rollback-only local PostgreSQL runner `tests/run_traffic_ota.py`. The database
runner requires its isolated local instance; never point fixtures at production.
Do not apply unrelated pending migrations as part of OTA work.


## Device Ops Transportation controls

Migration `20261215033448_traffic_ota_device_ops.sql` is deployed to project
`tosyjcgpvmjlwubdarxl`. The local `checkitout-device-ops` Transportation tab uses a separate Transportation
password/MFA session and the current System Admin + Manage sensor setup authority.
`traffic_ota_inventory` lists only sensors within the caller's current authorized
locations and does not return device credentials. The new Device Ops migration
permits authenticated, authorized operators to upload and read private firmware;
anonymous reads, overwrites and deletes remain blocked even under older permissive
Storage policies. Existing device-key authentication and device downloads are unchanged.

UI release publication checks the ESP image header, chip, slot size, embedded board
and version markers, embedded server credentials, and SHA-256. A retry after an
interrupted registration must match the existing private object byte for byte.
Assignments, rollback, enrollment windows and cancellation use the existing operator
RPCs and recheck authority server-side. Enrollment and queueing require explicit UI
confirmation. No sensor was enrolled or assigned while setting up the UI.

Rollback-only authorization checks: `python3 supabase/tests/run_traffic_ota_device_ops.py`
against the isolated temporary PostgreSQL test instance used by the base OTA tests.
Device Ops UI tests: `npm test`; production build: `npm run build` in the Device Ops repository.
