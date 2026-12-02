import { assertMT5Clock, closedMT5Bars, readMT5, sortedMT5Bars, usesMT5 } from './mt5-bridge.mjs';

export const MINUTE = 60_000;
export const QUARTER = 15 * MINUTE;
export const HOUR = QUARTER * 4;
const MAX_ROWS = 150_000;
const ISO = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
export class InputError extends Error {}

export class MarketDataError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

function date(value) {
  const ms = ISO.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) throw new InputError('تاریخ باید ISO 8601 با منطقهٔ زمانی باشد.');
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCDate() !== day) {
    throw new InputError('تاریخ نامعتبر است.');
  }
  return ms;
}

function csvRows(csv, keys, convert) {
  const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const fields = lines.shift().split(',').map(field => field.trim().toLowerCase());
  if (fields.join(',') !== keys || lines.length > MAX_ROWS) {
    throw new InputError('ستون‌های CSV یا تعداد ردیف‌ها معتبر نیست.');
  }
  return lines.flatMap((line, i) => {
    if (!line.trim()) return [];
    try { return [convert(line.split(',').map(field => field.trim()))]; }
    catch (error) { throw new InputError(`ردیف ${i + 2}، ${error.message}`); }
  });
}

function candle([time, ...prices], span) {
  const [open, high, low, close] = prices.map(Number);
  if (prices.length !== 4 || prices.some(x => !x) ||
      ![open, high, low, close].every(x => Number.isFinite(x) && x > 0) ||
      high < Math.max(open, close) || low > Math.min(open, close)) {
    throw new InputError('مقادیر OHLC معتبر نیست.');
  }
  const t = date(time);
  if (t % span !== 0) throw new InputError('زمان شروع کندل با تایم‌فریم انتخابی هم‌خوان نیست.');
  return { t, open, high, low, close };
}

function sortedCandles(candles, now, span) {
  const sorted = candles.sort((a, b) => a.t - b.t);
  if (sorted.some((bar, i) => i > 0 && sorted[i - 1].t === bar.t)) {
    throw new InputError('زمان کندل تکراری است.');
  }
  return sorted.filter(bar => bar.t + span <= now);
}

export function parseCandles(csv, now, span = QUARTER) {
  const bars = csvRows(csv, 'time,open,high,low,close', fields => candle(fields, span));
  return sortedCandles(bars, now, span);
}

export function clipChart(gold, oil, span) {
  const visible = gold.slice(-320);
  const from = visible[0]?.t;
  const to = visible.at(-1)?.t;
  return { gold: visible, oil: oil.filter(bar => bar.t >= from && bar.t <= to), span };
}

function demoMinuteCandles(bars) {
  return bars.slice(-Math.ceil(320 / 15)).flatMap(bar => {
    // The sample path is synthetic. Preserve each 15-minute candle's OHLC when aggregating it.
    const path = [bar.open, bar.high, bar.low, bar.close];
    function interpolate(index) {
      if (index === 15) return bar.close;
      const segment = Math.floor(index / 5);
      const fraction = (index % 5) / 5;
      return path[segment] + (path[segment + 1] - path[segment]) * fraction;
    }
    return Array.from({ length: 15 }, (_, index) => {
      const open = interpolate(index), close = interpolate(index + 1);
      return { t: bar.t + index * MINUTE, open, close, high: Math.max(open, close), low: Math.min(open, close) };
    });
  });
}

export function parseNews(csv) {
  return csvRows(csv, 'time,title', ([time, ...parts]) => {
    const title = parts.join(',').trim();
    if (!title || title.length > 150) throw new InputError('عنوان خبر معتبر نیست.');
    return { t: date(time), title };
  });
}

const bls = 'https://www.bls.gov/schedule/2026/12_sched_list.htm';
const fed = 'https://www.federalreserve.gov/newsevents/2026-december.htm';
export const officialCalendar = {
  from: Date.parse('2026-12-01T05:00:00Z'),
  to: Date.parse('2027-01-01T05:00:00Z'),
  entries: [
    ['2026-12-04T13:30:00Z', 'اشتغال آمریکا (NFP)', bls],
    ['2026-12-09T19:00:00Z', 'تصمیم نرخ بهره (FOMC)', fed],
    ['2026-12-09T19:30:00Z', 'کنفرانس خبری فدرال رزرو', fed],
    ['2026-12-10T13:30:00Z', 'تورم مصرف‌کننده آمریکا (CPI)', bls],
    ['2026-12-15T13:30:00Z', 'تورم تولیدکننده آمریکا (PPI)', bls],
    ['2026-12-30T19:00:00Z', 'صورت‌جلسه فدرال رزرو', fed],
  ].map(([time, title, source]) => ({ t: Date.parse(time), title, source })),
};

