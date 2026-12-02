import { clipChart, HOUR, QUARTER } from './data.mjs';

import { detectNodeHunt } from './node-hunt.mjs';
import { NEWS_WINDOW } from './market-calendar.mjs';
import { entryStrategies, quarterStrategies } from './strategies.mjs';
const MAX_HOLD = 32;
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

export function aggregate(bars, span, sourceSpan = QUARTER, offset = 0) {
  const result = [];
  for (let start = 0; start < bars.length;) {
    const t = Math.floor((bars[start].t - offset) / span) * span + offset;
    let end = start + 1;
    while (end < bars.length && bars[end].t < t + span) end++;
    if (end - start === span / sourceSpan) {
      const group = bars.slice(start, end);
      result.push({
        t, open: group[0].open, close: group.at(-1).close,
        high: Math.max(...group.map(x => x.high)), low: Math.min(...group.map(x => x.low)),
      });
    }
    start = end;
  }
  return result;
}

function ema(values, length) {
  const alpha = 2 / (length + 1);
  let current = mean(values.slice(0, length));
  return values.map((value, i) => {
    if (i < length - 1) return null;
    if (i >= length) current += alpha * (value - current);
    return current;
  });
}

function hourlyOil(gold, oil) {
  const previous = new Map(oil.map((bar, i) => [bar.t, i]));
  const pairs = [];
  const result = new Map();
  for (let i = 1; i < gold.length; i++) {
    const end = gold[i].t;
    const j = previous.get(end);
    if (!j || gold[i - 1].t !== end - HOUR || oil[j - 1].t !== end - HOUR) continue;
    const x = Math.log(gold[i].close / gold[i - 1].close);
    const y = Math.log(oil[j].close / oil[j - 1].close);
    pairs.push([x, y]);
    if (pairs.length > 32) pairs.shift();
    const xMean = mean(pairs.map(p => p[0])), yMean = mean(pairs.map(p => p[1]));
    let covariance = 0, varianceGold = 0, varianceOil = 0;
    for (const [gx, oy] of pairs) {
      covariance += (gx - xMean) * (oy - yMean);
      varianceGold += (gx - xMean) ** 2;
      varianceOil += (oy - yMean) ** 2;
    }
    const scale = Math.sqrt(varianceGold * varianceOil);
    result.set(end, {
      samples: pairs.length, correlation: scale && pairs.length >= 20 ? covariance / scale : null,
      change: Math.expm1(y) * 100, close: oil[j].close,
    });
  }
  return result;
}

function trend(bars) {
  const closes = bars.map(b => b.close);
  const fast = ema(closes, 8), slow = ema(closes, 21);
  return closes.map((_, i) => slow[i] === null ? 0 : Math.sign(fast[i] - slow[i]));
}

function features(gold, hourly, fourHourly, hourlyOilBars) {
  const trendsH1 = trend(hourly), trendsH4 = trend(fourHourly);
  const oilByHour = hourlyOil(hourly, hourlyOilBars);
  const short = ema(gold.map(b => b.close), 12);
  const ranges = gold.map((bar, i) => {
    const prior = gold[i - 1];
    if (!prior || bar.t - prior.t !== QUARTER) return bar.high - bar.low;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - prior.close), Math.abs(bar.low - prior.close));
  });
  const atrs = ranges.map((_, i) => i < 14 ? 0 : mean(ranges.slice(i - 13, i + 1)));
  let h1 = -1, h4 = -1;
  return gold.map((bar, i) => {
    const end = bar.t + QUARTER;
    while (hourly[h1 + 1]?.t + HOUR <= end) h1++;
    while (fourHourly[h4 + 1]?.t + 4 * HOUR <= end) h4++;
    const trend1 = trendsH1[h1] ?? 0, trend4 = trendsH4[h4] ?? 0;
    const direction = trend1 === trend4 &&
      end - (hourly[h1]?.t + HOUR) < HOUR &&
      end - (fourHourly[h4]?.t + 4 * HOUR) < 8 * HOUR ? trend1 : 0;
    const atr = atrs[i];
    const prior = gold[i - 1];
    const inside = gold.slice(Math.max(0, i - 16), i);
    const contiguous = i >= 16 && inside[0].t === bar.t - 16 * QUARTER;
    const body = bar.close - bar.open;
    const bullish = body > 0.15 * atr, bearish = body < -0.15 * atr;
    const pullback = !contiguous || !direction ? false : direction > 0 ?
      bullish && prior.low <= short[i - 1] + atr * 0.2 && bar.close > Math.max(short[i], prior.high) :
      bearish && prior.high >= short[i - 1] - atr * 0.2 && bar.close < Math.min(short[i], prior.low);
    const breakout = !contiguous || !direction ? false : direction > 0 ?
      bullish && bar.close > Math.max(...inside.map(b => b.high)) :
      bearish && bar.close < Math.min(...inside.map(b => b.low));
    return {
      trend1, trend4, direction, atr, pullback, breakout, nodeHunt: detectNodeHunt(gold, atrs, i, direction),
      oil: end - (hourly[h1]?.t + HOUR) < HOUR ? oilByHour.get(hourly[h1].t) ?? null : null,
    };
  });
}

