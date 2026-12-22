# System admin Team removal

The system admin Institutions and Team tables use accessible X icon buttons with target-specific labels and tooltips. Clicking X opens a confirmation dialog; it does not remove a record immediately. The organization dialog keeps its existing empty-organization and exact-name checks.

The Team dialog requires the selected member’s exact name, or email when no name is available. It disables self-removal, blocks dismissal and duplicate submissions while saving, retains the row and draft on failure, and updates the directory only after confirmed account removal. Identity, canonical actor role, completed sign-in and current target role are checked again before submission.

Member removal uses the existing complete `/api/team/remove` protocol. Personal-file cleanup, retained company-record transfer, Auth deletion and database self/authority checks remain in that protocol; no profile-only deletion or new permission grant is introduced. A journaled cleanup can be retried manually if preparation has already revoked the target’s system-admin role. Recovery after a page reload remains available through the existing institution Teams removal journal.

This change needs no new Supabase migration or backend deployment. It operates only on the selected platform’s account; it does not match identities or copy permissions across projects. Website changes are local until published through the normal release workflow. Tests use synthetic identities and do not remove deployed accounts or organizations.
