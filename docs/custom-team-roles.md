# Reusable custom roles and member scope

Current follow-up: [Administrator role management and scope presentation](admin-custom-roles-and-scope.md). Regular Admins can now create/edit and assign custom roles within their institution and location limits; this supersedes the invite-only custom-role rule below. Protected admin levels, scope/group editing and member removal remain System Admin-only.

Prepared for the authorized GitHub release on both platforms on December 1, 2026.
This is a coordinated application/database change. The hosted database updates
were installed and verified on December 1, 2026. Felix manages service deployment;
see the database completion record below.

## Product behavior

There are two protected administrative levels:

- **System Admin** (`checkit_admin` internally): CheckIt staff with customer access
  across institutions, retaining the reviewer-workspace exclusion.
- **Admin** (`admin` internally): existing product access within their institution
  and assigned locations. Teams management is invitation-only: they cannot edit
  roles, scopes or groups, manage custom-role templates, or remove members.

System Admins can create named, reusable custom roles for each institution below
those levels.
Examples include Library Manager, Facilities Coordinator and Traffic Analyst.
A member has one custom role and a separate location scope. Reusing a role does
not copy another member's locations. Groups such as Library or Transportation
remain organizational labels and do not grant permissions.

| Permission | Behavior |
| --- | --- |
| View analytics | Required baseline for a custom role; reads obey the member's location scope. |
| Manage locations | Existing operator-level location configuration tools, bounded by the member's scope. Existing admin-only room removal stays protected. |
| Create and edit reports | Report editing commands and writes; report ownership/sharing rules still apply. |
| Provision sensors | Existing sensor credential/enrollment operations. A custom member must have an assigned sensor location; an unassigned sensor is denied. Global firmware administration remains protected by its existing System Admin checks. |
| Use AI assistant | Both the shared API gateway and direct AI service check this permission before running Promi. Data reads still use the caller's scope. |

Occupancy scope uses campuses/buildings. Traffic scope uses areas/lanes, backed
by the existing corridor/sensor identifiers. Scoped accounts still cannot access
stored report snapshots that may contain broader data; saved reports require full
location access until report-level location scoping exists. Provisioning and
location configuration never authorize rewriting measured telemetry.

A default reusable, read-only Viewer role is created for each institution. New
institutions receive one too. Existing members keep their role and location
assignment until an administrator explicitly reassigns them. The UI preserves
legacy role badges/current values, but new member-role choices use custom roles
or the two protected admin levels. Only System Admins can assign admin levels;
self-management safeguards remain in force.

## Teams controls

- Regular Admins have the existing multi-email invitation form with no role,
  institution, location or group selector. Every new invitation creates an Admin
  in their own institution. The database copies their current location limits and
  group labels; client-supplied scope cannot widen the invitation.
- Regular Admins can resend only unfinished Admin invitations whose grants fit
  within their current access. Resends preserve the target's existing grants and
  role. Completed/removed identities retain the existing safeguards.
- System Admins see only **Admin** and **System Admin** in the invitation role
  selector, defaulting to Admin. They select the destination institution and scope.
- Only System Admins see **Manage roles**, custom-role creation/edit/deletion,
  member-profile role selectors, member removal, and location/group editing.
  The API can also accept an explicitly validated custom-role invitation from a
  System Admin; the ordinary invitation selector offers just the two admin levels.
- Assign reusable custom roles through the member profile and its footer Save.
  Scope/group changes retain their separate Save access action. Saving a role
  preserves any unsaved location/group draft in that profile.
- Template edits apply to assigned members on their next authorized request;
  individual locations remain separate. Assigned templates cannot be deleted.
  Live invitation plans also prevent deletion until they expire.
- Names are unique per institution. Admin names are reserved. Versions prevent
  one System Admin from overwriting another's edit without reloading.
- No existing member is automatically promoted, reassigned or granted locations.

## Enforcement

Role definitions, assignments and audit history live in private tables with RLS
and no direct authenticated-client grants. Checked RPCs validate current database
membership, completed sign-in/MFA, institution, supported permissions, caller
scope, target scope, optimistic version and template references. User-editable
Auth metadata and group names do not grant authority.

