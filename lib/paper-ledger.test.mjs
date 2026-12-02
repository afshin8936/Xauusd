import test from 'node:test';
import assert from 'node:assert/strict';
import { recordSignals, settleTrades, summarizePaper } from './paper-ledger.mjs';

const minute = 60_000;
const t = Date.parse('2026-12-02T20:29:00Z');
const signal = { direction: 1, entry: 100, stop: 98, target: 103.6 };
const inactive = { direction: 0 };
const analysis = {
  time: t, signalExpiresAt: t + 15 * minute, goldSymbol: 'XAUUSD',
  signals: { combined: { 0: signal, 1: inactive } },
};
function bar(timestamp, open, high, low, close) {
  return { t: timestamp, open, high, low, close };
}

test('a signal is recorded once and its simulated fill uses the first following minute', () => {
  const trends = [];
  assert.equal(recordSignals(trends, analysis, t + 10_000, 0.60, []), true);
  assert.equal(recordSignals(trends, analysis, t + 20_000, 0.60, []), false);
  assert.equal(settleTrades(trends, [bar(t, 100, 103, 99, 102)], t + minute, 'XAUUSD'), false);
  assert.equal(trends[0].status, 'pending');

  assert.equal(settleTrades(trends, [
    bar(t, 100, 103, 99, 102),
    bar(t + minute, 101, 105, 100, 104),
  ], t + 2 * minute, 'XAUUSD'), true);
  const position = trends[0];
  assert.equal(position.entry, 101);
  assert.equal(position.exit, 104.6);
  assert.equal(position.pnl, 3);
  assert.equal(position.status, 'closed');
  const summary = summarizePaper(trends, 'combined', false);
  assert.equal(summary.totals.winRate, 100);
  assert.equal(summary.days[0].day, '2026-12-03');
  assert.equal(summary.days[0].closed, 1);
  assert.equal(summary.days[1].signals, 1);
  assert.equal(summarizePaper(trends, 'combined', true).totals.closed, 0);
});

test('both levels in the same bar are recorded conservatively and missing bars stay outside win rate', () => {
  const trades = [];
  recordSignals(trades, analysis, t, 0.6, []);
  settleTrades(trades, [
    bar(t, 100, 103, 99, 101), bar(t + minute, 100, 104, 96, 101),
  ], t + 2 * minute, 'XAUUSD');
  assert.equal(trades[0].reason, 'both');
  assert.equal(trades[0].pnl, -2.6);
  const next = t + 15 * minute;
  recordSignals(trades, { ...analysis, time: next, signalExpiresAt: next + 15 * minute }, next, 0.6, []);
  settleTrades(trades, [bar(next + 2 * minute, 100, 104, 96, 101)], next + 3 * minute, 'XAUUSD');
  assert.equal(trades[1].status, 'unverified');
  const report = summarizePaper(trades, 'combined', false);
  assert.equal(report.totals.closed, 1);
  assert.equal(report.unverified, 1);
  assert.equal(report.totals.losses, 1);
  assert.equal(report.totals.winRate, 0);
});

test('existing positions keep new signals in the journal without opening a second position in the same book', () => {
  const trades = [];
  recordSignals(trades, analysis, t, 0.6, []);
  const next = t + 15 * minute;
  recordSignals(trades, { ...analysis, time: next, signalExpiresAt: next + 15 * minute }, next, 0.6, []);
  assert.equal(trades[1].status, 'skipped');
  assert.equal(trades[1].reason, 'position');
  assert.equal(summarizePaper(trades, 'combined', false).totals.signals, 2);
});

test('a structural stop stays fixed when the paper fill differs from the reference', () => {
  const trades = [];
  const structural = { ...analysis, signals: { nodeHunt: { 0: { ...signal, structuralStop: true }, 1: inactive } } };
  recordSignals(trades, structural, t, 0.6, []);
  settleTrades(trades, [bar(t, 100, 101, 99, 100), bar(t + minute, 101, 102, 99, 102)], t + 2 * minute, 'XAUUSD');
  assert.equal(trades[0].stop, 98);
  assert.ok(Math.abs(trades[0].target - 106.4) < 1e-8);
  settleTrades(trades, [bar(t + 2 * minute, 101, 107, 100, 106)], t + 3 * minute, 'XAUUSD');
  assert.equal(trades[0].pnl, 4.8);

  const invalid = [];
  recordSignals(invalid, structural, t, 0.6, []);
  settleTrades(invalid, [bar(t, 100, 101, 99, 100), bar(t + minute, 97, 106, 96, 101)], t + 2 * minute, 'XAUUSD');
  assert.equal(invalid[0].status, 'skipped');
  assert.equal(invalid[0].reason, 'entry-invalid');
});

test('all registered signal groups are logged regardless of the viewed method', () => {
  const trades = [];
  const names = ['combined', 'pullback', 'breakout', 'nodeHunt', 'breakoutM5', 'futureOne', 'futureTwo'];
  const signals = Object.fromEntries(names.map(name => [name, { 0: signal, 1: signal }]));
  recordSignals(trades, { ...analysis, signals }, t, 0.6, []);
  assert.equal(trades.length, 14);
  assert.equal(summarizePaper(trades, 'nodeHunt', true).trades.length, 1);
  assert.equal(summarizePaper(trades, null, null, { timeframe: '5m' }).trades.length, 2);
});

test('date and detail filters do not bias win rate, and large journals paginate', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    id: 'record-' + i, status: 'closed', strategy: i % 2 ? 'breakoutM5' : 'combined', direction: 1,
    useOil: false, signalAt: t, closedAt: t + 2 * minute + i * 1000,
    reason: i % 2 ? 'target' : 'stop', pnl: i % 2 ? 1 : -2,
  }));
  const filter = { from: '2026-12-03', to: '2026-12-03', outcome: 'profit', reason: 'target' };
  const first = summarizePaper(rows, null, null, filter);
  const second = summarizePaper(rows, null, null, { ...filter, page: 2 });
  assert.equal(first.totals.winRate, 50);
  assert.deepEqual(first.pagination, { page: 1, pages: 2, total: 30 });
  assert.equal(second.trades.length, 5);
  assert.equal(new Set([...first.trades, ...second.trades].map(row => row.id)).size, 30);
  assert.equal(first.days.length, 1);
  assert.equal(first.days[0].signals, 60);
  assert.equal(summarizePaper(rows, null, null, { to: '2026-12-02' }).trades.length, 0);
});
