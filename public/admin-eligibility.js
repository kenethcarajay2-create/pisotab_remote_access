export function administrationBlock(d, type, now = Date.now(), cryptoAvailable = true) {
  if (!d?.pairedAt || d.disabled !== false) return 'Tablet is not paired or is disabled.';
  if (['rename','alerts'].includes(type)) return '';
  const age = now - new Date(d.telemetryAt || 0).getTime();
  if (!d.online || !Number.isFinite(age) || age < -5000 || age >= 35000) return 'Tablet is offline or monitoring is stale. Wait for a fresh report.';
  if (d.licensed !== true) return 'Tablet license is not active.';
  const a = d.telemetry?.administration;
  if (!a) return 'Administration status unavailable. Check tablet Remote Access diagnostics.';
  if (a.enabled !== true) return 'Enable Allow remote administration on the tablet.';
  if (a.locallyBusy !== false) return 'Exit tablet Maintenance and close any administrator or PIN dialog.';
  if (d.telemetry?.alarms?.theftActive !== false) return 'Theft protection is active or its status is unavailable.';
  if (type !== 'business' && (!Number.isInteger(d.remainingSeconds) || d.remainingSeconds !== 0)) return 'Wait until purchased playtime has ended. Do not erase customer credits.';
  if (type === 'credential' && !a.key) return 'Tablet encryption key unavailable. Re-enable remote administration on the tablet and wait for a fresh report.';
  if (type === 'credential' && !cryptoAvailable) return 'Open the HTTPS portal in a browser with Web Crypto support.';
  if (type === 'pricing' && a.businessClosed !== true) return 'Close business before changing pricing.';
  return '';
}
