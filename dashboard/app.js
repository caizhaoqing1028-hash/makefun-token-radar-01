// Token Radar's page. It reads window.SNAPSHOT (data.js, written by main.ts), runs window.RadarModel
// (model.js, the same file main.ts ran to write board.json) and draws three views from the result:
// the ranked board, the model check and the live tokens, plus one detail page per protocol.
// Every number on screen is computed here, from the snapshot, by that one model. No network.
(function () {
  'use strict';

  var S = window.SNAPSHOT, M = window.RadarModel;
  var app = document.getElementById('app');
  if (!S || !M) { app.textContent = 'data.js or model.js did not load.'; return; }
  var R = M.build(S);
  var CHECK = M.backtest(R.comps);
  var state = { view: 'board', p: null, q: '', seg: 'all', fam: 'all', chain: 'all', sort: 'rank', dir: 1 };
  var SEG = { watchlist: 'Watchlist', 'off-list': 'Off-list', early: 'Early' };

  // -- formatting

  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + n.toFixed(n < 10 ? 2 : 0);
  }
  function pct(n) { return n === null || !isFinite(n) ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function age(d) { return d === null ? 'unlisted' : d >= 365 ? (d / 365).toFixed(1) + ' yr' : d + ' d'; }
  function x(n) { return '×' + n.toFixed(2); }
  function tokens(n) { return n + ' live token' + (n === 1 ? '' : 's'); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function chainText(r) { return r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') : 'no chain listed'; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (d) { add(node, d); });
    else node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }

  // -- state in the address hash

  function readHash() {
    var h = new URLSearchParams(location.hash.slice(1));
    ['view', 'p', 'q', 'seg', 'fam', 'chain', 'sort'].forEach(function (k) { if (h.get(k)) state[k] = h.get(k); });
    if (h.get('dir')) state.dir = Number(h.get('dir')) || 1;
  }
  function go(patch) {
    Object.keys(patch).forEach(function (k) { state[k] = patch[k]; });
    var h = new URLSearchParams();
    if (state.p) h.set('p', state.p);
    else if (state.view !== 'board') h.set('view', state.view);
    ['q', 'seg', 'fam', 'chain'].forEach(function (k) { if (state[k] && state[k] !== 'all') h.set(k, state[k]); });
    if (state.sort !== 'rank') { h.set('sort', state.sort); h.set('dir', String(state.dir)); }
    history.replaceState(null, '', h.toString() ? '#' + h.toString() : location.pathname);
    render();
    if ('p' in patch || 'view' in patch) window.scrollTo(0, 0);
  }

  // -- shared pieces

  function header() {
    var tab = function (v, label) {
      return el('button', { type: 'button', class: 'tab', 'aria-current': !state.p && state.view === v ? 'page' : null, text: label, onclick: function () { go({ view: v, p: null }); } });
    };
    return el('header', { class: 'bar' },
      el('div', { class: 'brand' }, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('b', { text: 'Token Radar' }), el('span', { class: 'chip', text: R.model.version })),
      el('nav', { class: 'tabs', 'aria-label': 'Views' }, tab('board', 'Board'), tab('check', 'Model check'), tab('live', 'Live tokens')),
      el('span', { class: 'meta', text: 'DefiLlama snapshot ' + S.as_of + ' · ' + S.protocols.length + ' protocols' })
    );
  }
  function kpi(label, value, note) {
    return el('div', { class: 'kpi' }, el('span', { class: 'label', text: label }), el('b', { class: 'num', text: value }), el('span', { class: 'note', text: note }));
  }
  function segChip(seg) { return el('span', { class: 'seg seg-' + seg, text: SEG[seg] }); }

  // The log-log chart of the size curve: live tokens (market caps) and the board (implied values).
  function chart(focus) {
    var W = 640, H = 300, L = 48, B = 34, T = 12, Rp = 12;
    var lo = 6.5, hi = 10.5, ylo = 5, yhi = 11;
    var px = function (t) { return L + ((Math.log10(t) - lo) / (hi - lo)) * (W - L - Rp); };
    var py = function (v) { return T + (1 - (Math.min(yhi, Math.max(ylo, Math.log10(v))) - ylo) / (yhi - ylo)) * (H - T - B); };
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Market cap or implied value against TVL, both on log scales">';
    for (var e = 7; e <= 10; e++) s += '<line class="grid" x1="' + px(Math.pow(10, e)) + '" x2="' + px(Math.pow(10, e)) + '" y1="' + T + '" y2="' + (H - B) + '"/><text class="axis" x="' + px(Math.pow(10, e)) + '" y="' + (H - 12) + '" text-anchor="middle">' + money(Math.pow(10, e)) + '</text>';
    for (var f = 6; f <= 10; f++) s += '<line class="grid" x1="' + L + '" x2="' + (W - Rp) + '" y1="' + py(Math.pow(10, f)) + '" y2="' + py(Math.pow(10, f)) + '"/><text class="axis" x="' + (L - 6) + '" y="' + (py(Math.pow(10, f)) + 4) + '" text-anchor="end">' + money(Math.pow(10, f)) + '</text>';
    var curve = function (t) { return Math.pow(10, R.curve.a + R.curve.b * Math.log10(t)); };
    var band = function (k) { return 'M' + px(3e6) + ',' + py(curve(3e6) * Math.pow(10, R.curve.band[k])) + 'L' + px(3e10) + ',' + py(curve(3e10) * Math.pow(10, R.curve.band[k])); };
    s += '<path class="band" d="' + band(0) + '"/><path class="band" d="' + band(1) + '"/>';
    s += '<path class="curve" d="M' + px(3e6) + ',' + py(curve(3e6)) + 'L' + px(3e10) + ',' + py(curve(3e10)) + '"/>';
    R.comps.forEach(function (p) { s += '<circle class="comp" r="3.2" cx="' + px(p.tvl_usd) + '" cy="' + py(p.mcap_usd) + '"><title>' + esc(p.name) + ': market cap ' + money(p.mcap_usd) + '</title></circle>'; });
    R.rows.forEach(function (r) {
      var on = focus && r.slug === focus;
      s += '<circle class="' + (on ? 'focus' : 'pre') + '" r="' + (on ? 6 : 3) + '" cx="' + px(r.tvl_usd) + '" cy="' + py(r.v.implied) + '"><title>' + esc(r.name) + ': implied ' + money(r.v.implied) + '</title></circle>';
    });
    s += '<text class="axis" x="' + (W - Rp) + '" y="' + (H - 1) + '" text-anchor="end">TVL (log)</text></svg>';
    return el('figure', { class: 'chart', html: s },
      el('figcaption', null,
        el('span', { class: 'key k-comp', text: 'Live token, market cap' }),
        el('span', { class: 'key k-pre', text: 'Pre-token, implied value' }),
        focus ? el('span', { class: 'key k-focus', text: 'This protocol' }) : null,
        el('span', { class: 'key k-curve', text: 'Size curve, middle half of peers dashed' })));
  }

  // -- the board

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = R.rows.filter(function (r) {
      if (state.seg !== 'all' && r.segment !== state.seg) return false;
      if (state.fam !== 'all' && r.family !== state.fam) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      return !q || (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) >= 0;
    });
    var key = {
      rank: function (r) { return r.rank; }, name: function (r) { return r.name.toLowerCase(); },
      tvl: function (r) { return r.tvl_usd; }, growth: function (r) { return r.v.excess_pct; },
      age: function (r) { return r.v.age_used; }, per1k: function (r) { return r.v.per_1k; }
    }[state.sort] || function (r) { return r.rank; };
    return list.sort(function (a, b) { var p = key(a), q2 = key(b); return p < q2 ? -state.dir : p > q2 ? state.dir : a.rank - b.rank; });
  }

  function select(id, label, value, options, onchange) {
    var s = el('select', { id: id, onchange: function () { onchange(s.value); } },
      options.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === value ? 'selected' : null }); }));
    return el('label', { class: 'field', for: id }, el('span', { text: label }), s);
  }

  function controls(count) {
    var families = Object.keys(R.families).sort();
    var chains = {};
    R.rows.forEach(function (r) { r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
    var chainList = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a] || (a < b ? -1 : 1); });
    var search = el('input', { id: 'q', type: 'search', value: state.q, placeholder: 'Name, category or chain', autocomplete: 'off' });
    search.addEventListener('input', function () { state.q = search.value; go({}); document.getElementById('q').focus(); });
    var segs = ['all', 'watchlist', 'off-list', 'early'].map(function (k) {
      var n = k === 'all' ? R.rows.length : R.rows.filter(function (r) { return r.segment === k; }).length;
      return el('button', { type: 'button', 'aria-pressed': state.seg === k ? 'true' : 'false', onclick: function () { go({ seg: k }); } }, k === 'all' ? 'All' : SEG[k], el('span', { class: 'n', text: String(n) }));
    });
    var dirty = state.q || state.seg !== 'all' || state.fam !== 'all' || state.chain !== 'all';
    return el('div', { class: 'controls' },
      el('label', { class: 'field grow', for: 'q' }, el('span', { text: 'Search' }), search),
      el('div', { class: 'field' }, el('span', { text: 'Segment' }), el('div', { class: 'pills', role: 'group', 'aria-label': 'Segment' }, segs)),
      select('fam', 'Business family', state.fam, [['all', 'All families']].concat(families.map(function (f) { return [f, f]; })), function (v) { go({ fam: v }); }),
      select('chain', 'Chain', state.chain, [['all', 'All chains']].concat(chainList.map(function (c) { return [c, c + ' (' + chains[c] + ')']; })), function (v) { go({ chain: v }); }),
      el('div', { class: 'count' }, el('b', { class: 'num', text: String(count) }), ' of ' + R.rows.length + ' shown',
        dirty ? el('button', { type: 'button', class: 'link', text: 'Clear filters', onclick: function () { go({ q: '', seg: 'all', fam: 'all', chain: 'all' }); } }) : null)
    );
  }

  function th(key, label, cls) {
    var on = state.sort === key;
    return el('th', { scope: 'col', class: cls, 'aria-sort': on ? (state.dir > 0 ? 'ascending' : 'descending') : null },
      el('button', { type: 'button', onclick: function () { go({ sort: key, dir: on ? -state.dir : (key === 'name' || key === 'rank' ? 1 : -1) }); } },
        label, el('span', { class: 'arrow', 'aria-hidden': 'true', text: on ? (state.dir > 0 ? '▲' : '▼') : '↕' })));
  }

  // Implied value with its range, drawn on one log scale shared by every row.
  function rangeBar(v) {
    var lo = Math.log10(R.rows[R.rows.length - 1].v.low), hi = Math.log10(R.rows[0].v.high);
    var at = function (n) { return ((Math.log10(n) - lo) / (hi - lo) * 100).toFixed(1) + '%'; };
    return el('div', { class: 'range', 'aria-hidden': 'true' },
      el('i', { class: 'span', style: 'left:' + at(v.low) + ';right:calc(100% - ' + at(v.high) + ')' }),
      el('i', { class: 'dot', style: 'left:' + at(v.implied) }));
  }

  function table(list) {
    if (list.length === 0) {
      return el('div', { class: 'panel empty' }, el('h2', { text: 'Nothing matches these filters' }),
        el('p', { text: 'Widen the segment or clear the search to see the board again.' }),
        el('button', { type: 'button', class: 'btn', text: 'Clear filters', onclick: function () { go({ q: '', seg: 'all', fam: 'all', chain: 'all' }); } }));
    }
    var body = el('tbody');
    list.forEach(function (r) {
      var open = function () { go({ p: r.slug }); };
      body.appendChild(el('tr', { tabindex: '0', onclick: open, onkeydown: function (e) { if (e.key === 'Enter') open(); } },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'who' }, el('b', { text: r.name }), segChip(r.segment)),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + chainText(r) })),
        el('td', { class: 'num r', text: money(r.tvl_usd) }),
        el('td', { class: 'num r ' + (r.v.excess_pct >= 0 ? 'pos' : 'neg'), title: '7-day change ' + pct(r.change_7d) + ', market median ' + pct(R.context.market_change), text: pct(r.v.excess_pct) }),
        el('td', { class: 'num r', text: age(r.v.age) }),
        el('td', { class: 'num r', text: money(r.v.per_1k) }),
        el('td', { class: 'val' }, el('b', { class: 'num', text: money(r.v.implied) }), rangeBar(r.v),
          el('span', { class: 'sub num', text: money(r.v.low) + ' – ' + money(r.v.high) }))
      ));
    });
    return el('div', { class: 'panel' }, el('div', { class: 'scroll' }, el('table', { class: 'board' },
      el('caption', { text: 'Pre-token protocols ranked by implied value. Select a row for its valuation and farm plan.' }),
      el('thead', null, el('tr', null,
        th('rank', '#', 'num'), th('name', 'Protocol'), th('tvl', 'TVL', 'r'), th('growth', '7d vs market', 'r'),
        th('age', 'Age, no token', 'r'), th('per1k', 'Value per $1k TVL', 'r'), th('rank', 'Implied value and range'))),
      body)));
  }

  function boardView() {
    var top = R.rows[0];
    var list = filtered();
    var cover = S.watchlist.filter(function (s) { return R.rows.some(function (r) { return r.slug === s; }); }).length;
    return [
      el('section', { class: 'hero' },
        el('div', null,
          el('h1', { text: R.rows.length + ' pre-token protocols, ranked by what they would be worth at launch' }),
          el('p', { class: 'lede', text: 'Implied value prices each protocol like the ' + R.comps.length + ' live tokens in this snapshot: a size curve fitted on their market caps, adjusted for business family and category, nudged by growth against the market and by how long the TVL has stayed with no token. Same function for every row, no names.' })),
        el('div', { class: 'kpis' },
          kpi('Watchlist covered', cover + ' / ' + S.watchlist.length, 'every slug, plus ' + (R.rows.length - cover) + ' more'),
          kpi('Highest implied value', money(top.v.implied), top.name),
          kpi('Market 7d median', pct(R.context.market_change), 'growth is scored against this'),
          kpi('Model check', x(CHECK.model.median_error_x), 'median miss on ' + CHECK.n + ' live tokens; radar-2 ' + x(CHECK.baseline.median_error_x)))),
      controls(list.length),
      table(list)
    ];
  }

  // -- the model check

  function checkView() {
    var m = CHECK.model, b = CHECK.baseline;
    var row = function (label, mine, base, better) {
      return el('tr', null, el('th', { scope: 'row', text: label }), el('td', { class: 'num r strong', text: mine }), el('td', { class: 'num r', text: base }), el('td', { class: 'r ' + (better ? 'pos' : 'neg'), text: better ? 'radar-3 better' : 'radar-2 better' }));
    };
    var fams = Object.keys(R.families).sort(function (p, q) { return R.families[q].n - R.families[p].n; });
    return [
      el('section', { class: 'hero' }, el('div', null,
        el('h1', { text: 'How implied value is computed, and how well it prices the tokens that trade' }),
        el('p', { class: 'lede', text: 'Each live token is valued with its own price left out of the fit, then compared with its real market cap. The same test runs on radar-2, the flat category-median model this replaces.' }))),
      el('div', { class: 'grid2' },
        el('section', { class: 'panel pad' }, el('h2', { text: 'The formula' }),
          el('ol', { class: 'formula' },
            el('li', null, el('b', { text: 'Size curve. ' }), 'log10(value) = ' + R.curve.a.toFixed(3) + ' + ' + R.curve.b.toFixed(3) + ' × log10(TVL), Theil–Sen fit on ' + R.comps.length + ' live tokens. A slope under 1 means each extra dollar of TVL is worth less: one flat ratio overprices the largest protocols.'),
            el('li', null, el('b', { text: 'Family and category. ' }), 'Each live token’s distance from the curve, winsorised at the 10th and 90th percentile, is pooled by family (shrink ' + R.model.family_shrink + ') then category (shrink ' + R.model.category_shrink + '): a level with n peers moves n / (n + shrink) of the way to their mean.'),
            el('li', null, el('b', { text: 'Growth vs market. ' }), 'The 7-day change minus the market median (' + pct(R.context.market_change) + '), as a log return capped at 2×, weighted by TVL / (TVL + ' + money(S.floor_usd / 2) + '), times ' + R.model.growth_weight + '.'),
            el('li', null, el('b', { text: 'Durability. ' }), R.model.durability_floor + ' + ' + (1 - R.model.durability_floor).toFixed(1) + ' × (1 − e^(−age / ' + R.model.durability_days + ')). An unlisted age uses the pre-token median, ' + R.context.median_age + ' days.'),
            el('li', null, el('b', { text: 'Range. ' }), 'The middle half of live tokens’ leftover residuals: ' + x(Math.pow(10, R.curve.band[0])) + ' to ' + x(Math.pow(10, R.curve.band[1])) + ' around the estimate.')),
          el('p', { class: 'sub', text: 'Growth and durability are bounded priors, not fitted: the check found no reliable link between price and 7-day change or listing age among live tokens, so together they move a value by ×0.5 to ×1.4 at most. Bridges and liquid-staking receipts are left off unless the watchlist names them.' })),
        el('section', { class: 'panel pad' }, el('h2', { text: 'Leave-one-out check on ' + CHECK.n + ' live tokens' }),
          el('table', { class: 'mini' },
            el('thead', null, el('tr', null, el('th', { text: 'Measure' }), el('th', { class: 'r', text: 'radar-3' }), el('th', { class: 'r', text: 'radar-2' }), el('th', { class: 'r', text: '' }))),
            el('tbody', null,
              row('Median miss (lower is better)', x(m.median_error_x), x(b.median_error_x), m.median_error_x <= b.median_error_x),
              row('Within 3× of market cap', Math.round(m.within_3x * 100) + '%', Math.round(b.within_3x * 100) + '%', m.within_3x >= b.within_3x),
              row('Rank correlation', m.rank_corr.toFixed(2), b.rank_corr.toFixed(2), m.rank_corr >= b.rank_corr))),
          el('p', { class: 'sub', text: 'Token prices are noisy against TVL, so no TVL model is exact. The test shows the size curve and pooled comparables track the market better than a flat ratio, measured the same way on the same snapshot.' }))),
      el('section', { class: 'panel pad' }, el('h2', { text: 'The size curve' }), chart(null)),
      el('section', { class: 'panel pad' }, el('h2', { text: 'Family comparables' }),
        el('table', { class: 'mini' },
          el('thead', null, el('tr', null, el('th', { text: 'Family' }), el('th', { class: 'r', text: 'Live tokens' }), el('th', { class: 'r', text: 'Factor on the curve' }), el('th', { text: 'Categories (live tokens)' }))),
          el('tbody', null, fams.map(function (f) {
            var cats = R.categories.filter(function (c) { return c.family === f; }).map(function (c) { return c.category + ' ' + c.n; }).join(', ');
            return el('tr', null, el('td', { text: f }), el('td', { class: 'num r', text: String(R.families[f].n) }), el('td', { class: 'num r', text: x(R.families[f].factor) }), el('td', { class: 'sub', text: cats }));
          }))))
    ];
  }

  // -- live tokens, kept apart

  function liveView() {
    var list = R.comps.map(function (p, i) { return { p: p, model: CHECK.predictions[i] }; })
      .sort(function (a, b) { return b.p.mcap_usd - a.p.mcap_usd; });
    return [
      el('section', { class: 'hero' }, el('div', null,
        el('h1', { text: R.comps.length + ' live tokens: the market’s own prices' }),
        el('p', { class: 'lede', text: 'These protocols already trade, so their market cap is a fact. They never enter the pre-token ranking; they are the comparables that price it. The model column is each one valued without its own price.' }))),
      el('div', { class: 'panel' }, el('div', { class: 'scroll' }, el('table', { class: 'board' },
        el('thead', null, el('tr', null, el('th', { text: 'Protocol' }), el('th', { class: 'r', text: 'TVL' }), el('th', { class: 'r', text: 'Market cap' }), el('th', { class: 'r', text: 'Model, own price left out' }), el('th', { class: 'r', text: 'Market / model' }))),
        el('tbody', null, list.map(function (o) {
          var ratio = o.p.mcap_usd / o.model;
          return el('tr', { class: 'static' },
            el('td', null, el('b', { text: o.p.name }), el('span', { class: 'sub', text: (o.p.category || 'Other') + ' · ' + M.familyOf(o.p.category) })),
            el('td', { class: 'num r', text: money(o.p.tvl_usd) }), el('td', { class: 'num r strong', text: money(o.p.mcap_usd) }),
            el('td', { class: 'num r', text: money(o.model) }),
            el('td', { class: 'num r ' + (ratio >= 1 / 3 && ratio <= 3 ? '' : 'neg'), text: x(ratio) }));
        }))))) ];
  }

  // -- one protocol's page

  function detailView(r) {
    var v = r.v, plan = M.plan(r, R.context);
    var steps = [
      ['Size curve at ' + money(r.tvl_usd) + ' TVL', money(v.curve_value), 'What a live token of this TVL is worth on the fitted curve.'],
      [r.family + ' family', x(v.family_factor), 'Pooled from ' + tokens((R.families[r.family] || { n: 0 }).n) + ' in the family.'],
      [(r.category || 'Other') + ' category', x(v.category_factor), 'Pooled from ' + tokens((R.categories.filter(function (c) { return c.category === r.category; })[0] || { n: 0 }).n) + ', shrunk hard when few.'],
      ['Growth vs market', x(v.growth_factor), '7-day ' + pct(r.change_7d) + ' against a market ' + pct(R.context.market_change) + ': ' + pct(v.excess_pct) + ' excess, trusted ' + Math.round(v.trust * 100) + '% at this size.'],
      ['Durability', x(v.durability), v.age === null ? 'No listing date: the pre-token median of ' + R.context.median_age + ' days is used.' : age(v.age) + ' listed with no token.']
    ];
    var peers = M.peers(R, r, 4);
    return [
      el('nav', { class: 'crumbs' }, el('button', { type: 'button', class: 'link', text: '← Back to the board', onclick: function () { go({ p: null }); } })),
      el('section', { class: 'hero detail' },
        el('div', null,
          el('p', { class: 'eyebrow' }, 'Rank ' + r.rank + ' of ' + R.rows.length + ' ', segChip(r.segment)),
          el('h1', { text: r.name }),
          el('p', { class: 'lede', text: (r.category || 'Other') + ' · ' + r.family + ' · ' + (r.chains.join(', ') || 'no chain listed') })),
        el('div', { class: 'kpis' },
          kpi('Implied value', money(v.implied), 'range ' + money(v.low) + ' to ' + money(v.high)),
          kpi('TVL', money(r.tvl_usd), '7-day ' + pct(r.change_7d)),
          kpi('Value per $1k TVL', money(v.per_1k), 'implied value / TVL × 1,000'),
          kpi('Age with no token', age(v.age), r.listed_at ? 'listed ' + r.listed_at : 'no listing date'))),
      el('div', { class: 'grid2' },
        el('section', { class: 'panel pad' }, el('h2', { text: 'How the number is built' }),
          el('ol', { class: 'build' }, steps.map(function (s) {
            return el('li', null, el('div', { class: 'line' }, el('span', { text: s[0] }), el('b', { class: 'num', text: s[1] })), el('p', { class: 'sub', text: s[2] }));
          }), el('li', { class: 'total' }, el('div', { class: 'line' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: money(v.implied) }))))),
        el('section', { class: 'panel pad' }, el('h2', { text: 'Closest listed peers' }),
          el('p', { class: 'sub', text: 'Live tokens in the same family nearest in TVL: what the market pays for a business like this.' }),
          el('table', { class: 'mini' }, el('thead', null, el('tr', null, el('th', { text: 'Peer' }), el('th', { class: 'r', text: 'TVL' }), el('th', { class: 'r', text: 'Market cap' }), el('th', { class: 'r', text: 'Per $1k TVL' }))),
            el('tbody', null, peers.map(function (p) {
              return el('tr', null, el('td', null, el('b', { text: p.name }), el('span', { class: 'sub', text: p.category })), el('td', { class: 'num r', text: money(p.tvl_usd) }), el('td', { class: 'num r', text: money(p.mcap_usd) }), el('td', { class: 'num r', text: money(p.mcap_usd / p.tvl_usd * 1000) }));
            }))),
          chart(r.slug))),
      el('section', { class: 'panel pad' },
        el('div', { class: 'planhead' }, el('h2', { text: 'Farm plan' }),
          el('div', { class: 'tags' },
            el('span', { class: 'tag', text: 'Capital ' + money(plan.capital) }),
            el('span', { class: 'tag', text: 'Fees about ' + money(plan.fees) }),
            plan.idle > 0 ? el('span', { class: 'tag', text: 'Forgone yield ' + money(plan.idle) }) : null,
            el('span', { class: 'tag', text: 'Hold ' + plan.hold + ' days' }),
            el('span', { class: 'tag', text: 'Your time ' + (plan.minutes / 60).toFixed(1) + ' h' }))),
        el('ol', { class: 'steps' }, plan.steps.map(function (s) {
          return el('li', null, el('p', { text: s.text }), el('div', { class: 'tags' }, el('span', { class: 'tag cost', text: 'Cost: ' + s.cost }), el('span', { class: 'tag time', text: 'Time: ' + s.time })));
        })),
        el('p', { class: 'sub', text: 'Fees are estimates for ' + (r.chains[0] || 'the main chain') + ' in late 2026, not quotes. No airdrop is promised: a plan for a protocol without a points programme is a bet on a future announcement.' }))
    ];
  }

  // -- render

  function render() {
    var row = state.p ? R.rows.filter(function (r) { return r.slug === state.p; })[0] : null;
    var body = row ? detailView(row) : state.view === 'check' ? checkView() : state.view === 'live' ? liveView() : boardView();
    app.textContent = '';
    app.appendChild(el('div', { class: 'shell' }, header(), el('main', { id: 'main' }, body),
      el('footer', { class: 'foot', text: 'Source: ' + S.source + '. Implied value is a model estimate from the snapshot, not a price or a promise; nothing here is financial advice.' })));
    app.setAttribute('aria-busy', 'false');
  }

  readHash();
  render();
  window.addEventListener('hashchange', function () { state = { view: 'board', p: null, q: '', seg: 'all', fam: 'all', chain: 'all', sort: 'rank', dir: 1 }; readHash(); render(); window.scrollTo(0, 0); });
})();
