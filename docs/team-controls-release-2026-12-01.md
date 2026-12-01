# Teams release — December 1, 2026

User authorization: apply the database updates and publish the matching Teams changes on both platforms. Role editing belongs only inside member profiles.

## Changes

- Member cards show the current role; opening a profile reveals the editable role. Save sits beside Resend invite.
- One invite form accepts up to 25 addresses; no Bulk toggle or role descriptions. Fonts and control spacing follow the application.
- Admins can assign their permitted campuses/buildings (areas/corridors in Transportation); groups organize members without granting data access.
- Missing setup and permission failures have distinct loading/error/retry states; invitations wait until controls load.
- The database enforces institution and location access, current session/readiness/MFA checks, member management boundaries, and shared invite/resend budgets.
- Invitation budgets: recipient 1/minute, administrator 30/hour and 100/day, institution 500/day. Every delivery requires a single-use reservation.
- Saved report snapshots remain unavailable to selected-location accounts until report-level scope exists. Existing account roles/assignments are unchanged by migration.

## Exact database release

`docs/enable-team-controls.sql` applies only these versions in one prerequisite-checked transaction and records them in migration history:

- `20261130080000` — cross-institution access restricted to CheckIt admins.
- `20261130090000` — CheckIt-admin institution directory RPC.
- `20261130100000` — Teams grants/groups, location enforcement, shared quotas and invitation authorization.

The old invite authorization signature is retired at commit. Apply the bundle only with the matching backend available. Do not run a broad migration push.

## Validation

- Full current workspace: 496 Occupancy frontend tests; 566 Transportation tests, one existing skip.
- Isolated matching Teams release, excluding unrelated unpublished navigation changes: 440 Occupancy frontend tests; 516 Transportation tests, one existing skip; 82 Occupancy backend tests.
- Both exact database installers passed rollback-only authorization regressions against the disposable local database.
- Changed Teams source passes ESLint. Production build outcomes and hosted deployment status are recorded below.
- Browser visual verification was unavailable because no browser session was connected.
- Release verification sends no real invitation and edits no member role or location assignment.

## Hosted release status

Publication in progress. Replace this section with the observed commit, database transaction and deployment outcomes; a GitHub push alone is not a verified production deployment.
