import { describe, it, expect } from 'vitest';
import { whereLine, accessLine, paymentLine, distanceLabel } from './machineFacts.js';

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
  });

  it('labels distance as straight-line, never as walking distance', () => {
    expect(distanceLabel(0.05)).toBe('260 ft straight-line');
    expect(distanceLabel(0.42)).toBe('0.4 mi straight-line');
    expect(distanceLabel(undefined)).toBeNull();
  });
});
