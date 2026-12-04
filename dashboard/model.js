// Token Radar model, radar-3. One file, two readers: the page loads it with a script tag, and main.ts
// runs the very same file (node:vm) to write board.json, so the board, the screenshots and this code
// cannot drift apart. Input: the DefiLlama snapshot (window.SNAPSHOT). Output: the ranked board.
//
// Implied value is what a pre-token protocol would be worth if it priced like the tokens that already
// trade, using only snapshot numbers. It is built in log space from four parts:
//
//   1 size curve   log10(mcap) = a + b * log10(TVL), fitted by Theil-Sen (median of pairwise slopes)
//                  on every live token with a market cap. b < 1: small protocols earn more per dollar of
//                  TVL than large ones, so one flat ratio overprices whales and underprices minnows.
//   2 comparables  each live token's distance from the curve (its residual) is pooled in two levels:
//                  family (a business model, from the category's words) then category. Each level is
//                  a shrunk mean, n / (n + k) of the way from its parent, so one odd comparable cannot
//                  set a price. Residuals are winsorised at the 10th/90th percentile first.
//   3 growth       7-day TVL change minus the market's median change (a -8% week in a -8% market is
//                  flat), as a log return capped at 2x either way, trusted in proportion to size:
//                  weight = TVL / (TVL + floor / 2). A +40% week on $5M can be one wallet.
//   4 durability   0.7 + 0.3 * (1 - e^(-age / 365)): TVL that has stayed for years without a token to
//                  hold it is stickier than TVL that arrived last month for points.
//
//   implied = comparable value x growth factor x durability factor, rounded to whole dollars.
//   Parts 1-2 are fitted to market caps; 3-4 are bounded priors (together x0.5 to x1.4 at most), because
//   among live tokens neither 7-day growth nor listing age predicts price, so they nudge, never drive.
//   range   = implied x 10^(q25, q75 of the live tokens' leftover residuals): where the middle half of
//             listed peers sit around the same estimate.
//
// The model is checked against the market: every live token is valued leave-one-out (its own price
// removed from the fit) and compared with its real market cap, beside the radar-2 baseline. No protocol
// name appears anywhere in this file; categories and chains are matched by their words.
(function (root) {
  'use strict';

  var MODEL = {
    version: 'radar-3',
    family_shrink: 4,
    category_shrink: 12,
    winsor: [0.1, 0.9],
    growth_weight: 0.5,
    growth_cap: 2,
    durability_floor: 0.7,
    durability_days: 365,
    band: [0.25, 0.75],
    cash_rate: 0.04
  };

  // Business families: a category joins the first family whose words it contains.
  var FAMILIES = [
    ['Bridges', /bridge/i],
    ['Staking', /stak|btc/i],
    ['Vaults & curation', /curator|allocator|yield|liquidity manager|basis|farm|index|vault/i],
    ['Lending & credit', /lend|cdp|collateral|credit/i],
    ['Trading venues', /dex|derivative|perp|option|prediction|synthetic|otc|launchpad/i],
    ['RWA & stablecoins', /rwa|stable|reserve|dual-token|cedefi/i],
    ['Chains & infra', /chain|payment|privacy|card|\bai\b|agent|locker|dor|governance|nft|insurance/i]
  ];
  // Receipt tokens and bridges are left off the radar unless the snapshot's own watchlist names them.
  var RECEIPT = /bridge|liquid staking|liquid restaking|restaked btc|anchor btc|decentralized btc/i;
  // DefiLlama marks a pool of another protocol with a release number at the end of its name.
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

  function familyOf(category) {
    var c = category || '';
    for (var i = 0; i < FAMILIES.length; i++) if (FAMILIES[i][1].test(c)) return FAMILIES[i][0];
    return 'Other';
  }

  // -- statistics

  function sorted(a) { return a.slice().sort(function (x, y) { return x - y; }); }
  function quantile(values, q) {
    var s = sorted(values);
    if (s.length === 0) return 0;
    var at = (s.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
    return s[lo] + (s[hi] - s[lo]) * (at - lo);
  }
  function median(values) { return quantile(values, 0.5); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function log10(n) { return Math.log(n) / Math.LN10; }
  function round(n, d) { var f = Math.pow(10, d); return Math.round(n * f) / f; }

  // Theil-Sen line: the median slope over every pair of points, then the median intercept.
  function theilSen(xs, ys) {
    var slopes = [];
    for (var i = 0; i < xs.length; i++) {
      for (var j = i + 1; j < xs.length; j++) {
        var dx = xs[j] - xs[i];
        if (Math.abs(dx) > 0.05) slopes.push((ys[j] - ys[i]) / dx);
      }
    }
    var b = median(slopes);
    return { a: median(ys.map(function (y, k) { return y - b * xs[k]; })), b: b };
  }

  // Spearman rank correlation.
  function ranks(v) {
    var idx = v.map(function (x, i) { return i; }).sort(function (i, j) { return v[i] - v[j]; });
    var r = new Array(v.length);
    idx.forEach(function (i, k) { r[i] = k; });
    return r;
  }
  function spearman(x, y) {
    var rx = ranks(x), ry = ranks(y), n = x.length, d = 0;
    for (var i = 0; i < n; i++) d += (rx[i] - ry[i]) * (rx[i] - ry[i]);
    return 1 - (6 * d) / (n * (n * n - 1));
  }

  // -- the snapshot

  function isPreToken(p) { return p.mcap_usd === null && p.gecko_id === null && p.symbol === null; }
  function isComparable(p) { return !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd > 0 && p.tvl_usd > 0; }
  function ageDays(asOf, listedAt) {
    if (!listedAt) return null;
    var a = Date.parse(asOf + 'T00:00:00Z'), b = Date.parse(listedAt + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / 86400000));
  }

  // The size curve and the pooled family and category effects, fitted on `comps`.
  function fit(comps) {
    var xs = comps.map(function (p) { return log10(p.tvl_usd); });
    var ys = comps.map(function (p) { return log10(p.mcap_usd); });
    var line = theilSen(xs, ys);
    var raw = ys.map(function (y, i) { return y - line.a - line.b * xs[i]; });
    var lo = quantile(raw, MODEL.winsor[0]), hi = quantile(raw, MODEL.winsor[1]);
    var w = raw.map(function (r) { return clamp(r, lo, hi); });
    var fam = {}, cat = {};
    comps.forEach(function (p, i) {
      var f = familyOf(p.category);
      (fam[f] = fam[f] || { n: 0, sum: 0 }).n += 1;
      fam[f].sum += w[i];
    });
    Object.keys(fam).forEach(function (f) { fam[f].effect = fam[f].sum / (fam[f].n + MODEL.family_shrink); });
    comps.forEach(function (p, i) {
      var c = p.category || 'Other';
      (cat[c] = cat[c] || { n: 0, sum: 0 }).n += 1;
      cat[c].sum += w[i] - fam[familyOf(p.category)].effect;
    });
    Object.keys(cat).forEach(function (c) { cat[c].effect = cat[c].sum / (cat[c].n + MODEL.category_shrink); });
    var left = raw.map(function (r, i) {
      var p = comps[i];
      return r - fam[familyOf(p.category)].effect - cat[p.category || 'Other'].effect;
    });
    return { a: line.a, b: line.b, fam: fam, cat: cat, band: [quantile(left, MODEL.band[0]), quantile(left, MODEL.band[1])] };
  }

  // The comparable value: the curve at this TVL, moved by the family and category effects.
  function comparableLog(p, f) {
    var fe = f.fam[familyOf(p.category)], ce = f.cat[p.category || 'Other'];
    var famEffect = fe ? fe.effect : 0, catEffect = ce ? ce.effect : 0;
    return { curve: f.a + f.b * log10(p.tvl_usd), fam: famEffect, cat: catEffect };
  }

  // One protocol's implied value with every factor that made it.
  function value(p, f, ctx) {
    var c = comparableLog(p, f);
    var comparable = Math.pow(10, c.curve + c.fam + c.cat);
    var chg = p.change_7d === null ? ctx.market_change : p.change_7d;
    var excess = Math.log(Math.max(0.01, 1 + chg / 100)) - Math.log(1 + ctx.market_change / 100);
    var excessCapped = clamp(excess, -Math.log(MODEL.growth_cap), Math.log(MODEL.growth_cap));
    var trust = p.tvl_usd / (p.tvl_usd + ctx.floor_usd / 2);
    var growth = Math.exp(MODEL.growth_weight * trust * excessCapped);
    var age = ageDays(ctx.as_of, p.listed_at);
    var ageUsed = age === null ? ctx.median_age : age;
    var durability = MODEL.durability_floor + (1 - MODEL.durability_floor) * (1 - Math.exp(-ageUsed / MODEL.durability_days));
    var implied = Math.max(1, Math.round(comparable * growth * durability));
    return {
      implied: implied,
      low: Math.max(1, Math.round(implied * Math.pow(10, f.band[0]))),
      high: Math.max(1, Math.round(implied * Math.pow(10, f.band[1]))),
      curve_value: Math.round(Math.pow(10, c.curve)),
      family_factor: round(Math.pow(10, c.fam), 4),
      category_factor: round(Math.pow(10, c.cat), 4),
      comparable: Math.round(comparable),
      excess_pct: round(excess * 100, 2),
      trust: round(trust, 4),
      growth_factor: round(growth, 4),
      age: age,
      age_used: ageUsed,
      durability: round(durability, 4),
      per_1k: round((implied / p.tvl_usd) * 1000, 2)
    };
  }

  // radar-2, the baseline the check compares against: a flat category median ratio, shrunk to global.
  function radar2(comps, p) {
    var ratio = function (q) { return q.mcap_usd / q.tvl_usd; };
    var g = median(comps.map(ratio));
    var same = comps.filter(function (q) { return (q.category || 'Other') === (p.category || 'Other'); }).map(ratio);
    var m = same.length >= 3 ? clamp((same.length * median(same) + 5 * g) / (same.length + 5), 0.05, 1) : g;
    return p.tvl_usd * m;
  }

  // Leave-one-out check: each live token valued by a fit that never saw its own price.
  function backtest(comps) {
    var actual = [], mine = [], base = [];
    comps.forEach(function (p, i) {
      var rest = comps.slice(0, i).concat(comps.slice(i + 1));
      var c = comparableLog(p, fit(rest));
      actual.push(p.mcap_usd);
      mine.push(Math.pow(10, c.curve + c.fam + c.cat));
      base.push(radar2(rest, p));
    });
    function score(pred) {
      var err = pred.map(function (v, i) { return Math.abs(log10(v / actual[i])); });
      return {
        median_error_x: round(Math.pow(10, median(err)), 2),
        within_3x: round(err.filter(function (e) { return e <= log10(3); }).length / err.length, 3),
        rank_corr: round(spearman(pred, actual), 3)
      };
    }
    return { n: comps.length, model: score(mine), baseline: score(base), predictions: mine.map(Math.round) };
  }

  // -- the board

  function build(snapshot) {
    var all = snapshot.protocols;
    var comps = all.filter(isComparable);
    var changes = all.map(function (p) { return p.change_7d; }).filter(function (v) { return v !== null; });
    var preAges = all.filter(isPreToken).map(function (p) { return ageDays(snapshot.as_of, p.listed_at); }).filter(function (v) { return v !== null; });
    var ctx = {
      as_of: snapshot.as_of,
      floor_usd: snapshot.floor_usd,
      market_change: round(median(changes), 4),
      median_age: Math.round(median(preAges))
    };
    var f = fit(comps);
    var watch = {};
    snapshot.watchlist.forEach(function (s) { watch[s] = true; });
    var chosen = all.filter(function (p) {
      if (watch[p.slug]) return true;
      return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name) && !RECEIPT.test(p.category || '');
    });
    var rows = chosen.map(function (p) {
      var v = value(p, f, ctx);
      return {
        slug: p.slug, name: p.name, category: p.category, family: familyOf(p.category), chains: p.chains,
        tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at,
        segment: watch[p.slug] ? 'watchlist' : p.tvl_usd >= snapshot.floor_usd ? 'off-list' : 'early',
        v: v
      };
    });
    rows.sort(function (x, y) { return y.v.implied - x.v.implied || (x.slug < y.slug ? -1 : x.slug > y.slug ? 1 : 0); });
    rows = rows.slice(0, 4000);
    rows.forEach(function (r, i) { r.rank = i + 1; });
    var families = {};
    Object.keys(f.fam).forEach(function (k) { families[k] = { n: f.fam[k].n, factor: round(Math.pow(10, f.fam[k].effect), 3) }; });
    var categories = Object.keys(f.cat).map(function (k) {
      return { category: k, family: familyOf(k), n: f.cat[k].n, factor: round(Math.pow(10, f.cat[k].effect), 3) };
    }).sort(function (x, y) { return y.n - x.n || (x.category < y.category ? -1 : 1); });
    return {
      model: MODEL,
      context: ctx,
      curve: { a: round(f.a, 4), b: round(f.b, 4), band: [round(f.band[0], 4), round(f.band[1], 4)] },
      families: families,
      categories: categories,
      comps: comps,
      rows: rows
    };
  }

  // The listed tokens closest to a row: same family, nearest TVL.
  function peers(radar, row, n) {
    var x = log10(row.tvl_usd);
    return radar.comps
      .filter(function (p) { return familyOf(p.category) === row.family; })
      .sort(function (p, q) { return Math.abs(log10(p.tvl_usd) - x) - Math.abs(log10(q.tvl_usd) - x); })
      .slice(0, n);
  }

  // -- farm plans

  // What a chain costs to use: wallet, fee per simple transaction (a late-2026 estimate), asset to farm.
  var CHAIN_KITS = [
    [/^ethereum$/i, 'EVM wallet (Rabby or MetaMask)', 1.5, 'USDC'],
    [/^bitcoin$/i, 'Bitcoin wallet the protocol supports', 2, 'BTC'],
    [/^solana$/i, 'Solana wallet (Phantom or Solflare)', 0.01, 'USDC'],
    [/^tron$/i, 'Tron wallet (TronLink)', 1.5, 'USDT'],
    [/^(sui|aptos)$/i, 'Move wallet for the chain', 0.02, 'USDC'],
    [/^(noble|osmosis|cosmos|celestia|zigchain|xion|kava)$/i, 'Cosmos wallet (Keplr)', 0.02, 'USDC'],
    [/^(ripple|stellar|algorand|ton|near|stacks|bittensor|cardano|canton|qubic|provenance|mixin)$/i, 'native wallet for the chain', 0.05, 'its main coin'],
    [/./, 'EVM wallet (Rabby or MetaMask)', 0.1, 'USDC']
  ];

  function kit(chain) {
    for (var i = 0; i < CHAIN_KITS.length; i++) if (CHAIN_KITS[i][0].test(chain)) return { wallet: CHAIN_KITS[i][1], gas: CHAIN_KITS[i][2], asset: CHAIN_KITS[i][3] };
  }
  function usd(n) {
    if (n >= 1e9) return '$' + round(n / 1e9, 2) + 'B';
    if (n >= 1e6) return '$' + round(n / 1e6, 1) + 'M';
    if (n >= 1e4) return '$' + Math.round(n / 1e3) + 'K';
    return n >= 10 ? '$' + Math.round(n).toLocaleString('en-US') : '$' + n.toFixed(2);
  }

  // The category's own moves: the position, a second action that makes an active user, the weekly
  // habit, the risk rule, and trading fees (once, per week). Amounts come from the plan's capital; no
  // step names a feature the category does not have.
  function moves(n, c, cap, a, chain) {
    if (/manage/.test(c) && !/liquidity/.test(c)) return [
      'Use ' + n + ' to open one lending position on ' + chain + ': supply ' + usd(cap) + ' of ' + a + ' and borrow at most 25% of it on a market it supports.',
      'Turn on its automation (such as automatic repay) with a trigger well above the liquidation line.',
      'Each week check the automation has run as set and the position ratio is where you left it.',
      'Keep ' + usd(cap * 0.2) + ' spare to repay by hand if the automation fails.', 0, 0];
    if (/cdp/.test(c)) return [
      'Open one ' + n + ' position on ' + chain + ': deposit ' + usd(cap) + ' of a collateral it accepts and mint its stablecoin at no more than 30% of the maximum.',
      'Put half the minted stablecoin into the savings or deposit option ' + n + ' offers for it, if any; otherwise hold it.',
      'Each week check the collateral ratio; repay part of the debt if the collateral has fallen 20%.',
      'Keep ' + usd(cap * 0.2) + ' spare to repay with: a liquidation adds a penalty to the loss.', 0, 0];
    if (/lend|credit/.test(c)) return [
      'Supply ' + usd(cap) + ' of ' + a + ' to ' + n + "'s largest " + a + ' market on ' + chain + ' (the one with the most deposits in its app).',
      'Borrow a stable asset worth at most 25% of the supply and repay it within the week: one borrow makes you a full user, not only a depositor.',
      'Each week check the supply rate and utilisation; above 95% utilisation withdrawals can queue, so leave early.',
      'Set a health-factor alert at 1.6 and repay at once if it fires; never loop deposits and borrows for points.', 0, 0];
    if (/curator|allocator|yield|liquidity manager|farm|basis|index|vault/.test(c)) return [
      'Deposit ' + usd(cap) + ' of ' + a + ' into the ' + n + ' vault with the most deposits on ' + chain + '. First read its strategy page: the markets it allocates to, its fee, and whether withdrawals are instant, queued or by epoch.',
      'If ' + n + ' runs a second vault (another asset or chain), move a quarter of the capital into it: two vaults show more than one deposit.',
      "Each week check the vault's share price has risen and its allocation list has added no market you do not know.",
      'Exit if the share price falls, withdrawals pause, or one market takes over half the vault.', 0, 0];
    if (/dex/.test(c)) return [
      'Swap ' + usd(Math.min(100, cap * 0.2)) + ' across two of ' + n + "'s most liquid pairs at 0.5% slippage, then add " + usd(cap * 0.8) + ' to its deepest pool of two assets you would hold anyway on ' + chain + ' (a stablecoin pair if it lists one).',
      'If the pool is concentrated, set a range about 1% either side of the price for a stable pair, wider for others: a stable pair keeps impermanent loss small.',
      'Each week make one or two $50 swaps and check the position is in range; re-centre it if not.',
      'Only provide liquidity with tokens you would hold anyway; exit if the pool loses half its depth.', 0.3, 0.3];
    if (/derivative|perp|option|synthetic/.test(c)) return [
      'Deposit ' + usd(cap) + ' of USDC as margin on ' + n + ' (' + chain + ') and set a stop-loss on every order before placing it.',
      'In the largest market, open and close a $150 position at 2x leverage or less, about four times in the first week.',
      'Each week trade about $1,200 of volume in $150 orders at 2x or less; withdraw profit above the starting margin.',
      'Never risk more than ' + usd(cap * 0.05) + ' on one position: volume farming loses money once leverage climbs.', 0.3, 0.6];
    if (/prediction/.test(c)) return [
      'Check the app is open to your country, then fund ' + usd(cap) + ' of USDC on ' + n + ' and take positions only in markets you would bet on anyway, at most ' + usd(cap * 0.1) + ' each.',
      'Hold at least three positions in different markets so the account shows trading, not one bet.',
      'Each week close or roll one position and open a new one.',
      'Treat every position as able to go to zero; never add to a losing market to farm volume.', 0, 0];
    if (/rwa|stable|reserve|dual-token|cedefi/.test(c)) return [
      'Check eligibility first: tokenised-asset and yield-stablecoin mints often need KYC and exclude some countries. If you qualify, mint or buy ' + usd(cap) + ' of ' + n + "'s main yield token on " + chain + '; if not, skip this farm.',
      'Note the redemption terms (instant, daily window or monthly) and any minimum, and keep the token in the wallet that minted it.',
      "Each week check the token trades near its stated value and the issuer's reserve or NAV report is current.",
      'Exit if it trades over 1% below its stated value for two days or a reserve report is late.', 0, 0];
    if (/stak|btc|collateral/.test(c)) return [
      'Stake or restake ' + usd(cap) + ' of an asset ' + n + ' accepts on ' + chain + ' and keep the receipt in the same wallet.',
      'Write down the unbonding or withdrawal period before you start: it decides how fast you can leave.',
      'Each week check rewards accrue and the operator or pool you chose is still active.',
      'Only stake what can stay locked for the whole unbonding period; exit after any slashing event.', 0, 0];
    if (/chain/.test(c)) return [
      'Bridge ' + usd(cap) + ' of ' + a + ' to ' + chain + " with the bridge the chain's own docs link, then make one transaction in an app its docs list.",
      "Put most of it into the app the chain's docs list for earning on it, if any, so the address shows use, not just a transfer.",
      'Each week make one or two transactions on the chain: a swap, a deposit, or a governance vote.',
      'Bridge only what you can leave through a bridge pause; exit if the chain halts.', 0, 0];
    if (/payment/.test(c)) return [
      'Set up a self-custodial ' + n + ' wallet and move ' + usd(Math.min(cap, 100)) + ' into it.',
      'Send and receive at least five small payments with people or merchants you already pay.',
      'Each week make one or two real payments rather than test transfers.',
      'Keep only spending money in it: a hot payment wallet is not savings.', 0, 0];
    if (/insurance/.test(c)) return [
      'Read ' + n + "'s docs for its capital pool: if it takes deposits, underwrite " + usd(cap) + ' on ' + chain + '; if not, buy its smallest cover on a position you already hold.',
      'Note the pool lock-up and claim period before depositing.',
      'Each week check the pool has not paid a claim that cut its size.',
      'Underwriting loses money when a claim is paid: size it as risk capital.', 0, 0];
    return [
      'Deposit ' + usd(cap) + ' of ' + a + ' into ' + n + "'s main product on " + chain + ' and keep the position open.',
      'Use one more feature the app offers, such as a second asset or a governance vote, in the first week.',
      'Each week make one qualifying action: a deposit, a withdrawal or a vote.',
      'Exit if the app behaves unexpectedly; size it as risk capital.', 0, 0];
  }

  // A protocol's farm plan: nine steps, each with its cost and time, the last one the whole bill.
  function plan(row, ctx) {
    var chain = row.chains && row.chains.length ? row.chains[0] : 'its main chain';
    var k = kit(chain);
    var cap = k.gas >= 1 ? 1000 : 250; // where fees are dollars, a small position is eaten by them
    var hold = row.v.age_used < 180 ? 90 : row.v.age_used < 365 ? 60 : 45;
    var weeks = Math.ceil(hold / 7);
    var m = moves(row.name, (row.category || '').toLowerCase(), cap, k.asset, chain);
    var gas = (7 + weeks) * k.gas, trade = m[4] + m[5] * weeks, fees = gas + trade;
    var idle = /usd/i.test(k.asset) ? cap * MODEL.cash_rate * hold / 365 : 0;
    var minutes = 75 + weeks * 10;
    var tx = k.gas >= 0.1 ? usd(k.gas) : 'under $0.10';
    var steps = [
      ['Open a fresh ' + k.wallet + ' on ' + chain + ' for this farm only and fund it with ' + usd(cap) + ' of ' + k.asset + ' plus a little gas.', 'about ' + usd(k.gas * 2 + 1) + ' in withdrawal and network fees', '15 minutes'],
      ['Check first: on DefiLlama confirm ' + row.name + "'s TVL is still near " + usd(row.tvl_usd) + ' (snapshot ' + ctx.as_of + '), reach the app only through the site linked there, and read its docs for a points page, a minimum deposit and any KYC.', 'free', '20 minutes'],
      [m[0], usd(cap) + ' of capital and about ' + usd(k.gas * 2 + m[4]) + ' of fees', '15 minutes'],
      [m[1], tx + ' a transaction', '10 minutes'],
      [m[2], (m[5] ? 'about ' + usd(m[5]) + ' of trading fees and ' : '') + tx + ' a week', '10 minutes a week for ' + weeks + ' weeks'],
      [m[3], 'nothing to set, a loss if ignored', '5 minutes to set alerts'],
      ['Exit triggers from the snapshot: leave if TVL falls below ' + usd(row.tvl_usd * 0.7) + ' (30% under ' + usd(row.tvl_usd) + '), if a token launches with nothing for depositors, or if the team stops shipping updates.', 'free', 'part of the weekly check'],
      ['Hold for ' + hold + ' days so the position spans several points snapshots, then withdraw and confirm the funds are back in the wallet.', 'about ' + usd(k.gas * 2) + ' to exit', hold + ' days, 15 minutes to exit'],
      ['The bill: ' + usd(cap) + ' at risk, about ' + usd(fees) + ' of fees' + (idle ? ', about ' + usd(idle) + ' of yield forgone at ' + MODEL.cash_rate * 100 + '% a year' : '') + ', and ' + round(minutes / 60, 1) + ' hours of your time. At the model value each $1,000 of TVL stands against ' + usd(row.v.per_1k) + '; no airdrop is announced, so size it as a bet.', usd(fees + idle) + ' all in, plus capital at risk', hold + ' days']
    ].map(function (s) { return { text: s[0], cost: s[1], time: s[2] }; });
    return { steps: steps, capital: cap, fees: round(fees, 2), idle: round(idle, 2), minutes: minutes, hold: hold };
  }

  // A step as the single string board.json carries: action, then cost and time, 20 to 600 characters.
  function stepText(s) {
    var t = s.text + ' Cost: ' + s.cost + '. Time: ' + s.time + '.';
    return t.length > 600 ? t.slice(0, 597) + '...' : t;
  }

  root.RadarModel = {
    MODEL: MODEL, build: build, backtest: backtest, peers: peers, plan: plan, stepText: stepText,
    familyOf: familyOf
  };
})(typeof window !== 'undefined' ? window : globalThis);
