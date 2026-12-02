import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMT5Clock } from './mt5-bridge.mjs';
import { aggregate, analyze, dailyContexts } from './engine.mjs';
import { demoData, parseCandles, MINUTE, QUARTER, HOUR, marketData, marketMinuteChart } from './data.mjs';

const demo = demoData();
function run(overrides = {}) {
  return analyze({ ...demo, mode: 'demo', newsCovered: true, cost: 0.6, upcoming: [], ...overrides });
}

test('CSV rejects duplicate opens and excludes a candle that has not closed', () => {
  const csv = 'time,open,high,low,close\n';
  const first = '2026-12-01T10:00:00Z,10,12,8,11';
  const second = '2026-12-01T13:45:00+03:30,11,12,10,10';
  const now = Date.parse('2026-12-01T10:23:00Z');
  assert.equal(parseCandles(csv + first + '\n' + second, now).length, 1);
  assert.throws(() => parseCandles(csv + first + '\n' + first, now), /تکراری/);
});

test('aggregation drops the hour with a missing quarter', () => {
  assert.equal(aggregate(demo.gold.slice(0, 8).filter((_, i) => i !== 2), HOUR).length, 1);
});

test('oil is aligned by timestamp, without feature values from future candles', () => {
  const base = run();
  assert.ok(base.oil.samples >= 20);
  assert.ok(Number.isFinite(base.oil.correlation));
  const laterBars = demo.oil.slice(-36).map((b, i) => ({ ...b, t: demo.now + i * QUARTER, close: b.close * 2 }));
  assert.deepEqual(run({ oil: [...demo.oil, ...laterBars] }).oil, base.oil);
  assert.deepEqual(run({ oil: [...demo.oil, ...laterBars] }).tests, base.tests);
});

test('missing oil blocks only filtered variants and costs apply to every round trip', () => {
  const noOil = run({ oil: [] });
  assert.equal(noOil.oil, null);
  assert.ok(noOil.tests.filter(x => x.useOil).every(x => x.count === 0));
  const free = run({ oil: [], cost: 0 });
  for (const baseline of free.tests.filter(x => !x.useOil)) {
    const priced = noOil.tests.find(x => x.strategy === baseline.strategy && !x.useOil);
    if (priced.strategy !== 'nodeHunt') assert.ok(priced.count > 0);
    assert.equal(baseline.count, priced.count);
    assert.ok(Math.abs((baseline.net - priced.net) - priced.count * 0.6) < 1e-8);
  }
});

test('the news window suppresses signals and excludes simulation entries', () => {
  const baseline = run({ events: [] });
  const trade = baseline.tests.find(x => !x.useOil && x.recent.length).recent[0];
  const event = { t: trade.t + 30 * 60_000, title: 'خبر آزمون' };
  const last = { t: demo.now + 15 * 60_000, title: 'خبر آخرین کندل' };
  const restricted = run({ events: [event, last] });
  for (const variants of Object.values(restricted.signals)) {
    assert.equal(variants[0].direction, 0);
    assert.ok(variants[0].checks.some(check => check.label.includes(last.title) && !check.ok));
  }
  assert.ok(restricted.tests.every(x => x.recent.every(row => Math.abs(row.t - event.t) > 30 * 60_000)));
});

test('online gold survives an invalid oil response and sends the key only in the header', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('timezone'), 'UTC');
    assert.equal(params.get('interval'), '15min');
    assert.equal(params.has('apikey'), false);
    assert.equal(new Headers(options.headers).get('authorization'), 'apikey test-fixture');
    const symbol = params.get('symbol');
    return Response.json({
      meta: { symbol: symbol === 'XAU/USD' ? symbol : 'BRENT', interval: '15min' },
      values: [{ datetime: '2026-12-01 10:00:00', open: 75, high: 76, low: 74, close: 75.5 }],
    });
  });
  const original = process.env.TWELVE_DATA_API_KEY;
  process.env.TWELVE_DATA_API_KEY = 'test-fixture';
  try {
    const result = await marketData(Date.parse('2026-12-01T10:30:00Z'));
    assert.equal(result.gold.length, 1);
    assert.deepEqual(result.oil, []);
    assert.match(result.oilWarning, /دادهٔ آنلاین نفت نرسید/);
    assert.equal(globalThis.fetch.mock.callCount(), 2);
  } finally {
    if (original === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = original;
  }
});


