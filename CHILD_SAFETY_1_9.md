# Piso Tabs 1.9 — Child Safety & Activity Supervision Preview

Apply Android patch over 1.8 (versionCode 14). Deploy the corresponding server source to the existing Render service. No new environment variables, pairing, or database migration. Keep existing secrets on Render, and retain the existing Android signing certificate and app data.

## Configure
1. Maintenance > Remote Access > Child safety — app supervision (off by default).
2. Open Usage Access settings using the existing authenticated administrator-only Settings route; grant Piso Tabs usage access. If the particular settings screen is unavailable on the OEM firmware, use the existing authorized Android Settings route. Do not relax kiosk restrictions for customers.
3. Optionally enable Alert on possible unapproved app (off by default). The existing Resend setup handles notifications.
4. Return to the kiosk and verify that the disclosure is readable before a customer pays. Post an appropriate notice for parents and customers; comply with applicable privacy rules.
5. In the portal's tablet card, look for Child safety — app supervision. The current kiosk activity card remains separate for selected Cinema title and last launcher selection.

## Boundaries
- Sampling runs in the existing remote poll, about every ten seconds. It is gated on owner mode, locked task, licensed paid customer use, non-maintenance, open schedule, screen interactive, and no theft alarm. Usage access is separate from screen-sharing consent. No screenshots or additional capture service for app supervision.
- Uses recent Android resume/pause events after observation starts, not historical backfill. May show unknown until a new eligible event. Estimates can be inaccurate due to delayed events, multi-window, app overlays, OEM limitations and package visibility. No guarantee of foreground identity. Reports only approved app names/categories, plus a generic possible unapproved-app observation for a visible non-system launchable package lasting at least ten seconds. System dialogs do not generate this alert. A warning does not prove a policy escape or inappropriate content.
- Latest five sampled approved app entries in memory, cleared on ineligible state, detected end of paid session, permission revocation, long poll gap or reboot. The server replaces the latest telemetry snapshot rather than storing a separate activity history. Offline or stale data is hidden in the UI, but the last snapshot can remain in MongoDB until a new report arrives. Safety incident records and generic emails use the existing event history. No messages, URLs, passwords, class names, screenshots or unapproved app identity in the new report.
- Existing kiosk approved-app rules are unchanged. No new DNS filter, app blocking policy, remote restriction editing or automated content inspection. Alerts are advisory and rate-limited to one persisted generic event per ten-minute time bucket per device; adjacent buckets may produce adjacent alerts. Delivery depends on server uptime and email configuration.
- Full-display prompt uses the new short wording, 18sp readable labels on equally sized minimum-56dp actions, green Agree, outlined neutral Disagree. No default selection or penalty for refusal. The Android system consent remains unchanged. Existing local stop and five-minute maximum remain.

## Tests to perform on a real tablet
- Build with Android SDK and install over 1.8; verify payment, license and alarm behavior before testing monitoring.
- Confirm default supervision and alerts are off; grant/revoke Usage Access and verify portal explains its status. Try an approved game, another approved game, Home, Cinema, screen-off, idle, and administrator maintenance. Confirm no maintenance/private screen content or app details. Check paid expiry and reconnection clear old recent observations.
- Test a possible unapproved-app observation only on an authorized test device where permitted, without weakening production kiosk controls. Verify generic warning and duplicate protection; ordinary permission dialogs must not trigger it.
- Check full display request, Disagree, Android cancel, Agree, Stop sharing, and five-minute expiry. Confirm readable labels in portrait and landscape and customer credit remains intact on refusal. Confirm no screen transmission after stop.
- Compare gameplay, buffering, memory and temperature with supervision off/on. Full Android compilation, actual device behavior, live MongoDB/Resend delivery and performance have not been verified here.

## Automated checks
49 Node policy tests, 10 standalone Kotlin supervision policy checks, and 110 main Kotlin files syntax-scanned with zero parser errors. Parser checks are not Android compilation or type checking.
