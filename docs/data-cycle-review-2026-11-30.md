# Full Data Cycle Protection review — November 30, 2026

Implementation update: software remediation is now prepared locally. See
[data-cycle-protection.md](data-cycle-protection.md) for completed changes, tests
and remaining deployment/external work. The findings below record the original
review; they are not a claim that the new code is already deployed.

## Outcome and scope

Step 4 remains open. There are useful protections in place, but complete recovery,
archive integrity, local-data cleanup and downstream retention have not yet been
demonstrated. This is a review and work list, not a production remediation release.

Reviewed Occupancy and Transportation source, archive/backup tools, browser
reports and exports, Field Teams offline storage, Brain's AI requests, account
removal, and available hosted Supabase metadata. Fetched current GitHub refs:
Occupancy `ff4252c` and Transportation `c6b2a7f` differ from the local reviewed
security commits only in packaging/configuration and a firmware header include;
they add no data-cycle protections. Brain is `843cef9`; Field Teams is `cd3fa43`.

No production data was modified, deleted, restored or downloaded. No billable AI
request was sent. Source-only findings below are distinguished from live checks.
R2 settings, external job schedules, actual restore history, downstream Google
Sheets access and the installed mobile build could not be verified.

## Data inventory to formalize

| Data | Copies and destinations to cover |
| --- | --- |
| Sensor observations and health | Firmware queues/journals, ingest API, Supabase raw/detail/summary tables, archives, downloaded CSV/PDF, selected AI payloads |
| Accounts and profile photos | Supabase Auth/profile/session/factor tables, private Storage objects, temporary signed URLs, reports and member views, database/file backups |
| Installation records and counting sessions | Mobile offline queues and metadata caches, database records, the labels Edge Function and external Google Sheet |
| Reports and conversations | Saved reports, versions/comments/actions, embedded screenshots, browser IndexedDB previews, session chat storage, downloads and provider-side logs |
| Operational evidence | Ingest logs, provider logs, archive manifests, backup results, restore results and deletion records |

For each class, assign an owner, permitted users/providers, retention period,
backup coverage, deletion behavior and a recovery target. Do not assume the same
retention period is appropriate for measurements, credentials, profile photos,
customer reports and diagnostic logs.

## Priority 1 — establish recoverability

### 1. Confirm and automate complete backups

**Live:** both Supabase backup-list responses reported PITR disabled and zero
listed logical-backup entries. This does **not** prove that physical or external
backups are absent. Physical backup date ranges and external R2 backup history
remain unverified. The follow-up live check was not executed because automatic
approval review hit a usage limit.

**Source:** Transportation has a manual full-database dump script; no scheduled
full-backup workflow was found in these repositories. Occupancy has archive
tools, which do not substitute for a full database/account/configuration backup.
An externally configured scheduler may exist and needs verification.

Work:

- Decide acceptable data loss and recovery time for each product.
- Verify the actual hosted physical-backup window and the latest successful
  off-site backup. Choose a scheduled strategy that meets those targets.
- Back up database contents plus Storage files, including profile photos and
  retained firmware. Supabase database backups cover Storage metadata, not file
  bytes: [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups).
- Document recovery of Auth settings, required roles/grants, migrations, Edge
  Function source/configuration and server secrets through a protected process.
- Record completion, age, checksum and failure status; alert on missed backups.

### 2. Perform an actual isolated restore drill

