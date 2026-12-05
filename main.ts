// btc-ledger-bot: dip-buy scalp for the make.fun "BTC Ledger" competition (harness btc-ledger/v1,
// protocol agent-fun/btc-ledger/v1). One file, no imports, erasable TypeScript; the grader runs
// `node /bot/main.ts`.
//
// Protocol: stdin carries one JSON candle per line
//   {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
// Prices are integer strings in pBTC per whole unit; universe ETH, SOL, RAY, one line per asset per
// 15-minute step. Every input line is answered with exactly one JSON line:
//   {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}   (N integer 20..100)
// An order decided on an asset's line fills at the open of that asset's next candle. Lines are split
// on "\n" only; a line that cannot be read is answered hold; stdin is read to EOF, then exit.
//
// Strategy (deterministic, integer-exact, no float, no randomness, no wall clock, no network):
//   - Per asset: keep the last 200 closes (BigInt) with rolling sums for SMA24/SMA96 maintained
//     incrementally (add the new close, subtract the one leaving each window) and a clock =
//     candles seen for that asset. The rolling sums are exact BigInt, identical to re-summing.
//   - Fill inference: a pending order fills only when the asset's next line has t == t_order + 900000;
//     the entry price is that line's open. A later t means the order was rejected, state unchanged.
//   - Entry (flat in that asset, no position open anywhere counting pending buys, >= 8 candles since
//     the last exit fill, >= 96 closes): buy 20% when close <= SMA24 * 993/1000 (a 0.7% dip under the
//     short average) and close > SMA96 (long trend up). Compared by BigInt cross-multiplication.
//   - Exit (sell 100%): take profit at +1.0% vs entry, stop loss at -0.8%, or 48 candles held.
//   - Fallback: if no order has filled yet and ETH's clock reaches 240 with ETH flat and nothing
//     pending, buy ETH 20% so the entry clears the one-filled-trade bar; that position exits on the
//     same TP/SL with a 24-candle max hold.

const STEP_MS = 900_000;
const BUY_PCT = 20;
const SELL_PCT = 100;
const SMA_SHORT = 24;
const SMA_LONG = 96;
const HISTORY_MAX = 200;
const COOLDOWN = 8;
const MAX_HOLD = 48;
const FALLBACK_MAX_HOLD = 24;
const FALLBACK_CLOCK = 240;
const HOLD = { action: 'hold' } as const;

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  fallback: boolean;
}

interface AssetState {
  clock: number;
  closes: bigint[];
  sum24: bigint;
  sum96: bigint;
  held: boolean;
  entry: bigint;
  entryClock: number;
  entryFallback: boolean;
  pending: Pending | null;
  lastExitClock: number;
}

const states = new Map<string, AssetState>();
let fills = 0;

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = {
      clock: 0,
      closes: [],
      sum24: 0n,
      sum96: 0n,
      held: false,
      entry: 0n,
      entryClock: -1,
      entryFallback: false,
      pending: null,
      lastExitClock: -1_000_000_000,
    };
    states.set(asset, s);
  }
  return s;
}

function openPositions(): number {
  let n = 0;
  for (const s of states.values()) {
    if (s.held || (s.pending !== null && s.pending.side === 'buy')) n++;
  }
  return n;
}

function anyPending(): boolean {
  for (const s of states.values()) {
    if (s.pending !== null) return true;
  }
  return false;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }

  const s = stateFor(asset);
  s.clock++;
  const openPx = BigInt(open);
  const closePx = BigInt(close);

  // Resolve the order decided on this asset's previous line: it filled at this candle's open only
  // when this line is the very next step; a later t means it was rejected and nothing changed.
  if (s.pending !== null && (t as number) === s.pending.t + STEP_MS) {
    if (s.pending.side === 'buy') {
      s.held = true;
      s.entry = openPx;
      s.entryClock = s.clock;
      s.entryFallback = s.pending.fallback;
    } else {
      s.held = false;
      s.lastExitClock = s.clock;
    }
    fills++;
  }
  s.pending = null;

  // Rolling sums: add the new close, subtract the close leaving each window, then bound memory.
  s.closes.push(closePx);
  s.sum24 += closePx;
  s.sum96 += closePx;
  const nCloses = s.closes.length;
  if (nCloses > SMA_SHORT) s.sum24 -= s.closes[nCloses - SMA_SHORT - 1];
  if (nCloses > SMA_LONG) s.sum96 -= s.closes[nCloses - SMA_LONG - 1];
  if (nCloses > HISTORY_MAX) s.closes.shift();

  if (s.held) {
    const tp = closePx * 1000n >= s.entry * 1010n;
    const sl = closePx * 1000n <= s.entry * 992n;
    const maxHold = s.entryFallback ? FALLBACK_MAX_HOLD : MAX_HOLD;
    const timed = s.clock - s.entryClock >= maxHold;
    if (tp || sl || timed) {
      s.pending = { side: 'sell', t: t as number, fallback: false };
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Fallback: guarantee at least one filled trade before the window runs out.
  if (fills === 0 && asset === 'ETH' && s.clock >= FALLBACK_CLOCK && !anyPending()) {
    s.pending = { side: 'buy', t: t as number, fallback: true };
    return { action: 'buy', pct: BUY_PCT };
  }

  if (openPositions() >= 1) return HOLD;
  if (s.clock - s.lastExitClock < COOLDOWN) return HOLD;
  if (s.closes.length < SMA_LONG) return HOLD;

  const sum24 = s.sum24;
  const sum96 = s.sum96;
  const dip = closePx * 1000n * 24n <= sum24 * 993n;
  const trendUp = closePx * 96n > sum96;
  if (dip && trendUp) {
    s.pending = { side: 'buy', t: t as number, fallback: false };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
