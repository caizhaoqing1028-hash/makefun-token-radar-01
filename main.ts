// Mintwatch, a token launch radar for make.fun's token-radar-01 (Node 22, standard library only).
//
// It reads the sealed DefiLlama snapshot (/input/snapshot.json, or --input <file|dir>), runs the model
// in dashboard/model.js (the same file the page runs), refuses to write a board the gate would reject,
// and writes to /output (or $MAKEFUN_OUTPUT_DIR):
//   board.json      the ranked board: every pre-token protocol with its implied value and farm steps
//   data.js         the snapshot and the board's digest, for the page (no fetch, no network)
//   dashboard/      the page, copied from this repository
//   screenshots/    the board, a detail view, a filtered view and the model page
//   dossier.json    what the judge reads, written last by vendor/makefun-board.ts
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const model = createRequire(import.meta.url)('./dashboard/model.js');

const TEXT_MAX_BYTES = 65_536;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string, code = 1): never {
  process.stderr.write(`mintwatch: ${message}\n`);
  process.exit(code);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount /input`, 2);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

type Protocol = { slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number; change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null };
type Snapshot = { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] };

const snapshot: Snapshot = JSON.parse(readFileSync(inputFile, 'utf8'));
if (!Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) fail('the snapshot has no protocols or watchlist array');

const radar = model.run(snapshot);

// The board: one row per pre-token protocol, rank 1 the most valuable.
const rows = radar.rows.map((r: any) => {
  const e = model.econ(r, model.DEFAULTS, radar.odds.wAge);
  return {
    slug: r.slug,
    name: r.name,
    rank: r.rank,
    implied_value_usd: r.value,
    farm_steps: model.farmSteps(r, radar.odds.wAge),
    lane: r.lane,
    category: r.category,
    family: r.fam,
    chains: r.chains,
    tvl_usd: r.tvl,
    change_7d: r.chg,
    years_listed_no_token: Number(r.age.toFixed(2)),
    age_reported: r.ageKnown,
    launch_value_usd: Math.round(r.launch),
    launch_odds_24m: Number(r.odds2.toFixed(4)),
    implied_range_p25_p75_usd: [r.band[1], r.band[2]],
    implied_range_p10_p90_usd: [r.band[0], r.band[3]],
    rank_range_p10_p90_bootstrap: r.rr,
    farm_verdict: e.verdict,
    farm_net_usd: Math.round(e.net),
    drop_per_1k_usd: Number(e.per1k.toFixed(4)),
  };
});

// The gate's own rules, checked before anything is written.
function boardIssue(): string | null {
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows (100 to 4,000 allowed)`;
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    if (!known.has(r.slug)) return `row ${i}: ${r.slug} is not a snapshot protocol`;
    if (seen.has(r.slug)) return `row ${i}: ${r.slug} twice`;
    seen.add(r.slug);
    if (r.rank !== i + 1) return `row ${i}: rank ${r.rank}, expected ${i + 1}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 1e14) return `row ${i}: implied value ${r.implied_value_usd}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i}: value rises with rank`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${i}: ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `row ${i}: a farm step of ${s.trim().length} characters`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size < 2) return 'every implied value is the same';
  const missing = snapshot.watchlist.filter((s) => !seen.has(s));
  if (missing.length) return `watchlist slugs missing: ${missing.join(', ')}`;
  return null;
}
const issue = boardIssue();
if (issue !== null) fail(`the board would fail the gate: ${issue}`);

const digest = model.digest(radar.rows);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: radar.version, as_of: radar.as_of, digest, rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.MINTWATCH_DATA = ${JSON.stringify({ snapshot, board: { digest, rows: rows.length, version: radar.version } })};\n`);

// Copy a directory's regular files, and with `deep` its subdirectories (dashboard/ui), skipping dot names.
function copyFiles(from: string, to: string, deep = false): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name), st = statSync(src);
    if (st.isFile()) { copyFileSync(src, join(to, name)); names.push(name); }
    else if (deep && st.isDirectory()) names.push(...copyFiles(src, join(to, name), true).map((n) => `${name}/${n}`));
  }
  return names;
}
const pages = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'), true);
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) fail(`screenshots/ holds ${shots.length} images: hand in 3 or 4`);
const badName = shots.find((n) => !IMAGE_NAME.test(n));
if (badName) fail(`screenshots/${badName}: a name is letters, digits and . _ -`);

writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const lanes = radar.lanes;
process.stdout.write(
  `mintwatch: ${snapshot.protocols.length} protocols: ${rows.length} ranked (watchlist ${lanes.watch}/${snapshot.watchlist.length}, early ${lanes.early}, off-list ${lanes.offlist}), ` +
    `${lanes.trades} tokens trade, ${lanes.recorded} recorded with no cap, ${lanes.rule} set aside by the house rule\n` +
    `mintwatch: value terms [${radar.value.terms.join(', ')}], odds terms [${radar.odds.terms.join(', ')}], digest ${digest}\n` +
    `mintwatch: wrote board.json, data.js, dashboard/ (${pages.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
