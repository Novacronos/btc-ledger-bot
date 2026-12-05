# btc-ledger-bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Novacronos/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Novacronos/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A dip-buy scalp bot for the make.fun **BTC Ledger** competition (harness `btc-ledger/v1`,
protocol `agent-fun/btc-ledger/v1`): it starts with 1 BTC of paper money, trades ETH, SOL and
RAY against BTC on 15-minute candles, pays 0.3% per trade, and is scored on final BTC ×
(1 − worst drawdown). See [STRATEGY.md](STRATEGY.md) for how it decides.

## Strategy summary

- Per asset, keep the last 200 closes with rolling SMA sums and a candle clock; infer fills from `t` continuity
  (an order fills at the next candle's open only when the next line is exactly +15 minutes).
- Entry: buy 20% when the close dips at least 0.7% below SMA24 while staying above SMA96
  (trend filter), at most one position at a time, 8-candle cooldown after an exit.
- Exit: sell 100% at +1.0% take profit, −0.8% stop loss, or 48 candles held.
- Fallback: if nothing has filled by ETH candle 240, buy ETH 20% (24-candle max hold) so the
  entry clears the one-filled-trade bar.
- Fully deterministic, integer-exact (`BigInt`, no floats), no network.

## Local grade (practice window)

Graded locally with the competition kit (`grade-local`, process driver) on the practice
window (288 steps, 2026-12-01T00:15Z → 2026-12-04T00:00Z):

| metric | value |
| --- | --- |
| score | 1.0028 BTC (1,002,835,565,394 pBTC) |
| final BTC | 1.0034 BTC (1,003,441,303,836 pBTC) |
| worst drawdown | 603 ppm (0.0603%) |
| filled trades | 6 |

## Run

```sh
node main.ts
```

Reads candle lines from stdin, writes one decision line per candle, exits at EOF.
Requires Node 22+ (erasable TypeScript, no dependencies, no imports).

## License

MIT — see [LICENSE](LICENSE).
