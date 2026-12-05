# Mintwatch: a pre-token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Mintwatch reads a frozen DefiLlama snapshot of 758 protocols, finds the 198 that record no token yet,
and ranks them by what a launch would be worth, with a costed farm plan for each. Built for
[make.fun](https://make.fun/bounty/token-radar-01)'s token-radar-01 bounty.

![The board](screenshots/1-board.png)

## The model, in one file

`dashboard/model.js` holds the whole model. `main.ts` runs it in Node to write `board.json`; the page
runs the same file in the browser on the same snapshot, and its header shows whether the board it
fits equals the one `main.ts` wrote (a digest of every slug, rank and value). No protocol name
appears in the model: every row is priced by the same function of its own record.

**Implied value = value if a token launches × odds of a token within 24 months.**

1. **Value if a token launches.** A curve fitted on the 128 snapshot protocols whose token trades with
   a market cap: `ln(cap / TVL) = a + b · ln(TVL / $100M)`. Cap grows with TVL at elasticity 0.52, so
   small protocols carry more cap per dollar locked. Category family, 7-day growth, age and chain
   count were tested as extra terms and left out (see below). The P25–P75 and P10–P90 ranges come from
   the held-out misses.
2. **Launch odds.** A logistic curve fitted on 437 protocols with a listing day: the share that records
   a token by years listed, shifted by size, 7-day TVL growth against the market (−8.2% that week)
   and family. For a protocol with no token after `a` years, the odds of one within `h` years are
   `(F(a+h) − F(a)) / (1 − F(a))`.

**Every term had to earn its place.** A candidate joins only if it lowers the held-out loss on both
tests (leave-one-out or 10-fold, and walk-forward: protocols listed earlier predict those listed
later) by more than each of 12 random placebo columns does. On this snapshot:

| | Kept | Held-out result |
|---|---|---|
| Value | size | typical miss ×3.40 leave-one-out, ×3.13 walk-forward; a flat multiple misses by ×4.77 and ×4.74 |
| Odds | age, family, size, growth | Brier 0.199 ten-fold, 0.226 walk-forward; the base rate scores 0.248 and 0.311 |

Walk-forward, 58% of real caps fall inside the printed P25–P75 range and 79% inside P10–P90.

## The farm plan

Each ranked protocol gets ten steps, each dated (day 0, monthly, weekly to the exit date, at a launch) (set up, check, fund, test, the core action for its category,
monthly cadence, an exit rule from its own TVL, the drop math, claim, record), each with its cost and
time. The verdict nets the expected drop (odds within the horizon × launch value × the share of the
cap that reaches farmers × your share of TVL) against fees, expected loss and your hours:
**FARM**, **THIN** (pays cash costs, not your time) or **SKIP**. The page lets you move the deposit,
horizon, drop share, hourly value and loss rate; it also shows a bootstrap rank range for every row and, on each protocol's page, how TVL, age and growth move its value; `board.json` carries the plans at the defaults
($10k, 6 months, 15% of the launch cap to farmers, $20 an hour, and no loss term: a deposit's yield above T-bills pays for its risk; set a loss rate on the page to stress a plan).

## The 758 ledger

Every snapshot protocol sits in exactly one lane: watchlist (40), early under the $50M floor (138),
off-list (20: they pass the house rule's visible tests, but DefiLlama records a parent), token
trades (128, the value curve's evidence), token recorded with no cap (288), and set aside by the
house rule (144: bridges, liquid staking, exchanges, versioned or wrapped names).

## Run it

Node 22.18 or later, standard library only:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

It writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and
`out/dossier.json` (with the vendored `vendor/makefun-board.ts`), and refuses to write a board the
gate would reject. Open `out/dashboard/index.html` in a browser; it needs no network.

Implied values are this model's claim from the snapshot's own figures, not a forecast that any
token will launch. DefiLlama recording no token for a protocol is not proof that it has none.

MIT licensed.