Custom members retain an internal `field_operator` base value for compatibility
with existing role constraints. The private assignment is authoritative: restrictive
policies, definer-write triggers and RPC/API capability checks prevent that base
value from bypassing custom permissions. The public raw legacy role setter no
longer assigns Viewer/Field Operator roles; its private implementation is callable
only through checked custom-role assignment or protected admin-level changes.

Invitation reservations store the validated admin level or custom-role ID. A new
profile receives its role assignment and location grant in the same transaction.
Both delivery authorization and profile creation check a regular inviter's current
scope again, blocking a stale plan after access is reduced. A forged System Admin
profile cannot be created from an Admin invitation. Existing shared quotas,
single-use delivery authorization and removal/re-invitation safeguards remain.

Regular-Admin restrictions apply at the UI, invitation/removal APIs, and database
RPCs. The shared member-management guard requires a current System Admin profile,
so direct RPC calls cannot bypass hidden controls. This limits Teams management;
it does not remove an Admin's existing operational tools elsewhere in the product.

Report edit controls follow live role permissions. The API, direct AI service and
Occupancy provisioning service independently enforce them. Provisioning checks
both permission and the exact sensor scope, using the caller's JWT. Request
credentials are excluded from operator representations/log output.

Direct analytics RPCs use SECURITY INVOKER and deny anonymous execution, ensuring
that calling an RPC directly cannot bypass campus/building/lane RLS. The read-only
production review found that the older Traffic analytics RPC still had definer
and anonymous execution enabled; this migration corrects it. These local changes
do not claim that the hosted function has already been repaired.

Measured telemetry cannot be rewritten by custom roles, including through a
privileged write routine. Credential records require device permission and, in
Occupancy, the assigned device scope. Service/device ingestion retains its
existing service authority; this does not change the deferred Traffic device-key
cutover or notification-bell work.

Role creation, edits, deletion, assignment and admin-level changes are recorded
in a private audit table. Archived templates remain available for audit history.

## Hosted setup before the database cutover — December 1, 2026

Read-only checks of the configured hosted databases found:

| Platform | Existing Teams controls | New custom-role/permission functions |
| --- | --- | --- |
| Occupancy | `team_workspace` and `team_group_directory` absent; prerequisites `20261130080000`, `20261130090000`, `20261130100000` not recorded | `team_roles_workspace` and `team_permission_status` absent; `20261201010000` not recorded |
| Transportation | Previous Teams functions and the three prerequisite versions installed | `team_roles_workspace` and `team_permission_status` absent; `20261201010000` not recorded |

Before the cutover, the unavailable-controls message was caused by missing
database functions. The prerequisites and custom-role functions are now installed
on both platforms. Matching frontend/API and separate-service deployments still
need to be confirmed. The interface fails closed while any required controls are
unavailable; refresh or retry after the deployment is current.

## Release

1. Confirm the existing platform-specific team-control migrations through
   `20261130100000` are installed and recorded. Occupancy's earlier release may
   still require Felix's Vercel approval and its own prerequisite installer.
2. Stage the matching websites and invite APIs, `checkit-brain`, and the Occupancy
   ingestion/provisioning service. The provisioning service is a separate service
   from the Vercel cloud backend and needs its normal deployment too.
3. Coordinate application publication with that platform's reviewed
   `docs/enable-custom-team-roles.sql`. It applies exactly
   `20261201010000_custom_team_roles.sql` in one prerequisite-checked transaction
   and records the exact source in migration history. Do not use a broad pending
   migration push. Do not apply one platform's installer to the other database.
4. Old invite forms/raw member-role choices stop creating legacy member roles
   after this cutover. New operator-capability checks require the new RPCs, so
   all matching services must be included. Do not leave a mixed deployment.
5. With designated test accounts, verify role creation/edit/assignment, selected
   buildings/lanes, read-only reports, optional AI/provisioning permissions, revoked
   permissions, and direct analytics requests. Check rejection of foreign IDs,
   insufficient scope, stale versions, and attempted admin escalation.

No live roles/scopes were edited and no invitations were sent by validation.

## Validation

- Full Occupancy and Transportation frontend suites, including real Teams dialog
  interactions, shared-role changes, fixed Admin invites, System Admin choices,
  hidden regular-Admin management controls, and report permissions.