function nearNews(time, events) {
  let low = 0, high = events.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (events[middle].t < time - NEWS_WINDOW) low = middle + 1;
    else high = middle;
  }
  return events[low]?.t <= time + NEWS_WINDOW ? events[low] : null;
}

export function oilCheck(oil, direction) {
  const usable = oil?.correlation != null;
  const adverse = usable && Math.abs(oil.correlation) >= 0.25 && Math.abs(oil.change) >= 0.20 &&
    Math.sign(oil.correlation * oil.change) !== direction;
  return {
    id: 'oil',
    label: !usable ? 'نمونهٔ هم‌زمان نفت کافی نیست' :
      adverse ? 'حرکت نفت با سیگنال هم‌خوان نیست' : 'فیلتر نفت مانع ورود نیست',
    ok: usable && !adverse,
  };
}

function rules(feature, strategy, oilFilter, event) {
  const { direction, atr, oil } = feature;
  const setup = strategy === 'combined' ? feature.pullback || feature.breakout : Boolean(feature[strategy]);
  const checks = [
    { id: 'trend', label: 'هم‌جهتی روندهای ۱ و ۴ ساعته', ok: Boolean(direction) },
    { id: 'setup', label: strategy === 'combined' ? 'تأیید دست‌کم یک الگو روی کندل بستهٔ ۱۵ دقیقه' :
      quarterStrategies[strategy] + ' روی کندل بستهٔ ۱۵ دقیقه', ok: setup },
    { id: 'news', label: event ? 'بازهٔ خبر · ' + event.title : 'خارج از بازهٔ خبر ثبت‌شده', ok: !event },
  ];
  if (oilFilter) {
    checks.push(oilCheck(oil, direction));
  }
  return { checks, pass: atr > 0 && checks.every(x => x.ok) };
}

function levels(price, direction, feature, strategy) {
  if (strategy !== 'nodeHunt') {
    const risk = Math.max(feature.atr * 1.35, 0.1);
    return { stop: price - direction * risk, target: price + direction * risk * 1.8 };
  }
  const stop = feature.nodeHunt.stop;
  const risk = (price - stop) * direction;
  return risk > 0 ? { stop, target: price + direction * risk * 1.8 } : null;
}

export function dailyContexts(bars, dailyGold) {
  let index = -1;
  return bars.map(bar => {
    while (dailyGold[index + 1]?.t <= bar.t) index++;
    const current = dailyGold[index], previous = dailyGold[index - 1];
    if (!previous || bar.t - current.t >= 26 * HOUR) return null;
    return {
      session: current.t,
      open: current.open,
      priorSession: previous.t,
      priorOpen: previous.open,
      priorClose: previous.close,
      direction: Math.sign(previous.close - previous.open),
    };
  });
}

function dailyAllows(contexts, entryIndex, signalBar, direction) {
  const snapshot = contexts[entryIndex - 1];
  return snapshot?.session === contexts[entryIndex]?.session &&
    snapshot?.direction === direction && direction * (signalBar.close - snapshot.open) > 0;
}

function backtest(bars, indicators, events, strategy, useOil, from, to, cost, contexts = null) {
  let position = null, wins = 0, net = 0, peak = 0, maxDrawdown = 0;
  const trades = [];
  for (let i = from; i < to; i++) {
    const bar = bars[i];
    const prev = bars[i - 1];
    if (!position && i > from && bar.t - prev.t === QUARTER &&
        rules(indicators[i - 1], strategy, useOil, nearNews(bar.t, events)).pass &&
        (!contexts || dailyAllows(contexts, i, prev, indicators[i - 1].direction))) {
      const entry = bar.open;
      const feature = indicators[i - 1];
      const { direction } = feature;
      const order = levels(entry, direction, feature, strategy);
      if (order) position = { i, t: bar.t, entry, direction, ...order };
    }
    if (!position) continue;
    const { entry, direction, stop, target } = position;
    const gapStop = direction * (bar.open - stop) <= 0;
    const hitStop = direction > 0 ? bar.low <= stop : bar.high >= stop;
    const hitTarget = direction > 0 ? bar.high >= target : bar.low <= target;
    let exit;
    if (gapStop) exit = bar.open;
    else if (direction * (bar.open - target) >= 0) exit = target;
    else if (hitStop) exit = stop;
    else if (hitTarget) exit = target;
    else if (i - position.i + 1 >= MAX_HOLD || i === to - 1) exit = bar.close;
    if (exit === undefined) continue;
    const pnl = (exit - entry) * direction - cost;
    net += pnl;
    if (pnl > 0) wins++;
    peak = Math.max(peak, net);
    maxDrawdown = Math.max(maxDrawdown, peak - net);
    trades.push({ t: position.t, direction, entry, exit, pnl });
    position = null;
  }
  return { net, maxDrawdown, wins, winRate: trades.length ? wins / trades.length * 100 : null, count: trades.length, recent: trades.slice(-8).reverse() };
}

