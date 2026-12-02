'use client';
import { useEffect, useState } from 'react';
import { strategies } from '../lib/strategies.mjs';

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

export default function PaperPanel({ strategy, useOil }) {
  const [book, setBook] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch('/api/paper?' + new URLSearchParams({ strategy, oil: useOil ? '1' : '0' }), {
          cache: 'no-store', signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!controller.signal.aborted) { setBook(data); setError(''); }
      } catch {
        if (!controller.signal.aborted) setError('خواندن گزارش آزمایشی ممکن نشد.');
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = setInterval(load, 20_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [strategy, useOil]);

  const totals = book?.totals;
  const worker = book?.worker;
  return <section className="panel paper" id="paper-journal">
    <div className="panel-head"><div>
      <h2>دفتر معاملات آزمایشی MT5</h2>
      <p>{strategies[strategy]} · {useOil ? 'با فیلتر نفت' : 'بدون فیلتر نفت'} · روزها به وقت تهران</p>
    </div></div>
    {error && <p className="inline-notice" role="alert">{error}</p>}
    {worker && <p className="footnote" role="status">{workerStates[worker.state]}
      {worker.checkedAt ? ' · آخرین بررسی ' + time.format(worker.checkedAt) : ''}
      {worker.message ? ' · ' + worker.message : ''}</p>}
    {totals && <>
      <dl className="levels daily-levels">
        <div><dt>معاملهٔ بسته</dt><dd>{fa.format(totals.closed)}</dd></div>
        <div><dt>نرخ برد کل</dt><dd>{rate(totals.winRate)}</dd></div>
        <div><dt>نتیجهٔ خالص دلار/اونس</dt><dd>{quote(totals.net)}</dd></div>
      </dl>
      <p className="footnote">باز یا منتظر ورود {fa.format(book.active)} · نتیجهٔ نامشخص {fa.format(book.unverified)}</p>
      {book.days.length ? <div className="scroll"><table>
        <thead><tr><th>روز</th><th>سیگنال</th><th>بسته</th><th>برد</th><th>باخت</th><th>سربه‌سر</th><th>سود</th><th>ضرر</th><th>خالص</th><th>نرخ برد</th></tr></thead>
        <tbody>{book.days.map(row => <tr key={row.day}>
          <th scope="row">{day.format(row.time)}</th><td>{fa.format(row.signals)}</td><td>{fa.format(row.closed)}</td>
          <td>{fa.format(row.wins)}</td><td>{fa.format(row.losses)}</td><td>{fa.format(row.flats)}</td>
          {[row.profit, row.loss, row.net].map((value, i) => <td key={i} dir="ltr">{quote(value)}</td>)}
          <td dir="ltr">{rate(row.winRate)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="footnote">هنوز سیگنال قابل ثبت برای روش انتخابی دریافت نشده است.</p>}
      {book.trades.length > 0 && <details>
        <summary>جزئیات سیگنال‌ها و معاملات اخیر</summary>
        <div className="scroll"><table>
          <thead><tr><th>زمان سیگنال</th><th>نماد و جهت</th><th>وضعیت</th><th>ورود</th><th>حد ضرر</th><th>هدف</th><th>خروج</th><th>هزینه</th><th>خالص</th></tr></thead>
          <tbody>{book.trades.map(row => <tr key={row.id}>
            <td>{time.format(row.signalAt)}</td><td><bdi>{row.symbol}</bdi> · {row.direction > 0 ? 'خرید' : 'فروش'}</td>
            <td>{statuses[row.status]}{reasons[row.reason] && ' · ' + reasons[row.reason]}</td>
            {[row.entry, row.stop, row.target, row.exit, row.cost, row.pnl].map((value, i) => <td key={i} dir="ltr">{quote(value)}</td>)}
          </tr>)}</tbody>
        </table></div>
      </details>}
    </>}
    <p className="footnote">ورود و خروج شبیه‌سازی می‌شوند. سود و ضرر در روزِ بسته‌شدن ثبت می‌شود. نرخ برد بر اساس معاملات بسته‌شده پس از کسر هزینه است.</p>
  </section>;
}
