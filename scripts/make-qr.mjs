// Make one print-ready QR variation (A01): its own PNG and SVG in public/qr plus a manifest entry, so every
// board, chat link or machine sticker reports as its own source.
//   node scripts/make-qr.mjs <id> <path>              e.g. perkins_board_a '/?src=perkins_board_a'
//   node scripts/make-qr.mjs machine_4 '/request?machine=4&src=machine_4'
//   add --out <dir> to write somewhere else (tests, drafts)
// Re-running the same id and path regenerates the same files; a new destination needs a new id, because a code
// already on a wall can't change. After printing, fill in creative, approved, copies, posted and removed (A03).
import QRCode from 'qrcode';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { qrVariant, addVariant } from '../lib/qrManifest.js';
import { vendingMachines } from '../src/data/vendingMachines.js';

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const outDir = outAt >= 0 ? args[outAt + 1] : 'public/qr';
const [id, path] = args.filter((_, i) => i !== outAt && i !== outAt + 1);
const manifestPath = join(outDir, 'manifest.json');

try {
  const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : [];
  const entry = qrVariant({ id, path }, vendingMachines);
  const next = addVariant(manifest, entry);

  // Pure black on white with high error correction and a wide quiet zone: scans after photocopying or scuffing.
  const opts = { errorCorrectionLevel: 'H', margin: 4, color: { dark: '#000000ff', light: '#ffffffff' } };
  mkdirSync(outDir, { recursive: true });
  await QRCode.toFile(join(outDir, entry.files[0]), entry.url, { ...opts, width: 1400 });
  writeFileSync(join(outDir, entry.files[1]), await QRCode.toString(entry.url, { ...opts, type: 'svg' }));

  if (next !== manifest) {
    const created = new Date().toISOString().slice(0, 10);
    next[next.length - 1] = { ...entry, created, creative: null, approved: null, copies: null, posted: null, removed: null };
    writeFileSync(manifestPath, JSON.stringify(next, null, 2) + '\n');
  }
  console.log(`${entry.id} → ${entry.url}`);
  console.log(`  ${join(outDir, entry.files[0])} (1400px), ${join(outDir, entry.files[1])} (vector)`);
  if (entry.machine) console.log(`  Check before printing: machine ${entry.machine.id} should be ${entry.machine.name} (${entry.machine.building}) in the live catalog.`);
} catch (err) {
  console.error(`make-qr: ${err.message}`);
  process.exit(1);
}
