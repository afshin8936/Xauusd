'use client';
import { useState } from 'react';
import { PLAN_LOTS, planTrade } from '../lib/trade-plan.mjs';

const messages = {
  contract: 'مشخصات قرارداد دلاری نماد را از رابط MT5 به‌روز دریافت کنید.',
  volume: 'مشخصات نماد MT5 حجم ۰٫۰۱ لات را نمی‌پذیرد.',
  input: 'سرمایه، هدف، سقف ضرر و هر سه قیمت را کامل وارد کنید.',
  levels: 'حد ضرر و حد سود باید دو طرف قیمت ورود باشند.',
  capital: 'سقف ضرر روزانه از سرمایه بیشتر است.',
};
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const integer = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });
const inputNames = { capital: 'سرمایهٔ ابتدای روز (دلار)', entry: 'قیمت ورود', stop: 'قیمت حد ضرر', target: 'قیمت حد سود' };

export default function TradePlanner({ contract, cost, signal }) {
  const [values, setValues] = useState({ capital: '', entry: '', stop: '', target: '', goal: '', limit: '', goalUnit: 'USD', limitUnit: 'USD' });
  const result = planTrade({ ...values, ...Object.fromEntries(
    ['capital', 'entry', 'stop', 'target', 'goal', 'limit'].map(key => [key, Number(values[key])]),
  ), cost, contract });
  const edit = (name, value) => setValues(previous => ({ ...previous, [name]: value }));
  function copySignal() {
    setValues(previous => ({ ...previous,
      entry: signal.entry.toFixed(5), stop: signal.stop.toFixed(5), target: signal.target.toFixed(5),
    }));
  }
  return <section className="panel input-panel" id="trade-plan">
    <div className="panel-head"><div><h2>برنامهٔ روزانه با {PLAN_LOTS} لات</h2>
      <p>برآورد دلاری سود و ضرر از فاصلهٔ قیمت‌ها و اندازهٔ قرارداد نماد MT5</p></div>
      {signal && <button className="chart-reset" type="button" onClick={copySignal}>گرفتن قیمت‌های سیگنال فعلی</button>}
    </div>
    <div className="form-grid">
      {Object.entries(inputNames).map(([key, title]) => <label className="field" key={key}>{title}
        <input type="number" step="any" min="0" dir="ltr" value={values[key]} onChange={event => edit(key, event.target.value)} />
      </label>)}
      {[['goal', 'هدف سود روزانه'], ['limit', 'سقف ضرر روزانه']].map(([key, title]) => <div className="plan-limit" key={key}>
        <label className="field">{title}<input type="number" step="any" min="0" dir="ltr" value={values[key]}
          onChange={event => edit(key, event.target.value)} /></label>
        <label className="field">واحد {title}<select value={values[key + 'Unit']} onChange={event => edit(key + 'Unit', event.target.value)}>
          <option value="USD">دلار</option><option value="percent">درصد سرمایه</option>
        </select></label>
      </div>)}
    </div>
    {result.issue ? <p className="footnote" role="status">{messages[result.issue]}</p> : <>
      <dl className="levels daily-levels">
        <div><dt>خالص یک معامله در حد سود</dt><dd dir="ltr">{money.format(result.win)}</dd></div>
        <div><dt>زیان یک معامله در حد ضرر</dt><dd dir="ltr">{money.format(result.loss)}</dd></div>
        <div><dt>اندازهٔ موقعیت</dt><dd>{result.ounces} اونس</dd></div>
      </dl>
      <p className="footnote">هدف {money.format(result.dailyGoal)} · سقف ضرر {money.format(result.dailyLimit)} · هزینهٔ رفت‌وبرگشت {money.format(cost * result.ounces)} برای یک معامله</p>
      {result.requiredWins === null ? <p className="inline-notice">حد سود واردشده هزینهٔ مدل‌شده را پوشش نمی‌دهد.</p> :
        <p>در سناریوی بدون باخت، برای رسیدن به هدف دست‌کم <strong>{integer.format(result.requiredWins)} برد</strong> لازم است.</p>}
      {result.maxLosses === 0 ? <p className="inline-notice">ضرر یک معامله با این حد و ۰٫۰۱ لات از سقف روزانه بیشتر است.</p> :
        <p>با این حد ضرر، حداکثر <strong>{integer.format(result.maxLosses)} ضرر کامل</strong> در بودجهٔ روز جا می‌گیرد.</p>}
    </>}
    <p className="footnote">این اعداد سناریو هستند. مارجین، لغزش اجرا و تغییر هزینهٔ واقعی در آن‌ها محاسبه نشده‌اند. هدف درصدی بالا به‌معنی فرصت معاملاتی بیشتر نیست.</p>
  </section>;
}
