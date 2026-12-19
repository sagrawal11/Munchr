import { describe, it, expect } from 'vitest';
import { parseCsv, csvRecords, guessMapping, ambiguousHeaders, IMPORT_MODES, normBool, normPrice, normNum, normStr, normCoord, parseWhen } from './csv.js';

describe('guessMapping', () => {
  it('maps common header names to the fields of the chosen mode without reusing a header', () => {
    const m = guessMapping(['Machine ID', 'Machine Name', 'Building', 'Product', 'Price', 'Units Sold', 'Sold At', 'Transaction ID'], 'sales');
    expect(m).toMatchObject({ machineExternalId: 'Machine ID', machineName: 'Machine Name', building: 'Building', productName: 'Product',
      price: 'Price', units: 'Units Sold', soldAt: 'Sold At', transactionId: 'Transaction ID' });
  });
  it('handles a minimal machine+product export', () => {
    const m = guessMapping(['Machine', 'Product'], 'assortment');
    expect(m.machineName).toBe('Machine');
    expect(m.productName).toBe('Product');
  });
  it('maps slots and counts by what they mean in each mode', () => {
    expect(guessMapping(['Machine', 'Product', 'Coil', 'Capacity', 'Price'], 'assortment')).toMatchObject({ slot: 'Coil', capacity: 'Capacity' });
    expect(guessMapping(['Machine', 'Product', 'Slot', 'On Hand', 'Counted At'], 'stock')).toMatchObject({ slot: 'Slot', remaining: 'On Hand', observedAt: 'Counted At' });
    expect(guessMapping(['Machine', 'Product', 'Serviced At', 'Units Added'], 'refill')).toMatchObject({ observedAt: 'Serviced At', value: 'Units Added' });
  });
  it('never maps an ambiguous column such as "qty": the operator has to say what it means (B12)', () => {
    for (const mode of Object.keys(IMPORT_MODES)) {
      expect(Object.values(guessMapping(['machine', 'product', 'qty'], mode))).not.toContain('qty');
      expect(Object.values(guessMapping(['machine', 'product', 'Quantity'], mode))).not.toContain('Quantity');
    }
    expect(ambiguousHeaders(['machine', 'qty', 'Count', 'Units', 'Units Sold'])).toEqual(['qty', 'Count', 'Units']);
  });
  it('maps no availability column: a status in an export is not stock evidence', () => {
    for (const mode of Object.keys(IMPORT_MODES)) {
      expect(Object.values(guessMapping(['Machine', 'Product', 'Status'], mode))).not.toContain('Status');
    }
  });
  it('requires the fields each mode needs, and never derives remaining units from sales', () => {
    const req = (mode) => IMPORT_MODES[mode].fields.filter(f => f.required).map(f => f.key);
    expect(req('assortment')).toEqual(['productName']);
    expect(req('stock')).toEqual(['productName', 'remaining', 'observedAt']);
    expect(req('sales')).toEqual(['productName', 'soldAt', 'units']);
    expect(req('refill')).toEqual(['productName', 'observedAt', 'value']);
    expect(IMPORT_MODES.sales.fields.map(f => f.key)).not.toContain('remaining');
  });
});

