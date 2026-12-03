# Teams: permissions, locations, groups and invite protection

The pending implementation replaces fixed member-role choices with reusable custom roles beneath System Admin and Admin. Regular Admins will have invite-only Teams authority, with fixed Admin invitations that inherit their location limits. Only System Admins will choose admin levels, edit member roles/scopes, manage templates or remove members. See [custom-team-roles.md](custom-team-roles.md) for the current rules, confirmed hosted setup state and coordinated release. The historical release below documents the previous baseline and does not describe the pending permissions.

Release approved December 1, 2026. Deployment results are recorded separately in `team-controls-release-2026-12-01.md`.

## Roles

| Role | Data and operational access | Team management |
| --- | --- | --- |
| Viewer (including legacy `user`) | Read permitted dashboards and analytics; no device settings | None |
| Field Operator | Permitted operational tools and analytics within assigned locations | None |
| Admin | Own institution, narrowed further when assigned selected locations | Invite Viewers and Field Operators; manage members whose location grants fit within own access |
| CheckIt Field Operator | Operational tools within assigned institution and locations | None |
| CheckIt Admin | All customer institutions, preserving the reviewer-workspace exclusion | All supported roles and customer-location assignments; self-management safeguards remain |

The invite dialog shows the roles its current administrator can assign. Per-role descriptions stay in this guide.
The server's current profile, completed signup/password session and MFA checks
remain authoritative. Editable Auth metadata never grants a role or location.

## Team interface

- Use the regular invite form for one person or up to 25 emails, separated by commas or new lines; there is no Bulk invite toggle. Input is validated and deduplicated
  before delivery. Each recipient receives the chosen role, location scope and
  group labels. Results list successes and failures; retry input retains only
  unsuccessful recipients. Rate limits, lost authorization or service failures stop the remaining batch.
- CheckIt admins choose the destination institution explicitly when their current
  profile has none. Institute admins cannot override their assigned institution.
- Open a member profile to edit their role, then use Save beside Resend invite; permissions and confirmation
  come from the existing role-update RPC. Cards show only the current role badge. Limited admins cannot edit roles, remove, resend, or change access for members with wider grants. Existing removal-journal retries remain supported.
- Member details contain location/group controls with a separate Save access action.
- Groups are comma-separated organizational labels (for example Library,
  Transportation, Facilities), not roles or access grants. Group filters and badges
  are available to members through a scoped, read-only group-directory RPC.

## Enforced location scopes

Occupancy grants use stable campus/area UUIDs and building UUIDs. Transportation
uses its existing named areas and stable corridor/sensor IDs; renaming a named
area requires reviewing its grants. A campus/area grant includes its descendants;
a building/corridor grant does not include neighboring locations. The parent area
name may remain visible so navigation can present an authorized building.

Private room/sensor metadata, histories, summaries, device health and device update
state receive additional restrictive RLS policies. Existing role permissions,
institution isolation, reviewer restrictions, public publication and service/device
ingestion are retained. Definer writes to location-bearing tables have an additional
trigger guard; existing caller-token analytics queries continue to obey RLS.

Previously saved reports may contain a wider snapshot than a newly restricted
member may view. Restricted accounts are denied saved-report rows and report
workspace/command RPCs until report-level location scope is implemented. They can
use assigned-location dashboards. Already downloaded information cannot be revoked.
Open navigation may require refresh after another administrator changes its grants;
new server data requests obey the updated policies immediately.

Existing memberships have their prior institution-wide scope unless explicitly
changed. New invitations default to Viewer and show their location selection;
restricted administrators must choose locations within their own scope. CheckIt
admins retain global customer access and cannot be assigned a selected-only scope.

## Invite abuse controls

The database reserves each attempt before mail delivery, including resends and
bulk recipients. A transaction-scoped shared lock prevents concurrent/backend
instances from racing these budgets:

- One attempt per recipient per 60 seconds, across administrators.
- 30 attempts per administrator per rolling hour.
- 100 attempts per administrator per rolling day.
- 500 attempts per institution per rolling day, across administrators.

Failed provider attempts still consume the reservation. HTTP 429 includes
Retry-After. Recipient identifiers are normalized hashes in the private reservation
ledger; entries older than 14 days are pruned on new reservations. The shared
limits are intentionally database-backed rather than process memory. Provider
email limits may be lower and still apply.

Each reservation authorizes one send attempt. The old service-only, two-argument
authorization entry point is revoked so stale backends fail closed; the existing
SECURITY DEFINER delivery recorder retains its internal authorization check.

A new invited identity receives a database-validated plan. Its grant and group
record is installed in the profile-creation transaction, avoiding a temporarily
unrestricted account. Resending an existing invitation does not change membership,
role, groups or scope; it remains blocked for a completed/removed identity under
the existing invitation protocol. Invalid/missing plans and missing control RPCs
stop delivery rather than falling back around authorization.

## Rollout

1. Confirm the existing invitation/removal, MFA and endpoint-authorization
   migrations are installed. Review/apply migrations `20261130080000_multi_institute_admin_access.sql`,
   `20261130090000_checkit_admin_institutes.sql`, then
   `20261130100000_team_management.sql` for each product's own database.
2. Coordinate the matching invite backend, frontend and database cutover. New
   handlers temporarily fail closed against an older database; apply the approved
   installer promptly after confirming the matching production deployment.
   If deployment is blocked, keep that platform's database cutover pending.
   Old backends cannot send after the installer retires their delivery signature.
3. The user explicitly approved the database cutover and matching publication on December 1, 2026. Record each database transaction and deployment result. No real invitations or member-role edits are part of release verification.
4. Smoke-test one single and one bulk invitation using controlled recipient
   accounts, profile role editing, group filtering and selected-location access.

