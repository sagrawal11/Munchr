import { describe, it, expect } from 'vitest';
import config from '../next.config.js';

const policy = async () => {
  const [{ headers }] = await config.headers();
  return Object.fromEntries(headers.find(h => h.key === 'Content-Security-Policy').value.split('; ').map(d => {
    const [name, ...sources] = d.split(' ');
    return [name, sources];
  }));
};

describe('content security policy', () => {
  it('shows a photo preview made on the page (F02), without letting the page fetch blobs', async () => {
    const p = await policy();
    expect(p['img-src']).toContain('blob:');
    expect(p['connect-src']).not.toContain('blob:');
    expect(p['object-src']).toEqual(["'none'"]);
  });
});
