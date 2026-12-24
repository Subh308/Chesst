import { cp, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const candidates = [path.join(root, 'node_modules', 'stockfish'), path.join(root, '..', 'node_modules', 'stockfish')];
let packageRoot = candidates[0];
for (const candidate of candidates) { try { await readdir(candidate); packageRoot = candidate; break; } catch { /* try next workspace location */ } }
const target = path.join(root, 'public', 'engine');

async function walk(dir) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch { return []; }
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else out.push(full);
  }
  return out;
}

const files = await walk(packageRoot);
const selected = files.filter((file) => /stockfish-19-lite-single\.(js|wasm)$/i.test(path.basename(file)));
if (selected.length >= 1) {
  await mkdir(target, { recursive: true });
  for (const file of selected) await cp(file, path.join(target, path.basename(file)));
  console.log(`Copied ${selected.length} Stockfish lite-single asset(s) into public/engine.`);
} else {
  console.warn('Stockfish browser assets were not found. Check the installed stockfish package layout.');
}
