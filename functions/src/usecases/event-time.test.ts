import { describe, expect, it } from 'vitest';

import { addDays, addHours, toInstant } from './event-time.js';

describe('toInstant', () => {
  it.each([
    ['2027-01-15T18:30', 'Asia/Bangkok', '2027-01-15T11:30:00.000Z'],
    ['2027-01-15', 'Asia/Bangkok', '2027-01-14T17:00:00.000Z'],
    ['2027-01-15T18:30', 'America/New_York', '2027-01-15T23:30:00.000Z'],
    ['2027-07-15T18:30', 'America/New_York', '2027-07-15T22:30:00.000Z'],
    ['2027-03-14T03:30', 'America/New_York', '2027-03-14T07:30:00.000Z'], // just after DST starts
  ])('%s in %s', (local, timeZone, expected) => {
    expect(toInstant(local, timeZone).toISOString()).toBe(expected);
  });
});

describe('shifting local times', () => {
  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addHours('2026-12-31T23:30', 1)).toBe('2027-01-01T00:30');
  });
});
