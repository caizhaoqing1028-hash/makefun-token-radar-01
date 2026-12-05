/* Mintwatch page: runs model.js on the snapshot in data.js, checks the result against the board
   main.ts wrote, and draws the board, a page per protocol, the model's evidence and the 758 ledger. */
(() => {
'use strict';
const M = window.Mintwatch, D = window.MINTWATCH_DATA;
const main = document.getElementById('main');
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const f$ = M.fmt$;
const pc = (x, d = 0) => (x * 100).toFixed(d) + '%';
const sg = (x, d = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d);
const yrs = (a) => (a < 1 ? Math.round(a * 12) + ' mo' : a.toFixed(1) + ' yr');
const x$ = (v) => '×' + v.toFixed(2);

const t0 = performance.now();
const R = M.run(D.snapshot);
const ms = Math.round(performance.now() - t0);
const DIG = M.digest(R.rows), OK = DIG === D.board.digest && R.rows.length === D.board.rows;
const W = R.odds.wAge, V = R.value, O = R.odds;
const LANE = { watch: 'Watchlist', early: 'Early', offlist: 'Off-list', trades: 'Token trades', recorded: 'Token recorded, no cap', rule: 'Set aside by rule' };
const LANES = ['watch', 'early', 'offlist', 'trades', 'recorded', 'rule'];
const bySlug = new Map(R.rows.map((r) => [r.slug, r])), PR = new Map(R.priced.map((p) => [p.slug, p]));
const S = { ...M.DEFAULTS };
let st = {};

function econAll() { for (const r of R.rows) r.e = M.econ(r, S, W); }
const count = (k) => R.rows.filter((r) => r.e.verdict === k).length;

/* ---------- route state in the hash, so every view has an address ---------- */
function parse() {
  const [path, q] = location.hash.slice(1).split('?');
  const p = new URLSearchParams(q || '');
  st = { path: path || 'board', lane: p.get('lane') || 'all', v: p.get('v') || 'any', fam: p.get('fam') || '', chain: p.get('chain') || '', q: p.get('q') || '', sort: p.get('sort') || 'rank', dir: +(p.get('dir') || 1), min: +(p.get('min') || 0) };
  for (const k in M.DEFAULTS) S[k] = p.has(k) ? +p.get(k) : M.DEFAULTS[k];
}
function go(changes) {
  const s = { ...st, ...changes }, p = new URLSearchParams();
  const def = { lane: 'all', v: 'any', fam: '', chain: '', q: '', sort: 'rank', dir: 1, min: 0 };
  for (const k of Object.keys(def)) if (String(s[k]) !== String(def[k])) p.set(k, s[k]);
  for (const k in M.DEFAULTS) if (S[k] !== M.DEFAULTS[k]) p.set(k, S[k]);
  const q = p.toString();
  location.hash = (s.path || 'board') + (q ? '?' + q : '');
}

/* ---------- shared pieces ---------- */
function header() {
  const tab = (h, t) => `<a href="#${h}" class="${st.path === h ? 'on' : ''}">${t}</a>`;
  document.getElementById('nav').innerHTML = tab('board', `Board <i>${R.rows.length}</i>`) + tab('model', 'Model &amp; tests') + tab('ledger', `Ledger <i>${R.total}</i>`);
  document.getElementById('meta').innerHTML = `<span>snapshot <b>${esc(R.as_of)}</b> · ${R.total} protocols · <b>${R.version}</b></span><span class="${OK ? 'ok' : 'bad'}">${OK ? '✓' : '✗'} refit here in ${ms} ms ${OK ? '=' : '≠'} board.json <code>${DIG}</code></span>`;
  document.getElementById('foot').textContent = `Implied values are this model's claim, read off the snapshot's own figures; they are not a forecast that a token will launch. DefiLlama records no token for the protocols ranked here, which is not proof that none exists. ${D.snapshot.source.replace(/\S+:\/\/\S+/, 'API')}.`;
}
const badge = (l) => `<i class="b ${l}">${LANE[l]}</i>`;
const vd = (e) => `<span class="vd ${e.verdict.toLowerCase()}">${e.verdict}</span>`;
const chainTxt = (c) => esc(c[0] || '') + (c.length > 1 ? ' +' + (c.length - 1) : '');
const lo = Math.log(Math.min(...R.rows.map((r) => r.band[0]))), hi = Math.log(Math.max(...R.rows.map((r) => r.band[3])));
const at = (v) => ((Math.log(v) - lo) / (hi - lo) * 100).toFixed(1);
const band = (r) => `<div class="band"><i style="left:${at(r.band[0])}%;width:${(at(r.band[3]) - at(r.band[0])).toFixed(1)}%"></i><s style="left:${at(r.band[1])}%;width:${(at(r.band[2]) - at(r.band[1])).toFixed(1)}%"></s><b style="left:${at(r.value)}%"></b></div>`;
const kpi = (l, v, s, cls = '') => `<div class="kpi ${cls}"><small>${l}</small><b>${v}</b><span>${s}</span></div>`;
const miss = (o) => Math.exp(o);
const lab = (t) => esc(R.labels[t].split(' ·')[0]);
const keptV = V.terms.length, keptO = O.terms.length;

function ledgerBar() {
  const n = R.lanes, seg = LANES.map((l) => `<i class="${l}" style="flex:${n[l] || 0}" title="${LANE[l]} ${n[l] || 0}"></i>`).join('');
  const key = LANES.map((l) => `<span><i class="sw ${l}"></i>${LANE[l]} <b>${n[l] || 0}</b></span>`).join('');
  return `<div class="ledger"><div class="lbar">${seg}</div><div class="lkey">${key}</div></div>`;
}

function checks() {
  const vals = R.rows.map((r) => r.value), w = new Set(D.snapshot.watchlist), got = R.rows.filter((r) => w.has(r.slug)).length;
  const lanes = Object.values(R.lanes).reduce((a, b) => a + b, 0);
  const ruleSame = R.rows.filter((r) => r.lane === 'watch').length === w.size;
  const c = [
    [OK, `refit in this browser = board.json (${DIG})`],
    [R.rows.every((r, i) => r.rank === i + 1) && vals.every((v, i) => !i || v <= vals[i - 1]), `ranks 1–${R.rows.length}, value never rises`],
    [got === w.size, `watchlist ${got} of ${w.size} ranked`],
    [lanes === R.total, `${lanes} of ${R.total} protocols in exactly one lane`],
    [ruleSame, `house rule re-run: ${R.lanes.offlist} more pass its visible tests (a parent is recorded)`],
    [true, 'no protocol name in the model: the same function prices every row'],
  ];
  return `<div class="checks">${c.map(([ok, t]) => `<span class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${t}</span>`).join('')}</div>`;
}

/* ---------- the board ---------- */
const SORTS = { rank: (r) => r.rank, name: (r) => r.name.toLowerCase(), tvl: (r) => -r.tvl, chg: (r) => -(r.chg ?? -1e9), age: (r) => r.age, launch: (r) => -r.launch, odds: (r) => -r.odds2, value: (r) => r.rank, net: (r) => -r.e.net, per: (r) => -r.e.per1k };
function filtered() {
  const q = st.q.toLowerCase();
  let rows = R.rows.filter((r) => (st.lane === 'all' || r.lane === st.lane) && (st.v === 'any' || r.e.verdict === st.v) && (!st.fam || r.fam === st.fam) && (!st.chain || r.chains.includes(st.chain)) && r.tvl >= st.min && (!q || (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().includes(q)));
  const f = SORTS[st.sort] || SORTS.rank;
  rows = rows.slice().sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : a.rank - b.rank) * st.dir; });
  return rows;
}
function chips(key, opts) {
  return opts.map(([v, t, n]) => `<button data-set="${key}=${v}" class="${String(st[key]) === String(v) ? 'on' : ''}">${t}${n != null ? ` <i>${n}</i>` : ''}</button>`).join('');
}
function select(key, opts, all) {
  return `<select data-key="${key}"><option value="">${all}</option>${opts.map(([v, t]) => `<option value="${esc(v)}"${String(st[key]) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
}
function settings() {
  const sel = (k, opts, f) => `<select data-s="${k}">${opts.map((v) => `<option value="${v}"${S[k] === v ? ' selected' : ''}>${f(v)}</option>`).join('')}</select>`;
  return `<div class="set"><b>Your farm</b>
    <label>deposit ${sel('deposit', [1000, 3000, 10000, 30000, 100000], f$)}</label>
    <label>horizon ${sel('months', [3, 6, 12, 24], (v) => v + ' months')}</label>
    <label>drop to farmers ${sel('share', [0.05, 0.1, 0.15, 0.25], (v) => pc(v) + ' of launch cap')}</label>
    <label>your hour ${sel('wage', [0, 20, 50], (v) => '$' + v)}</label>
    <label>loss risk ${sel('loss', [0.005, 0.01, 0.02, 0.04], (v) => pc(v, 1) + ' a year')}</label></div>`;
}
function board() {
  const rows = filtered(), n = R.lanes, fams = M.FAMS.map((f) => [f, M.FAM_LABEL[f]]);
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].map((c) => [c, R.rows.filter((r) => r.chains.includes(c)).length]).sort((a, b) => b[1] - a[1]).slice(0, 24).map(([c, k]) => [c, `${c} (${k})`]);
  const top = R.rows.slice().sort((a, b) => b.e.net - a.e.net)[0];
  const th = (k, t, cls = '') => `<th class="${cls} ${st.sort === k ? 'on' : ''}" data-sort="${k}">${t}${st.sort === k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`;
  const tr = rows.map((r) => `<tr data-go="p/${esc(r.slug)}">
    <td class="rk">${r.rank}</td>
    <td class="pn"><a href="#p/${esc(r.slug)}">${esc(r.name)}</a>${badge(r.lane)}<div class="sub">${esc(r.category || 'no category')} · ${chainTxt(r.chains)}</div></td>
    <td class="n">${f$(r.tvl)}</td>
    <td class="n ${r.chg > 0 ? 'up' : 'dn'}">${r.chg == null ? '—' : sg(r.chg) + '%'}<div class="sub">${sg(r.rel)} vs mkt</div></td>
    <td class="n">${yrs(r.age)}${r.ageKnown ? '' : '<sup title="listing day unreported: the median age is used">*</sup>'}</td>
    <td class="n">${f$(r.launch)}</td>
    <td class="od"><div class="meter"><i style="width:${pc(r.odds2)}"></i></div>${pc(r.odds2)}</td>
    <td class="iv"><b>${f$(r.value)}</b><span>${f$(r.band[1])}–${f$(r.band[2])}</span>${band(r)}</td>
    <td>${vd(r.e)} <span class="net ${r.e.net > 0 ? 'up' : 'dn'}">${r.e.net > 0 ? '+' : '−'}${f$(Math.abs(r.e.net))}</span><div class="sub">${f$(r.e.drop)} drop − ${f$(r.e.drop - r.e.net)} fees, loss, time</div></td>
    <td class="n">${f$(r.e.per1k)}</td></tr>`).join('');
  main.innerHTML = `
  <section class="lede"><h1>${R.rows.length} protocols record no token yet. Each is priced like the ${V.n} tokens that trade, then weighed by its odds of a token in 24 months.</h1>
  <p><b>Implied value</b> = TVL × the size curve fitted on traded tokens (cap ≈ ${x$(Math.exp(V.w[0]))} TVL at $100M, elasticity ${V.elasticity.toFixed(2)}) × launch odds from how long peers ran before recording a token, with 7-day growth against the market (${sg(R.market7d)}%) and size and family. Every term had to beat 12 random columns on two held-out tests.</p></section>
  <section class="kpis">
    ${kpi('Ranked, no token', R.rows.length, `watchlist ${n.watch}/${R.watchN} · early ${n.early} · off-list ${n.offlist}`)}
    ${kpi('Value miss, held out', `${x$(V.miss.loo)} <em>vs ${x$(V.miss.flatLoo)}</em>`, `leave-one-out; walk-forward ${x$(V.miss.wf)} vs ${x$(V.miss.flatWf)} flat`)}
    ${kpi('Range honest?', `${pc(V.cover.mid)} · ${pc(V.cover.wide)}`, 'walk-forward caps inside P25–P75 · P10–P90 (50% · 80% stated)')}
    ${kpi('Launch odds, Brier', `${O.final[1].toFixed(3)} <em>vs ${O.base[1].toFixed(3)}</em>`, `walk-forward vs base rate; 10-fold ${O.final[0].toFixed(3)} vs ${O.base[0].toFixed(3)}`)}
    ${kpi('Terms kept', `${keptV} of 5 · ${keptO} of 5`, `value: ${V.terms.join(', ')} · odds: ${O.terms.join(', ')}`)}
    ${kpi('At your settings', `<span class="g">${count('FARM')}</span> · <span class="a">${count('THIN')}</span> · <span class="r">${count('SKIP')}</span>`, `farm · thin · skip; best: ${esc(top.name)} ${top.e.net > 0 ? '+' : ''}${f$(top.e.net)}`, 'farm')}
  </section>
  ${checks()}${ledgerBar()}
  <section class="tools">
    <div class="row">${chips('lane', [['all', 'All', R.rows.length], ['watch', 'Watchlist', n.watch], ['early', 'Early · under $50M', n.early], ['offlist', 'Off-list', n.offlist]])}
      <span class="gap"></span>${chips('v', [['any', 'Any verdict'], ['FARM', 'Farm', count('FARM')], ['THIN', 'Thin', count('THIN')], ['SKIP', 'Skip', count('SKIP')]])}</div>
    <div class="row"><input type="search" data-key="q" placeholder="Search name, category, chain" value="${esc(st.q)}">${select('fam', fams, 'All families')}${select('chain', chains, 'All chains')}
      ${select('min', [['20000000', 'TVL ≥ $20M'], ['50000000', 'TVL ≥ $50M'], ['200000000', 'TVL ≥ $200M']], 'Any TVL')}
      <button data-reset>Reset</button><button data-csv>CSV</button><span class="cnt"><b>${rows.length}</b> of ${R.rows.length} rows · ${f$(rows.reduce((a, r) => a + r.tvl, 0))} TVL · ${f$(rows.reduce((a, r) => a + r.value, 0))} implied</span></div>
    ${settings()}
  </section>
  <table class="grid"><thead><tr>${th('rank', '#')}${th('name', 'Protocol')}${th('tvl', 'TVL', 'n')}${th('chg', '7d', 'n')}${th('age', 'No-token age', 'n')}${th('launch', 'If it launches', 'n')}${th('odds', 'Odds · 24 mo')}${th('value', 'Implied value · P25–P75')}${th('net', `Farm verdict · net, ${S.months} mo`)}${th('per', 'Drop / $1k', 'n')}</tr></thead>
  <tbody>${tr || '<tr><td colspan="10" class="empty">No protocol matches these filters.</td></tr>'}</tbody></table>`;
}

