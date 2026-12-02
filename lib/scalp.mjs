import { MINUTE, QUARTER } from './data.mjs';
import { aggregate, oilCheck } from './engine.mjs';
import { NEWS_WINDOW } from './market-calendar.mjs';

export const SCALP_TARGET_PIPS = 50;

function closedTrend(bars, span, signalAt) {
  const recent = aggregate(bars, span, MINUTE).slice(-6);
  const closeAt = recent.at(-1)?.t + span;
  if (recent.length < 6 || closeAt > signalAt || signalAt - closeAt >= span ||
      recent.some((bar, i) => i && bar.t - recent[i - 1].t !== span)) return 0;
  const earlier = recent.slice(0, 3).reduce((sum, bar) => sum + bar.close, 0);
  const later = recent.slice(3).reduce((sum, bar) => sum + bar.close, 0);
  return Math.sign(later - earlier);
}

export function minuteUnavailable(label) {
  const waiting = { direction: 0, checks: [{ id: 'minuteFeed', label, ok: false }] };
  return { 0: waiting, 1: waiting };
}

export function scalpSignals({ bars, point, now, events, covered, oil, cost, pipOverride }) {
  const override = pipOverride?.trim();
  const pip = override ? Number(override) : point;
  const pipSize = Number.isFinite(pip) && pip >= 1e-8 && pip <= 1 ? pip : null;
  const closed = bars.filter(bar => bar.t + MINUTE <= now);
  const last = closed.at(-1);
  if (!last) return minuteUnavailable('کندل بستهٔ ۱ دقیقه‌ای دریافت نشد.');

  const signalAt = last.t + MINUTE;
  const expiresAt = signalAt + 2 * MINUTE;
  const range = closed.slice(-7, -1);
  const continuous = range.length === 6 && range.every((bar, i) => bar.t === last.t - (6 - i) * MINUTE);
  const breakout = continuous && last.close > Math.max(...range.map(bar => bar.high)) && last.close > last.open ? 1 :
    continuous && last.close < Math.min(...range.map(bar => bar.low)) && last.close < last.open ? -1 : 0;
  const five = closedTrend(closed, 5 * MINUTE, signalAt);
  const fifteen = closedTrend(closed, QUARTER, signalAt);
  const aligned = five !== 0 && five === fifteen;
  const activeEvent = events.find(event => event.t >= signalAt - NEWS_WINDOW && event.t <= expiresAt + NEWS_WINDOW - MINUTE);
  const checks = [
    { id: 'minuteFreshness', label: 'کندل بستهٔ ۱ دقیقه‌ای به‌روز است', ok: now < signalAt + MINUTE },
    { id: 'pipSize', label: 'اندازهٔ پیپ طلا از MT5 یا تنظیمات دریافت شد', ok: pipSize !== null },
    { id: 'minuteTrend', label: 'روند کندل‌های بستهٔ ۵ و ۱۵ دقیقه هم‌جهت است', ok: aligned },
    { id: 'minuteSetup', label: 'بسته‌شدن کندل ۱ دقیقه بیرون محدودهٔ ۶ کندل قبلی و هم‌جهت با روند', ok: aligned && breakout === five },
    { id: 'coverage', label: 'پوشش تقویم خبری برای زمان ورود', ok: covered(signalAt - NEWS_WINDOW, expiresAt + NEWS_WINDOW - MINUTE) },
    { id: 'news', label: activeEvent ? 'بازهٔ خبر · ' + activeEvent.title : 'خارج از بازهٔ خبر ثبت‌شده', ok: !activeEvent },
  ];
  const result = {};
  for (const useOil of [false, true]) {
    const variant = useOil ? [...checks, oilCheck(oil, breakout)] : checks;
    const signal = { direction: 0, checks: variant, signalAt, expiresAt, pipSize, cost };
    if (variant.every(check => check.ok)) {
      const meanRange = range.reduce((sum, bar) => sum + bar.high - bar.low, 0) / range.length;
      const risk = Math.max(1.35 * meanRange, 2 * pipSize);
      const reward = Math.max(1.8 * risk, SCALP_TARGET_PIPS * pipSize + cost);
      Object.assign(signal, {
        direction: breakout, entry: last.close, stop: last.close - breakout * risk,
        target: last.close + breakout * reward,
        targetPips: (reward - cost) / pipSize,
      });
    }
    result[Number(useOil)] = signal;
  }
  return result;
}
