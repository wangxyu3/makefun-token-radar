# Token Radar — every protocol accounted for

[![Token Radar bounty on make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![Leaderboard rank](https://make.fun/badge/token-radar-01/wangxyu3/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/wangxyu3/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

All **758 protocols** have a place in the snapshot. The board ranks **226 pre-token protocols** from 40 watchlist entries and 186 early projects. Another 402 have live token records. Exclusions cover 56 centralised exchanges, 11 versioned protocols and 63 wrapped, bridged, staked or otherwise ineligible products.

## How to read the board

- **Conditional value** estimates market cap if a token trades. Each run refits a size curve on token-bearing peers using TVL and seven-day growth. Held-out folds across two seeds measure error.
- **Launch odds** reflect how often similar protocols have recorded token markers. A ridge logistic model uses category, age, TVL, chain breadth, growth and name markers. Five-fold and walk-forward tests report Brier score and AUC. The snapshot cannot establish when a token will launch.
- **Farm plans** give each ranked protocol six costed steps, separating capital from the gas budget and showing days committed. Odds-weighted value refers to protocol valuation, not a wallet payout.

The dashboard’s method section shows validation metrics computed from the snapshot at run time.

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

<sub>Built for the [Token Radar bounty on make.fun](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01).</sub>