`scripts/backup_full_database_to_r2.py` verifies the uploaded/downloaded dump
checksum and runs `pg_restore --list`. Listing a dump does not demonstrate that
the application can recover. Its `--no-acl` and `--no-owner` options omit grants
and ownership information; restore instructions must deliberately reconstruct
these, particularly SECURITY DEFINER function owners and client permissions.
See [PostgreSQL pg_dump documentation](https://www.postgresql.org/docs/current/app-pgdump.html).

Restore a representative backup into an isolated environment, restore its file
objects and security configuration, and test login, MFA, institution isolation,
reports, sensor history and archives. Record elapsed recovery time and evidence.
Do not restore over production as a test.

The dump script also passes the full database connection string in subprocess
arguments and retains its local dump. Use a protected credential mechanism,
avoid printing a failed command containing credentials, set private file
permissions and define cleanup for local backup artifacts before automation.

## Priority 2 — finish archive integrity and retention

### 3. Establish recorded archive coverage

**Live:** Occupancy has no `public.historical_archives` relation; Transportation
has the relation but zero manifest rows. This establishes a missing central
coverage record, not the absence of files in R2.

**Source:** exporters return verification results, but they do not persist the
proposed building/uploaded/verified lifecycle to that table. Repository deployment
notes describe scheduling, manifest writes, concurrency controls and alerting as
remaining work. Implement these and reconcile any existing R2 objects against
their source before treating them as verified coverage.

Keep retention deletion blocked until a manifest proves coverage for the exact
records and dependencies have been tested. The current refusal to delete detail
data is a useful safety control, not a completed retention pipeline.

### 4. Strengthen Occupancy verification and prevent archive overwrite races

**Reproduced offline:** the current Occupancy verifier accepted an archive in
which row 11's `people_count` was changed while the default first 10 sampled rows
were unchanged. Both files had matching checksums, identities, counts and time
ranges. A changed sampled row was correctly rejected. Thus transfer integrity
is checked, but all source field values are not compared.

Compare every required field on every row, using the existing float tolerance.
Transportation already uses full-row field verification.

Occupancy also checks object existence before an unconditional upload. Two
writers can race and overwrite the same object key. Use conditional object
creation, as Transportation already does, and review R2 credential scope,
public access, lifecycle rules and retention locks. R2 settings were not
accessible during this review. Provider encryption is distinct from protection
against deletion: [R2 security](https://developers.cloudflare.com/r2/reference/data-security/),
[bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/).

### 5. Approve a retention policy across all copies

Current source policies include 90-day Occupancy archive eligibility and
seven-day Transportation detail eligibility; neither authorizes automatic
deletion in the supplied retention implementation. Occupancy raw readings have
a different cleanup policy: processed readings after 24 hours and unprocessed
readings after seven days. Ingest logs have a 14-day cleanup policy; notification
events have a 90-day policy. The hosted cron schedules match the source cleanup
times, but successful recent job execution was not verified.

Decide whether raw data is needed for research/reprocessing; alert before an
outage reaches the unprocessed-data expiry. Define expiry for archives, backup
snapshots, photos, reports, offline work, AI/provider logs and labels. Preserve
required company records and aggregates according to the agreed policy.

## Priority 3 — protect local copies, exports and deletion

### 6. Add expiry and cleanup for browser/mobile data

Browser report previews are account-keyed, which limits accidental account
mixing, but remain in IndexedDB after logout. The cache evicts by a 48-image
count, with no time-based expiry or logout purge. Add expiry and cleanup on
logout, account removal and revoked report access; include in-flight writes.

Mobile credentials use SecureStore/Keychain, which is a useful existing control.
Offline placements, counting sessions and Transportation metadata use
account/workspace-scoped AsyncStorage and remain on the device after logout.
AsyncStorage is not application-level encrypted storage:
[React Native security documentation](https://reactnative.dev/docs/security).
Classify those records, encrypt sensitive offline payloads where needed, and
set an expiry/explicit cleanup policy without silently discarding unsynced work.
The Android source permits OS backup; verify backup exclusion rules and actual
release behavior before claiming sensitive caches cannot be copied or restored.

### 7. Fix Transportation spreadsheet exports

**Reproduced using the actual serializer:** an untrusted sensor name `=1+1`
is emitted as a formula-leading CSV field. Occupancy's newer shared serializer
already prefixes such text safely. Apply equivalent protection to Transportation
values and headers while preserving numeric types. See
[OWASP CSV injection guidance](https://wstg.owasp.org/latest/11-Injection/20-CSV_Injection/).

Document who may export reports/data and where downloaded files may be kept.
Removing online access cannot reliably recall a CSV/PDF already saved to
someone else's device.

### 8. Extend account-deletion handling to retained copies

Existing removal code revokes membership, deletes personal photo objects through
Storage, removes the Auth identity and cascading sessions/factors/profile,
reassigns company records and scrubs structured references in reports. Preserve
that behavior.

The lifecycle still needs rules for browser/mobile caches, older backup copies,
downloaded files, external labels and AI/provider logs. Restore procedures must
reapply relevant deletion/revocation records before reopening access so a backup
does not resurrect removed accounts. Structured string replacement also cannot
reliably anonymize names embedded in free text or baked into a report thumbnail;
handle these representations deliberately.

## Priority 4 — confirm transfer and downstream controls

### 9. Verify database TLS and downstream data handling

Supabase HTTP APIs use HTTPS, firmware keeps certificate validation enabled,
and both databases report SSL support on. That does not establish mandatory
SSL or certificate/hostname verification for direct database clients. Archive
connections accept the supplied DSN without enforcing `verify-full`. Verify
client configuration and hosted enforcement before changing settings, since
existing workers may need updates: [Supabase SSL guidance](https://supabase.com/docs/guides/platform/ssl-enforcement).
The follow-up hosted enforcement check was blocked by automatic approval review.

When LLM mode is enabled, Brain sends user queries, query metadata, location/time
context and selected measurement rows to its model provider. Minimize these
payloads and verify the actual provider-account retention/tracing settings.
Do not equate API data not being used for model training with zero retention:
[OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data).

The labels Edge Function sends telemetry and labels to a Google Apps Script
receiver. Its outbound request supplies no separate authentication header or
signature. The receiver's source, access settings and any URL-query credential
were unavailable; unauthorized writes have not been demonstrated. Verify the
receiver, add explicit authentication/replay protection where missing, restrict
spreadsheet sharing and align label retention/deletion with the main system.

## Prerequisite from Step 3

The hosted metadata still records neither new endpoint migration. Finish the
reviewed deployment and sensor-credential cutovers from
[the endpoint authorization review](endpoint-authorization.md). Step 4 cannot
protect the full lifecycle while anonymous telemetry routes remain available.

## Validation and completion criteria

- Existing Parquet tests: two Occupancy and three Transportation checks passed.
- Offline diagnostic reproduced the unsampled Occupancy archive-value mismatch.
- Offline execution of Transportation's actual serializer reproduced the CSV
  formula issue. No spreadsheet file was opened or live data exported.
- Read-only Supabase checks covered backup-list metadata, buckets, manifest
  existence/counts, cron schedules and deletion-function definitions.
- Full archive suite and actual restores were not run; the local environment
  lacks the database-driver dependency and live archive credentials.

Close Step 4 after approved retention rules exist; fresh complete backups and
an isolated restore pass are recorded; archive coverage and immutability are
verified; export/local-cache issues are fixed; deletion covers the agreed copies;
and TLS/provider/storage settings plus Step 3 deployment are verified.

No production settings, sensors, users, records, jobs or backups were changed.
