# Traffic firmware OTA

Transportation's Supabase OTA backend is deployed in project
`tosyjcgpvmjlwubdarxl`. Device testing was deferred at Jonathan's request.
No device is enrolled, assigned an update, or flashed by this backend setup.
Test2 remains on its previously installed firmware until the later USB bootstrap.

- API: `https://tosyjcgpvmjlwubdarxl.supabase.co/functions/v1/traffic-device-api`
- Private Storage bucket: `traffic-firmware` (4 MB object limit).
- Release catalog: `public.firmware_releases`.
- Per-device assignment/status: `public.device_firmware_state`.
- Credentials, rate limits and audit: protected `traffic_ota_private` schema.
- Applied migration: `20261215025051_traffic_firmware_ota.sql` (UTC version).

## Device flow

The core protocol matches Occupancy: an administrator opens enrollment,
the device claims a unique key, checks on boot/hourly, respects maintenance
windows, writes an inactive app slot, reboots, and acknowledges its running
version. An explicitly assigned older compatible release supports rollback.
Automatic rollback after a new image boots is not enabled.

Firmware `3.2.0-ota` discovers the function from its provisioned Supabase URL
and uses the existing verified Supabase CA bundle. Optional custom-host URL/CA
overrides remain in ignored `CheckItSecrets.h`. No server key is stored in
firmware. The 100 ms LED pulse every five seconds and saved setup are retained.
Older `3.1.x` images do not have the backend enabled: install the `3.2.0-ota`
bootstrap by USB once before testing OTA. No such USB installation was done
as part of backend setup.

Requests include `X-Firmware-Target`. Authenticated requests also include
`X-Device-Id` and `Authorization: Bearer ckd_...`.

1. `POST /v1/devices/enroll`: sends `radar_id` (Traffic sensor ID),
   `firmware_version` and `firmware_target`. A registered active sensor and
   a server-opened 1–30 minute enrollment window are required. One atomic
   claim wins; only a SHA-256 key hash and prefix are stored server-side.
   A lost enrollment reply requires an administrator to reopen the window.
2. `GET /v1/ota`: returns the current assignment or idle state. Active commands
   include `assignment_id`, desired/release versions, exact build target,
   SHA-256, maintenance windows and a one-hour signed download URL.
3. `POST /v1/ota/status`: includes `assignment_id`, `status`, `error`,
   `clear_pending`, and `current_version` on success. Only success for that
   same assignment and desired version clears pending state. A late report
   from an older assignment receives 409 and cannot clear a newer update.

`failed` and `expired` reports retain pending state. Keys are bound to sensor
and target; removal, deactivation or explicit revocation prevents further
commands. Already-issued signed links expire within one hour. Enrollment
retries every five minutes and request failures after one minute. Rate limits
are 30 requests/minute per IP and per authenticated device-key hash.

## Storage and firmware validation

Private objects use `traffic/radar/<target>/<version>/firmware.bin`.
The API signs only the authenticated device's assigned object. Public downloads
and direct authenticated Storage access are blocked, including through legacy
permissive policies. The server credential stays inside the Edge Function.

The firmware accepts only its commissioned project's permitted target path.
New private signed downloads require a SHA-256 digest. Old public `firmware`
URLs remain parser-compatible for earlier releases. Redirects, other hosts,
wrong targets/chips, oversized images, malformed windows and incomplete writes
are rejected. API bodies are bounded at 4 KB, including chunked responses.
Wi-Fi streams verified HTTPS; the SIM7670G cellular target reads signed HTTP
ranges up to 16 KB through a binary-safe reader. SIM7080G uses provisioned Wi-Fi;
this work does not add a SIM7080G cellular driver.

Supported release targets: `radar_node`, `radar_connected`, `radar_node_cell`,
`radar_node_sim7080g`, `radar_node_esp32_ota`. Keep them separate even when they
use the same MCU. Bench readers, room-test images and flashing-node firmware
are not normal OTA releases.

## Prepared SIM7080G release

The private `3.2.0-ota` SIM7080G bootstrap release is uploaded and registered as
`d80906ed-fab8-4a92-82df-60ef715c2499` (1,725,888 bytes).
SHA-256: `f50ea7e7780d2f0e5704e2423e35e291acef879747dfcbb154152134c52bf12a`.
It has not been assigned to any sensor or installed on Test2.

## Operator workflow

