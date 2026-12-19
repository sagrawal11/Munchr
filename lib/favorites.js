// F03: favorites kept in this browser only, and stable links to a product, machine or building. Favorites live under
// their own localStorage key, which analytics never reads, and are never sent with an event. A link carries one id
// and never a location, session, source or campaign. A renamed item resolves through the matcher's curated aliases
// (add the old name there when something is renamed); an id nothing resolves to is retired, never guessed.
import { indexCatalog, resolveIntent } from './matcher.js';

export const FAVORITES_KEY = 'munchr_favorites';
const KINDS = ['product', 'machine', 'building'];
const MAX = 50;
const same = (f, kind, id) => f.kind === kind && f.id === String(id);

// A list kept as JSON under one key, read as [] when storage is blocked, missing or damaged (shared with F04).
export function readStored(storage, key, valid) {
  try {
    const list = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(list) ? list.filter(x => x && valid(x)) : [];
  } catch {
    return [];
  }
}
// The new list, or the old one when storage refuses the write.
export function writeStored(storage, key, next, old) {
  try {
    storage.setItem(key, JSON.stringify(next));
    return next;
  } catch {
    return old;
  }
}

export const readFavorites = (storage) =>
  readStored(storage, FAVORITES_KEY, f => KINDS.includes(f.kind) && typeof f.id === 'string' && typeof f.label === 'string');

export const isFavorite = (list, kind, id) => list.some(f => same(f, kind, id));

export function toggleFavorite(storage, { kind, id, label }) {
  const list = readFavorites(storage);
  const next = isFavorite(list, kind, id) ? list.filter(f => !same(f, kind, id)) : [{ kind, id: String(id), label }, ...list].slice(0, MAX);
  return writeStored(storage, FAVORITES_KEY, next, list);
}

export function resetFavorites(storage) {
  try { storage.removeItem(FAVORITES_KEY); } catch { /* nothing stored to clear */ }
  return [];
}

export function shareUrl(origin, { kind, id }) {
  const url = new URL('/', origin);
  url.searchParams.set(kind, String(id));
  return url.toString();
}

// The one target in an arriving URL; every other parameter is ignored.
export function linkTarget(params) {
  for (const kind of KINDS) {
    const id = params.get(kind)?.trim();
    if (id) return { kind, id: id.slice(0, 100) };
  }
  return null;
}

// What a saved or shared id is in today's catalog: the same item, the one it was renamed to, or retired.
export function resolveTarget({ kind, id }, machines) {
  id = String(id);
  if (kind === 'machine') {
    const machine = machines.find(m => String(m.id) === id);
    return machine ? { status: 'ok', kind, id, label: machine.name, machine } : { status: 'retired', kind, id };
  }
  const idx = indexCatalog(machines);
  const items = kind === 'product' ? idx.products : idx.buildings;
  if (items.has(id)) return { status: 'ok', kind, id, label: items.get(id).name };
  const intent = resolveIntent(id.replace(/-/g, ' '), machines);
  const to = intent.source !== 'alias' ? null : kind === 'product' ? (intent.type === 'product' && intent.primaryProductId) : intent.buildingIds?.length === 1 && intent.buildingIds[0];
  return to && items.has(to) ? { status: 'renamed', kind, id: to, label: items.get(to).name } : { status: 'retired', kind, id };
}
