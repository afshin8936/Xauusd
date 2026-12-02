import test from 'node:test';
import assert from 'node:assert/strict';
import { QUARTER } from './data.mjs';
import { detectNodeHunt } from './node-hunt.mjs';

const rows = [
  [99, 99.3, 98.8, 99.1],
  [99, 100, 98.9, 99.7], [99.7, 100.8, 99.6, 100.7],
  [100.7, 101.0, 100.1, 100.4], [100.4, 101.0, 100.2, 100.7],
  [100.7, 102, 100.6, 101.8], [101.8, 102.7, 101.7, 102.2],
  [100.5, 101.5, 99.8, 101.2],
];
const candles = rows.map(([open, high, low, close], i) => ({ t: (i + 1) * QUARTER, open, high, low, close }));
const atr = candles.map(() => 1);

test('node hunt requires a closed reclaim of a previously confirmed band', () => {
  const match = detectNodeHunt(candles, atr, 7, 1);
  assert.deepEqual(match, { low: 100.1, high: 101, stop: 99.7, confirmedAt: candles[6].t + QUARTER });
  const noClose = [...candles.slice(0, -1), { ...candles[7], close: 100.9 }];
  assert.equal(detectNodeHunt(noClose, atr, 7, 1), null);
  const extended = [...candles, { ...candles[7], t: candles[7].t + QUARTER }];
  assert.deepEqual(detectNodeHunt(extended, [...atr, 1], 7, 1), match);
  assert.equal(detectNodeHunt(extended, [...atr, 1], 8, 1), null);
});

test('sell mirrors buy and a data gap invalidates the setup', () => {
  const reversed = candles.map(b => ({ t: b.t, open: 200 - b.open, high: 200 - b.low, low: 200 - b.high, close: 200 - b.close }));
  const match = detectNodeHunt(reversed, atr, 7, -1);
  assert.ok(Math.abs(match.stop - 100.3) < 1e-8);
  const disconnected = [...candles.slice(0, -1), { ...candles[7], t: candles[7].t + QUARTER }];
  assert.equal(detectNodeHunt(disconnected, atr, 7, 1), null);
});
