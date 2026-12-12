# Piso Tabs 1.5 remote management — monitoring and theft siren preview

This is an additive update to the uploaded November 26 Express/MongoDB server, not a new service. Existing `remote_devices`, `remote_commands`, pairing codes, credentials, and grant routes are retained. New collections: `remote_alarm_commands`, `remote_security_events`. Do not drop or reset the database.

## Deploy
1. Back up your existing repository and database. Copy this source into the existing remote access repository, excluding your private environment configuration. Keep the same Render service, `MONGODB_DB`, `APP_ORIGIN`, device tokens, and existing server environment. Do not commit `.env`. The upload contained an `.env`; if it contains live secrets, rotate them securely in Render/Atlas and your local environment. Rotating SESSION_SECRET logs operators out; rotating portal/DB passwords requires updating the corresponding environment values. Do not rotate tablet pairing credentials just to install this update.
2. Run `npm ci` and `npm test` on a development machine, then push and deploy to your existing Render service. Keep the original build/start/health commands. Confirm `/healthz` returns OK and existing time grants work. The server retains backward compatibility with legacy tablet poll payloads.
3. Apply the separate Android patch to the latest 1.4 project. Run Gradle Sync, compile using your existing signing key, install over the existing APK (no uninstall/data clear). The Android code negotiates monitoring support from the server. Allow two or more polling cycles for telemetry.
4. In tablet Maintenance → Remote Access, enable **Allow remote theft siren silence**. It is OFF by default. Then test on a supervised development tablet, not an unattended customer unit.

## Email (optional)
Use Resend's HTTPS API; configure these environment variables on the existing Render service (not Android, not browser):
- `RESEND_API_KEY` — authorized sending API key.
- `ALERT_FROM` — sender email/address authorized by Resend, normally from a verified sending domain.
- `ALERT_TO` — your authorized recipient email.

The portal shows whether the variables are present, not whether the credentials are valid. A reported active theft incident creates a database event once per device/incident ID; the server attempts delivery from a bounded outbox with an idempotency key. It retries transient failures at most eight attempts, within 20 hours. `provider_accepted` is not proof of delivery. The recipient and message are captured when the event is first recorded. Events recorded while email was not configured remain `not_configured`; configure before testing a new alarm. Emails do not include credentials or location coordinates. Only alarms observed in a successful telemetry poll are reported. A disconnected tablet cannot send an immediate incident email; offline status is shown in the dashboard, but no offline email is implemented in this version. An incident that is resolved locally before any successful report may be missed. Keep physical protection active regardless of portal/email availability.

## Silence behavior
The portal requires an active operator session and a fresh portal password. The tablet must have opted in, be online with a fresh status sample, and report the matching active theft incident. Commands expire after 60 seconds and are separate from credit commands. An acknowledged command temporarily suppresses the theft siren for five minutes using monotonic elapsed time. It does not clear BLE/Wi-Fi/geofence latches, disarm theft protection, unlock the tablet, or silence a concurrent charger alarm. A new source combination, local alarm reset, disabling the opt-in, process death, or reboot cancels the mute. An already-active mute cannot be extended by repeating the command. A duplicate receipt does not restart the five-minute timer. An acknowledged action refers to the audio policy, not proof of speaker hardware behavior. Observe the reported mute duration and command history; only the tablet can confirm actual application.

## Monitoring
The portal reports last-seen time, last reported credits/license, battery, power, storage, kiosk state, operating schedule, configured transport and controller settings-confirmation state, alarm causes, and cash totals. Cash data is based on hardware ledger and cached up to a minute; invalid totals are displayed as unavailable. Controller settings confirmation is not a live radio signal. Status snapshots become stale after 35 seconds; an offline device cannot be silenced. No customer screen/audio/location data is collected.

## Acceptance tests
- Legacy APK still pairs and grants time; duplicate grants remain deduplicated.
- Updated APK reports status and actual ledger totals; disable network and verify stale display.
- Trigger controlled theft incident; confirm lock and audible siren, then email event and provider acceptance.
- With local remote silence disabled, confirm portal rejects command; enable in Maintenance before triggering again.
- With correct portal password, silence current incident; confirm tablet remains locked, coins/games remain blocked as before, and siren returns after five minutes if alarm remains active.
- Test incorrect portal password, stale/offline device, different incident, replay, and lost acknowledgement.
- Trigger a second theft source or a simultaneous charger alarm and verify sound returns/charger alarm remains audible.
- Restart tablet while silenced and verify theft lock and audible alarm recover. Reset locally via authenticated existing alarm screen.

## Scope and limitations
Nine Node policy tests pass. The Kotlin mute logic was compiled/run using stubbed Android clock/preferences and latch sources; full Android compilation, MongoDB integration, Render deployment, email delivery and physical siren tests have not been performed. This is a staged preview, not production validated. Remote tablet PIN changes, reset/unlock, remote settings, reboot, cash collection writes, multi-user roles and offline notification delivery are not enabled yet. The existing single-operator password authentication remains; strengthen identity and recovery before expanding privileged commands.