- Occupancy API invitation/AI tests, direct AI-service security tests, and Python
  provisioning tests cover forged role IDs/admin levels, missing capabilities,
  missing authorization RPCs and out-of-scope sensors.
- Rollback-only SQL fixtures execute the real migrations or the exact release
  installer, including its source-history checksum. They cover role reuse,
  institution isolation, regular-Admin mutation denial, stale versions,
  private-table denial, inherited scope, stale-plan denial, admin-tier tampering,
  all four shared invite quotas, atomic invite installation, building/lane scope, live
  capability revocation, stale institution assignments, measured-data write denial,
  credential scope and direct analytics RPC/anonymous boundaries.
- Production builds, changed-source lint, CSS parsing and whitespace checks.

The fixtures make no requests to production services and always roll back local test data.

## Recorded local results — December 1, 2026

- Occupancy frontend: **515 passed**.
- Transportation frontend/API: **586 passed**, one existing skip.
- Occupancy cloud backend: **84 passed**.
- Direct AI-service security suite: **12 passed**.
- Occupancy ingestion/provisioning Python suite: **73 passed**.
- Both exact database installers passed all authorization fixtures and source-history checksum checks, ending in ROLLBACK.
- Both production frontend builds passed; changed runtime JavaScript lint and whitespace checks passed.
- Interaction checks use DOM-based tests. No signed-in production walkthrough was performed.

The custom-role code is included in this coordinated GitHub release. Hosted
database installation and read-only database verification are complete. Service
publication and the signed-in production walkthrough remain separate release
steps. No production role, membership or location assignment was changed here.


## Felix deployment handoff — December 1, 2026

1. Pull the release commits from `main` in both platform repositories and
   `checkit-brain`. The platform commits include the matching database installers.
2. Deploy both websites and invite APIs, the direct `checkit-brain` service, and
   Occupancy's separate ingestion/provisioning service. A Vercel website/API
   deployment alone does not publish the separate provisioning service.
3. The database cutover is complete on both platforms. Occupancy's prerequisite
   bundle and both platform-specific custom-role installers were applied and
   verified on December 1, 2026. Do not rerun these one-time installers.
4. Confirm the setup warning clears, regular Admins have fixed Admin invitations
   only, and System Admins can manage custom roles and scopes. Use designated test
   accounts to verify location isolation and denied escalation before announcing
   availability.

The user authorized pushing the code for Felix to deploy and subsequently
authorized applying the database updates. Database completion is recorded below;
application deployment is tracked separately.


## Hosted database completion — December 1, 2026

The user explicitly authorized this database work. Both platform-specific
`docs/enable-custom-team-roles.sql` installers committed successfully. Occupancy
also received its previously missing `docs/enable-team-controls.sql` bundle first.
All four versions (`20261130080000`, `20261130090000`, `20261130100000`,
`20261201010000`) are installed and recorded on both databases.

Read-only post-installation checks passed on each configured hosted database:

- Migration-history source checksums match each repository's exact migration files.
- New workspace and permission-status RPCs exist. Anonymous callers cannot execute
  the role-management/reservation functions; authenticated entry points remain available.
- Private role, membership and audit tables have RLS enabled and no direct
  authenticated-client read/write grants.
- The shared member-management guard requires System Admin. Admin invitation
  plans recheck current scope before delivery.
- The retired two-argument delivery function is unavailable directly to the
  service role; the checked three-argument function remains service-accessible.
- Analytics RPCs use caller authority and deny anonymous execution.
- Aggregate before/after fingerprints match for every existing profile's role and
  institute assignment. No existing member was assigned a custom role.
- Each institute has its default read-only Viewer template. No invitations were sent.

Deployment evidence at verification: Transportation's Vercel deployment for
`8175c7a` reported success. Occupancy's public Teams chunk still served the earlier
interface, so Felix must confirm publication of `1f07ddf` for both website and API.
Publication of the direct AI service (`3c6895a`) and Occupancy's separate
provisioning service remains unverified here. Do not assign custom operational
roles until their matching services are deployed. No Vercel publication was
performed by this database task.

If a setup warning remains, refresh/retry the current application. Persistent
failures need the deployed build and its configured database checked; the two
reviewed databases no longer lack the required Teams functions.
