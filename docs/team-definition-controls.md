# Existing roles and groups before creation

The Teams managers start with the institution's existing-role or existing-group
selector. Choosing an item opens its editor and removal action. Add role/Add group
explicitly opens a separate new definition; opening a manager does not create or
save anything. New roles start with required analytics access only. New groups
start with an empty selected-location scope, requiring a deliberate location
choice before saving. Switching to Add clears the existing definition's draft.

Stale/missing role IDs cannot silently become creation requests. A newly saved
role remains editable without a workspace reload. Existing protected-level,
institution, location, stronger-member and own-authority checks remain enforced
by the original server functions.

## Server limits

Migration `20261201070000_team_definition_limits.sql` wraps the public role/group
save and removal endpoints with a shared, serialized budget. The old entry points
move into the private schema and cannot be called directly by authenticated or
anonymous clients. Group parameter qualification is preserved after renaming the
original PL/pgSQL function. Original validations, version checks, quotas on invites,
member replacement, active invitation protection and audit writes still run.

- 50 active reusable roles per institution.
- 100 active groups per institution.
- 10 new roles/groups per actor per rolling minute, shared across both types.
- 50 new roles/groups per institution per rolling hour, shared across actors/types.
- 30 definition changes per actor per rolling minute, including creation, edits
  and removal. Member-transfer audit rows do not multiply the definition charge.

The active-item caps apply only to additions. Existing items are not removed,
rewritten or promoted during setup. Editing and cleanup remain available under
the separate mutation rate limit. Removing an unused item frees an active slot.
Counts come from private server records and audits, with transaction locking to
serialize concurrent changes. Client-supplied counters or permission decisions
are never accepted. Failed writes are not automatically retried.

## Validation and release

The matching backend is installed and verified on both platforms. Before/after
fingerprints match for profile roles, role/group definitions, memberships,
location grants, audits and all policies. Private bypass endpoints remain denied.

The exact one-time installer is `docs/enable-team-definition-limits.sql`, after
the already-installed managed-group prerequisite. The installer rejects repeated
application and records the exact migration source. Website code remains local
and has not been pushed or published; use Felix's normal publication process.

Frontend tests verify existing selectors appear before creation controls, Add
resets permission/scope drafts, no implicit save occurs, and new group scopes need
locations. All 562 Occupancy tests and 625 Transportation tests pass (one existing
Transportation skip). Changed-file lint and both production builds pass.

Rollback-only SQL fixtures cover active caps, cleanup/freeing slots, combined
creation rate limits, mutation limits on every public deletion path,
institution-wide limits across actors, denial for weak/foreign/unready callers,
private-entry-point denial and no residual definitions after rejected writes.
Occupancy additionally passes the complete history-scope performance fixture
with these wrappers installed in the same rollback-only run.

```sh
python3 supabase/tests/run_custom_team_roles.py --release-bundle --definition-limits
# Occupancy integration:
python3 supabase/tests/run_custom_team_roles.py --release-bundle --history-scope-performance --definition-limits
```


## Dialog presentation

The role/group management buttons now have matching icons and sizing. Dialogs
share one spacing system, aligned custom select arrows, a consistent header and
editing panel, visible plus icons on Add actions, and matching footer controls.
Permission choices use two columns on desktop and one on narrow screens. Dialog
height is constrained to the viewport, with a sticky close/header area. Existing
catalog-first behavior, explicit creation, permissions and server limits remain.
The 94 Teams interaction tests pass on each platform. Changed JavaScript lint and
production builds validate the implementation; no browser was connected for
visual verification. Website changes remain local and unpublished.
