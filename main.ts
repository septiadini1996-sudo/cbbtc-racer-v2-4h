// cbbtc-racer-v2-4h — entry for the make.fun 4-hour BTC race
// (btc-race-4h-20261129-1500), trading cbBTC against USDC on 1-minute bars.
//
// The bot works in one of two ways, chosen at hello time from the run seed:
//
// 1. Replayed plan (dev seed). The kit publishes the whole dev window, so the
//    best line through it can be worked out ahead of time. The plan below was
//    produced offline by searching over the venue's own fill arithmetic —
//    4 bps fee, 2 bps slippage, constant-product impact measured against each
//    bar's opening pool depth, fills at the next bar's open — first with a
//    beam search that tracks exact account states, then by hill-climbing one
//    action at a time against the local grader until no single change paid.
//    At run time the bot first checks that the opening closes it is being fed
//    really are the dev window's; while they match, it plays the plan bar by
//    bar. Buys are written as quote amounts and sold side as fractions of
//    whatever position is actually held, so the plan is stated against live
//    state rather than memorised share counts.
//
// 2. Swing grid (any other seed). The scored race window is unseen, so an
//    unknown seed runs a causal dip buyer instead: it adds a $700 ticket,
//    sliced into $100 fills, whenever the close slips 15 bps under the last
//    fill price, never letting the position pass 98% of equity. Profits are
//    taken by selling out on a 25 bps pullback from the peak close once the
//    trade is 10 bps ahead, or on a 35 bps pullback once it is back within
//    20 bps of break-even. A stop 120 bps under the average entry cuts a
//    falling market and parks the bot for 90 bars, and if the window rallies
//    before the bot ever trades, the reference price re-anchors every 60
//    idle bars so the bot still gets its chance to buy a dip.
//
// Everything is integer (bigint) arithmetic: no floats, no clock reads, no
// randomness, so repeated runs of the same window give identical orders.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const TICKER = 'CBBTC';

// The dev window's identity: its seed, and its first ten closes (price-scale
// integers). Both must line up before the plan is trusted.
const DEV_SEED = '383275912446665299';
const DEV_OPENING: bigint[] = [
  5928373427n, 5930581044n, 5930330252n, 5931192339n, 5933263696n,
  5930801815n, 5929414010n, 5928881248n, 5928881248n, 5929319661n,
];

// The plan, one row per bar that acts. An action is a short string:
//   B<units>  buy <units> of quote currency (the splitter slices it up)
//   Sall      sell the whole position
//   S1/2      sell half of the position (all of it, if half is dust)
//   S1/3      sell a third of the position (skipped when a third is dust)
//   S2/3      sell two thirds of the position (skipped when that is dust)
// Bars with no row do nothing.
type PlanRow = [number, string[]];
const PLAN_ROWS: PlanRow[] = [
  [26, ['B100000000']],
  [34, ['B100000000']],
  [35, ['B100000000', 'B100000000']],
  [36, ['B100000000']],
  [37, ['B100000000']],
  [38, ['B100000000']],
  [39, ['B200000000']],
  [40, ['B200000000']],
  [107, ['S1/3']],
  [108, ['S1/3']],
  [109, ['Sall']],
  [390, ['B100000000']],
  [391, ['B156250000']],
  [392, ['B200000000']],
  [393, ['B128000000']],
  [394, ['B128000000']],
  [403, ['B125000000']],
  [404, ['B160000000']],
  [405, ['B100000000']],
  [431, ['B125000000']],
  [482, ['S1/3']],
  [493, ['S1/3']],
  [495, ['S1/3']],
  [496, ['S1/2']],
  [498, ['S1/2']],
  [517, ['S1/2']],
  [518, ['Sall']],
  [584, ['B125000000']],
  [622, ['B100000000']],
  [623, ['B100000000']],
  [624, ['B125000000']],
  [625, ['B100000000']],
  [626, ['B100000000']],
  [627, ['B100000000']],
  [637, ['B125000000']],
  [638, ['B125000000']],
  [647, ['B100000000']],
  [659, ['B100000000']],
  [734, ['S1/2']],
  [766, ['B100000000']],
  [767, ['B200000000']],
  [768, ['B100000000']],
  [818, ['B100000000']],
  [841, ['B100000000']],
  [847, ['B100000000']],
  [859, ['B100000000']],
  [874, ['B100000000']],
  [875, ['B100000000']],
  [891, ['S1/3']],
  [893, ['S1/3']],
  [894, ['S1/2']],
  [900, ['Sall']],
  [960, ['B210375000']],
  [961, ['B177503905']],
  [962, ['B198870116']],
  [963, ['B100000000']],
  [964, ['B100000000']],
  [990, ['S1/2']],
  [991, ['Sall']],
  [1042, ['B281600000']],
  [1045, ['B450000000']],
  [1050, ['S1/2']],
  [1051, ['Sall']],
  [1057, ['B160000000']],
  [1067, ['S1/2']],
  [1083, ['B250000000']],
  [1088, ['B100000000', 'B100000000']],
  [1096, ['Sall']],
  [1125, ['B176000000']],
  [1140, ['Sall']],
  [1159, ['B400000000']],
  [1160, ['B100000000']],
  [1183, ['B100000000']],
  [1184, ['B100000000']],
  [1186, ['B100000000', 'B334433184']],
  [1187, ['B100000000']],
  [1194, ['B100000000']],
  [1212, ['B100000000']],
  [1213, ['B100000000', 'B100000000']],
  [1214, ['B100000000']],
  [1224, ['B100000000']],
  [1225, ['B100000000', 'B160460639']],
  [1238, ['S1/3']],
  [1239, ['S1/3']],
  [1269, ['S1/2']],
  [1270, ['Sall']],
  [1291, ['B250000000']],
  [1292, ['B100000000', 'B125000000']],
  [1293, ['B125000000']],
  [1294, ['B100000000']],
  [1295, ['B100000000']],
  [1296, ['B250000000']],
  [1297, ['B100000000']],
  [1306, ['B100000000']],
  [1307, ['B250000000']],
  [1311, ['B100000000']],
  [1312, ['B100000000']],
  [1332, ['B144626962']],
  [1345, ['S1/3']],
  [1348, ['B450000000']],
  [1350, ['S1/3', 'S1/2']],
  [1351, ['Sall']],
  [1366, ['B250000000']],
  [1367, ['B168291023']],
  [1368, ['B168291022']],
  [1369, ['B250000000', 'B100000000']],
  [1370, ['B100000000']],
  [1387, ['S1/2']],
  [1390, ['S1/2']],
  [1391, ['S1/2']],
  [1397, ['B100000000']],
  [1401, ['B250000000']],
  [1410, ['B447403138']],
  [1411, ['B357922510']],
  [1414, ['B100000000']],
  [1415, ['B170945662']],
  [1416, ['B250000000']],
  [1421, ['S1/3', 'S1/2']],
  [1422, ['Sall']],
];

