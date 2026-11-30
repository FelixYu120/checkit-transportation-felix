# App Review workspace directory isolation

Applied and recorded on both matching hosted projects on November 30, 2026 (America/Los_Angeles). Both isolated local suites passed. Hosted rollback checks passed on both projects before application; application transactions verified unchanged non-review directory rows, preserved reviewer access, unchanged stored record counts, and unchanged pre-existing policies. Do not reapply this recorded migration.

App Review Workspace is the Field Teams Apple reviewer sandbox. Both Supabase projects use the reserved institution ID `rvbd290f`; it is separate from `ucsd`. Keep the reviewer account, installation fixtures, and Apple review credentials intact.

Migration `20261130010000_isolate_app_review_workspace.sql` adds restrictive SELECT policies. Anonymous users and accounts assigned to another institution no longer see the reviewer institution or its directory records. This also keeps it out of a CheckIt administrator's normal customer portal when their assigned institution is elsewhere. Access depends on current server-owned profile membership, not the workspace's display name or client-editable metadata.

Occupancy covers institutes, areas, buildings, and rooms. Transportation covers institutes and sensors. Child visibility resolves the parent institution through owner-executed helpers so an RLS-hidden parent cannot accidentally expose a child. Other institution rows, public room publication flags, existing MFA policies, and installation write permissions retain their existing rules. The reviewer retains its own directory and installation fixtures. Trusted service-role access and Supabase project administration can still manage the sandbox.

This is a database change; it needs no website or Field Teams build. Reload an already-open portal to refresh its directory. Apply only this reviewed migration to each matching project and record it in migration history; do not bulk-apply unrelated pending migrations.

## Regression checks

Use a disposable local database named `checkit_review_workspace_test`. The runner defaults to a local socket at `/private/tmp/checkit-review-workspace-sock`, port 55441:

```sh
python3 supabase/tests/run_review_workspace.py
```

The actual migration runs inside a rolled-back fixture transaction. Cases cover anonymous access; UCSD viewers/admins; CheckIt admins; reviewer access; renamed sandbox and matching real-institution labels; direct child lookups; existing public publication and MFA restrictions; stale reviewer claims after membership removal; and trusted service management. No live accounts or emails are used.

Before recording a hosted application, verify the normal directory matches its previous non-review rows, reviewer fixture access remains available, all stored directory counts are unchanged, and all pre-existing policies remain unchanged. A failed verification must roll back that project's transaction.

To roll back this release, drop only the `checkit_review_directory` policies on the tables named above, then drop its `checkit_review_*_visible` helper functions in child-to-parent order. Preserve every pre-existing policy and all reviewer data.
