# Full Data Cycle Protection checklist

Checked items mean code is implemented and locally tested, unless explicitly
marked as authorization. They do not mean it is deployed. No production backup,
notification, database migration or bucket change has been performed. GitHub
publication is authorized; backup activation remains pending storage/credentials.

## Completed locally

- [x] Verify every Occupancy archive row and prevent archive overwrites, so an
  archive cannot silently lose or replace readings.
- [x] Record verification evidence for both products and isolate failed days, so
  one failure does not stop the remaining archive work. Keep source deletion off.
- [x] Back up database records, security permissions and uploaded file bytes;
  verify the copied objects before marking a run complete.
- [x] Require verified TLS for new archive/backup connections and keep database
  passwords out of command arguments.
- [x] Detect missing, overdue and failed backups when the checker runs.
- [x] Connect Occupancy's backup job to its own admin notification bell in code,
  with one incident and one notice after recovery. Reject other products.
- [x] Remove the Transportation-to-Occupancy route; hold Transportation's own
  notification-bell integration until requested.
- [x] Keep an optional independent webhook alert path for failures when the
  product's inbox cannot be reached. No destination was configured or messaged.
- [x] Prepare a private account-removal ledger and restore checks, so recovery
  cannot silently reopen access for identities removed since an old backup.
- [x] Test real dump/restore of synthetic local data, row-level security and
  grants. Verify that a restored removed identity fails acceptance.
- [x] Remove persistent browser report-image caching, expire memory previews and
  clear them on logout/account changes or report-access revocation.
- [x] Move native Field Teams offline work into OS-protected storage, preserve
  unsynced work on failure and migrate legacy keys without changing ownership.
- [x] Disable Android OS backups in native source/configuration.
- [x] Escape formula-leading text in Transportation CSV downloads, so spreadsheet
  apps treat exported labels as text. Keep real numeric measurements numeric.
- [x] Reduce model-bound personal/credential fields and request `store: false`.
- [x] Add “Don't have an account? Request access” linking to `/contact` on both
  login pages.
- [x] Run the relevant backend, database, website, mobile and Brain checks/builds.

## Publish and database setup

- [x] Jonathan authorized pushing the reviewed Occupancy, Transportation,
  Field Teams and Brain changes on November 30, 2026.
- [ ] Verify the released commit on GitHub and the matching service deployment.
- [ ] Finish the earlier Step 3 endpoint deployments/migrations. Follow
  [endpoint-authorization.md](endpoint-authorization.md), rather than bulk-running
  unrelated migrations.
- [ ] Apply `20261130050000_data_cycle_manifests.sql` and
  `20261130060000_deleted_account_ledger.sql` in each matching product database.
- [ ] Apply `20261130070000_backup_notifications.sql` **only in Occupancy**, after
  the existing platform-notifications migration. Preserve existing admin-only
  inbox visibility.
