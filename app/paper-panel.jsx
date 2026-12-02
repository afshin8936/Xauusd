'use client';
import { useEffect, useState } from 'react';
import { exitReasons, outcomes } from '../lib/paper-filters.mjs';
import { signalTimeframes, strategies, strategyTimeframe } from '../lib/strategies.mjs';

const fa = new Intl.NumberFormat('fa-IR');
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateOptions = { timeZone: 'Asia/Tehran', dateStyle: 'medium' };
const day = new Intl.DateTimeFormat('fa-IR', dateOptions);
const time = new Intl.DateTimeFormat('fa-IR', { ...dateOptions, timeStyle: 'short' });
const statuses = {
  pending: 'در انتظار ورود', open: 'باز', closed: 'بسته', expired: 'منقضی',
  unverified: 'نامشخص', skipped: 'رد شد',
};
const reasons = {
  stop: 'حد ضرر', target: 'هدف', time: 'پایان مهلت نگهداری', 'gap-stop': 'عبور از حد ضرر',
  both: 'برخورد با حد و هدف در یک کندل، ثبت حد ضرر', position: 'معاملهٔ باز یا در انتظار در همین روش',
  news: 'بازهٔ خبر', 'entry-invalid': 'قیمت بازشدن از حد ساختاری گذشته بود', 'missing-bars': 'وقفه در دادهٔ یک‌دقیقه‌ای',
};
const workerStates = {
  starting: 'در حال راه‌اندازی ثبت آزمایشی',
  running: 'ثبت آزمایشی فعال',
  'waiting-market': 'در انتظار قیمت تازهٔ MT5',
  'waiting-news': 'در انتظار تقویم خبری دارای پوشش',
  'waiting-history': 'در انتظار تاریخچهٔ کافی MT5',
  'bridge-version': 'رابط پایتون را از نسخهٔ جدید دوباره اجرا کنید.',
  error: 'ارتباط یا ثبت آزمایشی موقتاً مشکل دارد.',
};

function quote(value) {
  return Number.isFinite(value) ? money.format(value) : '—';
}

function rate(value) {
  return value == null ? '—' : quote(value) + '%';
}

const initialFilters = { strategy: 'all', timeframe: '', oil: 'all', outcome: 'all', reason: '', direction: '', from: '', to: '', page: 1 };

