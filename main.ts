// Prism Coast Grand Prix — hand-in program.
//
// Running `node main.ts` assembles the entry exactly as the grader
// expects to find it: a game/ directory holding the playable static
// site, a screenshots/ directory with the cover renders, and a
// dossier.json describing both. The destination is /output inside the
// grading sandbox, or MAKEFUN_OUTPUT_DIR when set (handy for checking
// the bundle locally without touching the real output path).
//
// Only the Node standard library is used, plus the vendored
// make.fun game library for the dossier itself — the scorer reruns
// that same library over whatever we hand in and requires the bytes
// to match, so the caps below mirror the kit's gate values exactly.

import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const destination = resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// Start from a clean slate so stale files from an earlier hand-in can
// never sneak into the bundle. Only the three things we own inside
// the destination are cleared — the destination itself may be a
// mounted directory in the grading sandbox, so it stays put.
mkdirSync(destination, { recursive: true });
for (const owned of ['game', 'screenshots', 'dossier.json']) {
  rmSync(join(destination, owned), { recursive: true, force: true });
}

function copyTree(name: string, required: boolean): void {
  const source = join(here, name);
  if (!existsSync(source) || !statSync(source).isDirectory()) {
    if (required) throw new Error(`missing ${name}/ beside main.ts`);
    mkdirSync(join(destination, name), { recursive: true });
    return;
  }
  cpSync(source, join(destination, name), { recursive: true });
}

copyTree('game', true);
copyTree('screenshots', false);

const dossier = buildDossier(destination, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
});
writeFileSync(join(destination, 'dossier.json'), dossier);

console.log(`Prism Coast Grand Prix handed in to ${destination}`);
console.log(`dossier.json: ${dossier.length} bytes`);