test('an online 15-minute signal expires when the next closed candle is due', () => {
  const close = demo.gold.at(-1).t + QUARTER;
  const input = { mode: 'online', events: [] };
  const fresh = run({ ...input, now: close + QUARTER - 1 });
  assert.equal(fresh.signals.breakout[0].direction, 1);
  assert.equal(fresh.signalExpiresAt, close + QUARTER);
  assert.equal(fresh.stale, false);
  const stale = run({ ...input, now: close + QUARTER });
  assert.equal(stale.stale, true);
  assert.equal(stale.signals.breakout[0].direction, 0);
});


test('one-minute inputs exclude open bars and incomplete 15-minute groups', () => {
  const csv = 'time,open,high,low,close\n';
  const base = Date.parse('2026-12-01T10:00:00Z');
  const rows = Array.from({ length: 31 }, (_, i) =>
    [new Date(base + i * MINUTE).toISOString(), 100 + i, 102 + i, 99 + i, 101 + i].join(','));
  rows.splice(4, 1);
  const bars = parseCandles(csv + rows.join('\n'), base + 30 * MINUTE, MINUTE);
  assert.equal(bars.length, 29);
  assert.deepEqual(aggregate(bars, QUARTER, MINUTE), [
    { t: base + QUARTER, open: 115, high: 131, low: 114, close: 130 },
  ]);
});

test('the demo minute chart does not affect signal or backtest results', () => {
  const charted = run();
  const baseline = run({ minuteChart: null });
  assert.equal(charted.charts['1m'].span, MINUTE);
  assert.equal(charted.charts['1m'].gold.at(-1).close, baseline.price);
  assert.deepEqual(charted.signals, baseline.signals);
  assert.deepEqual(charted.tests, baseline.tests);
});