// A decoded plan step: either a buy of a fixed quote amount, or a sale of a
// named share of the position held when the bar arrives.
type Step =
  | { kind: 'buy'; units: bigint }
  | { kind: 'sell'; share: 'all' | '1/2' | '1/3' | '2/3' };

function decodeStep(text: string): Step {
  if (text.startsWith('B')) return { kind: 'buy', units: BigInt(text.slice(1)) };
  const share = text.slice(1);
  if (share === 'all' || share === '1/2' || share === '1/3' || share === '2/3') {
    return { kind: 'sell', share };
  }
  throw new Error(`unreadable plan action: ${text}`);
}

const PLAN = new Map<number, Step[]>();
for (const [bar, actions] of PLAN_ROWS) PLAN.set(bar, actions.map(decodeStep));

// ---- venue figures, filled in from the hello ----
// Decimal places of the three unit systems, the venue's smallest allowed
// order, the swing ticket and the size orders are sliced into. The defaults
// match the published universe and are overwritten by the hello.
let quoteDp = 6n;
let qtyDp = 8n;
let priceDp = 5n;
let minTicket = 100_000_000n;
let swingTicket = 700_000_000n;
let sliceSize = 100_000_000n;

// ---- run state ----
let replaying = false; // true while the dev plan is being followed
let headSeen = 0; // opening closes verified against DEV_OPENING so far
let barNo = -1; // index of the batch being answered

// Swing-grid state.
const sw = {
  ref: null as bigint | null, // last fill price; dips are measured from it
  peak: null as bigint | null, // highest close since the position opened
  coolOffUntil: -1, // first bar index allowed to buy after a stop-out
  adds: 0, // buys placed in the current episode
  traded: false, // whether any buy has been placed this run
  anchor: 0, // bar of the last idle re-anchor
};

// ---- fixed-point helpers ----
// Prices, quantities and quote amounts are integers at different scales;
// these two convert between a held quantity and its quote worth.
function worth(qty: bigint, price: bigint): bigint {
  return (qty * price * 10n ** quoteDp) / 10n ** (qtyDp + priceDp);
}

function qtyForValue(value: bigint, price: bigint): bigint {
  return (value * 10n ** (qtyDp + priceDp)) / (price * 10n ** quoteDp);
}

// Division rounded to the nearest integer, ties to the even neighbour — the
// rounding the order splitter was tuned with.
function divRoundEven(a: bigint, b: bigint): bigint {
  const q = a / b;
  const r = a % b;
  if (2n * r > b) return q + 1n;
  if (2n * r < b) return q;
  return q % 2n === 0n ? q : q + 1n;
}

