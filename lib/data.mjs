export const QUARTER = 15 * 60_000;
export const HOUR = QUARTER * 4;
const MAX_ROWS = 150_000;
const ISO = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
export class InputError extends Error {}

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

function candle([time, ...prices]) {
  const [open, high, low, close] = prices.map(Number);
  if (prices.length !== 4 || prices.some(x => !x) ||
      ![open, high, low, close].every(x => Number.isFinite(x) && x > 0) ||
      high < Math.max(open, close) || low > Math.min(open, close)) {
    throw new InputError('مقادیر OHLC معتبر نیست.');
  }
  const t = date(time);
  if (t % QUARTER !== 0) throw new InputError('زمان شروع کندل باید روی مرز ۱۵ دقیقه باشد.');
  return { t, open, high, low, close };
}

function sortedCandles(candles, now) {
  const sorted = candles.sort((a, b) => a.t - b.t);
  if (sorted.some((bar, i) => i > 0 && sorted[i - 1].t === bar.t)) {
    throw new InputError('زمان کندل تکراری است.');
  }
  return sorted.filter(bar => bar.t + QUARTER <= now);
}

export function parseCandles(csv, now) {
  return sortedCandles(csvRows(csv, 'time,open,high,low,close', candle), now);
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
  return { gold, oil, now: last, events: [
    { t: last - 8 * 24 * HOUR, title: 'رویداد آزمایشی' },
    { t: last - 3 * 24 * HOUR - HOUR, title: 'رویداد آزمایشی' },
  ] };
}

let cachedMarket;
let marketRequest;
async function providerSeries(symbol, key, now) {
  const query = new URLSearchParams({
    symbol, apikey: key, interval: '15min', timezone: 'UTC', outputsize: '5000',
  });
  const result = await fetch('https://api.twelvedata.com/time_series?' + query, {
    cache: 'no-store', signal: AbortSignal.timeout(12000),
  });
  const payload = await result.json();
  if (!result.ok || !Array.isArray(payload.values) ||
      payload.meta?.symbol !== symbol || payload.meta?.interval !== '15min') {
    throw new InputError(`دریافت ${symbol} ممکن نشد. کلید، دسترسی پلن یا محدودیت درخواست را بررسی کنید.`);
  }
  const values = payload.values.map(row => candle([
    String(row.datetime).replace(' ', 'T') + 'Z', row.open, row.high, row.low, row.close,
  ]));
  return sortedCandles(values, now);
}

export async function marketData(now) {
  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key) throw new InputError('برای دادهٔ آنلاین، کلید Twelve Data را در فایل .env.local تنظیم کنید.');
  if (cachedMarket && now - cachedMarket.time < 60_000) return cachedMarket.data;
  if (!marketRequest) {
    const oilSymbol = process.env.WTI_SYMBOL || 'WTI/USD';
    marketRequest = Promise.all([providerSeries('XAU/USD', key, now), providerSeries(oilSymbol, key, now)])
      .then(([gold, oil]) => {
        const data = { gold, oil, oilSymbol };
        cachedMarket = { time: now, data };
        return data;
      }).finally(() => { marketRequest = undefined; });
  }
  return marketRequest;
}
