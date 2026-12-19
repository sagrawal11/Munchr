import { describe, it, expect } from 'vitest';
import { whereLine, accessLine, paymentLine, distanceLabel, hoursLine, meets, FILTERS, factsLine } from './machineFacts.js';

const base = { building: 'Wilkinson', floor: 'Bottom Floor', notes: 'Behind the study booths', access: null, paymentAccepted: [], paymentNotAccepted: [], creditCardOnly: false, verifiedAt: null };

describe('machine facts on cards (U01)', () => {
  it('gives building, floor and landmark before directions, skipping blanks', () => {
    expect(whereLine(base)).toBe('Wilkinson · Bottom Floor · Behind the study booths');
    expect(whereLine({ ...base, floor: '', notes: '' })).toBe('Wilkinson');
  });

  it('says access only when it was verified, and never guesses', () => {
    expect(accessLine(base)).toBeNull();
    expect(accessLine({ ...base, access: 'card_entry' })).toBe('Card swipe to enter');
  });

  it('separates verified payment from the old survey flag and from unknown', () => {
    expect(paymentLine(base)).toBeNull();
    expect(paymentLine({ ...base, creditCardOnly: true })).toBe('Card only (from the 2026 survey)');
    expect(paymentLine({ ...base, paymentAccepted: ['card', 'dukecard'], paymentNotAccepted: ['cash'] }))
      .toBe('Takes Debit/credit card, DukeCard · not Cash');
    expect(paymentLine({ ...base, creditCardOnly: true, paymentAccepted: ['card', 'cash'] })).toBe('Takes Debit/credit card, Cash');
    expect(paymentLine({ ...base, paymentNotAccepted: ['food_points'] })).toBe("Doesn't take Food Points");
  });

  it('labels distance as straight-line, never as walking distance', () => {
    expect(distanceLabel(0.05)).toBe('260 ft straight-line');
    expect(distanceLabel(0.42)).toBe('0.4 mi straight-line');
    expect(distanceLabel(undefined)).toBeNull();
  });
});

describe('hours and filters (U02)', () => {
  const monday9am = new Date('2026-12-14T09:00:00-05:00');
  const weekdays = { weekly: { mon: [['07:00', '23:00']] }, exceptions: {} };

  it('says open or closed in campus time, 24/7, or nothing when hours are unknown', () => {
    expect(hoursLine({ hours: weekdays }, monday9am)).toBe('Open now');
    expect(hoursLine({ hours: weekdays }, new Date('2026-12-14T23:30:00-05:00'))).toBe('Closed now');
    expect(hoursLine({ hours: { always: true, exceptions: {} } }, monday9am)).toBe('Open 24/7');
    expect(hoursLine({ hours: null }, monday9am)).toBeNull();
  });

  it('puts known facts first and names what is not verified', () => {
    expect(factsLine(base, monday9am)).toBe('Hours, entry and payment not verified yet');
    expect(factsLine({ ...base, hours: weekdays, access: 'public' }, monday9am)).toBe('Open now · Open to anyone · Payment not verified');
    expect(factsLine({ ...base, hours: weekdays, access: 'public', paymentAccepted: ['cash'] }, monday9am)).toBe('Open now · Open to anyone · Takes Cash');
  });

  it('answers yes, no or unknown per filter, keeping entry and payment separate', () => {
    const m = { ...base, access: 'card_entry', paymentAccepted: ['food_points'], paymentNotAccepted: ['cash'], hours: weekdays };
    expect(meets(m, 'open_now', monday9am)).toBe(true);
    expect(meets(m, 'always_open', monday9am)).toBe(false);
    expect(meets(m, 'anyone_enters', monday9am)).toBe(false);
    expect(meets(m, 'dukecard_enters', monday9am)).toBe(true);
    expect(meets({ ...m, access: 'residents_only' }, 'dukecard_enters', monday9am)).toBe(false);
    expect(meets(m, 'food_points', monday9am)).toBe(true);
    expect(meets(m, 'cash', monday9am)).toBe(false);
    expect(meets(m, 'card', monday9am)).toBeNull();
    // The old survey's card-only flag isn't a field check, so it doesn't qualify a machine.
    expect(meets({ ...base, creditCardOnly: true }, 'card', monday9am)).toBeNull();
    expect(meets(base, 'open_now', monday9am)).toBeNull();
    expect(FILTERS.map(f => f.id)).toEqual(['open_now', 'always_open', 'anyone_enters', 'dukecard_enters', 'food_points', 'dukecard', 'card', 'cash']);
  });
});

