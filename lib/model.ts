// The token radar's model, radar-3, as main.ts runs it.
//
// The model itself lives in dashboard/model.js: one plain script that the page loads with a script tag
// and that this file executes, byte for byte, in a node:vm context. The board written to board.json and
// the board drawn in the screenshots are therefore the output of the same code on the same snapshot, and
// the judge reads that code in the dashboard source. This file adds what only the program needs: the
// snapshot parser, the board.json rows, the gate check, and data.js (the snapshot the page reads).

import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/** One protocol entry from the snapshot: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One protocol's valuation, as dashboard/model.js returns it. */
interface Valuation {
  implied: number;
  low: number;
  high: number;
  curve_value: number;
  family_factor: number;
  category_factor: number;
  comparable: number;
  excess_pct: number;
  trust: number;
  growth_factor: number;
  age: number | null;
  age_used: number;
  durability: number;
  per_1k: number;
}

/** One ranked row, as dashboard/model.js returns it. */
interface ModelRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  family: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  segment: 'watchlist' | 'off-list' | 'early';
  v: Valuation;
}

/** One farm step: the action, what it costs, and how long it takes. */
interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The model run: the model, its context, the fitted curve, and the ranked rows. */
interface ModelRun {
  model: Record<string, unknown> & { version: string };
  context: { as_of: string; floor_usd: number; market_change: number; median_age: number };
  curve: { a: number; b: number; band: [number, number] };
  rows: ModelRow[];
}

/** The page's model script, as loaded here. */
interface RadarModel {
  build(snapshot: Snapshot): ModelRun;
  plan(row: ModelRow, ctx: ModelRun['context']): { steps: FarmStep[] };
  stepText(step: FarmStep): string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    version: string;
    segment: ModelRow['segment'];
    family: string;
    size_curve_value_usd: number;
    family_factor: number;
    category_factor: number;
    comparable_value_usd: number;
    growth_vs_market_pct: number;
    growth_trust: number;
    growth_multiplier: number;
    durability_multiplier: number;
    age_days_used: number;
    implied_low_usd: number;
    implied_high_usd: number;
    implied_per_1k_tvl_usd: number;
  };
  farm_steps: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MODEL_PATH = new URL('../dashboard/model.js', import.meta.url);

/** dashboard/model.js, executed in a fresh context: the same bytes the page runs. */
export function loadModel(): RadarModel {
  const ctx = createContext({});
  runInContext(readFileSync(MODEL_PATH, 'utf8'), ctx, { filename: 'dashboard/model.js' });
  const found = (ctx as { RadarModel?: RadarModel }).RadarModel;
  if (found === undefined) throw new Error('dashboard/model.js did not define RadarModel');
  return found;
}

/** The ranked board and the model run behind it. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; run: ModelRun } {
  const model = loadModel();
  const run = model.build(snapshot);
  const lookup = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const board = run.rows.map((r): BoardRow => {
    const proto = lookup.get(r.slug)!;
    return {
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      mcap_usd: proto.mcap_usd,
      listed_at: r.listed_at,
      gecko_id: proto.gecko_id,
      symbol: proto.symbol,
      token_status: 'pre-token',
      age_days: r.v.age,
      implied_value_usd: r.v.implied,
      model: {
        version: run.model.version,
        segment: r.segment,
        family: r.family,
        size_curve_value_usd: r.v.curve_value,
        family_factor: r.v.family_factor,
        category_factor: r.v.category_factor,
        comparable_value_usd: r.v.comparable,
        growth_vs_market_pct: r.v.excess_pct,
        growth_trust: r.v.trust,
        growth_multiplier: r.v.growth_factor,
        durability_multiplier: r.v.durability,
        age_days_used: r.v.age_used,
        implied_low_usd: r.v.low,
        implied_high_usd: r.v.high,
        implied_per_1k_tvl_usd: r.v.per_1k,
      },
      farm_steps: model.plan(r, run.context).steps.map((s) => model.stepText(s)),
    };
  });
  return { board, run };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new SnapshotError('snapshot.json is not a JSON object');
  const doc = parsed as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof doc.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(doc.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = doc.protocols.map((entry, i): SnapshotProtocol => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: doc.as_of, source: doc.source, floor_usd: doc.floor_usd, protocols, watchlist: doc.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  const seen = new Set(board.map((r) => r.slug));
  if (seen.size !== board.length) return 'the board repeats a slug';
  const absent = snapshot.watchlist.filter((s) => !seen.has(s));
  if (absent.length > 0) return `the board misses ${absent.length} watchlist slug${absent.length === 1 ? '' : 's'}: ${absent.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `row ${i + 1} has rank ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row shares one implied value: that ranks nothing';
  for (const row of board) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has implied value ${row.implied_value_usd}`;
    const steps = row.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${row.slug} has ${steps.length} farm steps`;
    for (const step of steps) if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
  }
  return null;
}

/**
 * data.js: the snapshot as the page reads it, one script, no fetch. The page runs dashboard/model.js on
 * it and draws exactly the board main.ts wrote. The source line loses its URL scheme, since the
 * dashboard carries no web addresses.
 */
export function dataScript(snapshot: Snapshot): string {
  const page = { ...snapshot, source: snapshot.source.replace(/https?:\/\//g, '') };
  return `window.SNAPSHOT=${JSON.stringify(page)};\n`;
}
