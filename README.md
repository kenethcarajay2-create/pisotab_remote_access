# PisoTabs Remote Access v0.1

Independent phone-friendly operator portal for granting playtime to already licensed PisoTabs tablets. Not a payment gateway or license issuer. Remote credits have zero cash value in the Android ledger.

## Deployment
1. Create a new private GitHub repository (`pisotab_remote_access`), push this directory (never commit .env).
2. Create a new Render Node Web Service, with build command `npm install --omit=dev --no-audit --no-fund`, start command `npm start`, health path `/healthz`. Use a paid always-on instance for operational use. The included blueprint selects Starter; choose free only for testing if available.
3. Set `MONGODB_URI` to your Atlas connection string (prefer a dedicated database user scoped to `piso_tabs_remote_access`), `MONGODB_DB=piso_tabs_remote_access`, `APP_ORIGIN` to the exact HTTPS URL without trailing slash, `ADMIN_PASSWORD` to a unique strong password of at least 20 characters, and `SESSION_SECRET` to a random 32+ character secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Keep credentials in Render only. Ensure the new service's outbound IP ranges are allowed in Atlas. Do not change the licensing service's variables.
4. Open `/healthz`, then sign in from your phone. No admin bootstrap script is required; this is a single-operator portal.
5. Set `RemoteAccessConfig.API_BASE_URL` in the Android update to the exact URL, build and install in place. On a licensed tablet, sign in with its admin PIN, open REMOTE TIME, and enter the pairing code created on the web portal. Codes are single-use and expire in 10 minutes, and a lost pairing response can be retried using the same code and device credential.

## Behavior and safety
- Grants add 1–1440 minutes to the existing session; no replace, pause, or subtract commands. Original seven-day cumulative balance limit remains. Original reboot policy remains: interrupted sessions are not restored after a reboot.
- Each command has a UUID and a 10-minute delivery window. Browser persists the request ID across ambiguous retries. Device uses the same UUID as a unique ledger event; terminal rejections also persist. Only a tablet acknowledgment marks a grant applied. Expired unconfirmed means the operator must not blindly resend a new grant.
- Device polls about every 10 seconds plus request time using its private, randomly generated 256-bit credential over HTTPS. No shared device credentials in the APK. The backend stores only token hashes; Android stores the token in app-private preferences, not hardware-backed encryption.
- License checks are required when applying new grants; unlicensed devices cannot acquire credits or pair. Offline entitlement and revocation handling are unchanged. Physical coins require no remote service connection. Cash Box counts only HARDWARE events.
- Server receives status snapshots, not live exact timers; offline status after 35 seconds. Pending commands expire after ten minutes rather than surprising a customer hours later. No automatic payments, no unlimited time, no direct control of ESP32, no remote access to other tablet apps.
- Initial release supports one portal operator and one pairing per Android installation; no operator management, token rotation or unlink/re-pair UI. Session cookies expire after eight hours; change SESSION_SECRET to invalidate all existing sessions. Keep the password private. Do not clear the Android app data to fix a pairing.
- The device API uses shared-IP rate limits and the portal uses one Render instance; review scaling, credential rotation, audit retention, and monitoring before broad commercial deployment. Free-tier cold starts can delay grants. A slow/unreachable service does not block coins or the separate license checker.

## Tests
`npm test` runs four local policy tests without database dependencies. Live MongoDB pairing, command races, response-loss recovery, Android compilation, and real tablet operation require integration testing. Do not deploy to paying customers before these checks.

## Remote management preview
See [REMOTE_MANAGEMENT_1_5.md](REMOTE_MANAGEMENT_1_5.md) for the coordinated Android/server update, email and alarm controls.

## 1.5.1 screen viewing preview

See [SCREEN_VIEW_1_5_1.md](SCREEN_VIEW_1_5_1.md) for the new local-consent app-window viewer, limitations, setup and acceptance tests.
