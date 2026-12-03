# Delegated group management

`team.groups.manage` (Manage groups) is an independent, opt-in custom-role
permission. Built-in Admins retain their existing group authority. Existing
custom roles, assignments, scopes and definitions are not upgraded or rewritten.
The role permission allowlist now supports eight capabilities.

Group-only delegates receive a scoped Teams workspace and can create, edit,
remove unused groups, and update membership of weaker, permitted members. They
cannot assign/edit roles, invite members, change protected admin levels, remove
accounts, change direct scopes, affect their own access or act beyond their
institution/locations/permissions. Shared group edits retain the member, pending
invitation, version and scope guards. Creation/mutation budgets are unchanged.
Revoking the permission takes effect on the next server call.

A group requires an explicitly saved selected-location scope or All locations
setting before assignment. Unconfigured definitions say locations not set;
selected names absent from the catalog say group unavailable. An idle Teams
page refreshes its workspace when focus returns without replacing open drafts.
No group names are seeded and no scope is inferred from a group label.

Both linked backends have the exact `20261202010000` release installed using
`enable-delegated-group-management.sql`. Before/after aggregate fingerprints
match for profiles, role/group definitions and assignments, location grants,
invitation plans, both audit tables, every RLS policy and existing function ACLs.
Facilities was reviewed read-only; no locations or membership were changed.

Validation: rollback-only synthetic SQL covers group-only CRUD/membership,
stronger/self/protected/foreign/wider targets, role/invite/removal/direct-scope
escalation denial, pending plans, stale versions, all eight permissions, shared
creation quotas and immediate revocation. Occupancy also runs room isolation and
the 20,000-observation history checks in the same fixture. Frontend tests pass:
Occupancy 588; Transportation 648 with one existing skip. Both production builds,
changed JavaScript lint and whitespace checks pass.

```sh
# Occupancy
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --history-scope-performance --group-permissions
# Transportation
python3 supabase/tests/run_custom_team_roles.py --release-bundle --location-hierarchy --group-permissions
```

Website changes remain local and unpublished; no GitHub push or Vercel
publication was performed. No connected browser was available for visual QA.
