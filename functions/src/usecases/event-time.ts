/** Helpers for local times: "2027-01-15T18:30", or "2027-01-15" for a whole day. */

export function isDateOnly(local: string): boolean {
  return !local.includes('T');
}

export function dateOf(local: string): string {
  return local.slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return shift(`${date}T00:00`, days * 24).slice(0, 10);
}

export function addHours(local: string, hours: number): string {
  return shift(local, hours);
}

/** The moment a local time happens in a time zone; a date is its midnight. */
export function toInstant(local: string, timeZone: string): Date {
  const asUtc = Date.parse(`${isDateOnly(local) ? `${local}T00:00` : local}Z`);
  // The offset depends on the moment itself, so correct a first guess once (DST changes)
  const guess = asUtc - offsetMs(asUtc, timeZone);
  return new Date(asUtc - offsetMs(guess, timeZone));
}

function shift(local: string, hours: number): string {
  return new Date(Date.parse(`${local}Z`) + hours * 60 * 60_000).toISOString().slice(0, 16);
}

/** How far the zone's wall clock is ahead of UTC at this moment. */
function offsetMs(instant: number, timeZone: string): number {
  const wallClock = new Date(instant).toLocaleString('sv-SE', { timeZone }); // 2027-01-15 18:30:00
  return Date.parse(`${wallClock.replace(' ', 'T')}Z`) - Math.floor(instant / 1000) * 1000;
}
