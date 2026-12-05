/* Mintwatch model, one file: main.ts runs it to write board.json, the page runs it again and checks
   the boards match. No protocol name appears: every number comes from a protocol's own TVL, 7-day
   change, listing day, category and chains, and from the snapshot's tokens that trade. */
(function (root) {
'use strict';
const VERSION = 'mintwatch-7';
const YEAR = 365.25 * 864e5;
const FAMS = ['credit', 'trading', 'yield', 'money', 'infra', 'other'];
const FAM_LABEL = { credit: 'Credit', trading: 'Trading', yield: 'Yield & vaults', money: 'RWA & stables', infra: 'Staking & infra', other: 'Other' };

/* The house's visible watchlist rule (input/README.md). */
const OUT_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAP_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

function family(cat) {
  const c = cat || '';
  if (/Lend|CDP|Credit|Uncollat|Collateral/.test(c)) return 'credit';
  if (/Dex|Derivat|Option|Prediction|Synthetic|Perp|Interest|OTC|Launchpad|NFT/.test(c)) return 'trading';
  if (/Yield|Curator|Allocator|Basis|Farm|Liquidity Manager|Leveraged|Indexes|Vault/.test(c)) return 'yield';
  if (/RWA|Stable|Reserve|Payments|Card|CeDeFi/.test(c)) return 'money';
  if (/Stak|Restak|Chain|Bridge|BTC|Insurance|Privacy|AI|Governance|Locker/.test(c)) return 'infra';
  return 'other';
}

function ruleReason(p) {
  if (OUT_CATS.includes(p.category)) return 'category ' + p.category;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAP_WORD.test(p.name)) return 'wrapped or staked name';
  if (EXCHANGE.test(p.name)) return 'exchange product';
  return null;
}

/* ---------- small numerics ---------- */
const sum = (v) => v.reduce((a, b) => a + b, 0);
const mean = (v) => sum(v) / v.length;
function quantile(v, q) {
  const t = [...v].sort((a, b) => a - b), at = (t.length - 1) * q, lo = Math.floor(at);
  return t[lo] + (t[Math.min(lo + 1, t.length - 1)] - t[lo]) * (at - lo);
}
const median = (v) => quantile(v, 0.5);
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const dot = (x, w) => { let s = 0; for (let j = 0; j < x.length; j++) s += x[j] * w[j]; return s; };
function rng(seed) { // mulberry32, so placebo columns are the same in Node and in the browser
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = i + 1; k < n; k++) { const f = M[k][i] / M[i][i]; for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
  return x;
}
/* Ridge least squares (weights q) and ridge logistic regression by Newton steps. */
function normal(X, pen, each) {
  const d = X[0].length, A = Array.from({ length: d }, () => new Array(d).fill(0)), b = new Array(d).fill(0);
  X.forEach((x, i) => each(x, i, A, b, d));
  for (let j = 0; j < d; j++) { for (let k = 0; k < j; k++) A[j][k] = A[k][j]; A[j][j] += pen[j] + 1e-9; }
  return [A, b];
}
function lsq(X, y, pen) {
  const [A, b] = normal(X, pen, (x, i, A, b, d) => { for (let j = 0; j < d; j++) { b[j] += x[j] * y[i]; for (let k = j; k < d; k++) A[j][k] += x[j] * x[k]; } });
  return solve(A, b);
}
function logit(X, y, pen) {
  let w = new Array(X[0].length).fill(0);
  for (let it = 0; it < 12; it++) {
    const [A, g] = normal(X, pen, (x, i, A, g, d) => {
      const m = sigmoid(dot(x, w)), r = m * (1 - m), e = y[i] - m;
      for (let j = 0; j < d; j++) { g[j] += e * x[j]; for (let k = j; k < d; k++) A[j][k] += r * x[j] * x[k]; }
    });
    for (let j = 0; j < w.length; j++) g[j] -= pen[j] * w[j];
    const step = solve(A, g);
    w = w.map((v, j) => v + step[j]);
    if (Math.max(...step.map(Math.abs)) < 1e-7) break;
  }
  return w;
}

/* ---------- features, read from a protocol's own record ---------- */
function makeFeatures(snap) {
  const asOf = Date.parse(snap.as_of + 'T00:00:00Z');
  const g = snap.protocols.map((p) => p.change_7d).filter((v) => v != null);
  const market7d = median(g);
  const ageOf = (p) => (p.listed_at ? Math.max(0, (asOf - Date.parse(p.listed_at + 'T00:00:00Z')) / YEAR) : null);
  const rel = (p) => Math.max(-30, Math.min(30, (p.change_7d == null ? market7d : p.change_7d) - market7d));
  return {
    asOf, market7d, ageOf, rel,
    terms: {
      size: { label: 'size · ln TVL', f: (p) => [Math.log(p.tvl_usd / 1e8)] },
      age: { label: 'no-token age · ln(1+yrs)', f: (p, ctx) => [Math.log1p(ageOf(p) ?? ctx.medAge)] },
      growth: { label: '7d growth · vs market', f: (p) => [rel(p) / 10] },
      family: { label: 'family · 6, ridge', f: (p) => FAMS.map((x) => +(family(p.category) === x)), ridge: 3 },
      chains: { label: 'chain count · ln', f: (p) => [Math.log(p.chains.length || 1)] },
    },
  };
}
function design(rows, terms, F, ctx, extra) {
  const X = rows.map((p, i) => { const x = [1]; for (const t of terms) x.push(...F.terms[t].f(p, ctx)); if (extra) x.push(extra[i]); return x; });
  const pen = [0];
  for (const t of terms) F.terms[t].f(rows[0], ctx).forEach(() => pen.push(F.terms[t].ridge || ctx.lam));
  if (extra) pen.push(ctx.lam);
  return [X, pen];
}

/* Forward selection gated by placebo columns: a term is kept only if it lowers the held-out loss
   on BOTH tests by more than every one of K random columns would. */
function select(cands, score, K, seed, n) {
  const steps = [];
  let S = [], cur = score(S, null);
  steps.push({ term: 'base', loss: cur, gain: [0, 0], bar: [0, 0], kept: true });
  for (;;) {
    const r = rng(seed + S.length * 7919), bar = [0, 0];
    for (let k = 0; k < K; k++) {
      const col = Array.from({ length: n }, () => r() * 2 - 1);
      const s = score(S, col);
      bar[0] = Math.max(bar[0], cur[0] - s[0]); bar[1] = Math.max(bar[1], cur[1] - s[1]);
    }
    let best = null;
    for (const t of cands.filter((t) => !S.includes(t))) {
      const s = score([...S, t], null), gain = [cur[0] - s[0], cur[1] - s[1]];
      const ok = gain[0] > bar[0] && gain[1] > bar[1];
      const row = { term: t, loss: s, gain, bar: [...bar], kept: false, ok };
      steps.push(row);
      if (ok && (!best || gain[0] + gain[1] > best.score)) best = { row, score: gain[0] + gain[1] };
    }
    if (!best) break;
    best.row.kept = true; S.push(best.row.term); cur = best.row.loss;
  }
  // one line per candidate: where it was kept, or its last test
  const seen = new Map();
  for (const s of steps) if (s.term !== 'base' && (s.kept || !seen.get(s.term)?.kept)) seen.set(s.term, s);
  return { terms: S, base: steps[0].loss, table: cands.map((t) => seen.get(t)), final: cur };
}

/* ---------- value if a token launches: fitted on the tokens that trade ---------- */
function valueModel(comps, F, ctx) {
  const y = comps.map((p) => Math.log(p.mcap_usd / p.tvl_usd)); // the cap-to-TVL multiple, in logs
  const order = comps.map((_, i) => i).sort((a, b) => (comps[a].listed_at || '0') < (comps[b].listed_at || '0') ? -1 : 1);
  const from = Math.floor(comps.length * 0.4);
  const resid = (terms, extra) => {
    const [X, pen] = design(comps, terms, F, ctx, extra);
    const loo = X.map((x, i) => { const w = lsq(X.filter((_, j) => j !== i), y.filter((_, j) => j !== i), pen); return y[i] - dot(x, w); });
    const wf = [];
    for (let c = from; c < comps.length; c++) { const tr = order.slice(0, c), w = lsq(tr.map((i) => X[i]), tr.map((i) => y[i]), pen); wf.push(y[order[c]] - dot(X[order[c]], w)); }
    return { loo, wf, X, pen };
  };
  const score = (terms, extra) => { const r = resid(terms, extra); return [mean(r.loo.map(Math.abs)), mean(r.wf.map(Math.abs))]; };
  const sel = select(['size', 'family', 'growth', 'age', 'chains'], score, 12, 1101, comps.length);
  const fin = resid(sel.terms, null), flat = resid([], null);
  const w = lsq(fin.X, y, fin.pen);
  const q = [0.1, 0.25, 0.5, 0.75, 0.9].map((k) => quantile(fin.loo, k));
  const inside = (v, lo, hi) => v.filter((r) => r >= lo && r <= hi).length / v.length;
  const miss = (v) => Math.exp(median(v.map(Math.abs)));
  return {
    terms: sel.terms, table: sel.table, base: sel.base, final: sel.final, w, q, n: comps.length,
    elasticity: 1 + (sel.terms.includes('size') ? w[1 + sel.terms.slice(0, sel.terms.indexOf('size')).reduce((a, t) => a + F.terms[t].f(comps[0], ctx).length, 0)] : 0),
    miss: { loo: miss(fin.loo), wf: miss(fin.wf), flatLoo: miss(flat.loo), flatWf: miss(flat.wf) },
    cover: { mid: inside(fin.wf, q[1], q[3]), wide: inside(fin.wf, q[0], q[4]) },
    loo: fin.loo,
  };
}

/* ---------- token odds: how peers' token records rise with time listed ---------- */
function oddsModel(peers, F, ctx) {
  const y = peers.map((p) => +!!(p.gecko_id || p.symbol));
  const order = peers.map((_, i) => i).sort((a, b) => (peers[a].listed_at < peers[b].listed_at ? -1 : 1));
  const brier = (terms, extra) => {
    const [X, pen] = design(peers, terms, F, ctx, extra);
    let a = 0, b = 0, nb = 0;
    for (let k = 0; k < 10; k++) {
      const tr = [], ty = [];
      X.forEach((x, i) => { if (i % 10 !== k) { tr.push(x); ty.push(y[i]); } });
      const w = logit(tr, ty, pen);
      X.forEach((x, i) => { if (i % 10 === k) a += (sigmoid(dot(x, w)) - y[i]) ** 2; });
    }
    for (let c = 5; c < 10; c++) {
      const cut = Math.floor(peers.length * c / 10), end = Math.floor(peers.length * (c + 1) / 10), tr = order.slice(0, cut);
      const w = logit(tr.map((i) => X[i]), tr.map((i) => y[i]), pen);
      for (const i of order.slice(cut, end)) { b += (sigmoid(dot(X[i], w)) - y[i]) ** 2; nb++; }
    }
    return [a / peers.length, b / nb];
  };
  const sel = select(['age', 'size', 'growth', 'family', 'chains'], brier, 12, 2203, peers.length);
  const [X, pen] = design(peers, sel.terms, F, ctx, null);
  const w = logit(X, y, pen);
  let at = 1, wAge = 0, ai = -1;
  for (const t of sel.terms) { if (t === 'age') { wAge = w[at]; ai = at; } at += F.terms[t].f(peers[0], ctx).length; }
  // the fitted curve over time listed, averaged over the peers, beside their record by age
  const curve = [];
  for (let t = 0; t <= 6.001; t += 0.25) curve.push([t, mean(X.map((x) => { const z = [...x]; if (ai > 0) z[ai] = Math.log1p(t); return sigmoid(dot(z, w)); }))]);
  const edges = [0, 0.5, 1, 1.5, 2, 3, 4, 5, 7];
  const bins = edges.slice(0, -1).map((lo, k) => {
    const ix = peers.map((p, i) => [F.ageOf(p), i]).filter(([a]) => a >= lo && a < edges[k + 1]).map(([, i]) => i);
    return [(lo + edges[k + 1]) / 2, ix.length ? mean(ix.map((i) => y[i])) : null, ix.length];
  });
  return { terms: sel.terms, table: sel.table, base: sel.base, final: sel.final, w, wAge, ai, n: peers.length, rate: mean(y), curve, bins };
}

/* P(a token is recorded within h years | none after a years listed) from the fitted curve. */
function launchOdds(row, h, wAge) {
  if (!wAge) return 1 - sigmoid(row.eta0);
  const F = (t) => sigmoid(row.eta0 + wAge * Math.log1p(t));
  const now = F(row.age);
  return Math.max(0, (F(row.age + h) - now) / (1 - now));
}

/* ---------- the whole radar ---------- */
function run(snap) {
  const F = makeFeatures(snap), watch = new Set(snap.watchlist);
  const all = snap.protocols.map((p) => {
    const token = !!(p.gecko_id || p.symbol), why = token ? null : ruleReason(p);
    const lane = token ? (p.mcap_usd > 0 ? 'trades' : 'recorded') : watch.has(p.slug) ? 'watch' : why ? 'rule' : p.tvl_usd >= snap.floor_usd ? 'offlist' : 'early';
    return { p, lane, why, fam: family(p.category) };
  });
  const ages = all.map((a) => F.ageOf(a.p)).filter((v) => v != null);
  const ctx = { medAge: median(ages), lam: 1 };
  const comps = all.filter((a) => a.lane === 'trades').map((a) => a.p);
  const peers = all.filter((a) => a.lane !== 'rule' && a.p.listed_at && !OUT_CATS.includes(a.p.category)).map((a) => a.p);
  const value = valueModel(comps, F, ctx), odds = oddsModel(peers, F, ctx);
  const ranked = all.filter((a) => a.lane === 'watch' || a.lane === 'early' || a.lane === 'offlist');
  const preAges = ranked.map((a) => F.ageOf(a.p)).filter((v) => v != null);
  const preMed = median(preAges);
  // One function prices every row: its own features times the fitted weights, nothing else. The
  // what-ifs on a protocol's page and the bootstrap refits below call the same function.
  const price = (p, age, wv = value.w, wo = odds.w, wa = odds.wAge) => {
    const c = { ...ctx, medAge: age }, q = { ...p, listed_at: null };
    const ox = design([q], odds.terms, F, c, null)[0][0];
    const launch = p.tvl_usd * Math.exp(dot(design([q], value.terms, F, c, null)[0][0], wv));
    const eta0 = dot(ox, wo) - wa * Math.log1p(age), odds2 = launchOdds({ eta0, age }, 2, wa);
    return { launch, eta0, odds2, value: Math.max(1, Math.round(launch * odds2)), ox };
  };
  const rows = ranked.map(({ p, lane, fam }) => {
    const age = F.ageOf(p), row = { p, asOf: snap.as_of, slug: p.slug, name: p.name, lane, fam, category: p.category, chains: p.chains, tvl: p.tvl_usd, chg: p.change_7d, rel: F.rel(p), listed: p.listed_at, age: age ?? preMed, ageKnown: age != null };
    const { launch, eta0, odds2, value: v, ox } = price(p, row.age);
    let at = 1;
    row.oparts = [['base', odds.w[0]]].concat(odds.terms.map((t) => { const k = F.terms[t].f(p, ctx).length; let c = 0; for (let j = at; j < at + k; j++) c += ox[j] * odds.w[j]; at += k; return [t, c]; }));
    Object.assign(row, { launch, eta0, odds2, value: v });
    row.band = [0, 1, 3, 4].map((k) => Math.round(v * Math.exp(value.q[k])));
    row.lband = [1, 3].map((k) => launch * Math.exp(value.q[k]));
    return row;
  });
  rows.sort((a, b) => b.value - a.value || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  // Bootstrap: refit both models on resampled tokens and peers 40 times and re-rank the board each
  // time; a row's rank range is the P10 to P90 of its ranks across the refits.
  const rnd = rng(9001), pick = (a) => a.map(() => a[Math.floor(rnd() * a.length)]), ranks = rows.map(() => []);
  for (let b = 0; b < 40; b++) {
    const cs = pick(comps), ps = pick(peers);
    const [vX, vP] = design(cs, value.terms, F, ctx, null), [oX, oP] = design(ps, odds.terms, F, ctx, null);
    const wv = lsq(vX, cs.map((p) => Math.log(p.mcap_usd / p.tvl_usd)), vP), wo = logit(oX, ps.map((p) => +!!(p.gecko_id || p.symbol)), oP);
    const v = rows.map((r) => price(r.p, r.age, wv, wo, wo[odds.ai] || 0).value);
    v.map((x, i) => i).sort((i, j) => v[j] - v[i]).forEach((i, k) => ranks[i].push(k + 1));
  }
  rows.forEach((r, i) => { r.rr = [0.1, 0.9].map((q) => Math.round(quantile(ranks[i], q))); });
  const lanes = {};
  for (const a of all) lanes[a.lane] = (lanes[a.lane] || 0) + 1;
  // each priced token beside the value the model gives it when it is left out of the fit
  const priced = comps.map((p, i) => ({ slug: p.slug, name: p.name, symbol: p.symbol, fam: family(p.category), category: p.category, tvl: p.tvl_usd, mcap: p.mcap_usd, model: p.mcap_usd * Math.exp(-value.loo[i]) }));
  return { version: VERSION, as_of: snap.as_of, market7d: F.market7d, rows, price, lanes, all: all.map((a) => ({ slug: a.p.slug, name: a.p.name, lane: a.lane, why: a.why, tvl: a.p.tvl_usd, category: a.p.category, symbol: a.p.symbol })), priced, value, odds, watchN: snap.watchlist.length, total: snap.protocols.length, labels: Object.fromEntries(Object.entries(F.terms).map(([k, t]) => [k, t.label])) };
}

/* ---------- farm economics and the plan ---------- */
const GAS = { Ethereum: 1.2, Bitcoin: 1.5, Tron: 0.8, Cardano: 0.2, Solana: 0.01, Sui: 0.02, Aptos: 0.02, Near: 0.01, Stellar: 0.01, Ripple: 0.01, TON: 0.03 };
const WITHDRAW = { Ethereum: 3, Bitcoin: 5 };
/* Assumptions the reader sees and moves on the page: the share of the launch market cap that reaches
   farmers (an airdrop is most of a new token's float, so a large share of the cap, not of the supply);
   and a yearly loss rate (hack, depeg, bad debt), 0 by default because the deposit's yield above
   T-bills is what pays for its risk: set one to stress a plan, the same for every protocol. */
const DEFAULTS = { deposit: 10000, months: 6, share: 0.15, wage: 20, loss: 0 };
const gasOf = (c) => GAS[c] ?? 0.05;
const fmt$ = (v) => (v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : v >= 1e4 ? '$' + Math.round(v / 1e3) + 'k' : v >= 100 ? '$' + Math.round(v).toLocaleString('en-US') : '$' + v.toFixed(2));
const pct = (x) => (x * 100 >= 1 ? (x * 100).toFixed(1) : (x * 100).toPrecision(2)) + '%';

/* Chains most large exchanges withdraw USDC to; any other is reached by a bridge from Arbitrum. */
const DIRECT = /^(Ethereum|Bitcoin|Solana|Arbitrum|Base|Optimism|Binance|Polygon|Avalanche|Tron|Sui|Aptos|TON|Near|Stellar|Ripple|Cardano|Hyperliquid L1|Sonic|Mantle|Plasma)$/;
function route(row) {
  const main = row.chains[0] || 'Ethereum';
  const cheap = [...row.chains].sort((a, b) => gasOf(a) - gasOf(b))[0] || main;
  const bridge = !DIRECT.test(main);
  return { main, cheap, bridge, gas: gasOf(main), wd: bridge ? 6 : WITHDRAW[main] ?? 1 };
}

function econ(row, s, wAge) {
  s = { ...DEFAULTS, ...s };
  const size = Math.min(s.deposit, row.tvl * 0.01), h = s.months / 12, r = route(row);
  const pH = launchOdds(row, h, wAge);
  const per = pH * row.launch * s.share / row.tvl; // expected drop per dollar deposited
  const drop = per * size;
  const tx = 7 + s.months;
  const fees = r.wd + tx * r.gas;
  const minutes = 10 + 15 + (r.bridge ? 30 : 15) + 10 + 15 + s.months * 5 + s.months * 13 + 20 + 15; // the plan's steps
  const risk = size * s.loss * h;
  const net = drop - fees - risk - (minutes / 60) * s.wage;
  const edge = per - s.loss * h;
  const breakEven = edge > 0 ? (fees + (minutes / 60) * s.wage) / edge : Infinity;
  const verdict = net > 0 ? 'FARM' : drop > fees + risk ? 'THIN' : 'SKIP';
  return { size, pH, drop, per1k: per * 1000, fees, tx, hours: minutes / 60, risk, net, perHour: net / (minutes / 60), breakEven, verdict, route: r };
}

function action(row, size, c) {
  const n = row.name, s = fmt$(size), cat = row.category || '';
  if (/Curator/.test(cat)) return `Deposit ${s} USDC into the largest stablecoin vault ${n} curates on ${c} (listed on the lending market it curates); keep the receipt in this wallet.`;
  if (/Basis/.test(cat)) return `Mint ${n}'s delta-neutral dollar with ${s} USDC on ${c} and stake it in its yield vault; keep the receipt in this wallet.`;
  if (row.fam === 'yield') return `Deposit ${s} of stablecoins (or the asset its main vault takes) into ${n}'s largest vault on ${c}; keep the receipt in this wallet.`;
  if (/CDP$|Stable|Algo|Reserve/.test(cat)) return `Mint or buy ${n}'s stablecoin with ${s} on ${c} and put it in its savings or staking module; keep the receipt in this wallet.`;
  if (row.fam === 'credit') return `Supply ${s} USDC to ${n} on ${c}, then borrow a little (under 25% of the supply) so the wallet shows both sides; many points programs weigh borrows.`;
  if (/RWA/.test(cat)) return `Subscribe ${s} to ${n}'s main tokenized product on ${c} once onboarding clears (some products need KYC or a minimum ticket) and hold it in this wallet.`;
  if (/Dex/.test(cat)) return `Provide ${s} as liquidity in ${n}'s deepest stablecoin pair on ${c} (a stable pair keeps impermanent loss small); stake the LP if it has a gauge.`;
  if (row.fam === 'trading') return `Deposit ${s} USDC on ${n} on ${c} as margin or into its liquidity vault; trade only small and hedged: volume earns points, losses are the cost.`;
  return `Stake or deposit ${s} of the asset ${n} takes on ${c} through its own app and keep any receipt token in this wallet.`;
}

/* The steps, each with what it costs and how long it takes, at the settings s. */
function plan(row, s, wAge) {
  s = { ...DEFAULTS, ...s };
  const share = pct(Math.min(s.deposit, row.tvl * 0.01) / row.tvl);
  const e = econ(row, s, wAge), r = e.route, g = (k) => fmt$(k * r.gas), m = s.months;
  const fall = Math.max(15, Math.round(2 * Math.abs(row.chg ?? 0)));
  const caveat = row.lane === 'offlist' ? ' DefiLlama files it under a parent protocol, so a drop may come as the parent\'s token: read whose points these are.' : /RWA/.test(row.category || '') ? ' Its products may need KYC; if so this step takes 1 to 3 days.' : '';
  const end = new Date(Date.parse(row.asOf) + m * 30.4375 * 864e5).toISOString().slice(0, 10), d1 = r.bridge || caveat.includes('KYC') ? 'day 1' : 'day 0';
  const alt = r.cheap !== r.main ? ` ${r.cheap} costs less per transaction if the product you want is there.` : '';
  const st = [
    ['SETUP', 'day 0', `Make a fresh wallet for this farm only (a hardware wallet is best) and write down its address; every later step uses it, so its drop history stays clean.`, 0, 10],
    ['CHECK', 'day 0', `Open ${row.name} from its DefiLlama page (${row.category || 'no category'}, ${row.chains.slice(0, 3).join(', ')}${row.chains.length > 3 ? ' +' + (row.chains.length - 3) : ''}), match the contract addresses against its docs and read its points page; never sign an approval from a link sent in a DM.${caveat}`, 0, 15],
    r.bridge
      ? ['FUND', 'day 0', `Withdraw ${fmt$(e.size)} of USDC (the plan size: ${share} of its ${fmt$(row.tvl)} TVL) from an exchange to Arbitrum, then bridge it to ${r.main} with the bridge ${row.name}'s docs name: about ${fmt$(r.wd)} in fees, and up to 30 minutes for the bridge to land.${alt}`, r.wd, 30]
      : ['FUND', 'day 0', `Withdraw ${fmt$(e.size)} of ${r.main === 'Bitcoin' ? 'BTC' : 'USDC'} (the plan size: ${share} of its ${fmt$(row.tvl)} TVL) from an exchange straight to ${r.main}, about ${fmt$(r.wd)} in withdrawal fees.${alt}`, r.wd, 15],
    ['TEST', d1, `Put in $50 first and take it out again, to see that the exit works and what it costs: 2 transactions at about ${fmt$(r.gas)} each on ${r.main}.`, 2 * r.gas, 10],
    ['CORE', d1, action(row, e.size, r.main), 2 * r.gas, 15],
    ['CADENCE', `monthly ×${m}`, `Touch the position once a month for ${m} months (claim, restake or top up a little), so the wallet shows steady use rather than one deposit: ${m} transactions, about ${g(m)} in all.`, m * r.gas, m * 5],
    ['WATCH', `weekly to ${end}`, `Exit rule: withdraw if TVL prints below ${fmt$(row.tvl * (1 - fall / 100))} (${fall}% under today; its last week was ${row.chg == null ? 'unreported' : (row.chg > 0 ? '+' : '') + row.chg.toFixed(1) + '%'}), if withdrawals pause, or if the team names a snapshot date while you are in.`, 0, m * 13],
    ['DECIDE', 'before day 0', `At these settings the plan expects ${fmt$(e.drop)} of drop: ${(e.pH * 100).toFixed(0)}% odds of a token in ${m} months x ${fmt$(row.launch)} launch cap x ${(s.share * 100).toFixed(0)}% of it to farmers x your ${share} of TVL, against ${fmt$(e.fees)} of fees, ${fmt$(e.risk)} of expected loss and ${e.hours.toFixed(1)} h of work: ${e.verdict}${e.breakEven < 1e9 ? ', break-even deposit ' + fmt$(e.breakEven) : ''}.`, 0, 0],
    ['CLAIM', `at a launch, or ${end}`, `If a token launches, claim it from this wallet inside the claim window, sell enough at listing to cover fees and tax, weigh the rest against the model's ${fmt$(row.lband[0])} to ${fmt$(row.lband[1])} range (P25 to P75) for the token's cap, then withdraw the deposit; with no token by ${end}, withdraw then: 3 transactions, about ${g(3)}.`, 3 * r.gas, 20],
    ['RECORD', 'each move', `Keep a ledger from the first transaction: date, hash, asset, amount and dollar value of every deposit, touch, claim and withdrawal; a drop is income in many places at its value on the day it lands.`, 0, 15],
  ];
  return { e, steps: st.map(([k, when, t, c, min]) => ({ k, when, t, c, min })) };
}

/* board.json's strings: the step and when, then its cost and time. */
function farmSteps(row, wAge) {
  return plan(row, DEFAULTS, wAge).steps.map((x) => `${x.k} (${x.when}): ${x.t} [cost ${x.c ? fmt$(x.c) : '$0'}; time ${x.min ? x.min + ' min' : 'none'}]`);
}

/* A digest of the board (slug, rank, value), so the page can show it equals board.json. */
function digest(rows) {
  let h = 0x811c9dc5;
  for (const r of rows) for (const ch of `${r.slug}|${r.rank}|${r.value};`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const api = { VERSION, FAMS, FAM_LABEL, DEFAULTS, GAS, run, econ, plan, farmSteps, digest, fmt$, median };
if (typeof module === 'object' && module.exports) module.exports = api; else root.Mintwatch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
