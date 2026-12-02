import test from 'node:test';
import assert from 'node:assert/strict';
import { appendTick, mergeMinuteChart } from './live-candles.mjs';

test('live ticks update current OHLC, ignore older ticks and roll over on the next minute', () => {
  const start = Date.UTC(2026, 11, 2, 9);
  let bars = [];
  for (const [seconds, price] of [[5, 4000], [8, 4004], [11, 3999], [11, 4002], [9, 5000], [61, 4003]]) {
    bars = appendTick(bars, { price, time: start + seconds * 1000 });
  }
  assert.deepEqual(bars, [
    { t: start, open: 4000, high: 4004, low: 3999, close: 4002, tickTime: start + 11000, provisional: true },
    { t: start + 60000, open: 4003, high: 4003, low: 4003, close: 4003, tickTime: start + 61000, provisional: true },
  ]);
});

test('official candles replace provisional candles without mutating official data', () => {
  const minute = 60_000;
  const provisional = appendTick(appendTick([], { price: 99, time: minute }), { price: 102, time: 2 * minute });
  const first = { gold: [{ t: 0, close: 100 }], oil: [], span: minute };
  assert.deepEqual(mergeMinuteChart(first, provisional).gold.map(bar => bar.close), [100, 99, 102]);
  const full = { ...first, gold: [...first.gold, { t: minute, close: 101 }] };
  assert.deepEqual(mergeMinuteChart(full, provisional).gold.map(bar => bar.close), [100, 101, 102]);
  assert.equal(full.gold.length, 2);
});