Application RPCs require a ready System Admin session and current sensor scope.
Database-owner maintenance sessions in the SQL Editor are also allowed.
Institution administrators/custom roles receive no new OTA management authority.

Build the exact environment with a unique version. The publisher checks chip,
slot size and embedded target/version markers, computes SHA-256, and defaults
to a local manifest:

```sh
pio run -d v2/firmware -e radar_node_sim7080g
node supabase/scripts/traffic-ota-release.mjs \
  --file v2/firmware/.pio/build/radar_node_sim7080g/firmware.bin \
  --target radar_node_sim7080g --version 3.2.0-ota
```

Run the publisher from the repository root. Supply a Supabase management token
locally as `SUPABASE_ACCESS_TOKEN` and add `--apply` to upload privately and
register the release. Existing target/version objects are never overwritten;
a resumed publication must match the original bytes. This never assigns a
sensor. Alternatively, upload through the Supabase Storage dashboard and use
the generated `register_sql` in the SQL Editor.

When device testing is resumed, register/commission the real sensor through
normal Field Teams setup first. Then, in an authorized session:

```sql
-- Replace SENSOR_ID and RELEASE_UUID with the actual commissioned device and
-- an existing matching release. Do not run placeholder assignments.
select public.traffic_ota_open_enrollment('SENSOR_ID','radar_node_sim7080g',15);
select public.traffic_ota_assign('SENSOR_ID','RELEASE_UUID'::uuid,
  now(),now()+interval '1 hour');
-- Stop an update; true also revokes the device key.
select public.traffic_ota_cancel('SENSOR_ID',true);
```

Open enrollment clears the previous key and assignment. It does not create a
sensor registration or change its institution/location/setup. Keep sensor
registration and OTA credential enrollment separate. Start with one controlled
sensor, verify the post-reboot version in `sensor_health` and matching success
acknowledgement, then expand assignments. The Device Ops Transportation UI is
described below. Field Teams OTA controls remain deferred.

## Partition and bootstrap requirements

S3 builds retain dual 3 MB app slots and their FAT journal. Install the matching
OTA-enabled firmware once by USB while preserving setup/data. Subsequent OTA
writes replace only an inactive app; they do not repartition or erase setup.

The existing 4 MB `radar_node_esp32` layout remains single-slot. Its explicit
`radar_node_esp32_ota` variant uses two 0x1e0000-byte slots and a 128 KB LittleFS
journal. Before that first repartitioning USB install, upload/verify pending
passages and retain a full backup: FAT data is not automatically migrated, and
offline capacity is smaller. Previously initialized journals are not formatted
on mount failure.

## Validation and deployment

- Isolated PostgreSQL fixtures: role/readiness/permission/scope denial,
  private Storage policy, one-claim enrollment, key/target rejection, rate
  limits, failed/pending state, stale assignment acknowledgements, correct
  success, revocation and sensor-removal cascades.
- Edge handler: 16 tests covering routes, validation, body bounds, keys,
  signing, status fields, stale assignments and sanitized failures.
- Firmware: protocol/private URL, download-failure, modem framing checks;
  S3 SIM7080G, 4 MB ESP32 OTA and SIM7670G cellular builds pass.
- Live: health 200; missing/invalid key 401; unknown enrollment 403;
  anonymous firmware download blocked; signed byte-range download 206.
  The temporary Storage probe was removed. No live test account or sensor
  was created. Real device OTA, interruptions and rollback remain untested.

```sh
node --test supabase/functions/traffic-device-api/handler.test.mjs
python3 v2/firmware/tools/test_ota_protocol.py
python3 v2/firmware/tools/test_ota_download.py
python3 v2/firmware/tools/test_ota_modem.py
```

The database fixture runner uses the isolated local Postgres socket documented
in `supabase/tests/run_traffic_ota.py`; it rolls back. Do not run fixture setup
against a hosted database or apply unrelated pending migrations.

## Earlier USB and LED bring-up records

The records below predate the backend deployment and describe earlier firmware
versions. Their statements about an undeployed API refer to that earlier stage.

## SIM7080G USB installation

The `radar_node_sim7080g` target adds an AXP2101-controlled blue LED heartbeat,
with the exact OTA target name retained to prevent another S3 image from
replacing its board-specific behavior. Version `3.1.2-ota-led` was built for
Test2 (`DC:B4:D9:15:50:50`), with 16 MB flash, 8 MB OPI PSRAM and the existing
dual 3 MB app slots. USB installation replaces only the application; it does
not initialize new partitions or clear setup. The Traffic OTA API URL/CA still
need configuration before OTA can operate; the USB installation does not
constitute a successful over-the-air update.


