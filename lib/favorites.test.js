import { describe, it, expect } from 'vitest';
import { readFavorites, toggleFavorite, resetFavorites, isFavorite, shareUrl, linkTarget, resolveTarget, FAVORITES_KEY } from './favorites.js';

// A fictional catalog in the shape the student app reads.
const machines = [
  { id: 4, name: 'Wilkinson Vending Machine', building: 'Wilkinson', products: ['Celsius', 'Doritos Spicy Sweet Chili'] },
  { id: 9, name: 'Broadhead Snacks', building: 'Broadhead Center', products: ['Cheetos'] },
];
const memory = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), keys: () => [...m.keys()] };
};

describe('F03 favorites', () => {
  it('saves, removes and resets in this browser only, under their own key', () => {
    const s = memory();
    expect(readFavorites(s)).toEqual([]);
    toggleFavorite(s, { kind: 'product', id: 'celsius', label: 'Celsius' });
    const list = toggleFavorite(s, { kind: 'machine', id: 4, label: 'Wilkinson Vending Machine' });
    expect(list).toEqual([{ kind: 'machine', id: '4', label: 'Wilkinson Vending Machine' }, { kind: 'product', id: 'celsius', label: 'Celsius' }]);
    expect(isFavorite(list, 'machine', 4)).toBe(true);
    expect(toggleFavorite(s, { kind: 'product', id: 'celsius', label: 'Celsius' })).toEqual([list[0]]); // toggled off
    expect(s.keys()).toEqual([FAVORITES_KEY]);
    expect(s.getItem(FAVORITES_KEY)).not.toMatch(/session|search_id|lat|lng|location/);
    expect(resetFavorites(s)).toEqual([]);
    expect(readFavorites(s)).toEqual([]);
  });

  it('survives blocked storage and damaged or foreign data', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
    expect(readFavorites(blocked)).toEqual([]);
    expect(toggleFavorite(blocked, { kind: 'product', id: 'celsius', label: 'Celsius' })).toEqual([]);
    expect(resetFavorites(blocked)).toEqual([]);
    const s = memory();
    s.setItem(FAVORITES_KEY, '{not json');
    expect(readFavorites(s)).toEqual([]);
    s.setItem(FAVORITES_KEY, JSON.stringify([{ kind: 'session', id: 'x', label: 'x' }, { kind: 'product', id: 'celsius', label: 'Celsius' }, null]));
    expect(readFavorites(s)).toEqual([{ kind: 'product', id: 'celsius', label: 'Celsius' }]);
  });
});

describe('F03 links', () => {
  it('carry one stable id and nothing about where or who', () => {
    expect(shareUrl('https://munchr.example', { kind: 'product', id: 'celsius' })).toBe('https://munchr.example/?product=celsius');
    expect(shareUrl('https://munchr.example', { kind: 'building', id: 'broadhead-center' })).toBe('https://munchr.example/?building=broadhead-center');
    expect(shareUrl('https://munchr.example/', { kind: 'machine', id: 4 })).toBe('https://munchr.example/?machine=4');
  });

  it('read only the target from an arriving URL', () => {
    expect(linkTarget(new URLSearchParams('product=celsius&lat=36.0&session=abc&src=qr'))).toEqual({ kind: 'product', id: 'celsius' });
    expect(linkTarget(new URLSearchParams('machine=4'))).toEqual({ kind: 'machine', id: '4' });
    expect(linkTarget(new URLSearchParams('src=qr'))).toBeNull();
    expect(linkTarget(new URLSearchParams(`product=${'x'.repeat(500)}`)).id).toHaveLength(100);
  });

  it('resolve today\'s item, a renamed one through the curated aliases, and a retired one', () => {
    expect(resolveTarget({ kind: 'product', id: 'celsius' }, machines)).toMatchObject({ status: 'ok', id: 'celsius', label: 'Celsius' });
    expect(resolveTarget({ kind: 'machine', id: '4' }, machines)).toMatchObject({ status: 'ok', label: 'Wilkinson Vending Machine', machine: machines[0] });
    expect(resolveTarget({ kind: 'building', id: 'wilkinson' }, machines)).toMatchObject({ status: 'ok', label: 'Wilkinson' });
    // Old names kept as aliases resolve to the current item.
    expect(resolveTarget({ kind: 'product', id: 'purple-doritos' }, machines)).toMatchObject({ status: 'renamed', id: 'doritos-spicy-sweet-chili', label: 'Doritos Spicy Sweet Chili' });
    expect(resolveTarget({ kind: 'building', id: 'west-dining-hall' }, machines)).toMatchObject({ status: 'renamed', id: 'broadhead-center', label: 'Broadhead Center' });
    // Gone, and never guessed from a near match.
    expect(resolveTarget({ kind: 'machine', id: '70' }, machines)).toMatchObject({ status: 'retired' });
    expect(resolveTarget({ kind: 'product', id: 'celsius-orange' }, machines)).toMatchObject({ status: 'retired' });
    expect(resolveTarget({ kind: 'building', id: 'wilk' }, machines)).toMatchObject({ status: 'retired' });
  });
});
