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
- Both isolated production builds passed. Changed Teams source passes ESLint.
- Browser visual verification was unavailable because no browser session was connected.
- Release verification sends no real invitation and edits no member role or location assignment.

## Hosted release status

- Code pushed to `main`: `c3a5bfd93a02403014dc07871b9baa7d818acd6b`.
- Vercel production deployment: **success** — https://vercel.com/felixyu120s-projects/checkit-transportation-felix/55Rq67o2hh844Dx9tnm3oeYUZDeL
- Production site: https://checkit-transportation-felix.vercel.app
- Database bundle: **applied and committed** to the configured Transportation project after the matching production code succeeded.
- All three migration-history entries match the exact released source checksums.
- Verified: workspace/group RPCs installed; private grants/reservations protected by RLS and inaccessible directly to authenticated users; 10 added restrictive Teams policies; role/removal scope guards installed; old delivery entry point denied to service role; new delivery entry point accessible only to service role; anonymous reservations denied.
- Live `team_workspace` and `team_group_directory` calls without a user session both return HTTP 401 / SQLSTATE 42501.
- Production homepage returns HTTP 200 and serves `index-Di9CR9iL.js`, matching the isolated release build with the new Teams controls and profile-only role form.
- Production `/api/team/invite` rejects an anonymous empty request with HTTP 401 (“Sign in before inviting team members.”); no mail is sent.
- No real invitations, live role edits, or live location-grant changes were made by verification.
- An authenticated browser walkthrough with a designated test account remains unperformed; no browser session was available.

## Other platform

Occupancy code `568f377` was pushed, but Vercel blocked both its website and API deployments. Its database bundle remains pending to preserve invitations on the old API. Jonathan confirmed Felix will approve/redeploy when available. The Occupancy repository contains its own release record and reviewed database installer.

## Custom-role database follow-up — December 1, 2026

The new custom-role migration `20261201010000` is applied and verified on both
platforms. Occupancy also received the three missing Teams prerequisites. See
`custom-team-roles.md` for the exact verification record and remaining service
deployment checks. The earlier pending-Occupancy statement above is historical.
