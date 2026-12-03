# Delegated roles and platform performance — December 1, 2026

The hosted database installer was applied on December 1, 2026 to fix the Teams
setup mismatch. Website changes remain local and have not been pushed or published.

## Role behavior

Custom roles now have two independent permissions:

- **Assign roles** (`team.roles.assign`): assign existing institution roles to
  another member within the caller's locations and permission limits.
- **Manage role definitions** (`team.roles.manage`): create, edit and archive
  reusable role definitions. This does not imply assignment authority.

Regular Admins retain both capabilities. Existing custom roles receive neither
unless an authorized administrator explicitly edits their definition. Managed groups now determine member locations; see `managed-team-groups.md`.
Role permissions remain independent from location scope. The earlier unified
profile Save, per-type location dropdowns, and grouped member directory are kept.
Traffic lane dropdowns use the backend's `corridor` identifiers.

Live database checks deny self-management, changing protected admin levels,
roles or members with permissions beyond the caller's own, foreign institutions,
wider location grants, pending removals, stale definition versions and shared
roles affecting wider members or outstanding invitation plans. The scope and
removal APIs remain System Admin-only. Delegated roles cannot send invitations.
Permission revocation takes effect on the next server request. Anonymous callers
and direct authenticated calls to private helpers remain denied.

A single workspace RPC now returns the role catalog, group data and current
actor permissions. Basic members receive no delegation location metadata.
The UI fails closed with a setup message when the new backend is absent.

## Performance changes

Transportation routes load on demand rather than importing the map, report
editor and every page before login. Both platforms load their embedded map
inside its own loading boundary so dashboard content can render independently.
The existing mounted-map behavior during dashboard navigation is preserved.

MFA and account-readiness reads run concurrently while all checks remain
required. Newer verification requests still supersede delayed old responses;
a delayed request must never block revocation. Hidden tabs skip periodic
verification and verify again on return. Unchanged verified profile data reuses
its context value instead of rerendering consumers unnecessarily.

Team member rows and status reads run concurrently after identity verification.
Overlapping team-directory refreshes are suppressed. Workspace indexes avoid
repeated full-directory scans during member rendering. Valid signed photo URLs
are reused per verified viewer/client for up to 50 minutes, renewed before their
one-hour server expiry, kept only in memory and cleared on portal exit or account
changes. No permission decision is cached.

The local minified **entry script** changed from 3,553,979 to
565,346 bytes (1,031,666 to 168,830
bytes with gzip). This measures the entry asset, not total application download
size or real-user latency. Other route/map chunks still load when needed.
No connected browser was available for an authenticated visual walkthrough or
live timing comparison. Existing large map/editor chunk warnings remain.

## Validation

- Occupancy: 533 frontend tests passed.
- Transportation: 604 frontend tests passed; one existing skip.
- Changed JavaScript lint and both production builds passed.
- Both exact installers passed rollback-only synthetic SQL fixtures, including
  independent capabilities, stronger/foreign/wider member denial, self changes,
  pending removals, live invitation scope, protected actions, revocation and
  recorded-source checksum verification. No real user or invitation was changed.

Reproduce SQL validation with:

```sh
python3 supabase/tests/run_custom_team_roles.py --release-bundle --delegated-role-management
```

## Rollout

1. Install this repository's exact `docs/enable-delegated-team-roles.sql` once
   after the already-installed `20261201020000` prerequisites. It records
   `20261201030000` and rejects repeated/partial installation. Do not rerun older
   one-time installers or apply unrelated pending migrations.
2. Publish the matching website through Felix's normal release process.
3. Verify the two capabilities with controlled accounts, then compare login,
   dashboard navigation, Teams search and map loading on each live platform.

The completed installation changed no existing profile roles, custom-role
definitions, memberships or location grants; before/after hashes matched on both
platforms. Assigning either new capability remains an
explicit administrator action. Code publication and the live performance check remain separate release steps.
The database rollout is complete; do not rerun this one-time installer.

## Blank-page startup correction

The initial MFA lazy-page declaration preceded the React import. Vite's development
CommonJS interop emits a `const lazy` declaration at that import position, so the
page initializer threw a ReferenceError before the application could mount.
The initializer now follows the React import in both apps. The live local Vite
responses confirm the corrected execution order.

A regression test executes the actual Vite-transformed React bindings and lazy
page initializers. It uses an isolated dependency cache without opening HTTP or
WebSocket listeners. Startup, routing and access-verification tests passed:
47 for Occupancy and 39 for Transportation. Changed JavaScript lint and both
production builds passed.

## Teams setup and canceled reads

The new frontend required `delegation_version` and live actor-permission fields,
but both hosted databases still served the earlier administrator workspace. The
exact `20261201030000` installer was tested again using synthetic fixtures and
then applied through the supported Supabase CLI. Previous prerequisite checksums
matched the repository sources. Recorded migration checksums now match the exact
new source, and profile-role, role-definition, membership and location-grant
fingerprints were preserved. Anonymous workspace access remains denied.

The available successful-query statistics did not reproduce a sustained slow
Teams query. No real account session was used for diagnostics. Frontend read
cancellations (`57014`) now receive one retry after 150 ms. Permission denials,
missing endpoints, role changes and all other writes are never automatically
retried. If loading still fails, the directory shows a concise timeout message
and a Retry action; background failures retain the existing directory.

Targeted frontend validation passed 125 tests for Occupancy and 133 for
Transportation, including canceled-read recovery, bounded retries, no retry of
permission denials or writes, and recovery from the directory Retry control.
Changed JavaScript lint passed. Production builds were run for both platforms.
Refresh Teams after the database installation so its workspace data is reloaded.
The timeout handling and Retry control still require the local code or matching
website publication; no GitHub push or Vercel publication was performed.


## Invite group dropdown

The invitation form now offers a multi-select Groups dropdown on both platforms.
Its options come from the managed catalog for the chosen institution, including
configured groups with no members yet. There are no seeded group names. Groups remain optional, changing institution
clears the selection, and selection is capped at the existing ten-group limit.
Member profiles also use group dropdowns. Administrators create group definitions
and set their locations in Manage groups.
Both Teams component suites passed 88 tests after this change.

## Field Teams role correction

Supported CLI reads confirmed that the reported account's primary profile role
is `checkit_admin` in both hosted databases. Occupancy also had a legacy
`field_teams_role` override of `viewer`. A guarded, single-profile transaction
changed that override to `admin`, the highest value supported by its constraint.
The transaction checked that every other profile field remained identical;
the authoritative System Admin role and institution were preserved.
Transportation required no account change.

The current mobile client already reads the authoritative shared profile role.
Its local display label now says System Admin for `checkit_admin`, matching the
websites. All 14 profile tests and the mobile typecheck passed. No mobile build
was published. Reopen Field Teams to refresh profile data; an installed older
client may need a matching app update if it continues to use legacy labels.


## Managed groups and institution role deletion

The matching backend is installed on both platforms; existing access fingerprints
are unchanged. See `managed-team-groups.md` for current group/location behavior,
role replacement on deletion, validation and website release requirements.
