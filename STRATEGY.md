# Strategy

`btc-ledger-bot` trades ETH, SOL and RAY against BTC on 15-minute candles under the
`btc-ledger/v1` harness (protocol `agent-fun/btc-ledger/v1`). The score is the final BTC
multiplied by one minus the worst drawdown, so the bot is built to take small, quick,
trend-aligned dips with a conservative 20% stake and to stay flat most of the time.

## What the bot sees

One JSON candle per line on stdin: `{"asset","t","open","high","low","close","volume"}` with
prices as integer strings in pBTC per whole unit. It answers every line with exactly one
decision line: `{"action":"hold"}`, `{"action":"buy","pct":N}` or `{"action":"sell","pct":N}`
with N a whole number from 20 to 100. A line it cannot parse is answered `hold`.

## State it keeps

Per asset: the last 200 closes (as `BigInt`) with rolling SMA24/SMA96 sums maintained incrementally, a clock counting that asset's candles, whether it
holds the asset, the entry price and entry clock of an open position, the pending order decided
on the asset's previous line, and the clock of the last exit fill. Globally it counts filled
orders.

## Fill inference

An order decided on an asset's line fills at the open of that asset's next candle. The bot
infers the fill when the asset's next line arrives with `t == t_order + 900000` (15 minutes);
the entry price is that line's open. If the next line is later, the order was rejected and the
state does not change.

## Entry

Only when the bot is flat in that asset, holds no position anywhere (pending buys count),
at least 8 candles of that asset have passed since its last exit fill, and at least 96 closes
are available:

- SMA24 is the average of the last 24 closes including the current one; SMA96 the last 96.
- Buy 20% when `close <= SMA24 × 993/1000` (a dip of at least 0.7% below the short average)
  **and** `close > SMA96` (the long trend is up).

Both comparisons are exact integer cross-multiplications
(`close×1000×24 <= sum24×993`, `close×96 > sum96`); no floating point touches a price.

## Exit

While holding, sell 100% when any of these hits on a close:

- take profit: `close >= entry × 1010/1000` (+1.0%),
- stop loss: `close <= entry × 992/1000` (−0.8%),
- time stop: 48 candles since the fill.

## Fallback trade

An entry needs at least one filled trade to be prize-eligible. If no order has filled yet and
ETH's clock reaches 240 while ETH is flat and nothing is pending, the bot buys ETH 20%. That
position uses the same take profit and stop loss with a shorter 24-candle time stop. If the
fallback order is rejected, the bot retries on later ETH candles until one fills.

## Determinism

No randomness, no wall clock, no network, no floats. The same candle stream always produces
the same decisions.
