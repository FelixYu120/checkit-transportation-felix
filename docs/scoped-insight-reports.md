# Scoped Insight Studio reports and Teams controls

Individual member roles are assigned in Teams → member profile → Role. Reusable
role definitions are edited in Manage roles and affect all assigned members.
Per-user permission exceptions are intentionally avoided. Manage role definitions,
Assign roles, and Manage groups are separate delegated capabilities.

The Invite button stays green. Canceling Remove returns to the member profile,
retaining its unsaved role and open access editor; successful removal closes both.

## Report boundary

Migration `20261202020000_scoped_insight_reports.sql` replaces the old blanket
full-location requirement with server-owned report source metadata. Sources are
resolved against actual location records. Occupancy supports room/building/floor/
campus sources; Transportation supports lane sources and institute aggregates.
An institute aggregate requires full access unless its recorded sensor list is
explicitly restricted. Multiple sources require access to every source.

Database triggers validate saves, shares and version snapshots. Restrictive RLS
covers reports and workflow records; definer workflow access checks use the same
scope. Existing ownership, explicit sharing, MFA, portal-setup and capability
checks remain. Sharing requires each recipient to cover the report's scope;
editor shares also require reports.manage. Report owners alone manage shares.
The isolated review workspace remains isolated from other System Admin accounts.

The metadata retains the union of current and historical sources, so narrowing a
draft cannot expose older, wider versions. Reducing a member's direct/group scope
blocks subsequent reads, workflow calls and export authorization. The UI rechecks
with authorize_report_scope before saving, previewing and capturing a PDF; direct
API requests are independently constrained by the database.

Legacy snapshots without verifiable source context are blocked for non-System
Admins. Create a fresh report from permitted sources; simply resaving the old
report cannot erase its retained history. Unknown data widget types fail closed.
Source envelopes are capped at 1,000 locations and layouts at 500 widgets.

This validates configured source access. It does not certify that manually typed
text or uploaded images are true telemetry, retract previously downloaded PDFs,
or erase information already fetched into a browser. It is targeted report
protection, not a complete penetration test of every platform endpoint.

## Invitation and role/group enforcement

Authority comes from current server-side profiles, roles and scopes, never an
editable browser role label. Invitations are reservation/delivery checked, not
just hidden in the UI. Signup is invitation-only; removed identities are not
silently restored. Regular Admin invitations currently create same-institution
Admins with inherited scope. Only System Admins choose protected admin levels;
custom delegates cannot invite. Choosing a weaker custom role during a regular
Admin invitation would require a separate explicit extension of that flow.

Assignment and shared-definition writes reject self-escalation, protected or
stronger targets, foreign institutions and access outside the actor's scope.
Group location definitions grant the combined selected locations. Shared edits
also protect affected members and pending invitations. Existing custom roles do
not automatically acquire newly introduced permissions.

Invitation/resend/bulk requests share per-platform quotas: one request for the
same email per 60 seconds, 30 per actor/hour, 100 per actor/day and 500 per
institution/day. Definition controls cap institutions at 50 active custom roles
and 100 active groups. Successful definition writes share budgets of 10 creations
per actor/minute, 50 creations per institution/hour and 30 mutations per
actor/minute. These are targeted quotas, not universal API flood protection;
member assignments are authority checked but do not use the definition quota.

## Cost and validation

No new paid service, AI permission evaluator or subscription is introduced.
Authorization uses the existing database and small source envelopes rather than
rescanning telemetry; no-op envelope writes are skipped. Browser PDF capture
stays local. Database requests, report versions, inline previews and audit logs
still consume the existing plan's capacity. Monthly cost requires actual plan
and usage data; there is no defensible fixed dollar estimate from code alone.
No automatic destructive retention was added.

Rollback-only synthetic fixtures exercise allowed scoped reports, direct wider
and foreign writes, spoofed target arrays, unknown snapshots/widgets, sharing,
review/publish, history union, immediate scope revocation, MFA, private helper
access and review-workspace isolation. Run:

```sh
# Occupancy
python3 supabase/tests/run_custom_team_roles.py --release-bundle --room-scopes --history-scope-performance --report-scopes
# Transportation
python3 supabase/tests/run_custom_team_roles.py --release-bundle --location-hierarchy --report-scopes
```

The installer records its exact migration source. Deployment verification checks
metadata counts, private grants, restrictive policies, triggers and workflow
access, and compares before/after fingerprints for report contents, ownership,
versions, profiles, team roles/groups/access, invitations, audits and unrelated
policies. Frontend changes remain local and unpublished. No connected browser
was available for visual QA.

Both linked backends have the exact release installed. All 15 aggregate
fingerprints matched before/after on each product. Occupancy has six metadata
envelopes (three verified, three unverifiable legacy histories); Transportation
has four, all verified. No report content or existing permission assignment was
rewritten. Unverifiable Occupancy histories need a fresh scoped report for
non-System Admin use.