test('online minute chart requests one-minute candles and keeps gold if minute oil is unavailable', async t => {
  const original = process.env.TWELVE_DATA_API_KEY;
  process.env.TWELVE_DATA_API_KEY = 'test-fixture';
  t.mock.method(globalThis, 'fetch', async url => {
    const params = new URL(url).searchParams;
    assert.equal(params.get('interval'), '1min');
    assert.equal(params.get('timezone'), 'UTC');
    if (params.get('symbol') !== 'XAU/USD') return Response.json({ status: 'error' }, { status: 403 });
    return Response.json({
      meta: { symbol: 'XAU/USD', interval: '1min' },
      values: ['10:01:00', '10:00:00'].map(time => ({
        datetime: '2026-12-01 ' + time, open: 3100, high: 3101, low: 3099, close: 3100.4,
      })),
    });
  });
  try {
    const now = Date.parse('2026-12-01T10:01:30Z');
    const chart = await marketMinuteChart(now);
    assert.deepEqual(chart.gold.map(bar => bar.t), [Date.parse('2026-12-01T10:00:00Z')]);
    assert.deepEqual(chart.oil, []);
    assert.deepEqual(await marketMinuteChart(now + 1000), chart);
    assert.equal(globalThis.fetch.mock.callCount(), 2);
  } finally {
    if (original === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = original;
  }
});


test('provider authentication, network and quota failures have distinct safe messages', async t => {
  let response = () => Response.json({ code: 401, status: 'error', message: 'do not relay' });
  t.mock.method(globalThis, 'fetch', async () => response());
  const original = process.env.TWELVE_DATA_API_KEY;
  process.env.TWELVE_DATA_API_KEY = 'test-fixture';
  const now = Date.parse('2026-12-01T11:30:00Z');
  try {
    await assert.rejects(marketData(now), { status: 401, message: /کلید API را نپذیرفت/ });
    response = () => Response.json({ code: 429, message: 'do not relay' });
    await assert.rejects(marketData(now), { status: 429, message: /سهمیه/ });
    response = () => { throw new Error('test-fixture'); };
    await assert.rejects(marketData(now), { status: 502, message: /اتصال سرور/ });
  } finally {
    if (original === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = original;
  }
});

test('the combined method recognizes one or both setups and uses one set of levels', () => {
  const ordinary = run();
  assert.deepEqual(ordinary.signals.combined[0].setups, [
    { id: 'pullback', confirmed: false }, { id: 'breakout', confirmed: true },
  ]);
  assert.equal(ordinary.signals.combined[0].direction, ordinary.signals.breakout[0].direction);

  const gold = demo.gold.slice();
  gold[gold.length - 2] = { ...gold.at(-2), low: gold.at(-2).low - 18 };
  const last = gold.at(-1);
  gold[gold.length - 1] = { ...last, close: last.close + 12, high: last.close + 13 };
  const both = run({ gold });
  assert.equal(both.signals.combined[0].setups.filter(x => x.confirmed).length, 2);
  assert.equal(both.signals.combined[0].direction, 1);
  for (const field of ['entry', 'stop', 'target']) {
    assert.equal(both.signals.combined[0][field], both.signals.pullback[0][field]);
    assert.equal(both.signals.combined[0][field], both.signals.breakout[0][field]);
  }
});

test('the combined method respects missing oil, news and coverage and has a separate backtest', () => {
  const noOil = run({ oil: [] });
  assert.equal(noOil.signals.combined[0].direction, 1);
  assert.equal(noOil.signals.combined[1].direction, 0);
  assert.equal(noOil.signals.combined[1].checks.find(check => check.id === 'oil').ok, false);
  assert.equal(noOil.tests.find(row => row.strategy === 'combined' && row.useOil).count, 0);

  const news = run({ events: [{ t: demo.now, title: 'خبر آزمون' }] });
  assert.equal(news.signals.combined[0].direction, 0);
  assert.equal(news.signals.combined[0].setups.filter(x => x.confirmed).length, 1);

  const coverage = run({ mode: 'online', events: [], newsCovered: false });
  assert.equal(coverage.signals.combined[0].direction, 0);
  assert.equal(coverage.signals.combined[0].checks.find(check => check.id === 'coverage').ok, false);

  const independent = noOil.tests.filter(row => row.strategy !== 'combined' && !row.useOil);
  const combined = noOil.tests.find(row => row.strategy === 'combined' && !row.useOil);
  assert.notEqual(combined.count, independent.reduce((count, row) => count + row.count, 0));
  assert.equal(new Set(combined.recent.map(trade => trade.t)).size, combined.recent.length);
});

test('MT5 analysis preserves native higher-timeframe bars and excludes open broker bars', async t => {
  const now = demo.now;
  const gold = demo.gold;
  const nativeHour = aggregate(gold, HOUR);
  const nativeH4 = aggregate(gold, 4 * HOUR, QUARTER, 2 * HOUR);
  const open = { ...gold.at(-1), t: now };
  const existingSource = process.env.MARKET_DATA_SOURCE;
  const existingKey = process.env.TWELVE_DATA_API_KEY;
  process.env.MARKET_DATA_SOURCE = 'mt5';
  delete process.env.TWELVE_DATA_API_KEY;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).hostname, '127.0.0.1');
    return Response.json({
      symbol: 'XAUUSD.e', tickTime: now,
      gold: { quarter: [...gold, open], hour: [...nativeHour, open], fourHours: [...nativeH4, open] },
      oil: null,
    });
  });
  try {
    const data = await marketData(now);
    assert.equal(data.provider, 'mt5');
    assert.equal(data.goldSymbol, 'XAUUSD.e');
    assert.deepEqual(data.gold, gold);
    assert.deepEqual(data.oil, []);
    const result = run({ ...data, mode: 'online', events: [] });
    assert.equal(result.charts['4h'].gold.at(-1).t % (4 * HOUR), 2 * HOUR);
    assert.equal(result.charts['4h'].gold.at(-1).t, nativeH4.at(-1).t);
    assert.equal(result.time, now);
  } finally {
    if (existingSource === undefined) delete process.env.MARKET_DATA_SOURCE;
    else process.env.MARKET_DATA_SOURCE = existingSource;
    if (existingKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
    else process.env.TWELVE_DATA_API_KEY = existingKey;
  }
});


