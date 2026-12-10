# Shared Field Teams authority and complete account removal

The selected Occupancy/Transportation workspace uses its own existing authenticated
user ID and canonical profile. The same email in two projects does not merge
identities or copy permissions. The reviewed account already has checkit_admin
(System Admin) in both projects; no promotion or scope expansion was required.

The installed build 5 source also revealed two client causes: an optional
institution-name lookup error reset the displayed role to Viewer, and profile
refresh depended on email rather than workspace/user identity. Build 6 makes
optional labels nonfatal and binds profile refresh to the actual client/user ID.

## Current authority

Migration 20261202040000 extends the existing self-only team_permission_status RPC
with access_version 2, profile ID, canonical role, reusable role display name,
institution, explicit permissions and effective stored group/location grants.
The endpoint retains portal setup and MFA requirements and denies anonymous calls.
Existing callers still receive custom_role_id and permissions. No profile, role,
group, invitation or location grant is rewritten.

Field Teams uses this response rather than the legacy field_teams_role column,
Auth metadata, a guessed Viewer fallback or a role-name-based list of capabilities.
A read-only custom role whose compatibility role is field_operator does not get
sensor or location controls. Location editing and sensor setup use their distinct
permissions; new installation requires both. Density-counter eligibility retains
its existing CheckIt-only role restriction. Names/photos remain the same profile.

Data loading waits for verified authority. A changed role/institution, permission
set, group membership or effective location scope invalidates the mobile data key,
clears the old asset list and reloads permitted data. A failed permission refresh
shows recovery rather than guessing Viewer. Foreground/profile refresh continues
at the existing 30-second interval and on app activation/profile opening. Database
reads and writes remain constrained by existing server RLS; previously fetched
information is not retrospectively erased from a person's knowledge.

The additional metadata RPC uses the existing database, not a paid permission
service or AI call. Unchanged authority does not refetch the asset tree on each
poll. Actual usage still counts against the existing database plan.

## Removal behavior

The named Occupancy address had no profile but retained an old Auth identity,
which correctly blocked invitation reuse. After explicit user approval, a guarded,
exact-ID/email cleanup removed only that leftover identity and its Auth session/
refresh token. It required no profile, pending removal, company reports, storage
objects or owned buckets to exist. Verification confirmed both identity and
profile are absent. No email was sent and no old permissions were restored.

Migration 20261202050000 prevents recurrence: profile-only DELETE is rejected
while the matching Auth identity exists, including from stale trusted endpoints.
The existing authorized removal flow still prepares/cleans personal storage,
transfers retained company records and deletes Auth; its profile/grant/session
cascades continue to work. Invite never silently restores an orphan.

## Release and verification

Both exact migrations/installers are installed on both backends. Nineteen
aggregate fingerprints matched per project before/after installation, covering
existing identities/profiles, scopes, role/group assignments, reports and source
metadata, invitation ledgers, existing triggers and unrelated function security.
Migration source hashes, current authority function source, grants, the removal
guard and original Auth/profile CASCADE were independently checked.

Rollback-only SQL reproduces the prior invitation bug, then exercises proper
profile creation, explicit roles/scopes, group removal, protected actions, MFA,
report/history access and atomic profile deletion. Mobile validation passes 121
tests, tsc --noEmit and a production iOS bundle export. Existing account API tests
pass: Occupancy 52, Transportation 56. These checks do not replace physical-device
BLE/picker acceptance or a real emailed invitation smoke test.

Field Teams has no configured OTA update channel; users must install the native
TestFlight update. Build 6 publication is complete, as rechecked below.
The user approved TestFlight build/submission, and version 0.1.0 build 6 is uploaded and assigned to the existing testing groups. Apple approved external beta review; build 6 is in beta testing for both groups. EAS's archive excludes local
ios/Pods and secrets; the production build generates native files from app.json
with the existing profile-photo, secure storage and BLE plugins. Website code was
not pushed or published as part of this change.

```sh
# Occupancy integration
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --history-scope-performance --complete-profile-removal
# Transportation integration
python3 supabase/tests/run_custom_team_roles.py --release-bundle --location-hierarchy --complete-profile-removal
```

Build 6 outcome: Apple processing is VALID. Delivery/build ID is
8aeef6a3-ab80-4c26-8a48-ca62cd148312. Testing notes were saved, and the build was
assigned to the existing internal App Managers and external Field Team groups.
External beta review was submitted and returned WAITING_FOR_REVIEW. Testers and
reviewer credentials were preserved. The uploader's processing warning concerns
the iOS 27 SDK requirement beginning April 2027; it did not block this build.
altool's JSON status formatter crashed after the successful transfer; normal
altool status and App Store Connect independently confirmed VALID processing.

Final Apple verification: processing VALID, beta review APPROVED, and both
internal/external build states IN_BETA_TESTING. Both existing groups contain
build 6 and their group settings match the pre-release snapshot.

## December 3, 2026 status verification

Read-only App Store Connect checks confirm 0.1.0 build 6 is the newest uploaded
build, processing VALID, review APPROVED and IN_BETA_TESTING internally and
externally. App Managers and Field Team both contain it. Native publication is
complete; physical BLE/photo/offline-migration acceptance remains outstanding.

GitHub `FelixYu120/logistic-app` main still matches local HEAD at
`2862a32a0a24c2f5792270c0accda476d9cfc78c`. The shared-authority/profile edits
used in build 6 remain uncommitted locally. All seven recorded build-source
checksums match the current mobile files. Track publishing those source edits
separately from TestFlight delivery. No source edits, tester settings or release
states were changed by this verification.