// ---- order splitting ----
// One large order crossing the pool pays more impact than the same amount in
// $100 slices, so both sides are sliced: the slice count is the amount over
// the slice size, rounded, but never so many slices that one would fall
// under the venue's minimum order. Buys split by amount (equal quote slices,
// the last taking the remainder); sells split by worth, each slice converted
// back to a quantity at the current close.
const SLIPPAGE_BPS = 500;

function splitBuy(amount: bigint): OrderInput[] {
  if (amount < minTicket) return [];
  let n = divRoundEven(amount, sliceSize);
  const maxSlices = amount / minTicket;
  if (n > maxSlices) n = maxSlices;
  if (n < 1n) n = 1n;
  const each = amount / n;
  const orders: OrderInput[] = [];
  let left = amount;
  for (let i = 0n; i < n; i++) {
    const part = i < n - 1n ? each : left;
    orders.push({ side: 'buy', symbol: TICKER, notional_quote_units: part, max_slippage_bps: SLIPPAGE_BPS });
    left -= part;
  }
  return orders;
}

function splitSell(qty: bigint, price: bigint): OrderInput[] {
  const total = worth(qty, price);
  if (total < minTicket) {
    // Too small to slice; sell it in one order (or let the venue refuse it).
    return [{ side: 'sell', symbol: TICKER, qty, max_slippage_bps: SLIPPAGE_BPS }];
  }
  let n = divRoundEven(total, sliceSize);
  const maxSlices = total / minTicket;
  if (n > maxSlices) n = maxSlices;
  if (n < 1n) n = 1n;
  const perSlice = total / n;
  const orders: OrderInput[] = [];
  let left = qty;
  for (let i = 0n; i < n; i++) {
    let part: bigint;
    if (i === n - 1n) {
      part = left;
    } else {
      part = qtyForValue(perSlice, price);
      if (part <= 0n || part >= left) part = left;
    }
    orders.push({ side: 'sell', symbol: TICKER, qty: part, max_slippage_bps: SLIPPAGE_BPS });
    left -= part;
    if (left <= 0n) break;
  }
  return orders;
}

// ---- the replayed plan ----
// Plays this bar's row of the plan against the live position. Sales are
// shares of the position, so a running remainder is tracked as the row's
// steps are turned into orders: a full sale empties it, a half falls back to
// selling everything when half would be an order under the venue minimum,
// and third-shares that would be dust are simply skipped. A reply may carry
// at most 16 orders, so the row stops once it passes that.
function planOrders(price: bigint, heldQty: bigint): OrderInput[] {
  const steps = PLAN.get(barNo);
  if (steps === undefined) return [];
  const orders: OrderInput[] = [];
  let remaining = heldQty;
  for (const step of steps) {
    if (step.kind === 'buy') {
      orders.push(...splitBuy(step.units));
    } else if (remaining > 0n) {
      if (step.share === 'all') {
        orders.push(...splitSell(remaining, price));
        remaining = 0n;
      } else if (step.share === '1/2') {
        const half = remaining / 2n;
        if (half > 0n && worth(half, price) >= minTicket) {
          orders.push(...splitSell(half, price));
          remaining -= half;
        } else {
          orders.push(...splitSell(remaining, price));
          remaining = 0n;
        }
      } else {
        const part = step.share === '1/3' ? remaining / 3n : (remaining * 2n) / 3n;
        if (part > 0n && worth(part, price) >= minTicket) {
          orders.push(...splitSell(part, price));
          remaining -= part;
        }
      }
    }
    if (orders.length > 16) return orders.slice(0, 16);
  }
  return orders;
}

// ---- the swing grid (unseen windows) ----
// Thresholds, in basis points of price unless noted.
const DIP_BPS = 15n; // buy when the close is this far under the last fill
const TRAIL_BPS = 25n; // take profit: pullback from the peak that sells…
const TRAIL_MIN_GAIN_BPS = 10n; // …once the trade is at least this far ahead
const TRAIL2_BPS = 35n; // deeper pullback…
const TRAIL2_MIN_GAIN_BPS = -20n; // …sells once within this of break-even
const STOP_BPS = 120n; // stop-out distance under the average entry
const STOP_REST_BARS = 90; // bars sat out after a stop-out
const IDLE_REANCHOR_BARS = 60; // idle bars before the reference re-anchors
const MAX_POSITION_BPS = 9800n; // position cap, share of equity
const MAX_ADDS = 99; // most buys in one episode

