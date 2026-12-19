import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getBuildingImage } from './productImages.js';
import { vendingMachines } from '../data/vendingMachines.js';

describe('building images', () => {
  it('point only at pictures that exist, and at none when a building has no picture', () => {
    const buildings = [...new Set(vendingMachines.map(m => m.building))];
    const broken = buildings.map(b => [b, getBuildingImage(b)]).filter(([, src]) => src && !existsSync(join(process.cwd(), 'public', src)));
    expect(broken).toEqual([]);
    expect(getBuildingImage('')).toBeNull();
    expect(getBuildingImage('Somewhere Unmapped')).toBeNull();
  });
});
