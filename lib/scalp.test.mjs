import test from 'node:test';
import assert from 'node:assert/strict';
import { MINUTE, QUARTER } from './data.mjs';
import { recordSignals, settleTrades } from './paper-ledger.mjs';
import { scalpSignals } from './scalp.mjs';

const signalAt = 2_000_000 * QUARTER;
const now = signalAt + 5_000;
function prices(direction = 1) {
  return Array.from({ length: 120 }, (_, i) => {
    const open = 2200 + (i * 0.02) * direction;
    return { t: signalAt - (120 - i) * MINUTE, open, high: open + .015, low: open - .015, close: open + .01 * direction };
  });
}
const defaults = { now, point: .01, cost: .6, covered: () => true, events: [], oil: null };

test('closed M1 breakouts in both directions target at least 50 pips after paper costs', () => {
  for (const direction of [1, -1]) {
    const bars = prices(direction);
    const options = scalpSignals({ ...defaults, bars });
    const signal = options[0];
    assert.equal(signal.direction, direction);
    assert.equal(options[1].direction, 0);
    assert.equal(signal.signalAt, signalAt);
    assert.ok(signal.targetPips >= 50);
    const trades = [];
    assert.equal(recordSignals(trades, {
      time: signalAt, signalExpiresAt: signal.expiresAt, goldSymbol: 'XAUUSD', signals: { scalpM1: options },
    }, now, defaults.cost, []), true);
    assert.equal(trades[0].status, 'pending');
    settleTrades(trades, [{
      t: signalAt + MINUTE, open: 2200, low: direction > 0 ? 2200 : 2198,
      high: direction > 0 ? 2202 : 2200, close: 2200,
    }], signalAt + 2 * MINUTE, 'XAUUSD');
    assert.equal(trades[0].reason, 'target');
    assert.equal(trades[0].pnl / trades[0].pipSize, 50);
  }
});

test('M1 excludes the open candle and blocks stale, gapped, uncovered and adverse setups', () => {
  const bars = prices();
  const input = { ...defaults, bars };
  const open = { t: signalAt, open: 2200, high: 2200, low: 2100, close: 2100 };
  assert.deepEqual(scalpSignals({ ...input, bars: [...bars, open] }), scalpSignals(input));
  for (const edits of [
    { now: signalAt + MINUTE },
    { bars: bars.filter((_, i) => i !== 117) },
    { covered: () => false },
    { events: [{ title: 'Release', t: signalAt + 31 * MINUTE }] },
    { point: null },
    { pipOverride: 'invalid' },
  ]) assert.equal(scalpSignals({ ...input, ...edits })[0].direction, 0);
  assert.equal(scalpSignals({ ...input, oil: { correlation: .7, change: -1 } })[1].direction, 0);
  assert.equal(scalpSignals({ ...input, oil: { correlation: .7, change: 1 } })[1].direction, 1);
  const overridden = scalpSignals({ ...input, point: null, pipOverride: '.1' })[0];
  assert.equal(overridden.pipSize, .1);
  assert.ok(Math.abs((overridden.target - overridden.entry) - 5.6) < 1e-8);
});
