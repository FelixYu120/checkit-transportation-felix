# Invitation creation repair, combined role controls and recipient selection

## Invitation failure

Hosted trigger inspection confirmed that Auth creation seeds a default Viewer
profile using email-derived institution information. The subsequent invitation
trigger correctly requires the reserved role and institution, so real invitations
failed with “Database error saving new user” before the API could update a profile.
Occupancy also retains an earlier default-profile seeder; both paths are covered.

`20261202030000_invitation_profile_plan.sql` adds one private BEFORE INSERT trigger.
It uses the matching Auth user's authorized, recent server invitation plan to set
the role and institution before the existing normalization/security checks and
AFTER INSERT scope/membership installation. It verifies the actual provider
invitation, email hash and sender binding, then rechecks sender authority. Editable
Auth role/institution metadata does not grant permission. The existing after
checks still enforce custom role validity and current Admin scope. No quota,
signup requirement, MFA policy, password-setup rule or removal guard is relaxed.

INSERT ... ON CONFLICT executes BEFORE INSERT even for an existing profile. The
new trigger explicitly preserves existing members on that path, so later email
synchronization/upserts do not reapply an expired invitation or reset authority.
The installer adds no table, rewrites no existing accounts and does not send mail.

Rollback-only tests load the hosted Auth seeders, normalizer and profile security
guard and reproduce the old failure through an actual auth.users insert. They
then verify the same invitation after the repair, scoped/custom roles, forged
metadata, wrong email/sender, missing provider invitation, stale plans, inherited
regular Admin access/groups, sender revocation and existing-profile email sync.
Provider creation is tested with no user JWT. This is database/provider-trigger
integration coverage, not a real emailed invitation smoke test.

## Manage roles and groups

One Manage roles checkbox selects both underlying custom-role assignment and
role-definition editing permissions. Removing it removes both. Select all also
expands the pair. A delegate needs both permissions to grant that combined choice.
Existing legacy partial roles are preserved until explicitly changed; an admin
with full authority sees a partial checkbox for those definitions. Existing server
checks remain separate and continue to prevent self/stronger/foreign/wider access
changes. Manage groups already covers group definitions and membership.

Manage locations changes location records within permitted scope. Manage sensor
setup controls supported device configuration/provisioning/firmware operations;
it does not grant role administration or expand location access.

## Report sharing

Recipients appear as removable chips. Clicking a suggestion, keyboard arrows and
Enter, or entering a complete email followed by Enter/Tab selects a person without
commas. Backspace removes the final chip from an empty query. Pasting multiple
valid addresses also creates chips. Search reuses the directory loaded when the
dialog opens, rather than querying on every keystroke. Pending selections stay
outside People with access until Share succeeds. Existing member lookup,
institution, editor capability and server report-scope guards remain in force.
Scope-denied shares retain their chips and display the server's denial.

## Validation and publication

Both complete website suites pass: Occupancy 595 tests; Transportation 655 tests
with one existing skip. Changed-file lint, whitespace checks and production builds
pass. Tests cover selecting recipients by click/name/email/keyboard, no premature
share write, the final recipient payload, chip removal, scope denial and the
combined permission's save/remove behavior. Browser visual QA was not performed. Frontend changes remain local; no GitHub push or Vercel publication.

Run the synthetic installer tests with:

```sh
# Occupancy
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --history-scope-performance --invitation-profile-plan
# Transportation
python3 supabase/tests/run_custom_team_roles.py --release-bundle --location-hierarchy --invitation-profile-plan
```

Both linked backends have the exact invitation repair installed. All 18
aggregate fingerprints matched on each product, including existing Auth users,
profiles, team permissions/groups/scopes, reports, invitation ledgers, existing
triggers and existing function security. The new private trigger and installed
function/migration source checks passed. No real emails were sent during testing.

## Provider transaction ordering repair — December 2, 2026

Current read-only diagnostics found the earlier preparation trigger installed and
active on both backends, with new `/invite` failures reporting `Invitation access
could not be verified` (SQLSTATE 42501). The remaining failure is the immediate
`person.invited_at is null` check: GoTrue inserts the identity in `signupNewUser`,
then sets `invited_at` in `sendInvite` later in the same transaction. The earlier
fixture incorrectly inserted both at once.

Migration `20261202060000_invitation_provider_order.sql` keeps the existing plan,
email, sender, expiry and authority checks during profile insertion. It moves
provider timestamp verification to a private, initially deferred constraint
trigger on Auth insertion. The deferred check reads the final Auth row, so a
completed provider invitation succeeds and an insertion that never becomes an
invitation fails at transaction completion. No existing users, scopes, groups,
roles or invitation records are rewritten.

The exact installer is `docs/enable-invitation-provider-order.sql`. It checks the
previous repair and records the exact migration source. Run the rollback-only
regression with `--invitation-provider-order` added to the documented local runner
(the Occupancy runner also uses `--room-scopes --history-scope-performance`; the
Transportation runner uses `--location-hierarchy`). Tests reproduce the old failure
without `invited_at`, then use separate INSERT and UPDATE statements and force
constraint evaluation. They verify selected scope, custom roles, incomplete
invitation rollback, wrong email/sender, expired or unauthorized plans, existing
member email sync, and private function permissions.

The targeted local database suites pass for both products. After user approval,
the exact repair was installed and independently verified on both hosted backends
on December 2, 2026. All eight installed-source, deferred-trigger and function
security checks passed for each platform. All 18 before/after aggregate
fingerprints matched per backend, covering existing Auth users, profiles, team
permissions/scopes/groups, report data, invitation records, existing triggers and
unrelated function security. No live test accounts or invitation emails were
created. A real emailed invitation has not been exercised by automated testing.

Provider references:
- https://github.com/supabase/auth/blob/master/internal/api/invite.go
- https://github.com/supabase/auth/blob/master/internal/api/mail.go


## Fixed signup recipient and fresh sign-in entry

Signup keeps the verified invitation email read-only, restores it immediately if
an input/autofill event tries to replace it, and checks the invited user ID and
email again before saving profile or password changes. The field remains
available to password managers and visually indicates that it is fixed.

Opening `/login` or `/verify` with an incomplete password/authenticator or email
setup session clears only that platform's local session, confirms cleanup and
shows the credential form. Completed sessions retain normal portal entry. A
status or cleanup failure offers retry without guessing account authority.
The sign-in form survives its own Auth event until navigation completes, so a
new credential submission still reaches the required authenticator challenge.

Authentication, route-access and startup checks pass: 178 Occupancy tests and
170 Transportation tests. Changed-file lint and both production builds pass.
These website changes are local and require Felix's matching publication; no website push or deployment
was performed.