test('MT5 rejects broker-clock quotes in the future while accepting a closed-market tick', () => {
  const now = demo.now;
  assert.throws(() => assertMT5Clock(now + 2 * HOUR, now), /120/);
  assert.throws(() => assertMT5Clock(undefined, now), /زمان آخرین قیمت/);
  assert.doesNotThrow(() => assertMT5Clock(now - 2 * HOUR, now));
});


test('daily confirmation uses the active session open and only the prior session close', () => {
  const day = HOUR * 24;
  const start = Date.UTC(2026, 11, 1, 21, 0);
  const gold = [{ t: start + day - QUARTER }, { t: start + day }, { t: start + 2 * day }];
  const days = [
    { t: start, open: 100, close: 108 },
    { t: start + day, open: 112, close: 85 },
    { t: start + 2 * day, open: 90, close: 200 },
  ];
  const context = dailyContexts(gold, days);
  assert.equal(context[0], null);
  assert.deepEqual(context[1], {
    session: start + day, open: 112, priorSession: start, priorOpen: 100, priorClose: 108, direction: 1,
  });
  assert.equal(context[2].direction, -1);
  assert.equal(context[2].open, 90);
});

test('daily candidate is evaluated separately in consecutive windows and leaves live signals unchanged', () => {
  const day = HOUR * 24;
  const dailyGold = [...new Set(demo.gold.map(bar => Math.floor(bar.t / day) * day))].map(t => ({
    t, open: 4000, close: 4000,
  }));
  const withDaily = run({ dailyGold });
  const baseline = run();
  assert.deepEqual(withDaily.signals, baseline.signals);
  assert.deepEqual(withDaily.tests, baseline.tests);
  assert.equal(withDaily.dailyComparison.length, 2);
  assert.ok(withDaily.dailyComparison[0].to <= withDaily.dailyComparison[1].from);
  for (const result of withDaily.dailyComparison) {
    assert.ok(result.variants[0].baseline.count > 0);
    assert.equal(result.variants[0].daily.count, 0);
    assert.equal(result.variants[0].daily.winRate, null);
  }
  assert.deepEqual(run({ dailyGold: dailyGold.slice(-2) }).dailyComparison, []);
});

test('experimental node hunt exposes a structural stop through the analysis and obeys shared gates', () => {
  const shape = [
    [98, 99.9, 97.9, 99.7], [99.7, 100.8, 99.6, 100.7], [100.7, 101, 100.3, 100.4],
    [100.4, 101, 100.3, 100.7], [100.7, 102, 100.6, 101.8], [101.8, 104, 101.7, 104],
    [100, 101.5, 99.5, 101.3],
  ];
  const head = demo.gold.slice(0, -shape.length);
  const gold = [...head, ...shape.map((row, i) => {
    const [open, high, low, close] = row.map(price => head.at(-1).close + (price - 99) * 3);
    return { t: head.at(-1).t + (i + 1) * QUARTER, open, high, low, close };
  })];
  const nativeGold = { hour: aggregate(demo.gold, HOUR), fourHours: aggregate(demo.gold, 4 * HOUR) };
  const market = { gold, nativeGold, oil: [] };
  const result = run(market);
  const signal = result.signals.nodeHunt[0];
  assert.equal(signal.direction, 1);
  assert.equal(signal.stop, signal.zone.stop);
  assert.ok(signal.stop < gold.at(-1).low);
  assert.equal(result.signals.nodeHunt[1].direction, 0);
  assert.equal(run({ ...market, events: [{ t: demo.now, title: 'Release' }] }).signals.nodeHunt[0].direction, 0);
  assert.equal(run({ ...market, mode: 'online', now: demo.now + QUARTER }).signals.nodeHunt[0].direction, 0);
});
