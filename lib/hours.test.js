import { describe, it, expect } from 'vitest';
import { parseHours, formatHours, isOpenAt, campusTimeToUtc } from './hours.js';

// Instants in UTC; Duke is America/New_York (EST = UTC-5 in December, EDT = UTC-4 in summer).
const est = (local) => new Date(`${local}-05:00`);
const edt = (local) => new Date(`${local}-04:00`);

describe('parseHours', () => {
  it('reads day ranges, lists, several time ranges, closed days and dated exceptions', () => {
    expect(parseHours('Mon-Fri 07:00-23:00; Sat,Sun 10:00-14:00, 16:00-22:00; 2026-12-24 closed; 2026-12-31 09:00-12:00')).toEqual({
      ok: true,
      hours: {
        weekly: {
          mon: [['07:00', '23:00']], tue: [['07:00', '23:00']], wed: [['07:00', '23:00']], thu: [['07:00', '23:00']], fri: [['07:00', '23:00']],
          sat: [['10:00', '14:00'], ['16:00', '22:00']], sun: [['10:00', '14:00'], ['16:00', '22:00']],
        },
        exceptions: { '2026-12-24': [], '2026-12-31': [['09:00', '12:00']] },
      },
    });
  });
  it('reads 24/7 and single-digit hours, and treats unlisted days as closed', () => {
    expect(parseHours('24/7')).toEqual({ ok: true, hours: { always: true, exceptions: {} } });
    expect(parseHours('mon 7-9').hours.weekly).toEqual({ mon: [['07:00', '09:00']] });
  });
  it('refuses anything it cannot read rather than guessing', () => {
    for (const bad of ['', 'sometimes', 'Mon 25:00-26:00', 'Funday 07:00-09:00', 'Mon 09:00-09:00', '2026-13-01 closed']) {
      expect(parseHours(bad).ok).toBe(false);
    }
  });
  it('round-trips through formatHours', () => {
    const text = 'Mon-Fri 07:00-23:00; Sat 10:00-22:00; Sun closed; 2026-12-24 closed';
    expect(parseHours(formatHours(parseHours(text).hours)).hours).toEqual(parseHours(text).hours);
  });
});

describe('isOpenAt (campus time)', () => {
  const h = parseHours('Mon-Fri 07:00-23:00; Sat 22:00-02:00; 2026-12-24 closed').hours;
  it('uses Duke local time, not the server or phone time zone, across daylight saving', () => {
    expect(isOpenAt(h, est('2026-12-14T07:30'))).toBe(true);  // Monday 7:30 am EST
    expect(isOpenAt(h, est('2026-12-14T06:59'))).toBe(false);
    expect(isOpenAt(h, edt('2026-07-13T07:30'))).toBe(true);  // Monday 7:30 am EDT
    expect(isOpenAt(h, edt('2026-07-13T23:00'))).toBe(false); // closing minute is closed
  });
  it('carries an overnight range past midnight into the next day', () => {
    expect(isOpenAt(h, est('2026-12-19T23:30'))).toBe(true);  // Saturday night
    expect(isOpenAt(h, est('2026-12-20T01:59'))).toBe(true);  // Sunday early morning
    expect(isOpenAt(h, est('2026-12-20T02:00'))).toBe(false);
  });
  it('a dated exception overrides the weekly hours', () => {
    expect(isOpenAt(h, est('2026-12-24T12:00'))).toBe(false); // Thursday, closed for the holiday
  });
  it('24/7 is open, and unknown hours are unknown', () => {
    expect(isOpenAt({ always: true, exceptions: {} }, est('2026-12-14T03:00'))).toBe(true);
    expect(isOpenAt(null, est('2026-12-14T12:00'))).toBeNull();
  });
});

describe('campusTimeToUtc (G02 "open at" picker)', () => {
  it('reads a picked date and time as Duke time, in winter and in summer', () => {
    expect(new Date(campusTimeToUtc('2026-12-14T22:00')).toISOString()).toBe('2026-12-15T03:00:00.000Z');
    expect(new Date(campusTimeToUtc('2026-07-01T09:30')).toISOString()).toBe('2026-07-01T13:30:00.000Z');
    expect(campusTimeToUtc('')).toBeNull();
  });
});
