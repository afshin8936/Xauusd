'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Chart from './chart';
import PaperPanel from './paper-panel';
import { useLiveGold } from './use-live-gold';
import { entryStrategies, minuteStrategy, quarterStrategies, signalTimeframes, strategies } from '../lib/strategies.mjs';
import { mergeMinuteChart } from '../lib/live-candles.mjs';
import { useMinuteChart } from './use-minute-chart';

const prices = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fa = new Intl.NumberFormat('fa-IR');
const smallPrice = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
const noSignal = { direction: 0, checks: [] };
const date = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium', timeStyle: 'short' });
const shortDate = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', dateStyle: 'medium' });
const format = value => value == null ? '—' : prices.format(value);
const directionLabel = value => value === 1 ? 'صعودی' : value === -1 ? 'نزولی' : 'خنثی';
const action = value => value === 1 ? 'خرید' : value === -1 ? 'فروش' : 'انتظار';
const tone = value => value === 1 ? 'positive' : value === -1 ? 'negative' : 'neutral';
const modes = { demo: 'دادهٔ آزمایشی', import: 'فایل تاریخی', online: 'منبع آنلاین' };
const timeframes = { '1m': '۱ دقیقه', '15m': '۱۵ دقیقه', '1h': '۱ ساعت', '4h': '۴ ساعت' };
const storageKey = 'xau-gold-desk-paper-v1';
const timeframeKey = 'xau-chart-timeframe';
const autoKey = 'xau-online-auto';

