'use client';
import { useState } from 'react';
import { planTrade } from '../lib/trade-plan.mjs';

const messages = {
  input: 'سرمایه، هدف سود و سقف ضرر را با عدد مثبت وارد کنید. فاصله‌ها در صورت ورود باید مثبت باشند.',
  capital: 'سقف ضرر روزانه از سرمایه بیشتر است.',
};
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const integer = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 0 });
const lots = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 10 });
const us = value => <bdi dir="ltr">{money.format(value)}</bdi>;
const volume = value => <bdi dir="ltr">{lots.format(value)}</bdi>;

function scenarioText(row) {
  if (row.maxLots === 0) return 'حداقل لات بروکر از بودجهٔ این سناریو بیشتر است.';
  if (row.maxLots == null || row.winsAtMax == null) return '—';
  if (row.goalLots == null || row.winsAtMax > row.count) return 'هدف با این سقف ریسک و تعداد معامله دست‌یافتنی نیست.';
  return <>با حداکثر لات، حداقل {integer.format(row.winsAtMax)} برد از {integer.format(row.count)} معامله</>;
}

export default function TradePlanner({ contract, cost, signal }) {
  const [values, setValues] = useState({
    capital: '', stopDistance: '', targetDistance: '', goal: '', limit: '', goalUnit: 'USD', limitUnit: 'USD',
  });
  const [submitted, setSubmitted] = useState(null);
  const result = submitted && planTrade({ ...submitted, cost, contract });
  function edit(name, value) {
    setValues(previous => ({ ...previous, [name]: value }));
    setSubmitted(null);
  }
  function copySignal() {
    setValues(previous => ({ ...previous,
      stopDistance: String(Number(Math.abs(signal.entry - signal.stop).toFixed(8))),
      targetDistance: String(Number(Math.abs(signal.target - signal.entry).toFixed(8))),
    }));
    setSubmitted(null);
  }
  function submit(event) {
    event.preventDefault();
    setSubmitted({
      ...values, capital: Number(values.capital), goal: Number(values.goal), limit: Number(values.limit),
      stopDistance: values.stopDistance === '' ? null : Number(values.stopDistance),
      targetDistance: values.targetDistance === '' ? null : Number(values.targetDistance),
    });
  }

  return <section className="panel input-panel" id="trade-plan">
    <div className="panel-head"><div><h2>محاسبه‌گر لات و بودجهٔ روزانه</h2>
      <p>مقایسهٔ سناریوی ۳ و ۴ معامله با حجم یکسان در هر معامله</p></div>
    </div>
    <form onSubmit={submit}>
      <div className="form-grid">
        <label className="field">سرمایهٔ ابتدای روز (دلار)
          <input required type="number" step="any" min="0" dir="ltr" value={values.capital} onChange={event => edit('capital', event.target.value)} />
        </label>
        {[['goal', 'هدف سود روزانه'], ['limit', 'سقف ضرر روزانه']].map(([key, title]) => <div className="plan-limit" key={key}>
          <label className="field">{title}<input required type="number" step="any" min="0" dir="ltr" value={values[key]}
            onChange={event => edit(key, event.target.value)} /></label>
          <label className="field">واحد {title}<select aria-label={'واحد ' + title} value={values[key + 'Unit']} onChange={event => edit(key + 'Unit', event.target.value)}>
            <option value="USD">دلار</option><option value="percent">درصد سرمایه</option>
          </select></label>
        </div>)}
      </div>
      <fieldset className="paper-filters">
        <legend>فاصله‌ها برای محاسبهٔ لات</legend>
        <div className="form-grid">
          <label className="field">فاصلهٔ حد ضرر از ورود (دلار/اونس)
            <input type="number" step="any" min="0" dir="ltr" value={values.stopDistance} onChange={event => edit('stopDistance', event.target.value)} />
          </label>
          <label className="field">فاصلهٔ حد سود از ورود (دلار/اونس)
            <input type="number" step="any" min="0" dir="ltr" value={values.targetDistance} onChange={event => edit('targetDistance', event.target.value)} />
          </label>
        </div>
        <p className="footnote">مثلاً ورود ۳۰۰۰ و حد ضرر ۲۹۹۵ یعنی فاصلهٔ ۵ دلار/اونس. برای محاسبهٔ بودجهٔ هر معامله، می‌تونی فاصله‌ها رو خالی بذاری.</p>
        {signal && <button className="chart-reset" type="button" onClick={copySignal}>گرفتن فاصله‌ها از سیگنال فعلی</button>}
      </fieldset>
      <button className="primary" type="submit">محاسبه</button>
    </form>
    {result?.issue && <p className="inline-notice" role="alert">{messages[result.issue]}</p>}
    {result && !result.issue && <div className="plan-result" aria-live="polite">
      <dl className="levels daily-levels">
        <div><dt>هدف سود روزانه</dt><dd>{us(result.dailyGoal)}</dd></div>
        <div><dt>سقف ضرر روزانه</dt><dd>{us(result.dailyLimit)}</dd></div>
      </dl>
      <div className="scroll"><table>
        <thead><tr><th>معامله در روز</th><th>بودجهٔ ضرر هر معامله</th><th>سهم از هدف سود</th>
          <th>حداکثر لات طبق سقف ضرر</th><th>حداقل لات برای هدف با برد همهٔ معاملات</th><th>نتیجهٔ سناریو</th></tr></thead>
        <tbody>{result.rows.map(row => <tr key={row.count}>
          <th scope="row">{integer.format(row.count)} معامله</th><td>{us(row.budget)}</td><td>{us(row.goalPerTrade)}</td>
          <td>{row.maxLots == null ? '—' : row.maxLots === 0 ? 'بدون حجم مجاز' : volume(row.maxLots)}</td>
          <td>{row.goalLots == null ? '—' : volume(row.goalLots)}</td><td>{scenarioText(row)}</td>
        </tr>)}</tbody>
      </table></div>
      {!result.hasContract && <p className="footnote">برای محاسبهٔ لات، اتصال به MT5 و مشخصات نماد با ارز سود USD لازم است.</p>}
      {submitted.stopDistance == null && <p className="footnote">برای دیدن حداکثر لات، فاصلهٔ حد ضرر از ورود رو وارد کن.</p>}
      {submitted.targetDistance == null && <p className="footnote">برای مقایسه با هدف سود، فاصلهٔ حد سود از ورود رو هم وارد کن.</p>}
      {!result.targetCoversCost && <p className="inline-notice">حد سود این سناریو هزینهٔ مدل‌شده رو پوشش نمی‌ده.</p>}
    </div>}
    <p className="footnote">این اعداد سناریو هستند. تعداد فرصت‌های واقعی، مارجین و لغزش قیمت در محاسبه لحاظ نمی‌شن.</p>
  </section>;
}