function compareDaily(gold, indicators, events, cost, split, contexts) {
  if (!contexts || contexts.slice(split).some(context => !context)) return [];
  const midpoint = split + Math.floor((gold.length - split) / 2);
  return [[split, midpoint], [midpoint, gold.length]].map(([from, to]) => ({
    from: gold[from].t,
    to: gold[to - 1].t + QUARTER,
    variants: [false, true].map(useOil => ({
      useOil,
      baseline: backtest(gold, indicators, events, 'combined', useOil, from, to, cost),
      daily: backtest(gold, indicators, events, 'combined', useOil, from, to, cost, contexts),
    })),
  }));
}

export function analyze({ gold, oil, mode, now, events, upcoming, cost, newsCovered, minuteChart = null, historicalNewsCovered = mode === 'demo', oilSymbol = 'WTI', oilWarning = null, provider = null, goldSymbol = 'XAU/USD', nativeGold, nativeOil, dailyGold, includeBacktests = true }) {
  const hourly = nativeGold?.hour ?? aggregate(gold, HOUR);
  const fourHourly = nativeGold?.fourHours ?? aggregate(gold, 4 * HOUR);
  const hourlyOilBars = nativeOil?.hour ?? aggregate(oil, HOUR, QUARTER, (hourly.at(-1)?.t ?? 0) % HOUR);
  const fourHourlyOil = nativeOil?.fourHours ?? aggregate(oil, 4 * HOUR, QUARTER, (fourHourly.at(-1)?.t ?? 0) % (4 * HOUR));
  const indicators = features(gold, hourly, fourHourly, hourlyOilBars);
  const last = gold.at(-1), feature = indicators.at(-1);
  const lastClose = last.t + QUARTER;
  const split = Math.floor(gold.length * 0.7);
  const activeEvent = (mode === 'online' && nearNews(now, events)) || nearNews(lastClose, events);
  const signalExpiresAt = mode === 'online' ? lastClose + QUARTER : null;
  const stale = signalExpiresAt !== null && now >= signalExpiresAt;
  const pendingNews = mode === 'online' && !newsCovered;
  const signals = {};
  const tests = [];
  for (const strategy of Object.keys(quarterStrategies)) {
    signals[strategy] = {};
    for (const useOil of [false, true]) {
      const { checks, pass } = rules(feature, strategy, useOil, activeEvent);
      if (mode === 'online') {
        checks.push({ id: 'freshness', label: stale ? 'آخرین کندل طلا قدیمی است' : 'دادهٔ طلا به‌روز است', ok: !stale });
        checks.push({ id: 'coverage', label: pendingNews ? 'پوشش تقویم خبری فعلی تأیید نشده' : 'تقویم خبری برای امروز ثبت شده', ok: !pendingNews });
      }
      const eligible = pass && !stale && !pendingNews;
      const order = eligible ? levels(last.close, feature.direction, feature, strategy) : null;
      signals[strategy][Number(useOil)] = {
        checks, direction: order ? feature.direction : 0,
        ...(strategy === 'combined' ? {
          setups: Object.keys(entryStrategies).map(id => ({ id, confirmed: feature[id] })),
        } : {}),
        ...(strategy === 'nodeHunt' ? { zone: feature.nodeHunt, structuralStop: true } : {}),
        ...(order ? { entry: last.close, ...order } : {}),
      };
      if (includeBacktests) tests.push({
        strategy, useOil,
        ...backtest(gold, indicators, events, strategy, useOil, split, gold.length, cost),
      });
    }
  }
  const end = gold.at(-1).t + QUARTER;
  const contexts = dailyGold?.length ? dailyContexts(gold, dailyGold) : null;
  return {
    mode, provider, goldSymbol, oilSymbol, oilWarning, count: gold.length, oilCount: oil.length, price: last.close, time: lastClose,
    oneHour: feature.trend1, fourHour: feature.trend4, oil: feature.oil, stale, signalExpiresAt, newsCovered, historicalNewsCovered, upcoming,
    signals, tests,
    dailyContext: contexts?.at(-1) ?? null,
    dailyComparison: includeBacktests ? compareDaily(gold, indicators, events, cost, split, contexts) : [],
    from: gold[split].t, to: end, cost, activeEvent,
    charts: {
      '1m': minuteChart,
      '15m': clipChart(gold, oil, QUARTER),
      '1h': clipChart(hourly, hourlyOilBars, HOUR),
      '4h': clipChart(fourHourly, fourHourlyOil, 4 * HOUR),
    },
  };
}
