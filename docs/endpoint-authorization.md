# Endpoint authorization review — November 30, 2026

## Release status

The source changes in this review have passed local validation and are being
released to GitHub at Jonathan's request. The new migrations have not been
applied to the hosted projects as part of this review. GitHub publication does
not establish production deployment; verify the matching database and service
releases before marking the live behavior fixed.

## Findings and changes

| Entry point | Authorization and change |
| --- | --- |
| Team invitation and removal, both products | Verify Auth identity, then require `portal_account_ready()` with the caller JWT before privileged work. Existing administrator, target-role, institute and removal checks remain. |
| Occupancy Promi proxy and Brain | Require full session readiness before role checks or AI work. Brain retains caller-token database queries, request isolation, first-party project validation and per-instance limits. |
| Historical archive | Require full readiness before room/institute authorization or R2 access. Existing time, object and row limits remain. |
| Occupancy device key and enrollment-window administration | Check session readiness/MFA with the caller JWT before using service authority to read the operator profile or change a sensor key. Existing role and institute restrictions remain. |
| Occupancy density labels | Require full readiness before profile, room, telemetry or downstream label-service access. |
| Direct database access, both products | New migration `20261130030000_endpoint_authorization.sql` makes the existing restrictive MFA policies also enforce completed signup and a live password session. Selected privileged function bodies call the same guard, including firmware actions, team-role changes and report commands, covering callers outside the REST pre-request hook. |
| Transportation reads and analytics RPC | Its separate scope migration adds restrictive authenticated institute policies, revokes authenticated telemetry mutations, changes `get_speed_events_near_corridor` to caller authority and revokes anonymous/PUBLIC execution. |

The original gap was reproduced using isolated SQL fixtures: an invitation
session could have `portal_account_ready() = false` while the old
`mfa_access_allowed() = true` still permitted private reads. The updated fixture
denies the read, the REST hook and direct guarded function calls. It also checks
that signup may still edit the invited person's name and that completed password
sign-ins retain access. Revoked sessions cannot keep reading with an otherwise
unexpired JWT.

## Occupancy device authentication

Enrolled sensors send `X-Device-Id` and their own `ckd_` bearer key to the ingest
service. The database stores the SHA-256 key hash. Authentication checks the
device ID/key pair and active status, then derives the permitted sensor ID from
that result. Readings, health and OTA-status writes cannot select another sensor
through a request body. Device authentication lookups may be cached for up to
60 seconds by default; revocation is not globally instantaneous across instances.

The four legacy exceptions are rooms 629, 2096B, 631 and 109. Their allowlisted
anonymous health/status reporting remains a compatibility exception until
physical enrollment. Firmware assignment and scheduling remain protected.
The old automatic enrollment endpoint has no device credential yet: it relies
on a short, operator-opened window and one atomic claim. A sensor ID is not proof
of possession; enrollment must be attended, and stronger bootstrap proof needs
a coordinated firmware/provisioning change. The direct operator-issued key
workflow already avoids an unauthenticated enrollment claim.

## Remaining work and release order

1. Review and apply only `20261130030000_endpoint_authorization.sql` once to each
   matching project. Do not apply all pending telemetry migrations.
2. For Transportation, review and apply
   `20261130040000_transport_endpoint_scope.sql` after its prerequisite above.
   This is a staged restriction, not the final sensor cutover.
3. Publish the Occupancy cloud API, its Render ingest service, Transportation's
   website/API, Brain and the Occupancy `density-labels` Edge Function from the
   tested sources. No frontend UI change or new environment variable is needed.
   Felix owns Vercel publication; GitHub pushes require Jonathan's request.
4. With approved controlled accounts, verify login, signup, optional MFA,
   password reset, team actions, charts and exports. Verify service commit IDs
   and sensor heartbeats after publication. No real invitations or account
   changes were used as automated tests in this review.
5. Felix handles Transportation's individual device credentials and physical
   cutover. Live grants/policies currently still allow anonymous summary
   reads/inserts/updates and active-sensor passage/health reads/writes. The new
   authenticated restrictions do not close those anonymous routes: a client
   can still use the public key. Once authenticated firmware reporting is
   verified, remove the legacy anonymous/PUBLIC grants and policies together,
   including reads required by the old upsert protocol, and recheck all grants.
6. Finish physical enrollment of the four Occupancy legacy sensors and then
   verify the anonymous exception is closed for each one.

The live `device-command` function remains a fail-closed, unused legacy path;
do not activate its fleet-wide shared-secret protocol. If it is ever needed,
bind a unique credential to the device identity before enabling it. The external
Google Sheets label receiver is outside these repositories; its independent
authentication still needs verification. Global mandatory-admin MFA remains
staged off. Shared rate limiting is still needed for strict cross-instance AI
usage caps.

## Verification

- Occupancy Node backend: 78 tests passed.
- Occupancy ingest/archive Python: 86 tests passed.
- Transportation website/API: 490 passed, one existing skip.
- Field Teams: 112 tests passed; TypeScript passed.
- Brain isolated security suite: 8 tests passed, without live LLM calls.
- Both full MFA/session SQL fixtures and the Transportation institute-scope
  fixture passed in an isolated local database with rollback.
- Changed Transportation server/test files passed ESLint; all repository diffs
  passed whitespace checks.

Read-only live checks confirmed retired `/api/history` and `/api/occupancy`
return 410; unauthenticated `/api/v1/rooms` and archive requests return 401.
Production schema checks read grants, policies and function definitions, not
private telemetry or user records. No production write probe was performed.
