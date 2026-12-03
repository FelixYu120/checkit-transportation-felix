# Institution roles and managed groups

The exact `20261201050000` installer is installed on both hosted platforms.
The website changes are local and have not been pushed or published. Felix owns
normal website publication. Do not rerun the one-time installer.

## Role deletion

Manage roles offers deletion of reusable institution roles. Assigned roles need
an explicit replacement from the same institution. The server verifies definition
management and assignment authority, member scope, current permissions and version,
then transfers memberships and archives the old role in one transaction.
Protected Admin/System Admin levels cannot be deleted. Active invitation plans
block deletion until they finish. Role audits record transfers and archival.

## Group access

Manage groups supports creating, inspecting, renaming, scoping and deleting
institution groups. Member and invitation forms select existing groups through
dropdowns. The directory group filter still contains only labels assigned to
currently matching members; unused definitions appear in assignment dropdowns,
not the directory filter. Group names are never seeded in frontend code.

Group membership determines location access. New invitation and membership
choices allow one group, with an explicit No group option. Selecting another
group replaces the draft selection and uses only its locations. Existing multiple
assignments retain their combined saved locations until explicitly replaced or
cleared; an all-locations group grants the whole institution. These grants
materialize in the existing private `team_access` record, so dashboards, analytics,
operations and backend authorization use the existing location predicates.
Roles continue to control actions separately from location access. Removing the
last group through membership editing leaves no location grant; a System Admin
can subsequently set explicit individual access. Group definition edits update
all affected members atomically. Group choices in invitation reservations are
resolved on the server, ignoring client-supplied scope for configured groups.

System Admins and institution Admins manage groups within their authority.
Institution Admins cannot edit their own authority, protected/stronger members,
foreign institutions, wider locations or groups affecting those members. Existing
role delegates do not automatically receive group management. Group edits and
deletions block while active invitation plans use them. Assigned groups must be
reassigned before deletion. Writes are never automatically retried.

Existing member labels were imported as unconfigured definitions. Installing the
migration does not change their location access. An administrator must explicitly
configure a group's locations to activate its scope for existing members. New
assignments require configured groups. Unconfigured groups are marked in dropdowns.

## Validation and rollout

Before/after hosted fingerprints match for profile roles, direct/materialized
location grants, custom-role definitions, role assignments and existing policies
on both platforms. Recorded migration checksums match this repository's source.
All imported groups remain unconfigured. Anonymous writes and direct calls to
private scope helpers are denied. No real member, role, invite or group scope was
changed as part of validation.

Rollback-only synthetic SQL fixtures cover union access, immediate scope
revocation, last-group removal, group rename propagation, stale versions,
foreign and wider scope denial, own-access protection, null-role denial,
invitation plans, role transfer/deletion and private endpoint denial. Occupancy
also passes these checks together with the 20,000-row read-permission fixture.

```sh
python3 supabase/tests/run_custom_team_roles.py --release-bundle --managed-groups
# Occupancy can additionally validate its read-policy optimization:
python3 supabase/tests/run_custom_team_roles.py --release-bundle --managed-groups --read-policy-performance
```

Occupancy passes all 560 frontend tests. Transportation passes 623 tests with
one existing skip. Both production builds pass. Changed JavaScript lint passes.
There was no connected browser for an authenticated visual walkthrough. Publish
the matching website through the normal process before testing the new controls
on the hosted website. Older website builds cannot create new free-form labels;
configured groups must be selected through the managed-group controls.


## Catalog-first controls and abuse limits

Managers now display existing-item selectors before creation fields, with explicit
Add actions. The server additionally enforces shared creation/mutation budgets
and institution active-item caps; see `team-definition-controls.md`.


## Area-filtered location selection (December 1)

The profile, invitation and group editors first select campuses/areas to filter
building/lane choices. Selecting a parent is navigation only; an administrator
must choose individual buildings/lanes or explicitly choose All buildings/lanes
in that parent. Removing a parent also clears its selected locations. Whole-area
access is offered only when that area was already an authorized grant option.
Restricted administrators can navigate a parent derived from permitted child
locations without gaining a whole-area grant option.

`20261201080000_team_location_hierarchy.sql` adds authoritative parent IDs/names
to child location options. The exact one-time installer is
`enable-team-location-hierarchy.sql`. Existing location predicates, helper ACLs,
member scopes, definitions, membership, audit records and policies are preserved.
The frontend uses these IDs rather than parsing labels or hardcoding areas.
Role/group saves now show a persistent, accessible green confirmation after the
write succeeds. Errors clear success and retain the draft.

Validation: both exact installers pass rollback-only synthetic permission tests,
including building/lane-only administrators and all existing abuse limits.
Occupancy also passes its history-policy performance checks in the same run.
Frontend tests pass (Occupancy 566; Transportation 629 plus one existing skip),
changed JavaScript lint passes, and both production builds pass. Dashboard metric
cards/charts show accessible spinner icons until values are available; room rows
keep the data-flow presentation without extra loading/no-observation text.
No browser was connected for a visual walkthrough. Frontend changes are local;
no GitHub push or Vercel publication was performed.

The hierarchy metadata installer is applied to both linked backends. Before/after
aggregate fingerprints match for profiles, location grants, roles, role assignments,
groups, invitation plans, both audit tables, every row policy and helper ACL.
Removing the added output metadata from the function source yields the identical
authorized-location query. Recorded release source checksums match the repository.


## Single group selection — December 2, 2026

The website uses native radio choices for group assignment. Choosing a different
group replaces the selection, and No group clears it. Invitation parsing rejects
multiple group names. An unrelated member edit preserves existing multi-group
assignments; an explicit group edit replaces them with the single chosen group.
Existing institution, scope, permission and server inheritance rules still apply.
This is a local website update and changes no stored memberships during rollout.
