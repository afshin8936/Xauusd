'use client';
import { useEffect, useRef, useState } from 'react';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const day = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', month: 'short', day: 'numeric' });
const clock = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });

export default function Chart({ data, showOil }) {
  const canvas = useRef(null);
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(0);
  const bars = data.gold.slice(-(width < 560 ? 43 : 82));
  const active = bars.find(bar => bar.t === hover) || bars.at(-1);
  const oilByTime = new Map(data.oil.map(bar => [bar.t, bar.close]));

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!width || !bars.length) return;
    const element = canvas.current;
    const height = element.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    element.width = width * dpr;
    element.height = height * dpr;
    const ctx = element.getContext('2d');
    ctx.scale(dpr, dpr);
    const x0 = 12, x1 = width - 63, y0 = 12, y1 = height - (showOil ? 92 : 35);
    const step = (x1 - x0) / bars.length;
    const max = Math.max(...bars.map(b => b.high));
    const min = Math.min(...bars.map(b => b.low));
    const pad = (max - min || 1) * 0.08;
    const y = price => y1 - (price - min + pad) / (max - min + pad * 2) * (y1 - y0);
    ctx.font = '12px system-ui';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const row = y0 + (y1 - y0) * i / 5;
      ctx.strokeStyle = '#ece9e1';
      ctx.beginPath(); ctx.moveTo(x0, row); ctx.lineTo(x1, row); ctx.stroke();
      ctx.fillStyle = '#68655d';
      ctx.fillText(number.format(max + pad - i * (max - min + 2 * pad) / 5), x1 + 6, row + 4);
    }
    const tick = Math.ceil(bars.length / (width < 560 ? 4 : 7));
    const startDay = day.format(bars[0].t), finalDay = day.format(bars.at(-1).t);
    bars.forEach((bar, i) => {
      const x = x0 + (i + 0.5) * step;
      if (i % tick === 0) {
        ctx.strokeStyle = '#f2efe9';
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
        ctx.fillStyle = '#68655d';
        ctx.fillText(startDay === finalDay ? clock.format(bar.t) : day.format(bar.t) + ' ' + clock.format(bar.t), Math.max(0, x - 8), height - 8);
      }
      const color = bar.close >= bar.open ? '#17816b' : '#bf5f52';
      ctx.strokeStyle = color; ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(x, y(bar.high)); ctx.lineTo(x, y(bar.low)); ctx.stroke();
      const top = Math.min(y(bar.open), y(bar.close)), body = Math.abs(y(bar.open) - y(bar.close));
      ctx.fillRect(x - step * 0.32, top, step * 0.64, Math.max(1.3, body));
      if (bar.t === hover) {
        ctx.strokeStyle = '#827b67'; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, height - 26); ctx.stroke();
        ctx.setLineDash([]);
      }
    });
    if (showOil) {
      const points = bars.map(bar => oilByTime.get(bar.t));
      const values = points.filter(value => value != null);
      const low = Math.min(...values), high = Math.max(...values);
      const top = y1 + 17, bottom = height - 29;
      ctx.strokeStyle = '#eae2cf';
      ctx.beginPath(); ctx.moveTo(x0, top); ctx.lineTo(x1, top); ctx.stroke();
      const oilY = value => bottom - (high === low ? 0.5 : (value - low) / (high - low)) * (bottom - top - 7);
      ctx.strokeStyle = '#b78329'; ctx.lineWidth = 1.8;
      ctx.beginPath();
      points.forEach((value, i) => {
        if (value == null) return;
        const x = x0 + (i + 0.5) * step, vertical = oilY(value);
        if (!i || points[i - 1] == null) ctx.moveTo(x, vertical);
        else ctx.lineTo(x, vertical);
      });
      ctx.stroke();
      ctx.fillStyle = '#90651f';
      ctx.fillText(values.length ? number.format(high) : 'WTI —', x1 + 6, top + 11);
      if (values.length && low !== high) ctx.fillText(number.format(low), x1 + 6, bottom);
    }
  });

  function select(event) {
    const left = event.currentTarget.getBoundingClientRect().left;
    const index = Math.floor((event.clientX - left - 12) / (width - 75) * bars.length);
    setHover(bars[index]?.t ?? null);
  }

  return <>
    <div className="ohlc" dir="ltr">
      {active && <><time>{day.format(active.t)} · {clock.format(active.t)}</time>
        {Object.keys({ O: 1, H: 1, L: 1, C: 1 }).map((label, i) =>
          <span key={label}>{label} <b>{number.format(active[['open', 'high', 'low', 'close'][i]])}</b></span>)}
        {showOil && oilByTime.has(active.t) && <span className="oil-text">WTI <b>{number.format(oilByTime.get(active.t))}</b></span>}
      </>}
    </div>
    <canvas ref={canvas} className="chart" onPointerMove={select} onPointerLeave={() => setHover(null)}
      role="img" aria-label="نمودار کندل‌های طلا و قیمت هم‌زمان نفت خام WTI" />
  </>;
}