function savePreference(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

export default function Dashboard({ initial, onlineConfigured, paperEnabled }) {
  const [data, setData] = useState(initial);
  const [mode, setMode] = useState(onlineConfigured ? 'online' : 'demo');
  const [quarterStrategy, setQuarterStrategy] = useState('combined');
  const [signalFrame, setSignalFrame] = useState('15m');
  const [oilFilter, setOilFilter] = useState(true);
  const [timeframe, setTimeframe] = useState('15m');
  const [showOil, setShowOil] = useState(true);
  const [cost, setCost] = useState('0.60');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(false);
  const [paper, setPaper] = useState([]);
  const [clock, setClock] = useState(0);
  const lastRequest = useRef(null);
  const inFlight = useRef(false);
  const started = useRef(false);
  const supportsMinuteSignals = data.provider === 'mt5' && data.mode === 'online';
  const minuteSignal = supportsMinuteSignals && signalFrame === '1m';
  const strategy = minuteSignal ? minuteStrategy : quarterStrategy;
  const onlineMinute = data.mode === 'online' && timeframe === '1m';
  const minute = useMinuteChart(onlineMinute, onlineMinute);
  const goldLive = useLiveGold(onlineMinute);

  const run = useCallback(async (payload, background = false) => {
    if (inFlight.current) return;
    inFlight.current = true;
    if (!background) setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/analyze', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'تحلیل انجام نشد.');
      lastRequest.current = payload;
      setClock(Date.now());
      setData(result);
    } catch (issue) {
      setError(issue.message || 'ارتباط با برنامه برقرار نشد.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    try {
      const savedTimeframe = localStorage.getItem(timeframeKey);
      if (Object.hasOwn(timeframes, savedTimeframe)) setTimeframe(savedTimeframe);
      setAuto(localStorage.getItem(autoKey) === 'true');
    } catch {}
    if (onlineConfigured) run({ mode: 'online', cost: initial.cost });
  }, [initial.cost, onlineConfigured, run]);

  useEffect(() => {
    if ((!auto && !minuteSignal) || mode !== 'online' || data.mode !== 'online') return;
    const interval = setInterval(() => {
      if (!document.hidden && lastRequest.current?.mode === 'online') run(lastRequest.current, true);
    }, minuteSignal ? 20_000 : 60_000);
    return () => clearInterval(interval);
  }, [auto, minuteSignal, mode, data.mode, run]);

  useEffect(() => {
    if (data.mode !== 'online') return;
    const updateClock = () => setClock(Date.now());
    const timer = setInterval(updateClock, 5_000);
    const expiry = setTimeout(updateClock, Math.max(0, data.signalExpiresAt - Date.now()));
    document.addEventListener('visibilitychange', updateClock);
    return () => {
      clearInterval(timer);
      clearTimeout(expiry);
      document.removeEventListener('visibilitychange', updateClock);
    };
  }, [data.mode, data.signalExpiresAt]);

  useEffect(() => {
    if (paperEnabled) return;
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch {}
    if (!Array.isArray(saved)) saved = [];
    if (data.mode === 'online') {
      const next = Object.entries(data.signals).flatMap(([name, variants]) =>
        Object.entries(variants).filter(([, value]) => value.direction).map(([oil, value]) => ({
          ...value, t: data.time, name, oil, id: [data.time, name, oil].join('/'),
        })));
      const known = new Set(saved.map(item => item.id));
      saved = [...next.filter(item => !known.has(item.id)), ...saved].slice(0, 100);
      try { localStorage.setItem(storageKey, JSON.stringify(saved)); } catch {}
    }
    setPaper(saved);
  }, [data, paperEnabled]);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const files = ['goldCsv', 'oilCsv', 'newsCsv'];
    const payload = {
      mode, cost: Number(cost), newsFrom: form.get('newsFrom'), newsTo: form.get('newsTo'),
      csvInterval: form.get('csvInterval') || '15m',
    };
    try {
      let size = 0;
      for (const key of files) {
        const file = form.get(key);
        if (!file?.size) continue;
        size += file.size;
        if (size > 16 * 1024 * 1024) throw new Error('مجموع حجم فایل‌های CSV باید کمتر از ۱۶ مگابایت باشد.');
        payload[key] = await file.text();
      }
      await run(payload);
    } catch (issue) { setError(issue.message); }
  }

  const signal = data.signals[strategy]?.[Number(oilFilter)] ?? noSignal;
  const signalTime = minuteSignal ? signal.signalAt : data.time;
  const signalExpiry = minuteSignal ? signal.expiresAt : data.signalExpiresAt;
  const selected = data.tests.find(test => test.strategy === strategy && test.useOil === oilFilter);
  const outdated = data.stale || (data.signalExpiresAt != null && clock >= data.signalExpiresAt);
  const signalOutdated = minuteSignal ? signalExpiry != null && clock >= signalExpiry : outdated;
  const approachingEvent = data.mode === 'online' && data.upcoming.find(event => Math.abs(event.t - clock) <= 30 * 60_000);
  const signalValid = !(data.mode === 'online' && (error || signalOutdated || approachingEvent));
  const signalDirection = signalValid ? signal.direction : 0;
  const blockers = {
    trend: 'روندهای ۱ و ۴ ساعته هم‌جهت نیستند یا دادهٔ کافی وجود ندارد.',
    setup: 'الگوی ورود روی آخرین کندل بستهٔ ۱۵ دقیقه تأیید نشد.',
    freshness: 'آخرین کندل ۱۵ دقیقه‌ای قدیمی است.',
    minuteFreshness: 'آخرین کندل ۱ دقیقه‌ای قدیمی است.',
    pipSize: 'اندازهٔ پیپ مشخص نیست. رابط MT5 را به‌روز کنید یا MT5_GOLD_PIP_SIZE را تنظیم کنید.',
  };
  const failed = signal.checks.find(check => check.id !== 'setup' && check.id !== 'minuteSetup' && !check.ok) ??
    signal.checks.find(check => !check.ok);
  const waitReason = approachingEvent ? 'توقف سیگنال در بازهٔ ' + approachingEvent.title :
    signalOutdated ? (minuteSignal ? blockers.minuteFreshness : blockers.freshness) :
    !signalValid ? 'دادهٔ تازه از منبع آنلاین دریافت نشد.' :
    (blockers[failed?.id] ?? failed?.label ?? 'شرایط ورود کامل نشده است.');
  const level = minuteSignal ? value => smallPrice.format(value) : format;
  const risk = signalDirection ? Math.abs(signal.entry - signal.stop) : 0;
  const rewardRatio = risk > 0 ? Math.abs(signal.target - signal.entry) / risk : null;
  const selectedPaper = paper.filter(row => row.name === strategy && row.oil === String(Number(oilFilter)));
  const confirmedChart = onlineMinute ? minute.chart : data.charts[timeframe];
  const chart = onlineMinute ? mergeMinuteChart(confirmedChart, goldLive.bars) : confirmedChart;
  const chartCandle = confirmedChart?.gold.at(-1);
  const chartClose = chartCandle ? chartCandle.t + confirmedChart.span : null;
  const lastQuote = goldLive.bars.at(-1);
  const streamStatus = goldLive.status === 'live' && lastQuote && clock - lastQuote.tickTime >= 60_000
    ? 'waiting' : goldLive.status;
  const hasChartOil = Boolean(chart?.oil.length);
  const chartDelayed = onlineMinute && chartClose !== null && clock - chartClose >= 2 * chart.span;
  const historical = data.mode === 'import';

  return <main>
    <header className="top">
      <div className="top-inner">
        <a className="brand" href="#" aria-label="میز طلا، صفحه اصلی">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span><strong>میز طلا</strong><small>اونس جهانی و نفت خام</small></span>
        </a>
        <nav aria-label="بخش‌های داشبورد">
          <a href="#market">بازار</a><a href="#backtest">بک‌تست</a><a href="#source">منبع داده</a>
        </nav>
        <span className="market-chip" dir="ltr">XAU / USD</span>
      </div>
    </header>

    <div className="shell">
      <section className="intro" id="market">
        <div><h1>داشبورد اونس جهانی</h1><p>{historical ? 'بازخوانی دادهٔ تاریخی' : 'تحلیل کندلی، نفت WTI و رویدادهای اقتصادی آمریکا'}</p></div>
        <div className="state"><span className={data.mode === 'online' && !outdated && !error ? 'live' : ''} />
          {data.provider === 'mt5' ? 'منبع آنلاین · MT5' : modes[data.mode]}{outdated ? ' · قدیمی' : ''}</div>
      </section>
      {data.mode === 'demo' && <div className="notice">قیمت‌ها و معاملات این نما از دادهٔ شبیه‌سازی‌شده‌اند.
        {mode === 'online' && busy ? ' در حال دریافت دادهٔ آنلاین…' : <a href="#source">انتخاب دادهٔ واقعی</a>}</div>}
      {mode === 'online' && error && <div className="notice" role="alert">{error}</div>}
      {data.mode === 'online' && data.oilWarning && <div className="notice">{data.oilWarning}</div>}

      <section className="metrics" aria-label="شاخص‌ها">
        <Kpi label="آخرین بسته‌شدن طلا (۱۵ دقیقه)" value={format(data.price)} detail="دلار به‌ازای هر اونس" />
        <Kpi label="روند ۱ ساعته" value={directionLabel(data.oneHour)} color={tone(data.oneHour)} detail="EMA 8 / 21" />
        <Kpi label="روند ۴ ساعته" value={directionLabel(data.fourHour)} color={tone(data.fourHour)} detail="EMA 8 / 21" />
        <Kpi label="تغییر ساعتی نفت WTI" value={data.oil ? format(data.oil.change) + '%' : '—'} color={tone(Math.sign(data.oil?.change ?? 0))}
          detail={data.oil?.correlation == null ? 'همبستگی: نمونهٔ هم‌زمان کافی نیست' :
            'همبستگی با طلا: ' + format(data.oil.correlation) + ' · ' + fa.format(data.oil.samples) + ' نمونه'} />
      </section>

      <div className="market-grid">
        <section className="panel graph">
          <div className="panel-head">
            <div><h2>نمودار قیمت</h2>{data.provider === 'mt5' && <p>قیمت و کندل از MT5 · <bdi>{data.goldSymbol}</bdi></p>}{chartClose !== null && <p>بسته‌شدن آخرین کندل · {date.format(chartClose)} تهران</p>}</div>
            <div className="segments" aria-label="تایم‌فریم">
              {Object.entries(timeframes).map(([value, name]) =>
                <button key={value} type="button" aria-pressed={value === timeframe} onClick={() => { setTimeframe(value); savePreference(timeframeKey, value); }}>{name}</button>)}
            </div>
          </div>
          {data.provider === 'mt5' && !onlineMinute && <p className="footnote">برای دیدن حرکت لحظه‌ای، تایم‌فریم ۱ دقیقه را انتخاب کنید.</p>}
          {onlineMinute && <>
            <div className="stream-info">
              <span className={streamStatus === 'live' ? 'positive' : ''} role="status">{{
                connecting: 'در حال اتصال به قیمت لحظه‌ای…',
                waiting: 'در انتظار قیمت جدید',
                'clock-ahead': 'زمان قیمت MT5 از UTC جلوتر است. تنظیم اختلاف ساعت رابط MT5 را بررسی کنید.',
                live: data.provider === 'mt5' ? 'کندل زندهٔ MT5' : 'قیمت لحظه‌ای طلا',
                reconnecting: 'اتصال لحظه‌ای قطع شد. در حال تلاش دوباره…',
                denied: 'اشتراک لحظه‌ای طلا پذیرفته نشد. دسترسی حساب و اتصال باز Playground را بررسی کنید.',
              }[streamStatus]}</span>
              {lastQuote && <><strong dir="ltr">{format(lastQuote.close)}</strong>
                <time dateTime={new Date(lastQuote.tickTime).toISOString()}>{date.format(lastQuote.tickTime)} تهران</time></>}
            </div>
            <button type="button" className="chart-refresh" onClick={minute.refresh} disabled={minute.busy}>
              {minute.busy ? 'در حال دریافت…' : 'تازه‌سازی نمودار ۱ دقیقه‌ای'}
            </button>
            {minute.error && <p className="inline-notice" role="alert">{minute.error}</p>}
            {chartDelayed && <p className="inline-notice">آخرین کندل ۱ دقیقه‌ای با تأخیر است. زمان بسته‌شدن را بررسی کنید.</p>}
          </>}
          {chartCandle ? <>
            <Chart key={timeframe} timeframe={timeframe} data={chart} showOil={showOil && hasChartOil} />
            <div className="chart-foot">
              <span><i className="color-key" /> طلا · دلار/اونس</span>
              <label><input type="checkbox" checked={showOil && hasChartOil} disabled={!hasChartOil} onChange={event => setShowOil(event.target.checked)} />
                <i className="color-key oil" /> نفت WTI · دلار/بشکه{!hasChartOil && ' · داده موجود نیست'}</label>
            </div>
          </> : <p className="chart-empty" role="status">{onlineMinute
            ? (minute.error ? 'نمودار ۱ دقیقه‌ای در دسترس نیست.' : 'در حال دریافت کندل‌های ۱ دقیقه‌ای…')
            : timeframe === '1m' ? 'برای نمایش این بازه، در بخش منبع داده فایل CSV با کندل‌های ۱ دقیقه‌ای وارد کنید.' : 'کندل کامل برای این بازه موجود نیست.'}</p>}
        </section>

        <section className="panel signal">
          <div className="panel-head"><div><h2>{historical ? 'سیگنال آخرین کندل تاریخی' : 'وضعیت سیگنال'}</h2><p>{data.mode === 'demo' ? 'نتیجهٔ آزمایشی' : modes[data.mode]} · کندل بستهٔ {signalTimeframes[minuteSignal ? '1m' : '15m']}</p></div></div>
          <div className={'signal-badge ' + tone(signalDirection)}>{action(signalDirection)}</div>
          <div className="signal-controls">
            {supportsMinuteSignals && <label className="field">تایم‌فریم سیگنال
              <select value={signalFrame} onChange={event => {
                const frame = event.target.value;
                setSignalFrame(frame);
                setTimeframe(frame);
                savePreference(timeframeKey, frame);
              }}>{Object.entries(signalTimeframes).map(([id, title]) =>
                <option key={id} value={id}>{title}</option>)}</select>
            </label>}
            <label className="field">روش سیگنال
              <select value={strategy} onChange={event => setQuarterStrategy(event.target.value)}>{Object.entries(minuteSignal ?
                { [minuteStrategy]: strategies[minuteStrategy] } : quarterStrategies).map(([id, title]) =>
                <option key={id} value={id}>{title}</option>)}</select>
            </label>
            <label className="toggle"><input checked={oilFilter} type="checkbox" onChange={event => setOilFilter(event.target.checked)} /> فیلتر نفت WTI</label>
          </div>
          {signal.setups && <div className="signal-votes">
            <p>تأیید الگوی ورود <strong>{fa.format(signal.setups.filter(setup => setup.confirmed).length)} از {fa.format(signal.setups.length)}</strong></p>
            <ul>{signal.setups.map(setup => <li key={setup.id}>
              {entryStrategies[setup.id]} <span className={setup.confirmed ? 'positive' : ''}>{setup.confirmed ? 'تأیید شد' : 'تأیید نشد'}</span>
            </li>)}</ul>
          </div>}
          {strategy === 'nodeHunt' && <p className="footnote">روش آزمایشی · مقایسه در بک‌تست و دفتر MT5</p>}
          {minuteSignal && <p className="footnote">روش آزمایشی · حداقل هدف خالص ۵۰ پیپ در شبیه‌سازی
            {signal.pipSize && <> · هر پیپ <bdi dir="ltr">{smallPrice.format(signal.pipSize)}</bdi> دلار/اونس</>}
            {signal.cost != null && <> · هزینهٔ مبنا <bdi dir="ltr">{format(signal.cost)}</bdi> دلار/اونس</>}
          </p>}
          {signal.zone && <p className="footnote">ناحیهٔ گره <bdi dir="ltr">{format(signal.zone.low)} – {format(signal.zone.high)}</bdi></p>}
          {signalDirection ? <>
            <dl className="levels">
              <div><dt>ورود مرجع</dt><dd>{level(signal.entry)}</dd></div>
              <div><dt>حد ضرر</dt><dd>{level(signal.stop)}</dd></div>
              <div><dt>هدف</dt><dd>{level(signal.target)}</dd></div>
            </dl>
            <p className="footnote">نسبت سود بالقوه به ریسک <bdi dir="ltr">{format(rewardRatio)}:1</bdi></p>
            {minuteSignal && <p className="footnote">هدف خالص مدل‌شده <bdi dir="ltr">{fa.format(signal.targetPips)}</bdi> پیپ</p>}
            {signalExpiry && <p className="footnote">اعتبار ورود تا {date.format(signalExpiry)} تهران</p>}
          </> : <p className="inline-notice">{waitReason}</p>}
          {signalTime && <p className="signal-time">زمان بسته‌شدن کندل تحلیل‌شده · {date.format(signalTime)} تهران</p>}
          <details className="signal-detail">
            <summary>جزئیات شرایط ورود</summary>
            <ul className="checks">{signal.checks.map(({ id, label, ok }) =>
              <li key={id}><span className={ok ? 'pass' : ''} aria-label={ok ? 'برقرار' : 'برقرار نیست'}>{ok ? '✓' : '−'}</span>{label}</li>)}</ul>
          </details>
        </section>
      </div>

      <div className="details-grid">
        <section className="panel results" id="backtest">
          <div className="panel-head">
            <div><h2>مقایسهٔ استراتژی‌ها</h2><p>۳۰٪ پایانی داده‌ها · {shortDate.format(data.from)} تا {shortDate.format(data.to)}</p></div>
          </div>
          <div className="scroll">
            <table><thead><tr><th>استراتژی</th><th>نفت</th><th>معامله</th><th>درصد برد</th><th>خالص</th><th>افت بیشینه</th></tr></thead>
              <tbody>{data.tests.map(test => {
                const active = selected === test;
                return <tr key={test.strategy + test.useOil} className={active ? 'selected' : ''}>
                  <th scope="row">{strategies[test.strategy]}</th><td>{test.useOil ? 'با فیلتر' : 'بدون فیلتر'}</td>
                  <td>{fa.format(test.count)}</td><td dir="ltr">{test.winRate == null ? '—' : format(test.winRate) + '%'}</td>
                  <td dir="ltr" className={tone(Math.sign(test.net))}>{test.count ? format(test.net) : '—'}</td>
                  <td dir="ltr">{test.count ? format(test.maxDrawdown) : '—'}</td>
                </tr>;
              })}</tbody></table>
          </div>
          <p className="footnote">خالص و افت بر مبنای معاملات بسته‌شده و بر حسب دلار/اونس‌اند. هزینهٔ رفت‌وبرگشت هر معامله {format(data.cost)} دلار/اونس است.</p>
          {!data.historicalNewsCovered && <p className="inline-notice">پوشش تقویم برای کل دورهٔ بک‌تست موجود نیست. فیلتر فقط روی خبرهای ثبت‌شده اعمال شده.</p>}
          {minuteSignal && <p className="footnote">آمار روش ۱ دقیقه‌ای در دفتر معاملات آزمایشی MT5 ثبت می‌شود. جدول بالا مربوط به روش‌های ۱۵ دقیقه‌ای است.</p>}
          {selected && <details>
            <summary>آخرین معاملات شبیه‌سازی‌شدهٔ ردیف انتخابی</summary>
            {selected.recent.length ? <div className="scroll"><table>
              <thead><tr><th>ورود به وقت تهران</th><th>جهت</th><th>ورود</th><th>خروج</th><th>خالص</th></tr></thead>
              <tbody>{selected.recent.map(trade => <tr key={trade.t}><td>{date.format(trade.t)}</td><td>{action(trade.direction)}</td>
                <td>{format(trade.entry)}</td><td>{format(trade.exit)}</td><td dir="ltr">{format(trade.pnl)}</td></tr>)}</tbody>
            </table></div> : <p className="footnote">در این بازه معامله‌ای ثبت نشد.</p>}
          </details>}
        </section>

        <section className="panel calendar">
          <div className="panel-head"><div><h2>تقویم اقتصادی</h2><p>به وقت تهران · توقف از ۳۰ دقیقه قبل تا ۳۰ دقیقه بعد</p></div></div>
          <ul>{data.upcoming.slice(0, 6).map(event =>
            <li key={`${event.t}-${event.title}`}><time>{date.format(event.t)}</time>
              {event.source ? <a href={event.source} target="_blank" rel="noreferrer">{event.title}</a> : <span>{event.title}</span>}</li>)}</ul>
          {!data.upcoming.length && <p className="footnote">خبر آینده در تقویم فعلی ثبت نشده است.</p>}
          <p className="footnote">تقویم داخلی شامل رویدادهای منتخب دسامبر ۲۰۲۶ است. CSV در بازهٔ پوشش اعلامی جایگزین تقویم داخلی می‌شود.</p>
        </section>
      </div>

      {data.provider === 'mt5' && <section className="panel input-panel" id="daily-backtest">
        <div className="panel-head"><div>
          <h2>آزمون فیلتر روزانهٔ MT5</h2>
          <p>برآیند فعلی در برابر برآیند همراه با جهت کندل روز قبل و قیمت بازشدن روز · {oilFilter ? 'با فیلتر نفت' : 'بدون فیلتر نفت'}</p>
        </div></div>
        {data.dailyContext && <dl className="levels daily-levels">
          <div><dt>بازشدن روزِ کندل تحلیل‌شده</dt><dd>{format(data.dailyContext.open)}</dd></div>
          <div><dt>بازشدن روز معاملاتی قبل</dt><dd>{format(data.dailyContext.priorOpen)}</dd></div>
          <div><dt>بسته‌شدن روز معاملاتی قبل</dt><dd>{format(data.dailyContext.priorClose)}</dd></div>
        </dl>}
        {data.dailyComparison.length ? <div className="scroll"><table>
          <thead><tr><th>بازه به وقت تهران</th><th>روش</th><th>برد / معامله</th><th>درصد برد</th><th>خالص</th><th>افت بیشینه</th></tr></thead>
          <tbody>{data.dailyComparison.flatMap(period => {
            const variant = period.variants[Number(oilFilter)];
            return [['برآیند فعلی', variant.baseline], ['با فیلتر روزانه', variant.daily]].map(([label, row]) =>
              <tr key={period.from + label}><td>{shortDate.format(period.from)} تا {shortDate.format(period.to)}</td>
                <th scope="row">{label}</th><td>{fa.format(row.wins)} / {fa.format(row.count)}</td>
                <td dir="ltr">{row.winRate == null ? '—' : format(row.winRate) + '%'}</td>
                <td dir="ltr" className={tone(Math.sign(row.net))}>{row.count ? format(row.net) : '—'}</td>
                <td dir="ltr">{row.count ? format(row.maxDrawdown) : '—'}</td>
              </tr>);
          })}</tbody>
        </table></div> : <p className="inline-notice">کندل روزانهٔ کامل برای کل بازهٔ مقایسه در دسترس نیست. رابط MT5 باید از نسخهٔ جدید اجرا شده باشد.</p>}
        <p className="footnote">۳۰٪ پایانی داده‌ها به دو بازهٔ زمانی جدا تقسیم شده. درصد برد از معاملات با نتیجهٔ مثبت پس از هزینه محاسبه می‌شود. سود خالص و افت بر حسب دلار/اونس‌اند. فیلتر روزانه در مرحلهٔ بک‌تست است.</p>
        {!data.historicalNewsCovered && <p className="inline-notice">پوشش کامل اخبار این بازه ثبت نشده. فیلتر فقط روی خبرهای موجود اجرا شده است.</p>}
      </section>}

      <section className="panel input-panel" id="source">
        <div className="panel-head"><div><h2>منبع داده و تنظیمات آزمون</h2><p>{fa.format(data.count)} کندل طلا · {fa.format(data.oilCount)} کندل نفت در تحلیل فعلی</p></div></div>
        <form onSubmit={submit}>
          <div className="form-grid">
            <label className="field">منبع داده<select value={mode} onChange={event => setMode(event.target.value)}>
              {Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label className="field">هزینهٔ رفت‌وبرگشت (دلار/اونس)<input type="number" dir="ltr" min="0" max="100" step="0.01"
              required value={cost} onChange={event => setCost(event.target.value)} /></label>
            {mode === 'import' && <>
              <label className="field">تایم‌فریم فایل‌های قیمت<select name="csvInterval" defaultValue="15m">
                <option value="15m">۱۵ دقیقه</option><option value="1m">۱ دقیقه</option>
              </select></label>
              <label className="field">CSV طلا<input name="goldCsv" type="file" accept=".csv,text/csv" required /></label>
              <label className="field">CSV نفت WTI<input name="oilCsv" type="file" accept=".csv,text/csv" /></label>
            </>}
            {mode !== 'demo' && <>
              <label className="field">CSV تقویم خبری<input name="newsCsv" type="file" accept=".csv,text/csv" /></label>
              <label className="field">شروع پوشش تقویم (UTC)<input name="newsFrom" type="date" dir="ltr" /></label>
              <label className="field">پایان پوشش تقویم (UTC، شامل روز آخر)<input name="newsTo" type="date" dir="ltr" /></label>
            </>}
          </div>
          {mode === 'import' && <p className="footnote">ستون‌های قیمت <code dir="ltr">time,open,high,low,close</code> و ستون‌های خبر <code dir="ltr">time,title</code>. زمان کندل، آغاز بازه همراه با منطقهٔ زمانی است.</p>}
          {mode === 'online' && <label className="toggle"><input type="checkbox" checked={auto} onChange={event => { setAuto(event.target.checked); savePreference(autoKey, String(event.target.checked)); }} /> تازه‌سازی هر دقیقه در زبانهٔ فعال</label>}
          <button className="primary" type="submit" disabled={busy}>{busy ? 'در حال تحلیل…' : 'اجرای تحلیل'}</button>
          {mode !== 'online' && error && <p className="error" role="alert">{error}</p>}
        </form>
      </section>

      {paperEnabled && <PaperPanel />}
      {!paperEnabled && (mode === 'online' || paper.length > 0) && <section className="panel paper">
        <div className="panel-head"><div><h2>ثبت آزمایشی سیگنال‌های آنلاین</h2><p>{strategies[strategy]} · {oilFilter ? 'با فیلتر نفت' : 'بدون فیلتر نفت'} · ذخیره در همین مرورگر</p></div></div>
        {selectedPaper.length > 0 ? <div className="scroll"><table>
          <thead><tr><th>زمان سیگنال</th><th>استراتژی</th><th>نفت</th><th>جهت</th><th>ورود مرجع</th><th>حد ضرر</th><th>هدف</th></tr></thead>
          <tbody>{selectedPaper.slice(0, 20).map(row => <tr key={row.id}><td>{date.format(row.t)}</td><td>{strategies[row.name]}</td>
            <td>{row.oil === '1' ? 'با فیلتر' : 'بدون فیلتر'}</td><td>{action(row.direction)}</td><td>{format(row.entry)}</td>
            <td>{format(row.stop)}</td><td>{format(row.target)}</td></tr>)}</tbody></table></div>
          : <p className="footnote">برای روش و فیلتر انتخابی هنوز سیگنال آنلاینی ثبت نشده است.</p>}
      </section>}
    </div>
  </main>;
}

function Kpi({ label, value, detail, color }) {
  return <div className="kpi"><span>{label}</span><strong className={color} dir="auto">{value}</strong><small>{detail}</small></div>;
}