describe('field normalizers', () => {
  it('normPrice strips currency symbols', () => {
    expect(normPrice('$2.50')).toBe(2.5);
    expect(normPrice('3')).toBe(3);
    expect(normPrice('')).toBeUndefined();
    expect(normPrice('n/a')).toBeUndefined();
  });
  it('normNum parses integers', () => {
    expect(normNum('12')).toBe(12);
    expect(normNum('qty: 5')).toBe(5);
    expect(normNum('')).toBeUndefined();
  });
  it('normBool maps availability words', () => {
    expect(normBool('in stock')).toBe(true);
    expect(normBool('YES')).toBe(true);
    expect(normBool('sold out')).toBe(false);
    expect(normBool('0')).toBe(false);
    expect(normBool('maybe')).toBeUndefined();
    expect(normBool('')).toBeUndefined();
  });
  it('normCoord keeps the sign (a western longitude stays west)', () => {
    expect(normCoord('-78.9386')).toBe(-78.9386);
    expect(normCoord(' 36.0024 ')).toBe(36.0024);
    expect(normCoord('n/a')).toBeUndefined();
    expect(normCoord('')).toBeUndefined();
  });
  it('parseWhen reads a time with its zone, and one without as campus time', () => {
    expect(parseWhen('2026-12-10T12:00:00Z')).toBe('2026-12-10T12:00:00.000Z');
    expect(parseWhen('2026-12-10T07:00:00-05:00')).toBe('2026-12-10T12:00:00.000Z');
    expect(parseWhen('2026-12-10 07:00')).toBe('2026-12-10T12:00:00.000Z'); // EST
    expect(parseWhen('2026-07-10 08:00:30')).toBe('2026-07-10T12:00:30.000Z'); // EDT, seconds kept
    expect(parseWhen('12/10/2026 2:05 PM')).toBe('2026-12-10T19:05:00.000Z');
    expect(parseWhen('12/10/2026')).toBe('2026-12-10T05:00:00.000Z');
    expect(parseWhen('2026-12-10', 'UTC')).toBe('2026-12-10T00:00:00.000Z');
    expect(parseWhen('last Tuesday')).toBeNull();
    expect(parseWhen('')).toBeNull();
  });
  it('normStr trims and empties', () => {
    expect(normStr('  hi ')).toBe('hi');
    expect(normStr('   ')).toBeUndefined();
  });
});

describe('parseCsv', () => {
  it('parses headers + rows', () => {
    const { headers, rows } = parseCsv('Machine,Product\nBC,Celsius\nWu,Pepsi');
    expect(headers).toEqual(['Machine', 'Product']);
    expect(rows).toEqual([{ Machine: 'BC', Product: 'Celsius' }, { Machine: 'Wu', Product: 'Pepsi' }]);
  });
  it('handles quoted fields with embedded commas and quotes', () => {
    const { rows } = parseCsv('Name,Note\n"Reese\'s, Cups","He said ""hi"""');
    expect(rows[0]).toEqual({ Name: "Reese's, Cups", Note: 'He said "hi"' });
  });
  it('handles embedded newlines inside quotes', () => {
    const { rows } = parseCsv('A,B\n"line1\nline2",x');
    expect(rows[0].A).toBe('line1\nline2');
  });
  it('skips blank lines and tolerates a trailing newline', () => {
    const { rows } = parseCsv('Machine,Product\nBC,Celsius\n\n');
    expect(rows).toHaveLength(1);
  });
  it('returns empty for empty input', () => {
    expect(parseCsv('')).toEqual({ headers: [], rows: [] });
  });
});

describe('csvRecords', () => {
  const mapping = { machineExternalId: 'ID', machineName: 'Machine', building: 'Building', latitude: 'Lat', longitude: 'Lng',
    productName: 'Product', price: 'Price', currency: 'Cur', slot: 'Slot', units: 'Sold', soldAt: 'When' };
  const csv = [
    'ID,Machine,Building,Lat,Lng,Product,Price,Cur,Slot,Sold,When',
    'M1,BC Vending,Bryan Center,36.0011,-78.9411,Celsius,$2.50,usd,A1,4,2026-12-10 07:00',
    ',Wu Vending,Broadhead,,,Pepsi,2.00,,,,',
  ].join('\n');
  const recs = csvRecords(csv, mapping);
  it('reads one record per row, with its row number and the mapped fields normalized', () => {
    expect(recs).toHaveLength(2);
    expect(recs[0]).toMatchObject({ row: 2, externalId: 'M1', name: 'BC Vending', building: 'Bryan Center', latitude: 36.0011,
      longitude: -78.9411, product: 'Celsius', price: 2.5, currency: 'USD', slot: 'A1', units: 4, soldAt: '2026-12-10 07:00' });
    expect(recs[1]).toMatchObject({ row: 3, externalId: undefined, name: 'Wu Vending', latitude: undefined, units: undefined });
  });
  it('leaves unmapped fields out rather than guessing them', () => {
    expect(recs[0].remaining).toBeUndefined();
    expect(recs[0].available).toBeUndefined();
  });
});