export function demoData() {
  let seed = 3911;
  const noise = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const last = Date.parse('2026-12-02T13:00:00Z');
  const gold = [], oil = [];
  let xau = 4098, wti = 70;
  function bar(t, open, close, wick) {
    return { t, open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick * 0.8 };
  }
  for (let i = 0; i < 4320; i++) {
    const t = last - (4320 - i) * QUARTER;
    const weekday = new Date(t).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const wave = Math.sin(i / 128) * 0.78 + Math.cos(i / 832) * 0.3;
    const common = noise();
    const nextGold = xau + wave + common * 2.7 + noise() * 2.8;
    const nextOil = wti + wave * 0.012 + common * 0.071 + noise() * 0.088;
    gold.push(bar(t, xau, nextGold, 0.47 + Math.abs(noise()) * 1.65));
    oil.push(bar(t, wti, nextOil, 0.01 + Math.abs(noise()) * 0.025));
    xau = nextGold;
    wti = nextOil;
  }
  return {
    gold, oil, now: last,
    minuteChart: clipChart(demoMinuteCandles(gold), demoMinuteCandles(oil), MINUTE),
    events: [
      { t: last - 8 * 24 * HOUR, title: 'رویداد آزمایشی' },
      { t: last - 3 * 24 * HOUR - HOUR, title: 'رویداد آزمایشی' },
    ],
  };
}

let cachedMarket;
let marketRequest;
async function providerSeries(symbol, key, now, span = QUARTER) {
  const interval = span === MINUTE ? '1min' : '15min';
  const query = new URLSearchParams({
    symbol, interval, timezone: 'UTC', outputsize: span === MINUTE ? '480' : '5000',
  });
  const result = await fetch('https://api.twelvedata.com/time_series?' + query, {
    headers: { Authorization: 'apikey ' + key },
    cache: 'no-store', signal: AbortSignal.timeout(12000),
  }).catch(() => {
    throw new MarketDataError('اتصال سرور برنامه به Twelve Data برقرار نشد. اینترنت یا مسیر VPN را بررسی کنید.');
  });
  const payload = await result.json().catch(() => null);
  const code = Number(payload?.code) || result.status;
  if (code === 401) throw new MarketDataError('Twelve Data کلید API را نپذیرفت. مقدار کلید در .env.local را بررسی کنید.', 401);
  if (code === 403) throw new MarketDataError(`دسترسی کلید Twelve Data به ${symbol} در بازهٔ ${interval} تأیید نشد.`, 403);
  if (code === 429) throw new MarketDataError('سهمیهٔ درخواست Twelve Data فعلاً تمام شده است.', 429);
  if (!result.ok || !Array.isArray(payload?.values) ||
      payload.meta?.symbol !== symbol || payload.meta?.interval !== interval) {
    throw new MarketDataError(`دریافت ${symbol} ممکن نشد. پاسخ Twelve Data با نماد یا بازهٔ مورد انتظار هم‌خوان نبود.`);
  }
  const values = payload.values.map(row => candle([
    String(row.datetime).replace(' ', 'T') + 'Z', row.open, row.high, row.low, row.close,
  ], span));
  return sortedCandles(values, now, span);
}

function marketKey() {
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!key) throw new InputError('برای دادهٔ آنلاین، کلید Twelve Data را در فایل .env.local تنظیم کنید.');
  return key;
}

const mt5OilCache = new Map();

async function optionalOil(now, span) {
  const oilSymbol = process.env.WTI_SYMBOL || 'WTI/USD';
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!key) return { oil: [], oilSymbol };
  const slot = Math.floor(now / span);
  const cached = mt5OilCache.get(span);
  if (cached?.key === key && cached.oilSymbol === oilSymbol && cached.slot === slot && now < cached.retryAt) {
    return { oil: await cached.promise, oilSymbol };
  }
  const entry = { key, oilSymbol, slot, retryAt: Infinity };
  entry.promise = providerSeries(oilSymbol, key, now, span).catch(() => []).then(oil => {
    if (oil.at(-1)?.t !== (slot - 1) * span) entry.retryAt = now + 60_000;
    return oil;
  });
  mt5OilCache.set(span, entry);
  return { oil: await entry.promise, oilSymbol };
}

