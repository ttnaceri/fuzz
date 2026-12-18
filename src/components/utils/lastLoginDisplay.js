const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 30 * 1000;
const RELATIVE_UNITS = [
  { unit: 'year', size: 365 * 24 * 60 * 60 * 1000 },
  { unit: 'month', size: 30 * 24 * 60 * 60 * 1000 },
  { unit: 'week', size: 7 * 24 * 60 * 60 * 1000 },
  { unit: 'day', size: 24 * 60 * 60 * 1000 },
  { unit: 'hour', size: 60 * 60 * 1000 },
  { unit: 'minute', size: 60 * 1000 },
  { unit: 'second', size: 1000 },
];

function parseTimestamp(value) {
  if (value == null || value === '') return null;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function getLastLoginDisplay(lastLoginAt, lastSeenAt, now = Date.now(), locale = 'en') {
  const lastSeen = parseTimestamp(lastSeenAt);
  if (lastSeen !== null) {
    const seenAge = now - lastSeen;
    if (seenAge >= -MAX_CLOCK_SKEW_MS && seenAge <= ONLINE_WINDOW_MS) {
      return { label: 'Online', online: true, timestamp: lastSeen };
    }
  }

  const timestamp = parseTimestamp(lastLoginAt) || lastSeen;
  if (timestamp === null) return { label: '—', online: false, timestamp: null };

  const difference = timestamp - now;
  const absoluteDifference = Math.abs(difference);
  const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (absoluteDifference < 30 * 1000) {
    return { label: relativeTime.format(0, 'second'), online: false, timestamp };
  }

  const { unit, size } = RELATIVE_UNITS.find((candidate) => absoluteDifference >= candidate.size)
    || RELATIVE_UNITS[RELATIVE_UNITS.length - 1];
  const value = Math.round(difference / size);
  return { label: relativeTime.format(value, unit), online: false, timestamp };
}