## Local verification

Rollback-only SQL fixtures use `checkit_mfa_test` on the disposable local socket.
They cover cross-institution/campus/building/corridor denial, history/summary scope,
neighboring buildings, definer-write bypass attempts, snapshot denial, label-only
groups, invitation-plan installation, recipient/hour/day/institution limits,
unknown roles, missing sign-in, anonymous access, one-use reservations, blocked
legacy authorization, authorized INSERT RETURNING, limited-admin role/removal/resend
boundaries, retryable detached-account removals, and unchanged service reads.
Frontend tests exercise role guidance, bulk partial results, profile role saves,
groups/access editing and existing invitation/removal/profile safeguards.

Validation of the isolated Teams release passed: 440 Occupancy frontend tests,
516 Transportation tests (one existing skip), and 82 Occupancy backend tests.
Both production builds and changed-file Teams lint passed. Both exact database
installers passed their rollback-only authorization fixtures. The full working
copies, which also contain unrelated navigation work, passed 496/566 frontend
tests respectively. Browser visual QA was unavailable because no browser session
was connected. Hosted outcomes are recorded in the dated release record.

## Unavailable controls: confirmed cause and targeted repair

Read-only checks of both configured hosted projects confirmed that `team_workspace`
and `team_group_directory` are absent (`404`/`PGRST202`), the private `team_access`
table is absent, and none of the three release versions is recorded. Existing
MFA, readiness, invitation/removal prerequisites and role procedure shapes were
verified. A frontend fallback must not invent grants or substitute broader access.

`docs/enable-team-controls.sql` combines exactly the three reviewed migrations in
one transaction, verifies prerequisites, rejects duplicate/partial installations,
and records their migration versions. Its local rollback test also exercises the
actual authorization regressions. Do not run a broad `db push --include-all` to
repair this issue: other historical telemetry migrations have separate rollout
requirements. The matching invite handlers must be released with the database
cutover because the old two-argument service entry point is retired.

The Teams interface now distinguishes unfinished setup from permission/session
errors, shows loading/retry state and keeps invitations disabled until controls
load. Retrying retains the email list. Typography uses the shared app font; the
member text grid grows with group badges rather than squeezing four rows into
three fixed slots. Controls use a consistent type scale and spacing.

The December 1 release approval covers these database updates and matching Teams publication. The release record distinguishes completed production actions from any external deployment blocker.

## Enforcement guidance

The enforcement review follows OWASP's Authorization and REST Security guidance:
explicit permissions and least privilege, denial when authorization is unavailable,
server-side validation on every request, resource-level boundaries, bounded input,
and HTTP 429 for rate limiting. Invitation, role, scope and removal fixtures cover
negative requests as well as authorized operations; controls are not enabled by a
client-side permission guess when a backend function is absent.

- https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html

Role changes are edited only after opening a member profile, with Save beside
Resend invite; team cards show a role badge without editing controls.


## Explicit Invite users permission — December 2, 2026

`team.users.invite` appears as **Invite users** in reusable roles. Existing custom
roles receive no new capability. Built-in institution Admins and System Admins
retain their established invitation authority. Role and group management do not
implicitly grant invitation permission. Role managers cannot grant this capability
unless it is within their own authority; self/stronger/wider role-edit guards remain.

Both the invite and resend controls require current server permission metadata.
The API rechecks the self-only `team_permission_status` response using the caller's
token, including rollout version and matching user/role, before a reservation or
email. Database reservation, service delivery and Auth/profile plan installation
recheck current permissions, recipient role and location scope. No editable Auth
metadata or browser-supplied permission array is authoritative. Older permission
setup fails closed.

Custom-role delegates choose an available institution role whose capabilities are
within their own. New recipients inherit the sender's effective location and group
grant from the database. Delegates cannot select protected admin levels or widen
scope through request fields. Resends retain the recipient's current role/scope and
require an in-scope target no stronger than the sender. Institution Admins continue
to invite fixed Admin accounts with inherited scope; System Admins retain protected
level selection. Shared recipient, actor and institution quotas are unchanged.
Permission removal, sender scope reduction or recipient-role expansion invalidates
outstanding delivery/profile creation; no reserved plan bypasses current authority.

The exact installer is `docs/enable-invite-users-permission.sql`, recording migration
`20261202070000`. It requires the provider-order repair and touches no existing
profile, custom role, membership or location grant. Apply only this reviewed
installer, with the matching API/website release; do not run a broad migration push.
The exact installer is applied and verified on both live databases. Do not rerun
it. Matching website/API publication is tracked in `release-2026-12-02.md`; Felix
owns publication.

Rollback-only local tests cover the real Auth/profile trigger sequence, explicit
permission grants, no automatic role upgrades, invite-only workspace reads,
protected/foreign/stronger/wider denials, server-inherited scope, resends, live
revocation after authorization, shared quotas, private helper ACLs and attempts
by non-inviting role managers to grant invitation permission. API and Teams tests
cover absent/mismatched/outdated authority, denied reservations, independent
permission controls and narrower role selection. No real invitations were sent.

```sh
# Occupancy
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --history-scope-performance --invite-users-permission
# Transportation
python3 supabase/tests/run_custom_team_roles.py --release-bundle --location-hierarchy --invite-users-permission
```

Validation for this change: 174 Occupancy and 179 Transportation Teams checks,
58 Occupancy API/security and 53 Transportation invitation API checks, both
complete disposable database fixture chains, changed-file lint and both
production builds pass. Source is included in the December 2 release. Hosted
installation is complete and verified on both projects; see
`release-2026-12-02.md` for matching API/website rollout status.
