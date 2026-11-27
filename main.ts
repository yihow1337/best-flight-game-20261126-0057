// CIRRUS SEVEN — the make.fun hand-in program.
//
// It copies the playable game (game/) and its screenshots (screenshots/) from this repository into
// the output directory, then writes dossier.json with the kit's own buildDossier so the sealed gate
// rebuilds the very same bytes. Node 22 standard library only: no build step, no install, no network.
// Outside the grader MAKEFUN_OUTPUT_DIR stands in for /output.
import { copyFileSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

/** The caps the bounty's gate hands buildDossier; passing them here fails where the scorer would. */
const GATE_CAPS = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
};

/** The directories handed in, in the order they are written. */
const HANDED_IN = ['game', 'screenshots'];

const repoRoot = resolve(fileURLToPath(new URL('.', import.meta.url)));
const outputRoot = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

/** Every file under `dir`, by path relative to it, in a sorted order that does not depend on the filesystem. */
function listFiles(dir: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...listFiles(join(dir, entry.name), rel));
    else if (entry.isFile()) found.push(rel);
  }
  return found;
}

/** Copies one directory of the repository into the output tree, file by file, and reports what it wrote. */
function handIn(name: string): { files: number; bytes: number } {
  const from = join(repoRoot, name);
  const to = join(outputRoot, name);
  let bytes = 0;
  const files = listFiles(from);
  mkdirSync(to, { recursive: true });
  for (const rel of files) {
    const target = join(to, rel);
    const slash = rel.lastIndexOf('/');
    if (slash > 0) mkdirSync(join(to, rel.slice(0, slash)), { recursive: true });
    copyFileSync(join(from, rel), target);
    bytes += statSync(target).size;
  }
  return { files: files.length, bytes };
}

mkdirSync(outputRoot, { recursive: true });
for (const name of HANDED_IN) {
  const wrote = handIn(name);
  console.log(`${name}/: ${wrote.files} files, ${wrote.bytes} bytes`);
}

const dossier = buildDossier(outputRoot, GATE_CAPS);
writeFileSync(join(outputRoot, 'dossier.json'), dossier);
console.log(`dossier.json: ${dossier.length} bytes`);
