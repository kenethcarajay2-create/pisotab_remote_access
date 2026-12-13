# Piso Tabs 1.9.1 — Compact consent & pause/resume preview

Baseline: 1.9 Child Safety Android patch installed on 1.8, and 1.9 server. Apply both coordinated updates. No database reset, new environment variables or re-pairing required.

## Android files
Replace `MainActivity.kt`, `RemoteAccessManager.kt`, `RemoteDisplayService.kt`, `RemoteFullDisplay.kt` and merge the version changes from `app/build.gradle.kts`. Retain the 1.9 manifest and ChildSafety modules. Use your existing signing key. Version 15 / 1.9.1-consent-popup-preview.

## Behavior
- Full display request is a centered in-window popup (maximum width 440dp, scrollable when height constrained), not a full-screen activity. Green primary action 20sp / 56dp minimum height; muted outlined decline action 18sp / 48dp minimum height. Neither choice is hidden. The normal Android MediaProjection consent follows. Local stop controls and the persistent notification remain.
- When a supported tablet has approved a full-display request, the portal offers Pause viewing and Resume viewing. The same browser page must remain open, visible and authenticated. The server deletes the current frame on pause and discards any in-flight frames while paused. The service checks the pause status before each snapshot, detaches the display surface when it observes pause, and reattaches on resume. The projection itself remains authorized until the existing deadline. A frame already in flight at the instant of pause may reach the server and is discarded while paused. No recording history.
- Closing the viewer, changing to a hidden tab, logging out, losing connectivity, local stop, or expiration ends authorization. Pausing does not renew the original deadline, bypass consent, or extend paid time. Local expiry is also capped at the paid-time monotonic deadline at the moment the customer chooses Agree, even if extra coins are subsequently inserted. Maximum server session remains five minutes from request. New sessions require fresh Android approval.
- Older tablets do not advertise pause support; the portal will not offer pause for them. A new tablet can use the old viewer without pause if connected to the older server.
- While active, the viewer now makes an additional lightweight status request per capture interval (3 or 5 seconds). While paused, it performs status checks but does not encode snapshots once pause is observed. Surface detachment does not promise zero GPU or service overhead. Idle viewing and navigation, payment, activity supervision, security and email functions are unchanged.

## Tests
51 Node.js policy tests passed (49 existing and two new covering pause, frame discard, legacy compatibility, session ownership and expiry). JavaScript syntax checked. Kotlin PSI syntax parse: six main Kotlin source files in the reconstructed patch work directory, zero syntax errors. No full Gradle/Android build, physical tablet or live MongoDB/Render tests performed.

## Tablet acceptance checks
1. Install the two updates. Request a display session during paid play; verify centered popup in landscape and portrait, all text/buttons reachable at enlarged font sizes, and either action easy to select.
2. Decline in the popup and separately cancel Android's official dialog. Confirm no screenshots, no paid credit changes. Approve a fresh request and verify viewing works.
3. Pause via portal; current image disappears immediately. Verify no new frame retained; after at most one polling interval plus network latency, image encoding stops. Resume while the page remains visible and within the existing approved deadline; no second consent dialog.
4. Stop locally (notification and in-app control), close portal viewer, hide tab, sign out, disconnect network, or wait for expiry. Verify no further screenshots and that a new request needs consent.
5. Start with less than five minutes of credits, grant top-up after consent, verify projection still ends by original paid deadline. Verify no automatic restart on reboot.
6. Compare game smoothness and temperature with active/paused viewer and with viewer stopped. Confirm existing remote commands, email and coin system behave normally.
