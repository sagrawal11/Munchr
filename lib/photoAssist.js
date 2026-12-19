// F02: photo-assisted field check, an optional internal tool beside the manual checklist (F01), which stays the
// default. A detector reads a fresh photo of a machine face into slots; this file turns that into proposals a
// reviewer accepts or edits at the machine. It proposes only "seen", only for packages it read clearly and matched
// to one catalog product by exact name or curated alias. It never proposes a count (nothing behind the front
// package), a removal, or one flavor out of several. No detector service is connected: sending photos to one
// needs authorization and a disclosure first, so only the fixture below exists, for testing the review.
import { resolveIntent } from './matcher.js';

export const MIN_CONFIDENCE = 0.8; // a starting value, to check against the field test's hand checks
const DOUBT = ['glare', 'occluded', 'uncertain_flavor'];

/**
 * @param {{ opaque?: boolean, slots?: Array<{ label?, text?, confidence?, flags?: string[], empty?: boolean }> }} detection
 * @param {Array<{ productId: number, name: string }>} rows  the products listed at this cabinet
 * @param {Array<{ id: number, name: string }>} products  the catalog
 */
export function proposeChecks(detection, rows, products) {
  const out = { opaque: !!detection?.opaque, seen: [], uncertain: [], unrecognized: [], emptySlots: [], notSeen: [] };
  if (!out.opaque) {
    const catalog = [{ products: products.map(p => p.name) }];
    const byName = new Map(products.map(p => [p.name, p]));
    for (const slot of detection?.slots || []) {
      if (slot.empty) { out.emptySlots.push(slot.label ?? '?'); continue; }
      const text = String(slot.text ?? '').trim().slice(0, 120);
      const flags = (slot.flags || []).filter(f => DOUBT.includes(f));
      const intent = text ? resolveIntent(text, catalog) : { type: 'unknown' };
      const product = intent.type === 'product' ? byName.get(intent.label) : null;
      if (!product) {
        if (intent.type === 'family' || intent.type === 'ambiguous' || intent.type === 'category') out.uncertain.push({ slot: slot.label, text, flags: ['several_matches'] });
        else out.unrecognized.push({ slot: slot.label, text, flags });
        continue;
      }
      const doubt = flags.length ? flags : !['exact', 'alias'].includes(intent.source) ? ['weak_match'] : !(slot.confidence >= MIN_CONFIDENCE) ? ['low_confidence'] : [];
      if (doubt.length) { out.uncertain.push({ slot: slot.label, text, flags: doubt, productId: product.id, name: product.name }); continue; }
      if (!out.seen.some(s => s.productId === product.id)) {
        out.seen.push({ productId: product.id, name: product.name, slot: slot.label, listed: rows.some(r => r.productId === product.id) });
      }
    }
  }
  out.notSeen = rows.filter(r => !out.seen.some(s => s.productId === r.productId)).map(r => r.productId);
  return out;
}

// How the proposals held up against what the reviewer recorded at the machine (the hand check), for the field test.
export function reviewMetrics(proposal, finalChecks, reviewMs) {
  const proposedIds = new Set(proposal.seen.map(s => s.productId));
  const falseAdditions = proposal.seen.filter(s => finalChecks[s.productId]?.result !== 'seen').length;
  return {
    proposed: proposal.seen.length,
    confirmed: proposal.seen.length - falseAdditions,
    falseAdditions,
    falseRemovals: 0, // it never proposes a removal
    missed: Object.entries(finalChecks).filter(([id, c]) => c.result === 'seen' && !proposedIds.has(Number(id))).length,
    uncertain: proposal.uncertain.length,
    unrecognized: proposal.unrecognized.length,
    reviewMs,
  };
}

// For testing the review only: it doesn't look at the photo. The first two listed products read clearly, the
// third is behind glare, one wrapper is unreadable and one slot is empty, so every part of the review shows.
export function fixtureDetection(rows) {
  const [a, b, c] = rows;
  return {
    opaque: false,
    slots: [
      ...(a ? [{ label: 'A1', text: a.name, confidence: 0.95 }] : []),
      ...(b ? [{ label: 'A2', text: b.name, confidence: 0.92 }] : []),
      ...(c ? [{ label: 'B1', text: c.name, confidence: 0.9, flags: ['glare'] }] : []),
      { label: 'B2', text: 'Unreadable wrapper', confidence: 0.3 },
      { label: 'C1', empty: true },
    ],
  };
}

// A photo re-encoded in the browser at a bounded size, which drops its metadata (EXIF, including any location).
// It stays in memory on this device and is never uploaded.
export async function preparePhoto(file, maxSide = 1600) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', 0.85));
}
