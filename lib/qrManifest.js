// A01: each printed QR is its own variation with its own files and manifest entry (public/qr/manifest.json), so
// sessions from one board can be told apart from another. Only first-party URLs, always with a valid ?src, and a
// code that may already be on a wall never silently changes destination. scripts/make-qr.mjs does the writing.

export const QR_BASE = 'https://www.munchr.app';
const SLUG = /^[a-z0-9_-]{1,40}$/; // what /api/track keeps for source, campaign and placement

export function qrVariant({ id, path }, machines = []) {
  if (!SLUG.test(id || '')) throw new Error(`id "${id}" must be lowercase letters, digits, _ or - (max 40)`);
  if (!/^\/(?!\/)/.test(path || '')) throw new Error(`"${path}" must be a path on ${QR_BASE.replace('https://', '')}`);
  const url = new URL(path, QR_BASE);
  const q = url.searchParams;
  const src = q.get('src');
  if (!SLUG.test(src || '')) throw new Error(`"${path}" needs ?src= with a slug, or its visits arrive untagged`);
  for (const k of ['c', 'p']) {
    if (q.has(k) && !SLUG.test(q.get(k))) throw new Error(`${k}= must be a slug, or tracking drops it`);
  }
  const entry = {
    id, url: url.href, src, campaign: q.get('c'), placement: q.get('p'), route: url.pathname,
    files: [`${id}.png`, `${id}.svg`],
  };
  if (q.has('machine')) {
    const m = machines.find(x => String(x.id) === q.get('machine'));
    if (!m) throw new Error(`machine ${q.get('machine')} isn't in the catalog`);
    entry.machine = { id: m.id, name: m.name, building: m.building };
  }
  return entry;
}

export function addVariant(manifest, entry) {
  const same = manifest.find(e => e.id === entry.id);
  if (same) {
    if (same.url === entry.url) return manifest;
    throw new Error(`"${entry.id}" already points at ${same.url}; a printed code can't change, so pick a new id`);
  }
  const dup = manifest.find(e => e.url === entry.url);
  if (dup) throw new Error(`"${dup.id}" already has the same URL; two codes would be indistinguishable`);
  return [...manifest, entry];
}
