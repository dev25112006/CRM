const DAY_MS = 24 * 60 * 60 * 1000;
const RENEWAL_WINDOW_DAYS = 10;

export function getRenewalAvailability(endsAt: string | null, now = Date.now()) {
  if (!endsAt) return { available: false, daysUntilAvailable: null };
  const end = Date.parse(endsAt);
  if (!Number.isFinite(end) || end <= now) return { available: false, daysUntilAvailable: null };

  const opensAt = end - RENEWAL_WINDOW_DAYS * DAY_MS;
  return opensAt <= now
    ? { available: true, daysUntilAvailable: 0 }
    : { available: false, daysUntilAvailable: Math.ceil((opensAt - now) / DAY_MS) };
}
