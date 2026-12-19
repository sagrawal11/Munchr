import { describe, it, expect } from 'vitest';
import { campusFromLocation, getMachineCampus } from './campus.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

describe('campus from coordinates (B03)', () => {
  it('an unrecognised building is never silently West', () => {
    expect(getMachineCampus({ building: 'Brand New Hall' })).toBe('unknown');
    expect(getMachineCampus({ building: 'X', location: [0, 0] })).toBe('unknown');
  });
  it('classifies the survey: 41 West, 21 East, 2 Campus Drive sites unknown', () => {
    const by = {};
    for (const m of vendingMachines) (by[getMachineCampus(m)] ||= []).push(m.id);
    expect(by.west).toHaveLength(41);
    expect(by.east).toHaveLength(21);
    expect(by.unknown).toEqual([63, 64]); // the Ruby, the Arts Annex
  });
  it('keeps every building the old name list put on East on East', () => {
    const eastIds = [12, 13, 14, 15, 16, 17, 18, 19, 22, 24, 25, 26, 27, 28, 29, 30, 31, 32, 34, 37, 61];
    for (const id of eastIds) expect([id, getMachineCampus(vendingMachines.find(m => m.id === id))]).toEqual([id, 'east']);
  });
  it('is the same for the live shape and the fallback shape', () => {
    expect(campusFromLocation([36.003349, -78.937840])).toBe('west'); // Wilkinson
    expect(campusFromLocation(['36.0076', '-78.9152'])).toBe('east');
  });
});