USB verification passed for Test2: full-flash backup verified, replacement app
readback verified, boot/settings and all flash after app0 unchanged before
reboot, saved sensor configuration loaded, and PMU LED writes/readbacks toggled
successfully. Jonathan also confirmed the blue LED visibly blinks. During this
check the board was offline and no valid LD2451 frames were received, so those
functions were not validated. Backup and firmware are retained in the workspace
at `.checkit-validation/sim7080g-ota-led-2026-12-14/`.


## LED communication recovery

Version `3.1.3-led-recovery` corrects a heartbeat failure mode: earlier firmware
left the LED disabled indefinitely after a single I2C/readback error. The driver
now reinitializes its dedicated bus, verifies the AXP2101 identity, and turns the
LED back on before resuming the slow heartbeat. Retries are limited to once
every two seconds. Startup failures also recover without a firmware restart.
PMU initialization logs USB/battery presence, and the boot log includes the
ESP32 reset reason. Power rails, charging controls and the saved sensor setup
are not changed by this fix.

When Jonathan reported a dark LED, the Mac also could not see Test2 over USB.
Pressing PWR restored USB and the previous firmware heartbeat. No PMU error
was captured before the disappearance, so the cause of that power/USB loss
has not been established. The automatic-recovery change addresses a separate
confirmed code defect; a powered-off board still requires restored power.


USB installation of `3.1.3-led-recovery` on Test2 passed application readback,
retained flash-region hashes, saved setup loading, PMU identification and
repeated heartbeat write/readback checks. The failure/recovery paths were
verified with controlled host I2C faults; no physical I2C fault was injected.
The complete pre-update backup, installed firmware and verification records
are retained at `.checkit-validation/sim7080g-led-recovery-2026-12-14/`.


## Slower heartbeat

Version `3.1.4-slow-led` changes the blue LED to one second on and one second
off (one full blink every two seconds), as requested. The two-second PMU
communication recovery interval is unchanged. Startup remains solid until
the main loop starts. The timing and recovery host checks pass.

USB installation on Test2 passed application readback and retained flash-region
checks. Serial verification showed 10 LED transitions per ten seconds (counts
2, 12, 22), confirming the slower one-second phases. Setup and traffic storage
were preserved. Backup and verification records are retained at
`.checkit-validation/sim7080g-slow-led-2026-12-14/`.


## Battery-saving heartbeat

Version `3.1.5-led-pulse` changes the normal-operation blue LED heartbeat to a
100 ms pulse followed by 4900 ms off, repeating every five seconds. The nominal
LED duty cycle drops from 50% to 2%. This is a reduction in LED on-time; actual
battery-current/runtime improvement has not been measured. The startup light
and two-second PMU communication-recovery interval are retained. Tests cover
the pulse boundaries, 2% duty over multiple cycles, timer rollover and recovery.

USB application readback and retained flash-region checks passed on Test2.
The USB connection disappeared during the initial startup capture; pressing
PWR restored it. A fresh serial capture then verified the new heartbeat with
transition counts 10, 14, 18 at ten-second report intervals (two pulses per
ten seconds). The pulse width is covered by the production-code host tests.
No battery-current measurement was performed. Backup and verification records
are retained at `.checkit-validation/sim7080g-pulse-led-2026-12-14/`.


### Device Ops Transportation UI (December 14, 2026)

The Transportation tab now provides Monitor, Updates and Inventory. Sign in with
the Transportation account and its authenticator separately from Occupancy. The
server retains existing System Admin, permission, institution and location checks.

- Monitor shows registered traffic sensors, actual sensor-health heartbeats, running
  firmware and OTA results. OTA polling is labeled separately from sensor heartbeats.
- Updates uploads immutable private board-specific releases, validates binary markers
  and SHA-256, and queues updates or older-version rollback for compatible enrolled
  sensors with optional maintenance windows. Confirmation and individual sensor results
  remain visible; batch failures are not reported as full success.
- Inventory opens a 15-minute board-specific enrollment window or cancels a queued
  update. Re-enrollment replaces the key and clears queued firmware only after confirmation.

Test2 and its physical OTA test remain deferred. A device must have a real registered
Transportation sensor identity and OTA-enabled firmware before it can enroll. The
SIM7080G `3.2.0-ota` release is already present; no device was assigned by UI setup.
