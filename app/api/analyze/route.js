import { strategies } from '../../../lib/strategies.mjs';
import { configuredPaperCost } from '../../../lib/paper-config.mjs';
import { intradayCharts, intradaySignals, readIntraday, waitingIntraday } from '../../../lib/intraday.mjs';
import { marketCalendar, NEWS_WINDOW } from '../../../lib/market-calendar.mjs';
import { readPaper, updatePaper } from '../../../lib/paper-store.mjs';
import { MT5BridgeError } from '../../../lib/mt5-bridge.mjs';
import { aggregate, analyze } from '../../../lib/engine.mjs';
import { clipChart, MINUTE, QUARTER, demoData, officialCalendar, InputError, MarketDataError, marketData, parseCandles, parseNews } from '../../../lib/data.mjs';

export const runtime = 'nodejs';
const LIMIT = 18 * 1024 * 1024;
const MAX_NEWS = 10_000;

async function readJson(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError('بدنهٔ درخواست خالی است.');
  const decoder = new TextDecoder();
  let length = 0, json = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > LIMIT) {
      await reader.cancel();
      throw new InputError('حجم فایل‌های ورودی بیش از ۱۸ مگابایت است.');
    }
    json += decoder.decode(value, { stream: true });
  }
  try {
    const parsed = JSON.parse(json + decoder.decode());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {}
  throw new InputError('ورودی JSON معتبر نیست.');
}

function dateBoundary(input) {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    throw new InputError('بازهٔ پوشش تقویم CSV را وارد کنید.');
  }
  const time = Date.parse(input + 'T00:00:00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== input) {
    throw new InputError('تاریخ پوشش تقویم معتبر نیست.');
  }
  return time;
}

function result(data) {
  data.signals = Object.fromEntries(Object.entries(data.signals).filter(([id]) => Object.hasOwn(strategies, id)));
  data.tests = data.tests.filter(test => test.strategy === 'combined');
  return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
}

export function GET() {
  const demo = demoData();
  return result(analyze({
    ...demo, mode: 'demo', cost: 0.6, newsCovered: true,
    upcoming: officialCalendar.entries, events: [...demo.events, ...officialCalendar.entries].sort((a, b) => a.t - b.t),
  }));
}

async function addIntraday(analysis, events, covered) {
  try {
    const { payload, gold, oil, now } = await readIntraday();
    if (payload.symbol !== analysis.goldSymbol) {
      throw new MT5BridgeError('نماد نمودار با نماد تحلیل MT5 یکسان نیست.');
    }
    const cost = configuredPaperCost();
    analysis.contract = payload.contract ?? null;
    analysis.paperCost = cost;
    Object.assign(analysis.charts, intradayCharts(gold, oil));
    Object.assign(analysis.signals, now - payload.tickTime < 2 * MINUTE ?
      intradaySignals({ gold, now, events, covered, oil: analysis.oil, cost }) :
      waitingIntraday('در انتظار قیمت تازه از MT5.'));
  } catch (error) {
    Object.assign(analysis.signals, waitingIntraday(error instanceof MT5BridgeError ?
      error.message : 'دادهٔ کوتاه‌مدت MT5 در دسترس نیست.'));
  }
}

export async function POST(request) {
  try {
    const { mode, goldCsv, oilCsv, newsCsv, newsFrom, newsTo, cost, csvInterval = '15m' } = await readJson(request);
    if (!['demo', 'import', 'online'].includes(mode) ||
        typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 100) {
      throw new InputError('حالت داده یا هزینهٔ معامله معتبر نیست.');
    }
    if (mode === 'import' && !['1m', '15m'].includes(csvInterval)) {
      throw new InputError('تایم‌فریم CSV باید ۱ یا ۱۵ دقیقه باشد.');
    }
    for (const csv of [goldCsv, oilCsv, newsCsv]) {
      if (csv != null && typeof csv !== 'string') throw new InputError('ورودی CSV معتبر نیست.');
    }
    const now = Date.now();
    let custom = newsCsv ? parseNews(newsCsv) : [];
    if (custom.length > MAX_NEWS) throw new InputError('تعداد رویدادهای خبری از حد مجاز بیشتر است.');
    let coverage = newsCsv ? [dateBoundary(newsFrom), dateBoundary(newsTo) + 86_400_000] : null;
    if (coverage && (coverage[1] <= coverage[0] || custom.some(e => e.t < coverage[0] || e.t >= coverage[1]))) {
      throw new InputError('تاریخ‌های خبر باید داخل بازهٔ پوشش تقویم باشند.');
    }
    const demo = mode === 'demo' ? demoData() : null;
    let series = demo;
    if (mode === 'online') series = await marketData(now);
    if (mode === 'import') {
      const span = csvInterval === '1m' ? MINUTE : QUARTER;
      const gold = parseCandles(goldCsv || '', now, span);
      const oil = oilCsv ? parseCandles(oilCsv, now, span) : [];
      series = span === MINUTE ? {
        gold: aggregate(gold, QUARTER, MINUTE), oil: aggregate(oil, QUARTER, MINUTE),
        minuteChart: clipChart(gold, oil, MINUTE),
      } : { gold, oil };
    }
    if (series.gold.length < 420) {
      if (mode === 'online') throw new MarketDataError(`${series.provider === 'mt5' ? 'ترمینال MT5' : 'Twelve Data'} برای تحلیل کمتر از ۴۲۰ کندل بستهٔ ۱۵ دقیقه‌ای طلا برگرداند.`);
      throw new InputError('حداقل ۴۲۰ کندل کامل ۱۵ دقیقه‌ای طلا برای تحلیل لازم است. در حالت ۱ دقیقه‌ای، فایل باید دست‌کم ۶٬۳۰۰ کندل داشته باشد.');
    }
    if (series.provider === 'mt5') {
      if (newsCsv) {
        const saved = await updatePaper(state => {
          state.calendar = { events: custom, coverage };
          return true;
        });
        if (!saved) throw new MarketDataError('دفتر آزمایشی در حال ذخیره است. چند ثانیه بعد دوباره تحلیل را اجرا کنید.');
      } else {
        const state = await readPaper().catch(() => null);
        const calendar = state?.calendar;
        if (calendar) ({ events: custom, coverage } = calendar);
      }
    }
    const { events, covered } = marketCalendar(custom, coverage, demo?.events);
    const time = demo?.now ?? now;
    const analysis = analyze({
      ...series, mode, cost, now: time, events,
      newsCovered: covered(time - NEWS_WINDOW, time + NEWS_WINDOW),
      historicalNewsCovered: Boolean(demo) || covered(series.gold[Math.floor(series.gold.length * 0.7)].t, series.gold.at(-1).t),
      upcoming: events.filter(event => event.t >= time).slice(0, 12),
    });
    if (series.provider === 'mt5') {
      await addIntraday(analysis, events, covered);
    }
    return result(analysis);
  } catch (error) {
    return Response.json({
      error: (error instanceof InputError || error instanceof MarketDataError || error instanceof MT5BridgeError) ? error.message : 'ارتباط با منبع داده برقرار نشد یا پردازش داده ناموفق بود.',
    }, { status: error instanceof InputError ? 400 : (error instanceof MarketDataError || error instanceof MT5BridgeError) ? error.status : 502 });
  }
}
