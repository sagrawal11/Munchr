import { describe, it, expect } from 'vitest';
import { buildAuditWrites } from './fieldAudit.js';

const now = new Date('2026-12-13T15:00:00Z');
const at = (min) => new Date(now.getTime() - min * 60000);

describe('buildAuditWrites (F01)', () => {
  it('records each product with its own check time and skips opaque slots', () => {
    const { observations } = buildAuditWrites({
      machineId: 4, now,
      checks: [
        { productId: 1, result: 'seen', at: at(6) },
        { productId: 2, result: 'empty', at: at(5) },
        { productId: 3, result: 'absent', at: at(4) },
        { productId: 4, result: 'unknown', at: at(3) },
      ],
    });
    expect(observations).toEqual([
      { machine_id: 4, product_id: 1, source: 'field_audit', kind: 'sighting', observed_at: '2026-12-13T14:54:00.000Z' },
      { machine_id: 4, product_id: 2, source: 'field_audit', kind: 'sold_out', remaining_count: 0, observed_at: '2026-12-13T14:55:00.000Z' },
      { machine_id: 4, product_id: 3, source: 'field_audit', kind: 'not_carried', observed_at: '2026-12-13T14:56:00.000Z' },
    ]);
  });

  it('marks a sighting the reviewer accepted from a photo proposal (F02), and nothing else', () => {
    const { observations } = buildAuditWrites({ machineId: 4, now, checks: [
      { productId: 1, result: 'seen', at: at(2), assisted: true },
      { productId: 2, result: 'empty', at: at(2), assisted: true }, // only a sighting can come from a photo
      { productId: 3, result: 'seen', at: at(2) },
    ] });
    expect(observations.map(o => o.detail ?? null)).toEqual(['photo_assist', null, null]);
  });

  it('never dates a check after the submit time', () => {
    const { observations } = buildAuditWrites({ machineId: 4, now, checks: [{ productId: 1, result: 'seen', at: new Date('2026-12-13T15:20:00Z') }] });
    expect(observations[0].observed_at).toBe(now.toISOString());
  });

  it('writes only facts that were verified, and splits payment into accepted and refused', () => {
    const { machine } = buildAuditWrites({
      machineId: 4, now,
      facts: {
        floor: '  Lower   level ', landmark: '', assetLabel: 'CT-0042', equipmentType: 'combo', access: 'nope',
        serviceContact: 'Canteen 800-555-0100', payment: { card: 'yes', dukecard: 'yes', cash: 'no', mobile: 'unknown' },
      },
    });
    expect(machine).toEqual({
      verified_at: now.toISOString(),
      floor: 'Lower level',
      asset_label: 'CT-0042',
      service_contact: 'Canteen 800-555-0100',
      equipment_type: 'combo',
      payment_accepted: ['card', 'dukecard'],
      payment_not_accepted: ['cash'],
    });
  });

  it('leaves earlier payment facts alone when no method was checked', () => {
    const { machine } = buildAuditWrites({ machineId: 4, now, facts: { payment: { card: 'unknown' } } });
    expect(machine).not.toHaveProperty('payment_accepted');
  });

  it('stores hours that were read, and leaves earlier hours alone when the field is blank (U02)', () => {
    expect(buildAuditWrites({ machineId: 1, facts: { hours: 'Mon-Fri 07:00-23:00; 2026-12-24 closed' } }).machine.hours).toEqual({
      weekly: { mon: [['07:00', '23:00']], tue: [['07:00', '23:00']], wed: [['07:00', '23:00']], thu: [['07:00', '23:00']], fri: [['07:00', '23:00']] },
      exceptions: { '2026-12-24': [] },
    });
    expect(buildAuditWrites({ machineId: 1, facts: { hours: '  ' } }).machine).not.toHaveProperty('hours');
    expect(() => buildAuditWrites({ machineId: 1, facts: { hours: 'sometimes' } })).toThrow(/hours/);
  });
});
