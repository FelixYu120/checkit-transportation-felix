# Verified organization removal

Migration `20261221020000_verified_empty_organization_removal` was applied to project `tosyjcgpvmjlwubdarxl` on 2026-12-21. Both RPCs, their protected grants, the private audit/authorization tables, direct-delete trigger and migration history were verified. Anonymous RPC requests are rejected. No organizations were removed during setup or verification.

The Institutions directory exposes **Remove** only inside the system admin view. The dialog loads the server’s current organization name, revision and linked-data checks before enabling removal. The operator must type the exact name and explicitly choose Remove. Cancel, Escape and backdrop clicks dismiss without a mutation; dismissal and duplicate submission are blocked during removal. Failed requests keep the organization visible, and stale revisions require a fresh check and name confirmation.

Only empty organizations can be removed. Existing members, locations, sensors/devices, saved or retained reports, invitations, access assignments, configured roles/groups and email domains block removal. Retained history still counts as linked data. This is a guarded removal feature, not an archive workflow.

[Migration 20261221020000](../supabase/migrations/20261221020000_verified_empty_organization_removal.sql) installs two authenticated RPCs:

- `system_admin_institute_removal_status(target_institute)` returns the current name, opaque row revision and blockers.
- `remove_system_admin_institute(target_institute, confirmation_name, expected_version)` checks the canonical System Admin role and completed sign-in again, verifies the exact name and revision, locks reference writers, rechecks dependencies, then removes the empty institution and its unmodified unused seed Viewer role.

The reserved app review workspace is protected. No member, device, location, report, custom role/group or invitation is cascaded away. Uncertain responses are never automatically retried. The UI never falls back to direct table deletion if setup is missing.

A BEFORE DELETE trigger requires a private, transaction-bound authorization created only by the checked RPC; direct table deletion cannot bypass confirmation. The trigger consumes the authorization and stores an audit snapshot of the organization and actor. Audit tables have RLS and no client grants. The reference guard discovers foreign keys across schemas and known scalar/array institution references in the application schemas, including retained report scopes. Unknown reference types fail closed.

Only schema setup is deployed. Installing or verifying the migration does not remove real organizations. Website publication remains a separate release step.

Run the isolated database tests with:

```sh
python3 supabase/tests/run_organization_removal.py --platform PLATFORM
```

Use `occupancy` or `transportation`. This runner creates a temporary PostgreSQL cluster, tests deletion only against fixture organizations and shuts the cluster down. It never connects to a live database. The browser component and client protocol tests run through `npm test` in the platform website directory.
