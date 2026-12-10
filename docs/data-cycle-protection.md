# Data-cycle protection implementation

December 3, 2026 mobile status update: read-only Apple checks confirm Field Teams
0.1.0 build 6 is approved and in beta testing for both existing TestFlight
groups. Native publication is complete; physical-device acceptance and mobile
source synchronization remain open. See
[the verified release record](shared-field-teams-access-and-removal.md#december-3-2026-status-verification).
This updates mobile publication status only; backup/restore activation below
is not established by a TestFlight release.

These changes are implemented and locally tested; Jonathan authorized GitHub
publication on November 30, 2026. Publication does not activate backups or apply
hosted migrations. No verified production backup or cloud restore has run.

The activation check found no R2 or backup-database secrets in either GitHub
repository and no `production-backup` environment. The available GitHub account
can push code but does not have the repository admin role. No Cloudflare browser
connection or local R2 credentials are available. The new jobs remain gated off
until storage, credentials, migrations and an initial verified run are ready.
No production records, sensor settings or TLS settings were changed.

## Implemented

- Occupancy verifies every field on every archived row, including rows beyond
  the former sample. It atomically refuses archive replacement. Candidate dates
  use the same Pacific calendar as the exporter.
- Both canonical exporters record verified manifests and reject replacement
  with different identity/range/count/size/checksum evidence. Failed manifest
  writes do not poison another day's transaction. Source deletion remains
  disabled. Transportation's older duplicate writer now uses the canonical
  guarded archive runner.
- Complete backup tooling saves the database with grants/ownership and copies
  actual Supabase Storage file bytes. It uses one database snapshot, checks for
  changed Storage metadata, verifies R2 downloads and writes a completion marker
  only after every object succeeds. Partial/corrupt runs cannot count as success.
- Database passwords use a private temporary pgpass file, not command arguments.
  Dump/download files are private and temporary. Direct archive and backup
  database connections require certificate and hostname verification.
- Backup freshness checks detect missing/stale backups and failures after the
  last success. Occupancy's job publishes its own incidents and recovery into
  its existing CheckIt-admin notification inbox after configuration and
  deployment. Another product is rejected; repeats are deduplicated.
  Transportation's own notification-bell integration is on hold and has no
  Occupancy notification credentials or delivery code.
  GitHub records workflow failures; an optional independent HTTPS webhook remains
  available. No live alert or email was sent.
- Restore tooling accepts only empty local `checkit_restore_*` databases and
  requires a read-only acceptance query and current deletion ledger. Synthetic
  local drills restore real dumps and verify rows, RLS and permissions. A restore
  containing a removed account fails acceptance instead of silently reopening
  access. This is not a completed production Supabase/Storage restore drill.
- An additive private deletion ledger records only account ID and removal time.
  Backup runs export it separately and include it in their completion manifest.
  Only current successful transactions record removals. A recovery operator must
  use the latest ledger, not merely the one in the older dump being restored.
- Browser report previews use bounded, expiring memory storage. Older IndexedDB
  copies are purged. Logout/account changes clear previews, access refresh removes
  revoked reports and generation checks block late renders after logout.
- Native Field Teams offline records migrate to OS-protected chunks with an
  atomic manifest. Existing work survives interrupted writes and remains isolated
  by account/workspace. Protected deletion tombstones prevent stale plaintext
  from restoring deleted work. Unsynced work has no new automatic expiry.
  Android OS backups are disabled in source/configuration. Native iOS build 6
  is published to TestFlight; physical-device acceptance is still required. The web preview retains
  its previous browser-storage behavior and is not Keychain-backed storage.
  Startup also migrates known legacy offline keys for other owners and
  unassigned work without transferring ownership; locked-device failures retry
  when the app becomes active.
- Transportation CSV values and headers escape formula-leading untrusted text,
  retaining numeric measurements and valid quoting/newlines.
- Brain removes credential/personal fields and redacts obvious credentials and
  email addresses from model-bound context. Context arrays are bounded, with a
  sampling notice. Model requests explicitly use `store: false`. Provider abuse
  monitoring, tracing and account-level retention still require verification;
  this is not a zero-retention guarantee.
- Both login pages include “Don't have an account? Request access”, linking to
  `/contact`. Invitation-only signup remains enforced.

## Deployment sequence

1. Finish the separately reviewed Step 3 endpoint migrations/deployments. Do not
   bulk-apply unrelated telemetry migrations.
2. In each matching product database, apply only
   `20261130050000_data_cycle_manifests.sql` and then
   `20261130060000_deleted_account_ledger.sql`, once through the reviewed process.
   They create metadata/ledger controls and do not delete historical data.
   Separately, apply `20261130070000_backup_notifications.sql` only to Occupancy,
   after its existing `20261122224042_platform_notifications.sql`. This handles
   only Occupancy alerts; do not apply it to Transportation. Each product's bell
   must handle its own alerts, and Transportation's integration is on hold.
3. Publish updated web/Brain services and the Field Teams native build through
   the existing owners. Felix handles Vercel publication. Test native migration
   on an approved device with offline work before broad rollout.
4. Configure the `production-backup` GitHub environment and the secrets below.
   Review bucket privacy and credential scope in Cloudflare before supplying
   credentials. Keep backup and archive destinations/credentials separate.
5. Run `python scripts/backup_project.py` and then `--check` in an approved
   environment. Confirm a complete manifest, all file objects, correct private
   destination and successful checks. Do not describe a skipped job as a backup.
6. After a successful manual run, enable `CHECKIT_DATA_PROTECTION_ENABLED=true`.
   The prepared workflow runs daily at 10:30 UTC. Agree recovery targets first;
   the proposed schedule and 26-hour freshness threshold are not an approved
   business recovery commitment.
7. Enable `CHECKIT_ARCHIVE_ENABLED=true` separately after checking existing R2
   archives and metadata. `scripts/archive_pending.py --dry-run` only reports
   candidate days. The active runner copies/records evidence and never deletes
   source detail. Legacy mismatched archives require investigation/new version,
   not overwrite. Metadata-writing jobs require the appropriate trusted server
   permissions; anonymous/authenticated clients receive none.
8. Perform a restore of an actual approved backup in an isolated Supabase stack,
   including Storage bytes, required cluster roles/configuration and the latest
   deletion ledger. Verify login/MFA, tenant isolation, reports and files before
   recording a production recovery commitment. The source includes a local-only
   database drill helper, not a tool for overwriting production.

## Job configuration

GitHub environment secrets:

- `BACKUP_DATABASE_URL`: approved server connection able to read all backed-up
  schemas/objects. Grant only required privileges; review RLS bypass deliberately.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`: matching project's trusted Storage
  reader; never ship the service key in the website/native app.
- `DATABASE_CA_CERT`: matching database's PEM CA certificate. The workflow writes
  it privately and supplies `PGSSLROOTCERT`; certificate/hostname checks stay on.
- `R2_ACCOUNT_ID`, `R2_BACKUP_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`:
  private backup destination, with scoped credentials.
- Optional `CHECKIT_BACKUP_ALERT_WEBHOOK`: approved HTTPS failure destination.
- `CHECKIT_NOTIFICATIONS_SUPABASE_URL` and
  `CHECKIT_NOTIFICATIONS_SERVICE_ROLE_KEY`: **Occupancy only**, pointing to its
  own notification project in its protected backup environment. The client pins
  its HTTPS destination to the existing Occupancy Supabase host and rejects
  another product. Do not configure these secrets in Transportation.
- For archive jobs: `ARCHIVE_DATABASE_URL`, `R2_ARCHIVE_BUCKET`,
  `R2_ARCHIVE_ACCESS_KEY_ID`, `R2_ARCHIVE_SECRET_ACCESS_KEY`. Scope writes to
  verified metadata and the intended archive prefix; retain the ingestion model.

Variables: `CHECKIT_DATA_PROTECTION_ENABLED` and `CHECKIT_ARCHIVE_ENABLED`
default off. `CHECKIT_BACKUP_MAX_AGE_HOURS` defaults to 26 hours. Check the runner's
PostgreSQL 17 client tools match the source server before activation. New
workflows are not activated or configured by these source changes.

Local execution also uses the archive package's existing `DATABASE_URL` and R2
environment variables. See `scripts/backup_project.py`, `archive_pending.py` and
`restore_backup_drill.py --help`. Restore checks require the latest protected
`deletions.json` or `complete.json`; replay full removal/redaction before reopening
access if the old dump contains any removed identity.

## Decisions and external work still required

- Agree retention/recovery periods. This implementation introduces no automatic
  source/history/backup deletion and does not change existing raw-reading/log
  cleanup schedules. Protect unsynced work until confirmed upload or explicit
  user removal.
- Live read-only checks now confirm both projects have database SSL enforcement
  **off**. Client connections in the new archive/backup code require verified
  TLS, but hosted enforcement must be coordinated after checking other clients.
  Do not enable a setting blindly and break an unreviewed external worker.
- PITR is off, WAL-G is reported enabled, and the API provides no listed backups
  or physical backup range. Usable hosted/off-site recovery coverage is still
  unproven. R2 credentials and configuration are unavailable locally; no actual
  production backup or cloud restore was performed.
- Felix still owns Transportation's physical credential cutover and the remaining
  legacy Occupancy enrollment. No firmware flashing was performed.
- The external Google Sheets receiver is outside these repositories. Its access
  restrictions, explicit sender authentication, sharing and retention must be
  checked with its owner. Model-provider retention/tracing settings also require
  account access. No live label submission or paid AI request was sent.
- Existing downloaded files and names baked into old image pixels/free text need
  an agreed handling policy; software cannot recall files already downloaded to
  another device. The new ledger does not retrospectively reconstruct removals
  that predate its deployment.

The original review is [data-cycle-review-2026-11-30.md](data-cycle-review-2026-11-30.md).

## Local validation completed

- Occupancy backend: 23 unit checks passed, plus 5 real local PostgreSQL checks.
  Transportation backend: 31 unit checks passed, plus 3 real local PostgreSQL
  checks. Live-service tests were excluded; other database-specific suites
  without their dedicated fixture configuration remain skipped.
- The local database drills restored synthetic rows, row-level security and
  grants from real dumps. They rejected a restored removed identity. Archive
  evidence cannot be replaced, client roles lack metadata access, Pacific date
  boundaries are consistent, and a failed archive day leaves the next usable.
- Website suites: 426 Occupancy checks and 495 Transportation checks passed
  (one existing Transportation skip). Both production web builds passed; the
  final cache/auth subset also passed after bounded legacy-cache cleanup.
- Field Teams: 117 checks, TypeScript checking and an iOS export passed,
  including interrupted-write, account-isolation and legacy-migration coverage.
- Brain: all 10 security checks passed without contacting an AI provider.
- Workflow YAML, changed website lint and whitespace checks passed.
- Additional Occupancy backup-inbox checks passed: approved-host-only
  delivery, safe errors, webhook fallback and no recovery on stale backups.
  The isolated notification regression also checks immediate alerts,
  deduplication, rejection of Transportation, recovery and CheckIt-admin-only
  visibility. Transportation's core backup checks still pass with bell delivery
  removed.

These checks do not substitute for cloud backup/restore, hosted TLS enforcement,
physical-device acceptance, or applying the reviewed production migrations.

The tracked rollout tasks are in [data-cycle-checklist.md](data-cycle-checklist.md).
