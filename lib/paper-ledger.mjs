import { HOUR, MINUTE } from './data.mjs';
import { NEWS_WINDOW } from './market-calendar.mjs';
import { strategyTimeframe } from './strategies.mjs';
import { PAPER_PAGE_SIZE } from './paper-filters.mjs';

const MAX_HOLD = 8 * HOUR;
const activeStates = new Set(['pending', 'open']);
const tehranDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tehran', dateStyle: 'short' });
const matches = (trade, strategy, useOil) => trade.strategy === strategy && trade.useOil === useOil;

export function recordSignals(trades, analysis, now, cost, events) {
  const { signals, signalExpiresAt, goldSymbol, time } = analysis;
  if (!signalExpiresAt || now >= signalExpiresAt) return false;
  const entryAfter = (Math.floor(now / MINUTE) + 1) * MINUTE;
  let changed = false;
  for (const [strategy, options] of Object.entries(signals)) {
    for (const useOil of [false, true]) {
      const signal = options[Number(useOil)];
      if (!signal.direction) continue;
      const id = [goldSymbol, strategy, Number(useOil), time].join('/');
      if (trades.some(trade => trade.id === id)) continue;
      const active = trades.some(trade => trade.symbol === goldSymbol &&
        matches(trade, strategy, useOil) && activeStates.has(trade.status));
      const blocked = events.some(event => Math.abs(event.t - entryAfter) <= NEWS_WINDOW);
      const status = active || blocked ? 'skipped' : entryAfter >= signalExpiresAt ? 'expired' : 'pending';
      trades.push({
        id, symbol: goldSymbol, strategy, useOil, status, signalAt: time,
        recordedAt: now, entryAfter, validUntil: signalExpiresAt,
        reason: active ? 'position' : blocked ? 'news' : null,
        direction: signal.direction, reference: signal.entry, cost,
        ...(signal.pipSize ? { pipSize: signal.pipSize } : {}),
        ...(signal.structuralStop ? { plannedStop: signal.stop } : {}),
        risk: Math.abs(signal.entry - signal.stop), reward: Math.abs(signal.target - signal.entry),
      });
      changed = true;
    }
  }
  return changed;
}

function checkExit(trade, bar) {
  const { direction, stop, target } = trade;
  if ((bar.open - stop) * direction <= 0) return { price: bar.open, reason: 'gap-stop' };
  if ((bar.open - target) * direction >= 0) return { price: target, reason: 'target' };
  const hitStop = direction > 0 ? bar.low <= stop : bar.high >= stop;
  const hitTarget = direction > 0 ? bar.high >= target : bar.low <= target;
  if (hitStop) return { price: stop, reason: hitTarget ? 'both' : 'stop' };
  if (hitTarget) return { price: target, reason: 'target' };
  if (bar.t + MINUTE >= trade.openedAt + MAX_HOLD) return { price: bar.close, reason: 'time' };
  return null;
}

function inspectTrade(trade, bars, now) {
  if (trade.status === 'pending') {
    if (bars[0]?.t > trade.entryAfter) {
      trade.status = 'unverified';
      trade.reason = 'missing-bars';
      return true;
    }
    const bar = bars.find(item => item.t === trade.entryAfter);
    if (!bar) {
      if (now < trade.validUntil + MINUTE) return false;
      trade.status = 'expired';
      return true;
    }
    const stop = trade.plannedStop ?? bar.open - trade.direction * trade.risk;
    const entryRisk = (bar.open - stop) * trade.direction;
    if (entryRisk <= 0) {
      trade.status = 'skipped';
      trade.reason = 'entry-invalid';
      return true;
    }
    const reward = trade.plannedStop == null ? trade.reward : entryRisk * trade.reward / trade.risk;
    Object.assign(trade, {
      status: 'open', openedAt: bar.t, entry: bar.open,
      stop, target: bar.open + trade.direction * reward,
      lastBar: bar.t - MINUTE,
    });
  }
  let changed = false;
  for (const bar of bars) {
    if (bar.t <= trade.lastBar) continue;
    if (bar.t !== trade.lastBar + MINUTE) {
      trade.status = 'unverified';
      trade.reason = 'missing-bars';
      return true;
    }
    trade.lastBar = bar.t;
    changed = true;
    const exit = checkExit(trade, bar);
    if (!exit) continue;
    Object.assign(trade, {
      status: 'closed', closedAt: bar.t + MINUTE, exit: exit.price, reason: exit.reason,
      pnl: Number(((exit.price - trade.entry) * trade.direction - trade.cost).toFixed(8)),
    });
    break;
  }
  return changed;
}

