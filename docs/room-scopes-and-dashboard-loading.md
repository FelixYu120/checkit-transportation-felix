# Dashboard loading and location access

Dashboard content stays mounted and requests run concurrently. A single page
spinner covers the dashboard until all data/report loading markers settle.
Terminal failures reveal their retry/error state rather than keeping the page
hidden. The same panels, navigation and map stay mounted during loading.

Teams role, group, member, invitation and removal dialogs support backdrop
clicks. Inside clicks and dragging from inside to outside do not dismiss them.
In-flight mutations retain their existing close protection.

## Occupancy room access

The searchable location picker groups buildings beneath selected campuses, with
expandable building rows, permitted room counts and nested room checkboxes.
An explicit whole-building choice includes all its rooms and removes redundant
individual grants. Whole-area/building choices appear only when grantable.
Derived parent navigation for a room-only administrator grants no parent access.
Removing an area clears its building and room grants from the draft.
Traffic retains its area/lane hierarchy; it does not have occupancy rooms.

Occupancy's `20261201090000_room_team_scopes.sql` is installed through the exact
`enable-room-team-scopes.sql` release bundle. Existing member grants, roles,
groups, memberships, audit records, invitations, private helper ACLs, unrelated
policies and normalized parent write predicates have identical before/after
aggregate fingerprints. No member was reassigned during installation.

The server enforces individual room scope for room rows, history, daily summaries,
analytics RPCs, device health and device authorization. Parent rows are exposed
for read navigation only. Room-only managers cannot delegate siblings or entire
buildings, move rooms, reassign room sensors, or change parent buildings. Group
union and removal apply to rooms immediately. Existing role, institution, own-
authority, invitation, MFA, version and abuse-limit guards remain in force.

## Validation

Occupancy passes 571 frontend tests; Transportation passes 631 with one existing
skip. Changed JavaScript lint passes. Both production builds pass. Rollback-only
SQL validates exact existing visibility across multiple synthetic identities,
unchanged parent write semantics, room isolation, group union/revocation, private
endpoint protection, definition budgets and the 20,000-observation history path.

```sh
# In the Occupancy repository, using the isolated local test database:
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --definition-limits --history-scope-performance
```

Frontend changes remain local: no GitHub push or Vercel publication. There was no
connected browser for a visual walkthrough.
