import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE } from './data.mjs';
import { intradayCharts, intradaySignals } from './intraday.mjs';

const time = 500_000 * HOUR;
function prices(direction = 1) {
  return Array.from({ length: 480 }, (_, i) => {
    const open = 2200 + i * .04 * direction;
    return { t: time - (480 - i) * MINUTE, open, high: open + .03, low: open - .03, close: open + .025 * direction };
  });
}
const defaults = { now: time + 1000, covered: () => true, events: [], cost: .6, oil: null };

test('only M5 and M10 get independent short-timeframe setups with cost-adjusted targets', () => {
  for (const direction of [1, -1]) {
    const gold = prices(direction);
    const signals = intradaySignals({ ...defaults, gold });
    assert.deepEqual(Object.keys(signals), ['breakoutM5', 'breakoutM10']);
    for (const [index, options] of Object.values(signals).entries()) {
      const row = options[0];
      assert.equal(row.direction, direction);
      assert.equal(options[1].direction, 0);
      assert.equal(row.signalAt, time);
      assert.equal(row.expiresAt, time + [5, 10][index] * MINUTE);
      const ratio = (Math.abs(row.target - row.entry) - .6) / (Math.abs(row.stop - row.entry) + .6);
      assert.ok(Math.abs(ratio - 1.5) < 1e-8);
    }
    const charts = intradayCharts(gold, []);
    assert.deepEqual(Object.keys(charts), ['5m', '10m']);
    assert.equal(charts['10m'].gold.at(-1).t, time - 10 * MINUTE);
  }
});

test('missing M1 data, stale frames and news prevent intraday entries', () => {
  const gold = prices();
  const results = config => Object.values(intradaySignals({ ...defaults, gold, ...config }));
  assert.ok(results({ gold: gold.filter((_, i) => i !== 478) }).every(row => !row[0].direction));
  assert.ok(results({ now: time + 10 * MINUTE }).every(row => !row[0].direction));
  assert.ok(results({ events: [{ title: 'Release', t: time }] }).every(row => !row[0].direction));
  assert.ok(results({ covered: () => false }).every(row => !row[0].direction));
  assert.ok(results({ oil: { correlation: .7, change: 1 } }).every(row => row[1].direction));
});