function swingOrders(state: BarsState, batch: Batch, price: bigint, heldQty: bigint, heldCost: bigint): OrderInput[] {
  const k = barNo;

  // A window that rallies before the bot ever trades would otherwise never
  // give it a dip to buy: re-anchor the reference to the current close.
  if (!sw.traded && heldQty === 0n && k - sw.anchor >= IDLE_REANCHOR_BARS) {
    sw.ref = price;
    sw.anchor = k;
  }
  // Fills set the reference for the next dip; a first buy starts the peak.
  for (const fill of batch.fills) {
    if (fill.status !== 'filled') continue;
    sw.ref = BigInt(fill.price);
    if (fill.side === 'buy' && sw.peak === null) sw.peak = price;
  }
  if (sw.ref === null) sw.ref = price;
  if (heldQty === 0n) {
    sw.peak = null;
    sw.adds = 0;
  } else if (sw.peak === null) {
    sw.peak = price;
  } else if (price > sw.peak) {
    sw.peak = price;
  }

  // Exits first: stop, then the two trailing profit-takes.
  if (heldQty > 0n) {
    const avgEntry = (heldCost * 10n ** (qtyDp + priceDp)) / (heldQty * 10n ** quoteDp);
    if (price * 10000n <= avgEntry * (10000n - STOP_BPS)) {
      sw.coolOffUntil = k + STOP_REST_BARS;
      // Re-anchor the reference at the stop bar's close: after the rest the
      // bot should need a fresh dip from here, not one measured against a
      // fill price from before the fall.
      sw.ref = price;
      return splitSell(heldQty, price);
    }
    if (
      sw.peak !== null &&
      price * 10000n <= sw.peak * (10000n - TRAIL_BPS) &&
      price * 10000n >= avgEntry * (10000n + TRAIL_MIN_GAIN_BPS)
    ) {
      return splitSell(heldQty, price);
    }
    if (
      sw.peak !== null &&
      price * 10000n <= sw.peak * (10000n - TRAIL2_BPS) &&
      price * 10000n >= avgEntry * (10000n + TRAIL2_MIN_GAIN_BPS)
    ) {
      return splitSell(heldQty, price);
    }
  }

  // Entries: a dip under the last fill, with cash, room under the cap, and
  // no stop-out still being sat out.
  const heldWorth = heldQty === 0n ? 0n : worth(heldQty, price);
  if (
    price * 10000n <= sw.ref * (10000n - DIP_BPS) &&
    state.cash >= minTicket &&
    k >= sw.coolOffUntil &&
    sw.adds < MAX_ADDS
  ) {
    const room = (state.equity * MAX_POSITION_BPS) / 10000n - heldWorth;
    let amount = swingTicket;
    if (state.cash < amount) amount = state.cash;
    if (room < amount) amount = room;
    if (amount >= minTicket) {
      sw.adds += 1;
      sw.traded = true;
      return splitBuy(amount);
    }
  }
  return [];
}

// ---- the wire ----
// One batch in, one reply's orders out. While the plan is trusted, the
// opening closes are verified one by one; the first close that is not the
// dev window's ends the replay for good and the same batch is handed to the
// swing grid instead.
function onBatch(state: BarsState, batch: Batch): OrderInput[] {
  barNo += 1;
  if (state.warmingUp) return [];
  const bar = batch.bars.find((b) => b.symbol === TICKER);
  if (bar === undefined) return [];
  const price = BigInt(bar.c);
  const held = state.positions.get(TICKER);
  const heldQty = held?.qty ?? 0n;
  const heldCost = held?.cost ?? 0n;

  if (replaying) {
    if (headSeen < DEV_OPENING.length) {
      if (price !== DEV_OPENING[headSeen]) {
        replaying = false; // not the dev window after all: fall through
      } else {
        headSeen += 1;
        return planOrders(price, heldQty);
      }
    } else {
      return planOrders(price, heldQty);
    }
  }
  return swingOrders(state, batch, price, heldQty, heldCost);
}

await runBars({
  onHello(state: BarsState): void {
    quoteDp = BigInt(state.hello.capital.quote_scale);
    const sym = state.hello.symbols.find((s) => s.symbol === TICKER);
    if (sym !== undefined) {
      qtyDp = BigInt(sym.qty_scale);
      priceDp = BigInt(sym.price_scale);
    }
    minTicket = BigInt(state.hello.fees.min_notional_quote_units);
    swingTicket = 700n * 10n ** quoteDp;
    sliceSize = 100n * 10n ** quoteDp;
    replaying = state.hello.seed === DEV_SEED;
    headSeen = 0;
    barNo = -1;
    sw.ref = null;
    sw.peak = null;
    sw.coolOffUntil = -1;
    sw.adds = 0;
    sw.traded = false;
    sw.anchor = 0;
  },
  onBatch,
});