function FilterSelect({ label, value, options, onChange }) {
  return <label className="field">{label}
    <select value={value} onChange={event => onChange(event.target.value)}>
      {Object.entries(options).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </select>
  </label>;
}

export default function PaperPanel() {
  const [filters, setFilters] = useState(initialFilters);
  const [result, setResult] = useState(null);
  const query = new URLSearchParams(filters).toString();
  const book = result?.query === query ? result.data : null;
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch('/api/paper?' + query, {
          cache: 'no-store', signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'خواندن گزارش آزمایشی ممکن نشد.');
        if (!controller.signal.aborted) { setResult({ query, data }); setError(''); }
      } catch (issue) {
        if (!controller.signal.aborted) setError(issue.message);
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(load, 20_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [query]);

  function change(key, value) {
    setError('');
    setFilters(previous => ({ ...previous, [key]: value, ...(key === 'page' ? {} : { page: 1 }) }));
  }

  const totals = book?.totals;
  const worker = book?.worker;
  return <section className="panel paper" id="paper-journal">
    <div className="panel-head"><div>
      <h2>دفتر معاملات آزمایشی MT5</h2>
      <p>همهٔ روش‌ها خودکار ثبت می‌شوند · روزها به وقت تهران</p>
    </div></div>
    <fieldset className="paper-filters">
      <legend>فیلتر گزارش</legend>
      <div className="form-grid">
        <FilterSelect label="روش معامله" value={filters.strategy} options={{ all: 'همهٔ روش‌ها', ...strategies }} onChange={value => change('strategy', value)} />
        <FilterSelect label="تایم‌فریم معامله" value={filters.timeframe} options={{ '': 'همهٔ تایم‌فریم‌ها', ...signalTimeframes }} onChange={value => change('timeframe', value)} />
        <FilterSelect label="نتیجهٔ معامله" value={filters.outcome} options={outcomes} onChange={value => change('outcome', value)} />
        <FilterSelect label="دلیل خروج" value={filters.reason} options={{ '': 'همهٔ دلیل‌ها', ...exitReasons }} onChange={value => change('reason', value)} />
        <label className="field">از تاریخ (میلادی)<input type="date" value={filters.from} max={filters.to || undefined}
          onChange={event => change('from', event.target.value)} /></label>
        <label className="field">تا تاریخ (میلادی)<input type="date" value={filters.to} min={filters.from || undefined}
          onChange={event => change('to', event.target.value)} /></label>
        <FilterSelect label="جهت معامله" value={filters.direction} options={{ '': 'خرید و فروش', '1': 'خرید', '-1': 'فروش' }} onChange={value => change('direction', value)} />
        <FilterSelect label="حالت فیلتر نفت" value={filters.oil} options={{ all: 'هر دو حالت', '1': 'با فیلتر نفت', '0': 'بدون فیلتر نفت' }} onChange={value => change('oil', value)} />
      </div>
      <button type="button" className="chart-reset" onClick={() => { setError(''); setFilters(initialFilters); }}>پاک‌کردن فیلترها</button>
    </fieldset>
    {error && <p className="inline-notice" role="alert">{error}</p>}
    {!book && !error && <p className="footnote" role="status">در حال خواندن گزارش…</p>}
    {worker && <p className="footnote" role="status">{workerStates[worker.state]}
      {worker.checkedAt ? ' · آخرین بررسی ' + time.format(worker.checkedAt) : ''}
      {worker.message ? ' · ' + worker.message : ''}</p>}
    {totals && <>
      <dl className="levels daily-levels">
        <div><dt>معاملهٔ بسته</dt><dd>{fa.format(totals.closed)}</dd></div>
        <div><dt>نرخ برد کل</dt><dd>{rate(totals.winRate)}</dd></div>
        <div><dt>نتیجهٔ خالص دلار/اونس</dt><dd>{quote(totals.net)}</dd></div>
      </dl>
      <p className="footnote">نتیجه و دلیل خروج فقط ریزمعاملات را فیلتر می‌کنند. آمار بالا هر دو نتیجهٔ سود و زیان را در دامنهٔ روش، تایم‌فریم، تاریخ، جهت و نفت حساب می‌کند.</p>
      {(filters.strategy === 'all' || filters.oil === 'all') && <p className="footnote">هر روش و هر حالت نفت یک دفتر مستقل است. جمع رکوردها می‌تواند شامل چند شبیه‌سازی از یک کندل باشد.</p>}
      <p className="footnote">باز یا منتظر ورود {fa.format(book.active)} · نتیجهٔ نامشخص {fa.format(book.unverified)}</p>
      {book.days.length ? <div className="scroll"><table>
        <thead><tr><th>روز</th><th>رکورد</th><th>بسته</th><th>برد</th><th>باخت</th><th>سربه‌سر</th><th>سود</th><th>ضرر</th><th>خالص</th><th>نرخ برد</th></tr></thead>
        <tbody>{book.days.map(row => <tr key={row.day}>
          <th scope="row">{day.format(row.time)}</th><td>{fa.format(row.signals)}</td><td>{fa.format(row.closed)}</td>
          <td>{fa.format(row.wins)}</td><td>{fa.format(row.losses)}</td><td>{fa.format(row.flats)}</td>
          {[row.profit, row.loss, row.net].map((value, i) => <td key={i} dir="ltr">{quote(value)}</td>)}
          <td dir="ltr">{rate(row.winRate)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="footnote">هنوز سیگنال قابل ثبت برای روش انتخابی دریافت نشده است.</p>}
      {book.books.length > 1 && <details>
        <summary>مقایسهٔ دفترها بر اساس روش و نفت</summary>
        <div className="scroll"><table>
          <thead><tr><th>روش و نفت</th><th>بسته</th><th>برد</th><th>نرخ برد</th><th>خالص دلار/اونس</th></tr></thead>
          <tbody>{book.books.map(row => <tr key={row.strategy + Number(row.useOil)}>
            <th scope="row">{strategies[row.strategy] ?? row.strategy} · {row.useOil ? 'با نفت' : 'بدون نفت'}</th>
            <td>{fa.format(row.closed)}</td><td>{fa.format(row.wins)}</td><td dir="ltr">{rate(row.winRate)}</td><td dir="ltr">{quote(row.net)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
      <h3 className="paper-detail-title">ریز سیگنال‌ها و معاملات</h3>
      {book.trades.length > 0 ? <>
        <div className="scroll"><table>
          <thead><tr><th>زمان سیگنال</th><th>زمان خروج</th><th>نماد و جهت</th><th>روش و نفت</th><th>وضعیت</th><th>ورود</th><th>حد ضرر</th><th>هدف</th><th>خروج</th><th>هزینه</th><th>خالص دلار/اونس</th><th>خالص پیپ</th></tr></thead>
          <tbody>{book.trades.map(row => <tr key={row.id}>
            <td>{time.format(row.signalAt)}</td><td>{row.closedAt ? time.format(row.closedAt) : '—'}</td>
            <td><bdi>{row.symbol}</bdi> · {row.direction > 0 ? 'خرید' : 'فروش'}</td>
            <td>{strategies[row.strategy] ?? row.strategy} · {signalTimeframes[strategyTimeframe(row.strategy)]} · {row.useOil ? 'با نفت' : 'بدون نفت'}</td>
            <td>{statuses[row.status]}{reasons[row.reason] && ' · ' + reasons[row.reason]}</td>
            {[row.entry, row.stop, row.target, row.exit, row.cost, row.pnl].map((value, i) => <td key={i} dir="ltr">{quote(value)}</td>)}
            <td dir="ltr">{row.pipSize && row.pnl != null ? quote(row.pnl / row.pipSize) : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        {book.pagination.pages > 1 && <div className="paper-pagination">
          <button type="button" className="chart-reset" disabled={book.pagination.page <= 1} onClick={() => change('page', book.pagination.page - 1)}>صفحهٔ قبل</button>
          <span>{fa.format(book.pagination.page)} از {fa.format(book.pagination.pages)} · {fa.format(book.pagination.total)} رکورد</span>
          <button type="button" className="chart-reset" disabled={book.pagination.page >= book.pagination.pages} onClick={() => change('page', book.pagination.page + 1)}>صفحهٔ بعد</button>
        </div>}
      </> : <p className="footnote">رکوردی با این فیلتر پیدا نشد.</p>}
    </>}
    <p className="footnote">ورود و خروج شبیه‌سازی می‌شوند. تاریخ معاملات بسته، روز خروج و تاریخ سایر رکوردها، روز سیگنال است. نرخ برد بر اساس معاملات بسته‌شده پس از کسر هزینه است.</p>
  </section>;
}
