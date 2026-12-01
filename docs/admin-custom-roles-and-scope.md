# Administrator roles and location scope — December 1, 2026

The user confirmed that regular administrators can create/edit and assign custom
roles within their institution and existing location limits. This supersedes the
previous invite-only rule for custom-role management.

## Interface

- Cards show location access separately from groups, with a location count and a
  named preview. Profiles show the institute and full named-location list.
- System Admin access is labeled All customer locations. Missing scope data is
  never presented as unrestricted access; unavailable labels do not expose IDs.
- Location editing is collapsed under Edit access and groups. The selector has
  search and a selected count; filtering preserves existing selections.
- Both platforms use matching spacing, type sizes, control heights and responsive
  layouts. Occupancy uses campuses/buildings and Traffic uses areas/lanes.
- Role assignment stays inside member profiles with Save in the footer. Regular
  Admins receive custom-role choices only. System Admins also receive Admin and
  System Admin levels and the institution selector.
- Custom-role editing uses the server's editable-role list and grantable
  permissions. Wider shared roles are disabled for a limited Admin.

## Database enforcement

The follow-up migration is `20261201020000_admin_custom_role_management.sql`.
Use this repository's exact `docs/enable-admin-custom-roles.sql` installer; the
previous custom-role release `20261201010000` must already be installed.

A separate custom-role member guard checks current readiness/MFA, actor and
member roles, institution, self-management, removal state, stale grants and exact
location delegation. The shared member-removal/scope guard remains System
Admin-only. Admins cannot change protected admin levels or grant a role's
permissions beyond their own. Editing a shared template checks every assigned
member and outstanding invitation plan against the administrator's scope.

The original role setter's self and protected-role checks are preserved in a
private clone used only by validated custom-role assignment. Its production
return type is a profile composite; explicit JSON conversion fixes role-save
responses and also supports installations whose legacy setter returns JSON.
Neither private setter is executable directly by authenticated clients.

Normal invitations remain fixed Admin and inherit the inviter's database scope.
This release does not change invite quotas, invitation delivery, scope/group
editing authority, or removal authority. No existing member is promoted or
reassigned when installing the migration.

## Verification and release

The rollback-only SQL fixture uses the real production profile return type and
checks allowed scoped assignment, foreign institutions, protected admin levels,
self-management, shared templates, wider invitation plans, insufficient
capabilities, role response conversion, preserved scope and private-helper denial.
Run `python supabase/tests/run_custom_team_roles.py --release-bundle --admin-role-management`.
Frontend tests cover both admin option sets, named scope display, location search,
selection preservation, and existing invite/removal safeguards.

The installer is compatible with the current custom-role API and interface;
existing protected actions retain their checks. Felix publishes the matching
website updates. Database/application release results are recorded separately.
Browser discovery returned no available browser, so no visual browser walkthrough
is claimed; interface checks use DOM interaction tests and production builds.


## Completed database installation and local results

Both platform-specific installers committed on December 1, 2026. Hosted read-only
verification confirmed the recorded migration checksum matches the exact source,
the scoped custom-role guard is installed, protected member/scope management
remains System Admin-only, role responses use explicit JSON conversion, and
private helpers and anonymous role-management entry points are denied. Before/
after fingerprints match for all existing profile roles and institute assignments.
No actual member was reassigned and no invitation was sent.

Local verification: Occupancy **518 tests passed**; Transportation **589 passed**
with one existing skip. Both exact installers passed their rollback-only fixtures
and source-history checksum checks. Both production builds, changed runtime
JavaScript lint, and whitespace checks passed.

Code publication and application deployment are separate from this database
installation. Felix deploys the website changes from each platform's `main`.
The database update is already complete; do not rerun the one-time installer.
