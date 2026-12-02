const MINUTE = 60_000;

export function appendTick(bars, { price, time }) {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(time) || time <= 0) return bars;
  const previous = bars.at(-1);
  if (previous && time < previous.tickTime) return bars;
  const t = Math.floor(time / MINUTE) * MINUTE;
  if (previous?.t === t) {
    return [...bars.slice(0, -1), {
      ...previous, high: Math.max(previous.high, price), low: Math.min(previous.low, price), close: price, tickTime: time,
    }];
  }
  return [...bars.slice(-4), { t, open: price, high: price, low: price, close: price, tickTime: time, provisional: true }];
}

export function updateNativeBar(bars, bar) {
  const previous = bars.at(-1);
  if (previous && bar.t < previous.t) return bars;
  return previous?.t === bar.t ? [...bars.slice(0, -1), bar] : [...bars.slice(-4), bar];
}

export function mergeMinuteChart(chart, bars) {
  if (!chart || !bars.length) return chart;
  const lastOfficial = chart.gold.at(-1)?.t ?? -Infinity;
  const pending = bars.filter(bar => bar.t > lastOfficial);
  if (!pending.length) return chart;
  return { ...chart, gold: [...chart.gold, ...pending].slice(-320) };
}
