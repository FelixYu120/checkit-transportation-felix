# CheckIt admin access to multiple institutes

Implemented locally for Occupancy and Transportation. This work does not change
any real account's role, institute, password or membership, and has not been
pushed or applied to hosted databases. Transportation notifications remain on hold.

## Behavior

- A current profile with the exact server role `checkit_admin` may navigate all
  available customer institutes in one signed-in session, without changing its
  assigned institute or creating another account. Empty institutes also appear.
- `admin`, `viewer`, legacy `user`, `field_operator` and
  `checkit_field_operator` remain bounded to their assigned institute. The new
  permissive database read is added only for CheckIt admins; existing narrower
  permissions for other roles remain in force.
- The restrictive database boundary applies to reads and existing writes, so a
  broad legacy policy or forged URL cannot grant cross-institute access. No new
  write grants are added. Role changes are read from the current server profile;
  stale user metadata cannot preserve global access after demotion.
- Completed sign-in, session validity and MFA still apply to CheckIt admins.
  Reviewer-workspace isolation, public publication rules, trusted service-role
  ingestion and existing report ownership/sharing controls remain in place.
- Occupancy sidebar and comparison links use actual area/building/room IDs so
  duplicate names in different institutes cannot select the wrong location.
  Breadcrumbs retain location names. Old ambiguous name-based overview links
  ask the user to choose from the sidebar. Unscoped route caches were removed.
- Directories verify the signed-in user's current profile, filter local roles
  explicitly and do not guess an institute for an unassigned area or hidden
  parent. Failed or outdated sidebar loads cannot repopulate the current view.

## Rollout

1. Review the matching project's
   `supabase/migrations/20261130080000_multi_institute_admin_access.sql`.
   Required existing migrations include the account/session/MFA controls,
   `20261130010000_isolate_app_review_workspace.sql` and the previously reviewed
   endpoint security updates. Do not bulk-apply unrelated pending migrations.
2. Apply and record this single matching migration through the normal reviewed
   database release process. It creates functions/policies and changes no roles
   or source records. Existing table/column grants are retained.
3. Apply the matching `20261130090000_checkit_admin_institutes.sql` after the
   institute-access migration. Its `checkit_admin_institutes()` RPC rejects
   non-admin or incomplete sessions and counts only rows visible through RLS,
   preserving the reviewer-workspace exclusion. This grants no write access.
4. Publish the updated websites through Felix after explicit GitHub publication
   authorization. A source push does not prove the database change is active.
5. In each platform, use a controlled CheckIt-admin account to open two customer
   institutes in one session and in separate tabs. Check institute overview,
   room/corridor drill-down and exports. Test duplicate location names and an
   empty institute. Occupancy and Transportation still have separate identities.
6. Repeat direct requests and manipulated URLs as each non-global role. Verify
   foreign reads return no private rows and foreign writes are denied. Verify a
   role demotion or revoked session removes wider access, and normal local work
   still functions. Existing public map data is governed by its publication rules.

## Local verification

- `src/lib/instituteAccess.test.js` in each website covers exact role authority,
  forged metadata, removed assignments, demotion, scoped navigation, empty
  institutes and duplicate names.
- Occupancy `MultiInstituteRouting.test.js` exercises the real route components
  across two institutes and duplicate names, late responses, reopening after
  access is lost, and ambiguous old links.
- `python supabase/tests/run_multi_institute_access.py` in each repository runs
  the actual review-isolation and new institute migrations against synthetic
  fixtures in a local-only `checkit_mfa_test` database. All fixtures roll back.
  It checks all roles, narrow and broad legacy policies, direct IDs, foreign
  writes, incomplete sign-in, demotion, reviewer access and service-role reads.

Validation results before the final dropdown refinement: 458 Occupancy website
tests and 522 Transportation website tests passed (one existing Transportation skip). Both production builds and
changed-file lint passed. Both rollback-only SQL fixtures passed, including
Occupancy's private device health and firmware state.


Interface follow-up: editable team-member profiles now submit role changes with
Save in the same footer as Resend invite. Navigation names toggle their child
sections; name selection navigates to the matching overview through the client router,
while the dropdown independently opens or closes. Occupancy floors also toggle their room lists. These
follow-up interface changes are local and have not been published.


## Institutes overview and smooth navigation

CheckIt admins use Back to institutes inside Analytics to open `/institutes`; there is no separate Institutes header tab. It lists all
available customer institutes with search, area counts and room/corridor counts,
including empty institutes. The current verified portal profile controls the
back link and route guard. Ordinary institute admins and other roles have no entry,
are redirected if they enter the URL, and are denied by the data RPC. Existing
portal session/MFA checks still apply. No account was promoted or reassigned.

Dashboard area selection no longer reloads or clears the sidebar directory.
The directory loads for the current identity/role, with URL expansion handled
separately. Sidebar scroll and expanded sections persist across selection;
Occupancy catches lazy page loading inside the data panel, keeping the map and
navigation mounted. Transportation ignores superseded institute/area requests.

Local regressions cover sidebar identity, scroll position and a single directory
load across navigation, admin-only menu/URL/RPC access, role demotion, search,
empty institutes and late responses. These new changes remain local until the
matching websites and migrations are released together.


The final navigation refinement also passed both products' sidebar interaction
suites, including selecting an already-open area from a child page. It updates
the overview without refetching the directory, losing scroll, or forcing the
explicitly collapsed branch back open. Both builds, changed-file lint and the
extended admin-only SQL endpoint fixtures passed. Production deployment and the
matching reviewed database migrations remain pending.


## Selected-institute workspace

Analytics now shows only the selected institute's navigation tree. A CheckIt
admin uses Back to institutes to choose another institute; the three primary
header tabs stay Analytics, Insights Studio and Teams. The overview is part of
Analytics. Direct area/building URLs retain the correct institute; ambiguous
old name-only URLs never choose an arbitrary institution.

Read-only probes confirmed `checkit_admin_institutes` is missing from both
configured hosted projects (`404`/`PGRST202`). The frontend catalog loader now
verifies the current server profile and full session readiness, then uses the
count RPC when installed. Only that missing-endpoint code permits a name-only
fallback through the existing `institutes` table under the caller's existing
RLS/grants. Permission, session and service failures do not trigger a fallback.
Unavailable counts are hidden rather than invented. This compatibility path
adds no public grants, elevated credentials or access to private telemetry.
The reviewed database migrations still need deployment for the new policies
and counts; no production migration or role change was performed here.

Occupancy also retains the native ArcGIS MapView across area selections rather
than destroying and rebuilding it for each URL parameter change. Map click
navigation uses the current route context. Regression checks cover its lifetime,
scoped sidebar navigation, the admin-only back link and missing-RPC loading.

Final local validation: 542 Transportation tests passed with one existing skip;
production build, changed-JavaScript lint (21 files), and `git diff --check`
passed. Browser visual verification was unavailable because no browser session
was connected. This work remains uncommitted and unpublished; hosted database
migrations are pending.

Institute cards now include an institute icon, Transportation label, available
counts, and up to three area-name previews. Optional, fully paginated sensor
directory metadata uses the verified admin's existing RLS access and can supply
area/corridor counts when the count RPC is missing; unavailable metadata leaves
counts unknown. No sensor telemetry or health data is queried for these previews.
No decorative arrows, open-action text or Refresh button were reintroduced. The
affected catalog/page suites passed 26 tests, with changed-file lint and card CSS
syntax checks passing.