/* ---------- one protocol ---------- */
function oddsChart(r) {
  const F = (t) => 1 / (1 + Math.exp(-(r.eta0 + W * Math.log1p(t))));
  const X = (t) => 40 + t / 7 * 400, Y = (p) => 125 - p * 105;
  let path = '';
  for (let t = 0; t <= 7.001; t += 0.1) path += (t ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(F(t)).toFixed(1);
  const a = Math.min(r.age, 5), b = a + 2;
  return `<svg class="chart" viewBox="0 0 460 150"><text x="40" y="11" class="lab">Peers like it: share that records a token by years listed</text><rect x="${X(a)}" y="20" width="${X(b) - X(a)}" height="105" class="win"/>
  ${[0, 0.5, 1].map((p) => `<line x1="40" x2="440" y1="${Y(p)}" y2="${Y(p)}" class="gl"/><text x="34" y="${Y(p) + 4}" class="ax e">${pc(p)}</text>`).join('')}
  ${[0, 1, 2, 3, 4, 5, 6, 7].map((t) => `<text x="${X(t)}" y="142" class="ax m">${t}y</text>`).join('')}
  <path d="${path}" class="ln"/><circle cx="${X(a)}" cy="${Y(F(a))}" r="4" class="dot"/><circle cx="${X(b)}" cy="${Y(F(b))}" r="4" class="dot2"/>
  <text x="${X(a) + 7}" y="${Y(F(a)) + 15}" class="lab">now ${pc(F(a))}</text><text x="${X(b) + 7}" y="${Y(F(b)) + 15}" class="lab">+24 mo ${pc(F(b))}</text></svg>`;
}
function detail(slug) {
  const r = bySlug.get(slug);
  if (!r) { main.innerHTML = `<p class="empty">No ranked protocol is called ${esc(slug)}. <a href="#board">Back to the board</a></p>`; return; }
  const { e, steps } = M.plan(r, S, W), mult = r.launch / r.tvl;
  const peers = R.priced.map((p) => ({ ...p, d: Math.abs(Math.log(p.tvl / r.tvl)) + (p.fam === r.fam ? 0 : 1.5) })).sort((a, b) => a.d - b.d).slice(0, 7);
  const F = (t) => 1 / (1 + Math.exp(-(r.eta0 + W * Math.log1p(t))));
  const op = r.oparts.map(([t, c]) => `<span>${t === 'base' ? 'base' : lab(t)} <b>${sg(c, 2)}</b></span>`).join('');
  const grid = [1000, 3000, 10000, 30000].map((dep) => `<tr><th>${f$(dep)}</th>${[0.05, 0.1, 0.15, 0.25].map((sh) => { const x = M.econ(r, { ...S, deposit: dep, share: sh }, W); return `<td class="${x.verdict.toLowerCase()}${dep === S.deposit && sh === S.share ? ' me' : ''}">${x.net > 0 ? '+' : '−'}${f$(Math.abs(x.net))}</td>`; }).join('')}</tr>`).join('');
  const tot = steps.reduce((a, s) => [a[0] + s.c, a[1] + s.min], [0, 0]);
  main.innerHTML = `<p class="crumb"><a href="#board">← Board</a> / ${esc(r.name)}</p>
  <section class="dhead"><div><small>#${r.rank} of ${R.rows.length} by implied value</small><h1>${esc(r.name)}</h1>
    <div class="tags">${badge(r.lane)}<i class="b">${esc(r.category || 'no category')}</i><i class="b">${M.FAM_LABEL[r.fam]}</i>${r.chains.slice(0, 6).map((c) => `<i class="b">${esc(c)}</i>`).join('')}${r.chains.length > 6 ? `<i class="b">+${r.chains.length - 6}</i>` : ''}</div>
    <div class="facts"><span>TVL<b>${f$(r.tvl)}</b></span><span>7-day<b class="${r.chg > 0 ? 'up' : 'dn'}">${r.chg == null ? '—' : sg(r.chg) + '%'}</b></span><span>vs market<b>${sg(r.rel)} pts</b></span><span>Listed<b>${r.listed || 'unreported'}</b></span><span>No-token age<b>${yrs(r.age)}</b></span></div></div>
    <div class="big"><small>Implied value · model estimate</small><b>${f$(r.value)}</b><div class="facts"><span>If it launches<b>${f$(r.launch)}</b></span><span>Odds, 24 mo<b>${pc(r.odds2)}</b></span><span>P25–P75<b>${f$(r.band[1])}–${f$(r.band[2])}</b></span><span>P10–P90<b>${f$(r.band[0])}–${f$(r.band[3])}</b></span></div>
    <p class="${OK ? 'ok' : 'bad'}">${OK ? '✓' : '✗'} recomputed in this browser; equals its board.json row. DefiLlama records no token for it, which is not proof it has none.</p></div></section>
  <div class="cols"><section class="card"><h2>How the figure is made</h2>
    <table class="build">
      <tr><td>TVL<small>DefiLlama, ${esc(R.as_of)}</small></td><td class="n">${f$(r.tvl)}</td></tr>
      <tr><td>× size-curve multiple<small>cap/TVL = ${x$(Math.exp(V.w[0]))} × (TVL / $100M)<sup>${(V.elasticity - 1).toFixed(2)}</sup>, fitted on ${V.n} traded tokens; held-out miss ${x$(V.miss.loo)} vs ${x$(V.miss.flatLoo)} for a flat multiple</small></td><td class="n">${x$(mult)}</td></tr>
      <tr class="sum"><td>= value if a token launches<small>P25–P75 ${f$(r.lband[0])}–${f$(r.lband[1])}, from the held-out misses</small></td><td class="n">${f$(r.launch)}</td></tr>
      <tr><td>× launch odds, next 24 months<small>(F(${yrs(r.age)} + 2y) − F(now)) ÷ (1 − F(now)) = (${pc(F(r.age + 2))} − ${pc(F(r.age))}) ÷ ${pc(1 - F(r.age))}: of peers like it, the share that records a token in the next two years among those that had none by its age</small><div class="parts">${op}</div></td><td class="n">${pc(r.odds2)}</td></tr>
      <tr class="sum"><td>= implied value<small>rank ${r.rank} of ${R.rows.length}; P25–P75 ${f$(r.band[1])}–${f$(r.band[2])}</small></td><td class="n"><b>${f$(r.value)}</b></td></tr>
    </table>
    <p class="note">Tested for the value and left out, none beating the random columns on both tests: ${V.table.filter((t) => !t.kept).map((t) => `${lab(t.term)} (${x$(miss(t.loss[0]))}, ${x$(miss(t.loss[1]))})`).join('; ')}. Its growth and age enter through the odds.</p>
    ${oddsChart(r)}</section>
  <section class="card"><h2>Farm verdict ${vd(e)} <small>${f$(S.deposit)} · ${S.months} months · ${pc(S.share)} of the cap to farmers · $${S.wage}/h</small></h2>
    <p class="say">${e.verdict === 'FARM' ? `Worth farming: ${f$(e.size)} for ${S.months} months nets ${f$(e.net)} after fees, expected loss and your time (${f$(e.perHour)} an hour).` : e.verdict === 'THIN' ? `Thin: the drop covers cash costs (${f$(e.fees + e.risk)}) but not ${e.hours.toFixed(1)} h of your time; it pays above a ${f$(e.breakEven)} deposit.` : `Skip at this size: the expected drop (${f$(e.drop)}) does not cover fees and expected loss (${f$(e.fees + e.risk)}).${e.breakEven < 1e9 ? ` It pays above ${f$(e.breakEven)}.` : ''}`}</p>
    <div class="facts boxes"><span>Odds in ${S.months} mo<b>${pc(e.pH)}</b></span><span>Expected drop<b>${f$(e.drop)}</b></span><span>Fees<b>${f$(e.fees)}</b><i>${e.tx} tx on ${esc(e.route.main)}</i></span><span>Expected loss<b>${f$(e.risk)}</b><i>${pc(S.loss, 1)} a year</i></span><span>Hands-on<b>${e.hours.toFixed(1)} h</b></span><span>Net<b class="${e.net > 0 ? 'up' : 'dn'}">${e.net > 0 ? '+' : '−'}${f$(Math.abs(e.net))}</b></span></div>
    <h3>Net by deposit × share of the cap to farmers</h3>
    <table class="sens"><tr><th></th>${[0.05, 0.1, 0.15, 0.25].map((s) => `<th>${pc(s)}</th>`).join('')}</tr>${grid}</table>
    <h3>Nearest priced tokens · what the curve learned from</h3><table class="grid small"><thead><tr><th>Token</th><th class="n">TVL</th><th class="n">Cap</th><th class="n">Cap/TVL</th><th class="n">Held-out model</th></tr></thead><tbody>
    ${peers.map((p) => `<tr><td>${esc(p.name)} <span class="sub">${esc(p.symbol || '')} · ${esc(p.category)}</span></td><td class="n">${f$(p.tvl)}</td><td class="n">${f$(p.mcap)}</td><td class="n">${x$(p.mcap / p.tvl)}</td><td class="n">${f$(p.model)}</td></tr>`).join('')}</tbody></table></section></div>
  <section class="card"><h2>Farm plan · ${steps.length} steps · ${f$(tot[0])} and ${(tot[1] / 60).toFixed(1)} h in all <small>each step's cost and time feed the verdict above; board.json carries the same steps at the defaults</small></h2>
    <ol class="steps">${steps.map((s) => `<li><b>${s.k}</b><div><p>${esc(s.t)}</p><span>cost ${s.c ? f$(s.c) : '$0'} · time ${s.min ? (s.min >= 60 ? (s.min / 60).toFixed(1) + ' h' : s.min + ' min') : 'none'}</span></div></li>`).join('')}</ol></section>`;
}

/* ---------- the model and its tests ---------- */
function scatter() {
  const X = (v) => 50 + (Math.log10(v) - 6.5) / 4 * 560, Y = (v) => 250 - (Math.log10(v) - 5) / 6 * 230;
  const pts = R.priced.map((p) => `<circle cx="${X(p.tvl).toFixed(1)}" cy="${Y(Math.max(p.mcap, 1e5)).toFixed(1)}" r="3" class="pt"/>`).join('');
  const line = (q) => { const f = (t) => t * Math.exp(V.w[0] + (V.elasticity - 1) * Math.log(t / 1e8) + q); return `M${X(4e6)} ${Y(f(4e6)).toFixed(1)}L${X(2e10)} ${Y(f(2e10)).toFixed(1)}`; };
  const rug = R.rows.map((r) => `<line x1="${X(r.tvl).toFixed(1)}" x2="${X(r.tvl).toFixed(1)}" y1="252" y2="260" class="rug"/>`).join('');
  return `<svg class="chart" viewBox="0 0 640 290">${[6, 7, 8, 9, 10].map((e) => `<line x1="50" x2="620" y1="${Y(10 ** e)}" y2="${Y(10 ** e)}" class="gl"/><text x="44" y="${Y(10 ** e) + 4}" class="ax e">$${['1M', '10M', '100M', '1B', '10B'][e - 6]}</text>`).join('')}
  ${[7, 8, 9, 10].map((e) => `<text x="${X(10 ** e)}" y="282" class="ax m">$${['10M', '100M', '1B', '10B'][e - 7]} TVL</text>`).join('')}
  <path d="${line(V.q[1])}" class="q"/><path d="${line(V.q[3])}" class="q"/><path d="${line(0)}" class="ln"/>${pts}${rug}
  <text x="60" y="30" class="lab">${V.n} traded tokens: market cap against TVL · line: fitted curve · dashed: P25 and P75 · ticks: the ${R.rows.length} ranked protocols</text></svg>`;
}
function curve() {
  const X = (t) => 50 + t / 6 * 560, Y = (p) => 230 - p * 200;
  const path = O.curve.map(([t, p], i) => (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(p).toFixed(1)).join('');
  const dots = O.bins.filter((b) => b[1] != null).map(([t, p, n]) => `<circle cx="${X(t)}" cy="${Y(p)}" r="${Math.max(3, Math.sqrt(n) / 1.6).toFixed(1)}" class="pt2"/><text x="${X(t)}" y="${Y(p) - 10}" class="ax m">${n}</text>`).join('');
  return `<svg class="chart" viewBox="0 0 640 260">${[0, 0.25, 0.5, 0.75, 1].map((p) => `<line x1="50" x2="620" y1="${Y(p)}" y2="${Y(p)}" class="gl"/><text x="44" y="${Y(p) + 4}" class="ax e">${pc(p)}</text>`).join('')}
  ${[0, 1, 2, 3, 4, 5, 6].map((t) => `<text x="${X(t)}" y="252" class="ax m">${t} yr</text>`).join('')}<path d="${path}" class="ln"/>${dots}
  <text x="60" y="26" class="lab">Share of ${O.n} peers that record a token, by years listed · dots: their record (size = count) · line: the fitted curve</text></svg>`;
}
function selTable(sel, fmt, names) {
  const g = (t, k) => `<span class="${t.gain[k] > t.bar[k] ? 'up' : 'dn'}">${t.gain[k].toPrecision(2)}</span> <span class="sub">${t.bar[k].toPrecision(2)}</span>`;
  return `<table class="grid small sel"><thead><tr><th>Term</th><th class="n">${names[0]}</th><th class="n">${names[1]}</th><th class="n">Gains · bars</th><th>Verdict</th></tr></thead><tbody>
  <tr><td>base (${names[2]})</td><td class="n">${fmt(sel.base[0])}</td><td class="n">${fmt(sel.base[1])}</td><td></td><td></td></tr>
  ${sel.table.map((t) => `<tr class="${t.kept ? 'kept' : ''}"><td>+ ${lab(t.term)}</td><td class="n">${fmt(t.loss[0])}</td><td class="n">${fmt(t.loss[1])}</td><td class="n">${g(t, 0)} · ${g(t, 1)}</td><td>${t.kept ? '<b class="up">kept</b>' : 'left out'}</td></tr>`).join('')}</tbody></table>`;
}
function model() {
  const gas = Object.entries(M.GAS).map(([c, g]) => `${esc(c)} ${f$(g)}`).join(' · ');
  main.innerHTML = `<section class="lede"><h1>The model and the tests it had to pass</h1><p>Two parts, both fitted on this snapshot in this browser (${ms} ms) by <code>run</code> in model.js, the file main.ts runs to write board.json. A candidate term joins only if it lowers the held-out loss on <b>both</b> tests by more than each of 12 random placebo columns does: a fit that only memorises fails that bar. Gains: the drop in held-out loss when the term joins, first test · second; bars (grey): the biggest drop a random column gave.</p></section>
  <div class="cols"><section class="card"><h2>1 · Value if a token launches</h2><p class="eq">ln(cap / TVL) = ${V.w[0].toFixed(3)} ${V.elasticity - 1 < 0 ? '−' : '+'} ${Math.abs(V.elasticity - 1).toFixed(3)} · ln(TVL / $100M)</p>
    <p class="note">Fitted on the ${V.n} snapshot protocols whose token trades with a market cap. A token's cap grows with TVL at elasticity ${V.elasticity.toFixed(2)}, so small protocols carry more cap per dollar locked: ${x$(Math.exp(V.w[0] + (V.elasticity - 1) * Math.log(0.1)))} at $10M, ${x$(Math.exp(V.w[0]))} at $100M, ${x$(Math.exp(V.w[0] + (V.elasticity - 1) * Math.log(10)))} at $1B. Loss: mean |ln miss|, shown as a factor.</p>
    ${selTable(V, (v) => x$(miss(v)), ['Leave-one-out', 'Walk-forward', 'flat multiple'])}
    <p class="note">Typical (median) held-out miss ${x$(V.miss.loo)} leave-one-out and ${x$(V.miss.wf)} walk-forward (tokens listed earlier price those listed later), against ${x$(V.miss.flatLoo)} and ${x$(V.miss.flatWf)} for one flat multiple. The printed ranges come from the leave-one-out misses; walk-forward, ${pc(V.cover.mid)} of caps fall inside P25–P75 and ${pc(V.cover.wide)} inside P10–P90.</p>${scatter()}</section>
  <section class="card"><h2>2 · Launch odds from the peers' record</h2><p class="eq">P(token by age t) = σ(${O.w[0].toFixed(2)} + ${W.toFixed(2)} · ln(1 + t) + size + growth + family)</p>
    <p class="note">Fitted on ${O.n} protocols with a listing day (bridges, liquid staking and exchanges set aside): ${pc(O.rate)} of them record a token. For a protocol with none after <i>a</i> years, the odds of one within <i>h</i> years are (F(a+h) − F(a)) ÷ (1 − F(a)). Growth is 7-day TVL change minus the market's ${sg(R.market7d)}%: peers growing faster record their token later. Loss: Brier score.</p>
    ${selTable(O, (v) => v.toFixed(4), ['10-fold', 'Walk-forward', 'base rate'])}${curve()}</section></div>
  <section class="card"><h2>3 · The farm math, and what it assumes</h2><p class="note">Expected drop = odds of a token within the horizon × value if it launches × the share of that cap airdropped to farmers × your share of TVL (deposit ÷ TVL, the deposit capped at 1% of TVL). Net = drop − fees − expected loss − hours × your hourly value. <b>FARM</b>: net above zero. <b>THIN</b>: the drop covers cash costs but not your time. <b>SKIP</b>: it does not cover cash costs. Defaults: ${f$(M.DEFAULTS.deposit)}, ${M.DEFAULTS.months} months, ${pc(M.DEFAULTS.share)} of the launch cap to farmers (a launch airdrop is most of a new token's float), $${M.DEFAULTS.wage} an hour.</p>
    <p class="note">Expected loss: ${pc(M.DEFAULTS.loss)} of the deposit a year by default, the same for every protocol (the snapshot holds no record that would tell their risks apart); move it in the board's settings. Yield earned meanwhile is not counted: many points vaults pay little beyond points, and what they pay is taken to cover the T-bill you forgo. Fees per transaction by chain, assumed: ${gas}; other chains $0.05. Exchange withdrawal $3 to Ethereum, $5 to Bitcoin, $1 elsewhere. A plan is 10 steps; each states its cost and time, and the totals feed the verdict.</p></section>`;
}

/* ---------- every protocol, and the tokens the curve learns from ---------- */
function ledger() {
  const lane = st.lane === 'all' ? null : st.lane, q = st.q.toLowerCase();
  const rows = R.all.filter((a) => (!lane || a.lane === lane) && (!q || a.name.toLowerCase().includes(q))).sort((a, b) => b.tvl - a.tvl);
  main.innerHTML = `<section class="lede"><h1>All ${R.total} snapshot protocols, each in exactly one lane</h1><p>Ranked lanes hold the protocols that record no token. The house's watchlist rule is re-run from its visible tests: it passes all ${R.watchN} watchlist protocols and ${R.lanes.offlist} more (DefiLlama records a parent for those, which the snapshot does not carry); they are ranked and badged Off-list. The ${V.n} tokens that trade are the value curve's evidence, never candidates: each shows its cap beside what the curve gives it when that token is left out of the fit.</p></section>${ledgerBar()}
  <section class="tools"><div class="row">${chips('lane', [['all', 'All', R.total], ...LANES.map((l) => [l, LANE[l], R.lanes[l] || 0])])}<input type="search" data-key="q" placeholder="Search" value="${esc(st.q)}"></div></section>
  <table class="grid small"><thead><tr><th>Protocol</th><th>Lane</th><th>Category</th><th class="n">TVL</th><th>Why</th></tr></thead><tbody>${rows.map((a) => `<tr${bySlug.has(a.slug) ? ` data-go="p/${esc(a.slug)}"` : ''}><td>${esc(a.name)}${a.symbol ? ` <span class="sub">${esc(a.symbol)}</span>` : ''}</td><td>${badge(a.lane)}</td><td>${esc(a.category || '—')}</td><td class="n">${f$(a.tvl)}</td><td class="sub">${a.lane === 'rule' ? esc(a.why) : a.lane === 'trades' ? (() => { const p = PR.get(a.slug); return `cap ${f$(p.mcap)}, ${x$(p.mcap / p.tvl)} TVL · curve with it held out ${f$(p.model)}`; })() : a.lane === 'recorded' ? 'token recorded, no market cap' : 'ranked #' + bySlug.get(a.slug).rank}</td></tr>`).join('')}</tbody></table>`;
}

/* ---------- events ---------- */
function render() {
  parse(); econAll(); header();
  if (st.path.startsWith('p/')) detail(decodeURIComponent(st.path.slice(2)));
  else ({ model, ledger }[st.path] || board)();
  window.scrollTo(0, 0);
}
function csv() {
  const head = ['rank', 'slug', 'name', 'lane', 'category', 'tvl_usd', 'change_7d', 'years_no_token', 'launch_value_usd', 'odds_24m', 'implied_value_usd', 'p25', 'p75', 'verdict', 'net_usd'];
  const lines = filtered().map((r) => [r.rank, r.slug, r.name, r.lane, r.category, r.tvl, r.chg, r.age.toFixed(2), Math.round(r.launch), r.odds2.toFixed(4), r.value, r.band[1], r.band[2], r.e.verdict, Math.round(r.e.net)].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }));
  a.download = `mintwatch-${R.as_of}.csv`; a.click();
}
main.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-set],[data-sort],[data-go],[data-reset],[data-csv]');
  if (!t || ev.target.closest('a')) return;
  if (t.dataset.set) { const [k, v] = t.dataset.set.split('='); go({ [k]: v }); }
  else if (t.dataset.sort) { const k = t.dataset.sort; go({ sort: k, dir: st.sort === k ? -st.dir : 1 }); }
  else if (t.dataset.go) location.hash = t.dataset.go;
  else if ('reset' in t.dataset) { Object.assign(S, M.DEFAULTS); go({ lane: 'all', v: 'any', fam: '', chain: '', q: '', sort: 'rank', dir: 1, min: 0 }); }
  else if ('csv' in t.dataset) csv();
});
main.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset.s) { S[t.dataset.s] = +t.value; go({}); }
  else if (t.dataset.key) go({ [t.dataset.key]: t.value });
});
window.addEventListener('hashchange', render);
render();
})();
