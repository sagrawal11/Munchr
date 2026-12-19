import { describe, it, expect } from 'vitest';
import { qrVariant, addVariant } from './qrManifest.js';

const machines = [{ id: 4, name: 'Wilkinson Vending Machine', building: 'Wilkinson' }];

describe('A01 every printed QR is its own tagged, first-party variation', () => {
  it('builds a first-party URL and records the source, campaign and placement it will report as', () => {
    expect(qrVariant({ id: 'perkins_board_a', path: '/?src=perkins_board_a&c=fall&p=eprint' }, machines)).toEqual({
      id: 'perkins_board_a', url: 'https://www.munchr.app/?src=perkins_board_a&c=fall&p=eprint',
      src: 'perkins_board_a', campaign: 'fall', placement: 'eprint', route: '/', files: ['perkins_board_a.png', 'perkins_board_a.svg'],
    });
  });

  it('names the machine a request code points at, so it can be checked before printing', () => {
    expect(qrVariant({ id: 'machine_4', path: '/request?machine=4&src=machine_4' }, machines).machine)
      .toEqual({ id: 4, name: 'Wilkinson Vending Machine', building: 'Wilkinson' });
    expect(() => qrVariant({ id: 'machine_99', path: '/request?machine=99&src=machine_99' }, machines)).toThrow(/machine 99/);
  });

  it('refuses a code that would arrive untagged, off-site or with values tracking would drop', () => {
    expect(() => qrVariant({ id: 'plain', path: '/' }, machines)).toThrow(/src/);
    expect(() => qrVariant({ id: 'bad', path: '/?src=Free Text' }, machines)).toThrow(/src/);
    expect(() => qrVariant({ id: 'off', path: 'https://evil.example/?src=off' }, machines)).toThrow(/munchr\.app/);
    expect(() => qrVariant({ id: 'off2', path: '//evil.example/?src=off2' }, machines)).toThrow(/munchr\.app/);
    expect(() => qrVariant({ id: 'Bad Id', path: '/?src=ok' }, machines)).toThrow(/id/);
    expect(() => qrVariant({ id: 'camp', path: '/?src=ok&c=Fall Flyer' }, machines)).toThrow(/c=/);
  });

  it('gives every variation its own entry and never changes where a printed code goes', () => {
    const a = qrVariant({ id: 'perkins_board_a', path: '/?src=perkins_board_a' }, machines);
    const m1 = addVariant([], a);
    expect(m1).toHaveLength(1);
    expect(addVariant(m1, a)).toBe(m1); // regenerating the same code changes nothing
    expect(() => addVariant(m1, { ...a, url: 'https://www.munchr.app/?src=perkins_board_b' })).toThrow(/new id/);
    expect(() => addVariant(m1, { ...a, id: 'copy' })).toThrow(/same URL/);
    expect(addVariant(m1, qrVariant({ id: 'wilkinson_board_b', path: '/?src=wilkinson_board_b' }, machines))).toHaveLength(2);
  });
});