function nativeFrames(payload, now) {
  return {
    quarter: closedMT5Bars(payload?.quarter, QUARTER, now),
    hour: closedMT5Bars(payload?.hour, HOUR, now),
    fourHours: closedMT5Bars(payload?.fourHours, 4 * HOUR, now),
  };
}

async function mt5Market(now) {
  const payload = await readMT5('market');
  assertMT5Clock(payload.tickTime, now);
  const nativeGold = nativeFrames(payload.gold, now);
  const dailyGold = sortedMT5Bars(payload.gold.day ?? []).filter(bar => bar.t <= now);
  const nativeOil = payload.oil ? nativeFrames(payload.oil, now) : null;
  const oilData = nativeOil ? { oil: nativeOil.quarter, oilSymbol: payload.oilSymbol } : await optionalOil(now, QUARTER);
  return {
    ...oilData, gold: nativeGold.quarter, nativeGold, nativeOil, dailyGold, provider: 'mt5',
    goldSymbol: typeof payload.symbol === 'string' ? payload.symbol : 'XAUUSD',
    oilWarning: oilData.oil.length ? null : 'دادهٔ نفت در دسترس نیست. فیلتر نفت در حالت انتظار می‌ماند.',
  };
}

export async function marketData(now) {
  if (usesMT5()) return mt5Market(now);
  const key = marketKey();
  if (cachedMarket && now - cachedMarket.time < 60_000) return cachedMarket.data;
  if (!marketRequest) {
    const oilSymbol = process.env.WTI_SYMBOL || 'WTI/USD';
    marketRequest = Promise.allSettled([providerSeries('XAU/USD', key, now), providerSeries(oilSymbol, key, now)])
      .then(([gold, oil]) => {
        if (gold.status === 'rejected') throw gold.reason;
        const oilBars = oil.status === 'fulfilled' ? oil.value : [];
        const oilWarning = oilBars.length ? null : 'دادهٔ آنلاین نفت نرسید. فیلتر نفت تا رسیدن داده در حالت انتظار می‌ماند.';
        const data = { gold: gold.value, oil: oilBars, oilSymbol, oilWarning };
        cachedMarket = { time: now, data };
        return data;
      }).finally(() => { marketRequest = undefined; });
  }
  return marketRequest;
}

let cachedMinute;
let minuteRequest;
export async function marketMinuteChart(now) {
  if (usesMT5()) {
    const payload = await readMT5('minute');
    assertMT5Clock(payload.tickTime, now);
    const gold = closedMT5Bars(payload.gold, MINUTE, now);
    const nativeOil = closedMT5Bars(payload.oil, MINUTE, now);
    const oil = nativeOil.length ? nativeOil : (await optionalOil(now, MINUTE)).oil;
    if (!gold.length) throw new MarketDataError('هنوز کندل بستهٔ ۱ دقیقه‌ای MT5 در دسترس نیست.');
    return clipChart(gold, oil, MINUTE);
  }
  const key = marketKey();
  if (cachedMinute && now - cachedMinute.time < 55_000) return cachedMinute.data;
  if (!minuteRequest) {
    const oilSymbol = process.env.WTI_SYMBOL || 'WTI/USD';
    minuteRequest = Promise.allSettled([
      providerSeries('XAU/USD', key, now, MINUTE),
      providerSeries(oilSymbol, key, now, MINUTE),
    ]).then(([gold, oil]) => {
      if (gold.status === 'rejected') throw gold.reason;
      if (!gold.value.length) throw new InputError('منبع آنلاین هنوز کندل بستهٔ ۱ دقیقه‌ای طلا برنگردانده است.');
      const oilBars = oil.status === 'fulfilled' ? oil.value : [];
      const data = clipChart(gold.value, oilBars, MINUTE);
      cachedMinute = { time: now, data };
      return data;
    }).finally(() => { minuteRequest = undefined; });
  }
  return minuteRequest;
}
