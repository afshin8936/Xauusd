import { clipChart, HOUR, MINUTE, QUARTER } from './data.mjs';
import { aggregate, oilCheck } from './engine.mjs';
import { NEWS_WINDOW } from './market-calendar.mjs';
import { assertMT5Clock, closedMT5Bars, readMT5 } from './mt5-bridge.mjs';
import { strategyByFrame } from './strategies.mjs';

export const intradaySpans = { '5m': 5 * MINUTE, '10m': 10 * MINUTE };

function closedTrend(bars, span, time) {
  const recent = aggregate(bars, span, MINUTE).slice(-6);
  if (recent.length < 6 || time - (recent.at(-1).t + span) >= span ||
      recent.some((bar, i) => i && bar.t - recent[i - 1].t !== span)) return 0;
  const sum = group => group.reduce((total, bar) => total + bar.close, 0);
  return Math.sign(sum(recent.slice(3)) - sum(recent.slice(0, 3)));
}

export function waitingIntraday(label) {
  const waiting = { direction: 0, checks: [{ id: 'feed', label, ok: false }] };
  return Object.fromEntries(Object.keys(intradaySpans).map(frame => [strategyByFrame[frame], { 0: waiting, 1: waiting }]));
}

export async function readIntraday(minute = null, now = null) {
  const payload = minute ?? await readMT5('minute');
  now ??= Date.now();
  assertMT5Clock(payload.tickTime, now);
  const gold = closedMT5Bars(payload.gold, MINUTE, now);
  const oil = closedMT5Bars(payload.oil ?? [], MINUTE, now);
  return { payload, gold, oil, now };
}

export function intradaySignals({ gold, now, events, covered, oil, cost }) {
  const output = waitingIntraday('کندل بستهٔ کافی از MT5 دریافت نشد.');
  for (const [frame, span] of Object.entries(intradaySpans)) {
    const candles = aggregate(gold, span, MINUTE).slice(-7);
    if (candles.length < 7) continue;
    const last = candles.at(-1);
    const signalAt = last.t + span;
    const expiresAt = signalAt + span;
    const range = candles.slice(0, -1);
    const continuous = candles.every((bar, i) => !i || bar.t - candles[i - 1].t === span);
    const upper = Math.max(...range.map(bar => bar.high));
    const lower = Math.min(...range.map(bar => bar.low));
    const breakout = last.close > upper && last.close > last.open ? 1 :
      last.close < lower && last.close < last.open ? -1 : 0;
    const closed = gold.filter(bar => bar.t + MINUTE <= signalAt);
    const m15 = closedTrend(closed, QUARTER, signalAt);
    const h1 = closedTrend(closed, HOUR, signalAt);
    const aligned = h1 !== 0 && h1 === m15;
    const nearEvent = events.find(event => event.t >= signalAt - NEWS_WINDOW && event.t <= expiresAt + NEWS_WINDOW);
    const meanRange = range.reduce((sum, bar) => sum + (bar.high - bar.low), 0) / range.length;
    const risk = Math.max(meanRange, Math.abs(last.close - (breakout > 0 ? last.low : last.high)), 2 * cost);
    const checks = [
      { id: 'intradayFreshness', label: 'کندل بستهٔ تایم‌فریم به‌روز است', ok: now < expiresAt },
      { id: 'intradayTrend', label: 'روندهای بستهٔ ۱۵ دقیقه و یک ساعت هم‌جهت‌اند', ok: aligned },
      { id: 'intradaySetup', label: 'شکست محدودهٔ شش کندل پیوسته در جهت روند', ok: continuous && aligned && h1 === breakout },
      { id: 'coverage', label: 'پوشش تقویم خبری در بازهٔ ورود', ok: covered(signalAt - NEWS_WINDOW, expiresAt + NEWS_WINDOW) },
      { id: 'news', label: nearEvent ? 'بازهٔ خبر · ' + nearEvent.title : 'خارج از بازهٔ خبر ثبت‌شده', ok: !nearEvent },
    ];
    const variants = {};
    for (const useOil of [false, true]) {
      const checksForOil = useOil ? [...checks, oilCheck(oil, breakout)] : checks;
      const signal = { direction: 0, checks: checksForOil, signalAt, expiresAt };
      if (risk > 0 && checksForOil.every(check => check.ok)) {
        const reward = 1.5 * (risk + cost) + cost;
        Object.assign(signal, { direction: breakout, entry: last.close, stop: last.close - breakout * risk, target: last.close + breakout * reward });
      }
      variants[Number(useOil)] = signal;
    }
    output[strategyByFrame[frame]] = variants;
  }
  return output;
}

export function intradayCharts(gold, oil) {
  return Object.fromEntries(Object.entries(intradaySpans).map(([frame, span]) => [
    frame, clipChart(aggregate(gold, span, MINUTE), aggregate(oil, span, MINUTE), span),
  ]));
}
