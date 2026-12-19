import { describe, it, expect } from 'vitest';
import { sanitizeText, validateSubmission, resolveRequestContext, submitErrorMessage } from './submissions.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const ID = '00000000-0000-4000-8000-000000000001';
const ZWSP = String.fromCharCode(0x200b);
const RLO = String.fromCharCode(0x202e);

describe('sanitizeText', () => {
  it('keeps product names and drops contact details, links and invisible characters', () => {
    expect(sanitizeText('  Kit Kat  ')).toBe('Kit Kat');
    expect(sanitizeText('Coke 20oz 2-pack')).toBe('Coke 20oz 2-pack');
    expect(sanitizeText(`Takis${ZWSP}${RLO} text me +1 (919) 555-0134`)).toBe('Takis text me');
    expect(sanitizeText('<b>cheez-its</b> www.example.com')).toBe('bcheez-its/b');
    expect(sanitizeText('me@duke.edu')).toBeNull();
    expect(sanitizeText('x'.repeat(200))).toHaveLength(80);
    expect(sanitizeText(42)).toBeNull();
  });
});

describe('validateSubmission', () => {
  const base = { submission_id: ID, session_id: 'tab' };
  it('requires a submission id and session, and a closed outcome', () => {
    expect(validateSubmission({ ...base, submission_id: 'x', type: 'undo' })).toEqual({ ok: false, error: 'missing_submission_id' });
    expect(validateSubmission({ submission_id: ID, type: 'undo' })).toEqual({ ok: false, error: 'missing_session_id' });
    expect(validateSubmission({ ...base, type: 'report', outcome: 'meh', machine_id: 4 }).error).toBe('invalid_outcome');
    expect(validateSubmission({ ...base, type: 'nope' }).error).toBe('invalid_type');
  });
  it('product reports need a product; machine-level reports take an optional detail from a closed set', () => {
    expect(validateSubmission({ ...base, type: 'report', outcome: 'found', machine_id: '4' }).error).toBe('missing_product');
    expect(validateSubmission({ ...base, type: 'report', outcome: 'found', machine_id: '4', product: 'Celsius' }).value)
      .toMatchObject({ kind: 'sighting', machine_id: 4, product: 'Celsius', detail: null });
    expect(validateSubmission({ ...base, type: 'report', outcome: 'payment', machine_id: 4 }).value).toMatchObject({ kind: 'payment', product: null, detail: null });
    expect(validateSubmission({ ...base, type: 'report', outcome: 'payment', machine_id: 4, detail: 'cash' }).value.detail).toBe('cash');
    expect(validateSubmission({ ...base, type: 'report', outcome: 'payment', machine_id: 4, detail: '4111 1111' }).error).toBe('invalid_detail');
  });
  it('requests need text after sanitizing and a known campus', () => {
    expect(validateSubmission({ ...base, type: 'request', text: 'a@b.co' }).error).toBe('missing_text');
    expect(validateSubmission({ ...base, type: 'request', text: 'Takis', campus: 'north' }).error).toBe('invalid_campus');
    expect(validateSubmission({ ...base, type: 'request', text: 'Takis', machine_id: 'abc' }).error).toBe('invalid_machine');
    expect(validateSubmission({ ...base, type: 'request', text: 'Takis', machine_id: '' }).value).toMatchObject({ machine_id: null, campus: null });
  });
});

describe('resolveRequestContext (U03)', () => {
  const machines = vendingMachines;
  const wilk = machines.find(m => m.building === 'Wilkinson');
  it('resolves ?machine= by id, then by name, with its building and campus', () => {
    expect(resolveRequestContext({ machineParam: String(wilk.id), machines })).toMatchObject({ machine: wilk, building: 'Wilkinson', campus: 'west', conflict: null });
    expect(resolveRequestContext({ machineParam: wilk.name, machines }).machine).toBe(wilk);
  });
  it('turns a contradicting building or campus into a conflict instead of guessing', () => {
    expect(resolveRequestContext({ machineParam: String(wilk.id), buildingParam: 'Perkins', machines }).conflict).toEqual({ machine: wilk, building: 'Perkins' });
    expect(resolveRequestContext({ machineParam: String(wilk.id), campusParam: 'east', machines }).conflict).toEqual({ machine: wilk, building: null });
    expect(resolveRequestContext({ machineParam: String(wilk.id), buildingParam: 'Wilkinson', campusParam: 'west', machines }).conflict).toBeNull();
  });
  it('an old or retired code falls back to the building or campus, once the live catalog has answered', () => {
    expect(resolveRequestContext({ machineParam: '9999', buildingParam: 'Perkins Library', machines })).toMatchObject({ machine: null, building: 'Perkins Library', unknownMachine: true });
    expect(resolveRequestContext({ machineParam: '9999', campusParam: 'east', machines })).toMatchObject({ building: null, campus: 'east', unknownMachine: true });
    expect(resolveRequestContext({ machineParam: '9999', machines, ready: false }).unknownMachine).toBe(false);
    expect(resolveRequestContext({ buildingParam: 'Narnia', machines })).toMatchObject({ building: null, unknownBuilding: true });
  });
});

describe('submitErrorMessage (B05)', () => {
  it('says what happened for offline, throttled and server failures', () => {
    expect(submitErrorMessage(0)).toMatch(/isn't saved yet/);
    expect(submitErrorMessage(429)).toMatch(/Wait a minute/);
    expect(submitErrorMessage(500)).toMatch(/couldn't save/);
    expect(submitErrorMessage(409, 'conflicting_context')).toMatch(/two different places/);
    expect(submitErrorMessage(503, 'paused')).toBe("Reports are paused for now, so this isn't saved. Try again later.");
  });
});
