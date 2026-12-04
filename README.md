# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/caizhaoqing1028-hash/makefun-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it reads a frozen DefiLlama snapshot of the protocol universe and ranks
the pre-token protocols by implied value, with a costed farm plan for each. Built for [make.fun](https://make.fun/bounty/token-radar-01)'s
token-radar-01 bounty.

## What it does

`main.ts` (Node 22, standard library only) reads `input/snapshot.json`, ranks every pre-token
protocol with the radar-3 model, refuses to write a board the gate would reject, and writes:

- `board.json`: the ranked board. On the 2026-11-14 snapshot that is 198 rows: all 40 watchlist
  slugs, 19 pre-token protocols above the $50M floor that the watchlist leaves out, and 139
  smaller ones. Each row carries its implied value, its low/high range, every model input and
  nine farm steps with their cost and time.
- `data.js`: the snapshot as one script, so the page needs no fetch and no network.
- `dashboard/`: a static page. The board (sortable, searchable, filtered by segment, business
  family and chain), a model check, the live tokens kept apart, and one detail page per protocol
  that shows how its number is built, its closest listed peers and its farm plan.
- `screenshots/`: the board, a detail page, a filtered board and the model check.
- `dossier.json`: the dashboard dossier, built with the vendored `vendor/makefun-board.ts`.

**One model, one file.** The model lives in `dashboard/model.js`. The page loads it with a script
tag, and `lib/model.ts` runs the very same file through `node:vm` to write `board.json`. The board
file, the page and the screenshots cannot disagree, and the code a reader of the dashboard sees is
the code that ranked the board.

## The model (radar-3)

Only snapshot numbers go in (TVL, market cap of live tokens, 7-day change, listing date,
category). No protocol name appears in the code. Live tokens are the comparables and never
enter the ranking; pre-token protocols are the board.

```
implied = curve(TVL) x family factor x category factor x growth factor x durability factor
```

1. **Size curve.** `log10(mcap) = 3.013 + 0.526 x log10(TVL)`, a Theil-Sen fit on the 119 live
   tokens with a market cap. The slope is well under 1: each extra dollar of TVL is worth less,
   so the flat ratio radar-2 used overpriced the largest protocols (Steakhouse Financial was
   $535M under radar-2, $82M under radar-3).
2. **Family and category.** Each live token's distance from the curve, winsorised at the 10th
   and 90th percentile, is pooled by business family (shrink 4) and then by category (shrink 12).
   A level with n peers moves n / (n + shrink) of the way to their mean, so a category with one
   live token barely moves a price.
3. **Growth vs market.** The 7-day change minus the market median (-8.2% this week), as a log
   return capped at 2x, trusted by size (TVL / (TVL + $25M)), times 0.5.
4. **Durability.** `0.7 + 0.3 x (1 - e^(-age / 365))`: TVL that has stayed for years with no
   token is stickier than TVL that arrived last month.
5. **Range.** The middle half of the live tokens' leftover residuals, about x0.34 to x3.1
   around the estimate.

Parts 1 and 2 are fitted to market caps. Parts 3 and 4 are bounded priors: among the live
tokens neither 7-day growth nor listing age predicts price, so together they move a value by
x0.5 to x1.4 at most. Bridges and liquid-staking receipts are left off unless the watchlist
names them.

**Checked against the market.** Every live token is valued with its own price left out of the
fit and compared with its real market cap, beside radar-2 measured the same way:

| Leave-one-out, 119 live tokens | radar-3 | radar-2 |
| --- | --- | --- |
| Median miss | x3.28 | x4.96 |
| Within 3x of market cap | 45% | 34% |
| Rank correlation | 0.41 | 0.38 |

No TVL model is exact, because token prices are noisy against TVL. The dashboard's Model check
view recomputes this table from the snapshot every time it loads.

## The farm plan

Nine steps per protocol, from its own record (category, first chain, TVL, age). Each step has an
action, a cost and a time:

1. a fresh wallet for the chain, funded with $1,000 where fees are dollars, $250 where they are cents;
2. a check on DefiLlama that TVL still matches the snapshot, and a read of the docs for points, minimums and KYC;
3. to 6. the category's own moves: the position, a second action, a weekly habit and a risk rule
   (a vault, a lending market, a DEX pool, a perp account, a CDP, a stake, an RWA mint and so on);
7. exit triggers taken from the snapshot (TVL down 30%, a token with nothing for depositors);
8. a hold of 45 to 90 days depending on age, then exit;
9. the whole bill: capital at risk, fees, forgone yield at 4% and hours of your time.

No airdrop is promised. A protocol with no points programme is a bet on a future announcement.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

No network, no install, no build step. Node 22 or newer (the program uses Node's built-in
type stripping for `.ts` files). Open `out/dashboard/index.html` in a browser; the page loads
`../data.js`, so open it from the output folder.

## Limits, stated plainly

- Implied value is a model estimate, not a price and not a promise. A token may never launch,
  and a launch may price far below the estimate.
- The snapshot is frozen (2026-11-14). The radar re-prices from whatever snapshot it is given;
  it does not fetch live data.
- Fees in the farm plans are late-2026 estimates per chain, not quotes.

## License

MIT. See `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
