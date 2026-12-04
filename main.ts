// token-radar-01 entry point, Node 22, standard library only.
//
// What it does, in order:
//   1. load the sealed DeFiLlama snapshot (default /input, or --input <file|dir>)
//   2. score every pre-token protocol with the radar-2 model in lib/model.ts
//   3. refuse to continue when the board breaks the gate (boardIssue)
//   4. write board.json + data.js, copy dashboard/ and screenshots/
//   5. build dossier.json from the finished output with the vendored library
//
// The dashboard is a static page with no framework and no network calls:
// index.html, app.css and app.js read data.js, written here from the same board.
// Run it outside the grader with an output directory of your choice:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>

import { copyFileSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { mkdirSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { statSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { boardIssue } from './lib/model.ts';
import { buildRadar } from './lib/model.ts';
import { dataScript } from './lib/model.ts';
import { parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const argv = process.argv.slice(2);

/** Read --flag <value> or --flag=<value> from the arguments; fall back when absent. */
function flagValue(flag: string, fallback: string): string {
  const key = `--${flag}`;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === key && i + 1 < argv.length) return argv[i + 1]!;
    if (argv[i]!.startsWith(`${key}=`)) return argv[i]!.slice(key.length + 1);
  }
  return fallback;
}

const inputPath = flagValue('input', '/input');
const snapshotPath = inputPath.endsWith('.json') ? inputPath : join(inputPath, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`token radar: no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}

const outputDir = flagValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const gateProblem = boardIssue(board, snapshot);
if (gateProblem !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${gateProblem}\n`);
  process.exit(1);
}

mkdirSync(outputDir, { recursive: true });
writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outputDir, 'data.js'), dataScript(radar));

/** Copy a directory's plain files into `dest`, skipping dotfiles; returns the names copied. */
function copyDirectory(source: string, dest: string): string[] {
  if (!existsSync(source)) return [];
  mkdirSync(dest, { recursive: true });
  const names: string[] = [];
  for (const entry of readdirSync(source)) {
    if (entry.startsWith('.')) continue;
    const from = join(source, entry);
    if (!statSync(from).isFile()) continue;
    copyFileSync(from, join(dest, entry));
    names.push(entry);
  }
  return names;
}

copyDirectory(join(repoRoot, 'dashboard'), join(outputDir, 'dashboard'));
const images = copyDirectory(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'));
if (images.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${images.length} image${images.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
for (const image of images) {
  if (!IMAGE_NAME.test(image)) {
    process.stderr.write(`token radar: screenshots/${image}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier goes last: the scorer rebuilds it from this output and compares bytes.
writeFileSync(
  join(outputDir, 'dossier.json'),
  buildDossier(outputDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')} (3 files), ${join(outputDir, 'screenshots')} (${images.length} images) and ${join(outputDir, 'dossier.json')}\n`,
);
