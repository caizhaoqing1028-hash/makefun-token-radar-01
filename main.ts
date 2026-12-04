// token-radar-01 program entry, Node 22, standard library only.
//
// Pipeline, in order:
//   1. read the sealed DeFiLlama snapshot (default /input, or --input <file|dir>)
//   2. rank each pre-token protocol with the radar-3 model in dashboard/model.js (via lib/model.ts)
//   3. stop when the board fails the gate (boardIssue)
//   4. emit board.json + data.js, copy dashboard/ and screenshots/
//   5. assemble dossier.json from the finished output with the vendored library
//
// The dashboard is a static page with no framework and no network calls: index.html loads data.js (the
// snapshot), model.js (the same model this program just ran) and app.js (the page).
// Run it outside the grader with an output directory of your choice:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);

/** Read --flag <value> or --flag=<value> from the arguments; fall back when absent. */
function readFlag(name: string, fallback: string): string {
  const key = `--${name}`;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === key && i + 1 < args.length) return args[i + 1]!;
    if (args[i]!.startsWith(`${key}=`)) return args[i]!.slice(key.length + 1);
  }
  return fallback;
}

const inputArg = readFlag('input', '/input');
const snapshotFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotFile)) {
  process.stderr.write(`token radar: no snapshot at ${snapshotFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outDir = readFlag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(snapshotFile, 'utf8'));
const { board, run } = buildRadar(snapshot);
const gateError = boardIssue(board, snapshot);
if (gateError !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gateError}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(snapshot));

/** Copy a directory's plain files into `dest`, skipping dotfiles; returns the names copied. */
function copyDir(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(fromDir)) {
    if (name.startsWith('.')) continue;
    const src = join(fromDir, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(toDir, name));
    copied.push(name);
  }
  return copied;
}

const pageFiles = copyDir(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyDir(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
if (shotFiles.length < 3 || shotFiles.length > 4) {
  process.stderr.write(`token radar: screenshots/ holds ${shotFiles.length} images: hand in 3 or 4, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
for (const shot of shotFiles) {
  if (!SHOT_NAME.test(shot)) {
    process.stderr.write(`token radar: screenshots/${shot}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier goes last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const bySegment = { watchlist: 0, 'off-list': 0, early: 0 };
for (const row of run.rows) bySegment[row.segment] += 1;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${board.length} pre-token rows ranked by ${run.model.version} ` +
    `(${bySegment.watchlist} watchlist, ${bySegment['off-list']} off-list above the floor, ${bySegment.early} early below it)\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shotFiles.length} images) and dossier.json to ${outDir}\n`,
);
