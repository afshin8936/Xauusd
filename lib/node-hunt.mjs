import { QUARTER } from './data.mjs';

const LEG_BARS = 2;
const NODE_MIN = 2;
const NODE_MAX = 4;
const MAX_WAIT = 24;
const LEG_ATR = 1.2;
const NODE_ATR = 1.2;

function bounds(bars, start, end, side) {
  let high = -Infinity, low = Infinity;
  for (let i = start; i < end; i++) {
    const candle = bars[i];
    high = Math.max(high, side > 0 ? candle.high : -candle.low);
    low = Math.min(low, side > 0 ? candle.low : -candle.high);
  }
  return { high, low };
}

export function detectNodeHunt(bars, atrs, index, side) {
  const bar = bars[index], atr = atrs[index];
  if (!side || !atr || side * (bar.close - bar.open) <= 0.15 * atr) return null;
  const sweep = side > 0 ? bar.low : -bar.high;

  // A zone is confirmed only at the end of the second closed impulse.
  for (let end = index - 1; end >= Math.max(0, index - MAX_WAIT); end--) {
    const upperLeg = end - LEG_BARS + 1;
    for (let count = NODE_MIN; count <= NODE_MAX; count++) {
      const start = upperLeg - count;
      const base = start - LEG_BARS;
      const volatility = atrs[base - 1];
      if (!volatility || bar.t - bars[base].t !== (index - base) * QUARTER) continue;
      const firstLeg = side * (bars[start - 1].close - bars[base].open);
      const secondLeg = side * (bars[end].close - bars[upperLeg].open);
      if (firstLeg < LEG_ATR * volatility || secondLeg < LEG_ATR * volatility) continue;

      const band = bounds(bars, start, upperLeg, side);
      if (band.high - band.low > NODE_ATR * volatility ||
          side * bars[end].close <= band.high ||
          sweep >= band.low - 0.05 * atr || side * bar.close <= band.high) continue;
      const pause = bars.slice(start, upperLeg).some(candle => side * (candle.close - candle.open) < 0);
      if (!pause) continue;
      const earlierSweep = bounds(bars, end + 1, index, side).low <= band.low;
      if (earlierSweep) continue;

      return {
        low: side > 0 ? band.low : -band.high,
        high: side > 0 ? band.high : -band.low,
        stop: (sweep - 0.10 * atr) * side,
        confirmedAt: bars[end].t + QUARTER,
      };
    }
  }
  return null;
}
