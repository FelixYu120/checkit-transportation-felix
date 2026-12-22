# System admin organization creation

The system admin sidebar’s **New organization** action opens `/institutes/new`. It creates an institution in the current platform’s database and returns to the refreshed Institutions list.

Migration `20261221010000_system_admin_organization_creation` was applied to this platform’s Supabase project `tosyjcgpvmjlwubdarxl` on 2026-12-21. The function owner, protected execute grants, migration history and published RPC were verified. No organizations or members were changed during deployment.

For a new environment, apply [the organization creation migration](../supabase/migrations/20261221010000_system_admin_organization_creation.sql) after existing authentication, profile and institution setup. The UI shows a setup message if the RPC is unavailable. Both platforms use a maximum name length of 150 characters and slug length of 50 characters, matching the narrower deployed schema.

The RPC checks the authenticated user’s canonical `checkit_admin` profile and `portal_account_ready()`. It validates the name and slug, reserves the app review workspace slug, and inserts one institution without overwriting an existing slug. Existing institution-insert triggers remain responsible for initial reusable role definitions. It does not change any member’s role, institution or access scope.

Run the authorization and validation tests in a disposable local PostgreSQL cluster:

```sh
python3 supabase/tests/run_organization_creation.py --platform PLATFORM
```

Use `occupancy` or `transportation` for `PLATFORM`. The runner accepts `--postgres-bin` and uses only a temporary Unix socket. It rolls back fixture changes, stops its server and removes the temporary cluster. It never connects to a deployed database.
