# System admin archive and invitations

Institutions shows active organizations. Archived organizations has its own page; status filters have been removed. Archive and Restore require a fresh server review, the exact organization name and its current revision. The review workspace (`rvbd290f`) is protected. The X action still removes only empty organizations through the existing verified removal protocol.

Archiving retains business records, profiles, roles, custom roles, groups and location scopes. It suspends ordinary members through the installed readiness/MFA checks and archive-aware review/RLS boundaries, including existing sessions and retained history. Public directory access excludes archived organizations. System Admins retain access to organization management; archived rows do not open analytics. Service ingestion remains available. Restoration retains current permissions and does not recreate removed accounts or reset invitation expiry.

Lifecycle changes use single-use transaction authorizations and a private audit journal. Direct client/service updates to archive fields are blocked. Assigning new members or reserving/delivering invitations into archived organizations is blocked at the database. No existing organization was archived as part of installation or verification.

Team has one green Invite action with a multi-email form (up to 25 unique addresses) and an active home institution. System Admin is fixed; this is global access, independent of home institution. Existing accounts keep their roles; an existing lower-role member must be changed through their profile rather than invited into a new role. Server permission checks, invitation plans and shared quotas remain authoritative. Per-email outcomes preserve failed addresses without re-sending successful recipients.

Pending/expired invitation status comes from the server invitation record. Completed signup awaiting password login and joined status use server sign-in tracking. Unverified legacy status is shown as a dash. Resend verifies that the exact account is still pending and preserves its current assignment. The X action withdraws account/access through the existing exact-name confirmation and complete account-removal API, including Auth and personal-file cleanup. It is never a profile-only deletion or a guessed token cancellation.

The follow-up management functionality is documented in [system-admin-operations.md](system-admin-operations.md).

Migration `20261221030000_organization_archive.sql` is applied to Occupancy (`xbnvxjqwrmcpbzzxnfwl`) and Transportation (`tosyjcgpvmjlwubdarxl`). The live verification confirmed the migration journal, function ownership and grants, private RLS, triggers, zero archived organizations and anonymous RPC denial. No invitations were sent. Unrelated pending migrations were not applied.

Frontend changes and the invitation API guard remain local. Felix must publish each website and the corresponding invitation API (Occupancy cloud backend; Transportation website API). No Git push or Vercel publication was performed.

Validation includes both website suites and production builds, invitation API tests, and disposable PostgreSQL tests for both schemas. The SQL tests cover direct-update denial, canonical role checks, stale reviews, protected review isolation, session/read/history denial, public directory exclusion, service data access, assignment/invitation guards, audit entries, restoration, retained records and original MFA requirements/function OIDs. Website component tests cover filtering, confirmation, locked dialogs, stale reviews, invitation batching, resend errors and session exit. No interactive browser session was available for visual verification.

Run database checks with `python3 supabase/tests/run_organization_archive.py --platform occupancy` or `--platform transportation` in the matching repository. The runner uses a disposable PostgreSQL cluster and rolls back its fixtures.
