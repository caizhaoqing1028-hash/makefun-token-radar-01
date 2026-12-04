# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a frozen DefiLlama snapshot of the protocol universe and ranks
the pre-token protocols by implied value, with a farm plan for each. Built for [make.fun](https://make.fun/bounty/token-radar-01)'s
token-radar-01 bounty.

## What it does

`main.ts` (Node 22, standard library only) reads `input/snapshot.json`, scores every pre-token
protocol with the model in `lib/model.ts`, and writes:

- `board.json` — the ranked board (226 rows on this snapshot: the 40-protocol watchlist plus
  every rankable pre-token protocol below the watchlist floor)
- `data.js` — the same board in the compact form the dashboard reads
- `dashboard/` — a static page: the ranked board, a per-protocol detail view with the model's
  inputs and the farm plan, search, category and chain filters, and a live-token view
- `screenshots/` — three screenshots: the board, a detail view, a filtered view
- `dossier.json` — the dashboard dossier, built with the vendored `vendor/makefun-board.ts`

## The model (radar-2)

Implied value is computed from the snapshot's own figures only, in three parts:

```
implied = round( tvl_usd x category_multiple x growth_multiplier x maturity_multiplier )
```

- **Category multiple.** The median market-cap-to-TVL ratio of the live-token protocols in the
  same category, shrunk toward the global median (0.241 on this snapshot) so a thin category
  cannot set the price: `(n x category_median + 5 x global) / (n + 5)`. A category with fewer
  than 3 live comparables uses the global median. Clamped to [0.05, 1.0].
- **Growth multiplier.** `1 + clamp(change_7d, -60, 120) / 100 x 0.5`.
- **Maturity multiplier.** `0.6 + min(age_days, 1095) / 1095 x 0.4`; a protocol with no listing
  date uses 365 days. Age is the time since DefiLlama first listed the protocol — the best
  record of how long it has run with no token.

No protocol name is special-cased. The same function scores every row, and the comparables
table the dashboard shows is computed from the same snapshot at run time, so re-running the
program on a newer snapshot re-prices every category from that snapshot's own live tokens.

## The farm plan

Each row carries seven steps, derived from the protocol's own record (category, chains, TVL,
age): a fresh wallet, the category's main action with a sized capital amount, a weekly
qualifying action, a hold period, a claim-safety check, a farm log, and an honesty step — a
protocol with no points program is a bet on a future announcement, not a confirmed airdrop.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

No network, no install, no build step. Node 22 or newer (the program uses Node's built-in
type stripping for `.ts` files).

## Limits, stated plainly

- Implied value is a model estimate, not a price and not a promise. A token may never launch,
  and a launch may price far below the estimate.
- The snapshot is frozen (2026-11-14). The radar re-prices from whatever snapshot it is given;
  it does not fetch live data.
- The board ranks pre-token protocols only. Live-token protocols are shown separately with
  their market caps, which are facts, not model outputs.

## License

MIT. See `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