export function settleTrades(trades, bars, now, symbol) {
  let changed = false;
  for (const trade of trades) {
    if (trade.symbol === symbol && activeStates.has(trade.status)) {
      changed = inspectTrade(trade, bars, now) || changed;
    }
  }
  return changed;
}

function emptyTotals() {
  return { signals: 0, closed: 0, wins: 0, losses: 0, flats: 0, profit: 0, loss: 0, net: 0 };
}

function addResult(bucket, trade) {
  bucket.closed++;
  if (trade.pnl > 0) {
    bucket.wins++;
    bucket.profit += trade.pnl;
  } else if (trade.pnl < 0) {
    bucket.losses++;
    bucket.loss += -trade.pnl;
  } else bucket.flats++;
  bucket.net += trade.pnl;
}

function matchesOutcome(trade, outcome) {
  switch (outcome) {
    case 'profit': return trade.status === 'closed' && trade.pnl > 0;
    case 'loss': return trade.status === 'closed' && trade.pnl < 0;
    case 'flat': return trade.status === 'closed' && trade.pnl === 0;
    case 'active': return activeStates.has(trade.status);
    case 'unverified': return trade.status === 'unverified';
    case 'skipped': return trade.status === 'skipped' || trade.status === 'expired';
    default: return true;
  }
}

const activityAt = trade => trade.closedAt ?? trade.signalAt;
const withRate = item => ({
  ...item, winRate: item.closed ? item.wins / item.closed * 100 : null,
});

export function summarizePaper(trades, strategy, useOil, filters = null) {
  const { from, to, direction, timeframe, outcome, reason, page = 1 } = filters ?? {};
  const rows = trades.filter(trade => {
    if ((strategy != null && trade.strategy !== strategy) ||
        (useOil != null && trade.useOil !== useOil) ||
        (direction != null && trade.direction !== direction) ||
        (timeframe && strategyTimeframe(trade.strategy) !== timeframe)) return false;
    if (!from && !to) return true;
    const day = tehranDay.format(activityAt(trade));
    return (!from || day >= from) && (!to || day <= to);
  });
  const totals = emptyTotals();
  const byDay = new Map(), byBook = new Map();
  function dayFor(time) {
    const key = tehranDay.format(time);
    if (!byDay.has(key)) byDay.set(key, { day: key, time, ...emptyTotals() });
    return byDay.get(key);
  }

  for (const trade of rows) {
    const key = [trade.strategy, Number(trade.useOil)].join('/');
    if (!byBook.has(key)) {
      byBook.set(key, { strategy: trade.strategy, useOil: trade.useOil, ...emptyTotals() });
    }
    const book = byBook.get(key);
    totals.signals++;
    book.signals++;
    dayFor(filters ? activityAt(trade) : trade.signalAt).signals++;
    if (trade.status !== 'closed') continue;
    for (const bucket of [totals, book, dayFor(trade.closedAt)]) addResult(bucket, trade);
  }

  // Detail-only filters keep winners and losers in the rate denominator.
  const details = filters ? rows.filter(trade => matchesOutcome(trade, outcome) &&
    (!reason || (trade.status === 'closed' && trade.reason === reason)))
    .sort((a, b) => activityAt(b) - activityAt(a) || b.id.localeCompare(a.id)) : null;
  const pages = Math.ceil((details?.length ?? 0) / PAPER_PAGE_SIZE) || 1;
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * PAPER_PAGE_SIZE;
  const days = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day));

  return {
    totals: withRate(totals),
    days: (filters ? days : days.slice(0, 60)).map(withRate),
    books: [...byBook.values()].sort((a, b) => a.strategy.localeCompare(b.strategy) || Number(b.useOil) - Number(a.useOil)).map(withRate),
    trades: details ? details.slice(start, start + PAPER_PAGE_SIZE) : rows.slice(-100).reverse(),
    pagination: details ? { page: currentPage, pages, total: details.length } : null,
    active: rows.filter(trade => activeStates.has(trade.status)).length,
    unverified: rows.filter(trade => trade.status === 'unverified').length,
  };
}
