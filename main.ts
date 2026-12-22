// Prism Coast Grand Prix — submission handoff entrypoint.
//
// The grader runs this file once with Node. Its whole job is to stage a
// clean copy of the playable game plus its screenshots into the output
// directory, then drop a dossier describing that payload alongside them.
// Everything it needs already sits next to this file in the repository,
// so there is no build step and no network access involved.

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

// Folder this entrypoint lives in; the game and screenshots are its siblings.
const repoRoot = dirname(fileURLToPath(import.meta.url));

// The platform tells us where to stage files; /output is the fallback
// used when the variable is absent (for example in a bare container run).
const stagingDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// Size ceilings the dossier builder enforces while it inventories the
// payload: text budget, screenshot count/weight, and overall game caps.
const payloadCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
};

// Names this entrypoint owns inside the staging directory. Only these
// are ever removed, so unrelated files placed there by other tooling
// survive a re-run untouched.
const ownedEntries = ["game", "screenshots", "dossier.json"];

function requireSource(name: string): string {
  const sourcePath = join(repoRoot, name);
  if (!existsSync(sourcePath)) {
    throw new Error(`expected ${name}/ beside main.ts, but it is missing`);
  }
  return sourcePath;
}

function stagePayload(): void {
  mkdirSync(stagingDir, { recursive: true });

  // Start from a clean slate for our own entries so stale files from a
  // previous run can never leak into the graded payload.
  for (const entry of ownedEntries) {
    rmSync(join(stagingDir, entry), { recursive: true, force: true });
  }

  // Copy the playable game and its screenshots verbatim.
  for (const folder of ["game", "screenshots"]) {
    cpSync(requireSource(folder), join(stagingDir, folder), {
      recursive: true,
    });
    console.log(`staged ${folder}/ -> ${join(stagingDir, folder)}`);
  }

  // The dossier builder reads game/ and screenshots/ from the repo root
  // itself and hands back the finished JSON as raw bytes.
  const dossierBytes = buildDossier(repoRoot, payloadCaps);
  const dossierPath = join(stagingDir, "dossier.json");
  writeFileSync(dossierPath, dossierBytes);
  console.log(`wrote dossier (${dossierBytes.byteLength} bytes) -> ${dossierPath}`);
}

stagePayload();
console.log("handoff complete");