- [ ] Publish websites through Felix and deploy Brain through the usual owners.
- [x] Release the updated native Field Teams build. Read-only December 3, 2026
  checks confirm build 6 is approved and in both TestFlight groups; see
  [shared-field-teams-access-and-removal.md](shared-field-teams-access-and-removal.md#december-3-2026-status-verification).
- [ ] Publish the shared-authority/profile source edits used for build 6 to the
  mobile repository. Remote main remains `2862a32`; those edits are local.
- [ ] On a physical phone, verify offline migration, interrupted/locked-device
  writes, account switching, logout, upload retry and successful sync before
  broad rollout. Verify unsynced records remain recoverable by their owner.
- [ ] Check deployed login links, logout/report-preview cleanup and CSV exports.

## Backup location and activation

- [ ] Choose and record the actual private Cloudflare R2 backup bucket for each
  product. **No new bucket or production backup has been created by this work.**
- [ ] Verify public access is disabled, restrict operator access and use scoped
  credentials. Keep archive credentials/destinations separate from backups.
- [ ] Configure the `production-backup` environment in both GitHub repositories.
  Fill in the secrets listed in [data-cycle-protection.md](data-cycle-protection.md),
  including the database CA certificate. Never put them in frontend/native code.
- [ ] Run a manual backup and freshness check for each product. Confirm database,
  uploaded files and the final verification manifest are present and private.
- [ ] Record the real R2 account and bucket names in the protected operations
  inventory. Navigate Cloudflare → R2 → chosen bucket → the prefix below.
- [ ] Agree backup frequency, acceptable data-loss window, recovery time and
  backup retention. The proposed daily schedule/26-hour check is not yet an
  agreed recovery commitment.
- [ ] Enable `CHECKIT_DATA_PROTECTION_ENABLED=true` only after the manual run
  succeeds. Confirm the scheduled job actually executes and produces fresh data.
- [ ] Set up an independent freshness/watchdog check for a missed or disabled
  scheduled job. A job that never runs cannot report its own absence.

Planned object layout (the bucket name is still to be configured):

```text
<private R2 bucket>/backups/project=occupancy/run=<UTC time>-<unique ID>/
<private R2 bucket>/backups/project=transportation/run=<UTC time>-<unique ID>/
  started.json       run started; not proof of success
  database.dump      database records and permissions
  files/<hash>       uploaded file bytes; original names are in complete.json
  deletions.json     removed-account ledger captured for recovery
  complete.json      published only after all backup objects verify
  failed.json        present if a caught run failure was recorded
```

An interrupted run may have neither final marker. Do not restore from a partial
run or describe it as a verified backup. Existing telemetry archives use their
own `derived/...` paths and are separate from these full project backups.

## Notifications and recovery

- [ ] In Occupancy's backup environment only, configure
  `CHECKIT_NOTIFICATIONS_SUPABASE_URL` and
  `CHECKIT_NOTIFICATIONS_SERVICE_ROLE_KEY` for its own project. Do not put
  Occupancy notification credentials in Transportation. Its bell is on hold.
- [ ] In an approved test environment, simulate a failed backup check and confirm
  the existing Occupancy bell shows “Occupancy backup needs attention” to
  CheckIt admins only. Verify it rejects Transportation alerts.
- [ ] Confirm repeated failures do not spam the inbox and a fresh, verified
  success emits one Occupancy recovery notice. Routine success is quiet.
- [ ] Confirm institution admins, viewers and removed/demoted users cannot see
  platform backup incidents through the deployed authorization controls.
- [ ] Configure and test an independent HTTPS webhook destination if alerts must
  reach operators while the app/database is unavailable. GitHub retains workflow
  failure details; inbox delivery requires Occupancy's notification database.
- [ ] If email or phone push is required, configure a delivery service and test
  it. The existing email queue has no connected sender; these source changes do
  not send email or mobile push. Transportation's own bell integration is deferred;
  its backup tooling remains prepared with GitHub failures and an optional webhook.
- [ ] Test recovery from a real cloud backup into an isolated Supabase stack,
  including Storage bytes, roles/configuration and the latest deletion ledger.
- [ ] Reapply full removals/redaction for identities removed since the dump;
  check login/MFA, tenant isolation, reports/files and measure recovery time.
- [ ] Document recovery access, responsible operators and a repeat-drill schedule.

## Remaining policy and external checks

- [ ] Review every database client and coordinate enabling hosted SSL enforcement
  in both projects. It was off at the live read-only review; new tools already
  require certificate/hostname verification.
- [ ] Confirm usable hosted backup/PITR coverage. PITR was off; WAL-G was reported
  enabled, but available backup/recovery ranges were not proven by the API.
- [ ] Set archive/history/log/file retention periods and policy for existing
  downloaded exports, names in image pixels/free text and historical removals.
  No automatic source or backup deletion was introduced.
- [ ] Review existing archive objects; dry-run the canonical runner before
  separately enabling `CHECKIT_ARCHIVE_ENABLED=true`. Investigate mismatches
  without overwriting evidence.
- [ ] Verify model-provider retention, abuse-monitoring and tracing settings.
  `store: false` and redaction do not establish a zero-retention agreement.
- [ ] Have the external Google Sheets receiver owner confirm sender
  authentication, access restrictions, sharing and retention.
- [ ] Felix: finish Transportation's device-credential cutover and the remaining
  legacy Occupancy sensor enrollment. This is earlier Step 3 hardware work.
- [ ] Cross off Step 4 only after deployment, alert delivery, private backup and
  actual cloud recovery acceptance are complete, with agreed recovery/retention
  periods and the external checks resolved.
