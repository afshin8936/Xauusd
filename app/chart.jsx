'use client';
import { useEffect, useRef, useState } from 'react';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const day = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', month: 'short', day: 'numeric' });
const fa = new Intl.NumberFormat('fa-IR');
const clock = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit' });

const PLOT_LEFT = 12;
const PRICE_AXIS = 63;
const RIGHT_GAP = 0.26;
const INITIAL_ZOOM = { time: 0, price: 0 };

function priceBounds(bars, zoom) {
  const high = Math.max(...bars.map(bar => bar.high));
  const low = Math.min(...bars.map(bar => bar.low));
  const fullRange = (high - low || 1) * 1.16;
  const recent = bars.slice(-8);
  const recentHigh = Math.max(...recent.map(bar => bar.high));
  const recentLow = Math.min(...recent.map(bar => bar.low));
  const range = Math.max(fullRange / zoom, (recentHigh - recentLow) * 1.16);
  const padding = range * 0.06;
  const naturalTop = (high + low + range) / 2;
  // Shift only as far as needed to keep the newest candles and their wicks visible.
  const upper = Math.min(recentLow + range - padding, Math.max(recentHigh + padding, naturalTop));
  return { range, upper, scale: fullRange / range };
}

export default function Chart({ data, showOil, timeframe }) {
  const canvas = useRef(null);
  const [hover, setHover] = useState(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const { time: timeZoom, price: priceZoom } = zoom;
  const zoomKey = 'xau-chart-zoom-' + timeframe;
  const [offset, setOffset] = useState(0);
  const defaultCount = width < 560 ? 26 : 44;
  const count = Math.min(data.gold.length, Math.max(12, Math.round(defaultCount / (1.35 ** timeZoom))));
  const maxOffset = data.gold.length - count;
  const position = Math.min(offset, maxOffset);
  const end = data.gold.length - position;
  const bars = data.gold.slice(end - count, end);
  const { range, upper, scale: priceScale } = priceBounds(bars, 1.3 ** priceZoom);
  const active = bars.find(bar => bar.t === hover) || bars.at(-1);
  const oilByTime = new Map(data.oil.map(bar => [bar.t, bar.close]));
  const rightEdge = width - PRICE_AXIS;
  const candleWidth = (rightEdge - PLOT_LEFT) * (1 - RIGHT_GAP);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(zoomKey));
      if (Number.isInteger(saved?.time) && Number.isInteger(saved.price)) {
        setZoom({
          time: Math.max(-5, Math.min(6, saved.time)),
          price: Math.max(-4, Math.min(5, saved.price)),
        });
      }
    } catch {}
  }, [zoomKey]);

  function changeZoom(next) {
    setZoom(next);
    try { localStorage.setItem(zoomKey, JSON.stringify(next)); } catch {}
  }

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (candleWidth <= 0 || !bars.length) return;
    const element = canvas.current;
    const height = element.clientHeight;
    const dpr = window.devicePixelRatio || 1;
    element.width = width * dpr;
    element.height = height * dpr;
    const ctx = element.getContext('2d');
    ctx.scale(dpr, dpr);
    const x0 = PLOT_LEFT, x1 = rightEdge, y0 = 12, y1 = height - (showOil ? 92 : 35);
    const step = candleWidth / bars.length;
    const y = price => y0 + (upper - price) / range * (y1 - y0);
    ctx.font = '12px system-ui';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const row = y0 + (y1 - y0) * i / 5;
      ctx.strokeStyle = '#ece9e1';
      ctx.beginPath(); ctx.moveTo(x0, row); ctx.lineTo(x1, row); ctx.stroke();
      ctx.fillStyle = '#68655d';
      ctx.fillText(number.format(upper - i * range / 5), x1 + 6, row + 4);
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
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
      const color = bar.close >= bar.open ? '#17816b' : '#bf5f52';
      ctx.strokeStyle = color; ctx.fillStyle = color;
      if (bar.provisional) ctx.globalAlpha = 0.62;
      ctx.beginPath(); ctx.moveTo(x, y(bar.high)); ctx.lineTo(x, y(bar.low)); ctx.stroke();
      const top = Math.min(y(bar.open), y(bar.close)), body = Math.abs(y(bar.open) - y(bar.close));
      ctx.fillRect(x - step * 0.32, top, step * 0.64, Math.max(1.3, body));
      ctx.restore();
      if (bar.t === hover) {
        ctx.strokeStyle = '#827b67'; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, height - 26); ctx.stroke();
        ctx.setLineDash([]);
      }
    });
    if (showOil) {
      const points = bars.map(bar => oilByTime.get(bar.t));
      const values = points.filter(value => value != null);
      const low = values.length ? Math.min(...values) : 0;
      const high = values.length ? Math.max(...values) : 0;
      const oilRange = (high - low || 0.1) * 1.20;
      const oilUpper = (high + low + oilRange) / 2;
      const top = y1 + 17, bottom = height - 29;
      ctx.strokeStyle = '#eae2cf';
      ctx.beginPath(); ctx.moveTo(x0, top); ctx.lineTo(x1, top); ctx.stroke();
      const oilY = value => top + (oilUpper - value) / oilRange * (bottom - top);
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, top, x1 - x0, bottom - top); ctx.clip();
      ctx.strokeStyle = '#b78329'; ctx.lineWidth = 1.8;
      ctx.beginPath();
      points.forEach((value, i) => {
        if (value == null) return;
        const x = x0 + (i + 0.5) * step, vertical = oilY(value);
        if (!i || points[i - 1] == null) ctx.moveTo(x, vertical);
        else ctx.lineTo(x, vertical);
      });
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#90651f';
      ctx.fillText(values.length ? number.format(oilUpper) : 'WTI —', x1 + 6, top + 11);
      if (values.length) ctx.fillText(number.format(oilUpper - oilRange), x1 + 6, bottom);
    }
  });

  function select(event) {
    const left = event.currentTarget.getBoundingClientRect().left;
    const index = Math.floor((event.clientX - left - PLOT_LEFT) / candleWidth * bars.length);
    setHover(bars[index]?.t ?? null);
  }

  function pan(direction) {
    setOffset(Math.max(0, Math.min(maxOffset, position + direction * Math.ceil(count / 2))));
    setHover(null);
  }

  return <>
    <div className="chart-tools" aria-label="کنترل‌های نمودار">
      <div className="chart-tool-group" role="group" aria-label="زوم افقی (زمان)">
        <span>افقی</span>
        <button type="button" aria-label="بزرگ‌نمایی افقی" disabled={timeZoom >= 6 || count <= 12}
          onClick={() => changeZoom({ ...zoom, time: timeZoom + 1 })}>+</button>
        <button type="button" aria-label="کوچک‌نمایی افقی" disabled={timeZoom <= -5 || count === data.gold.length}
          onClick={() => changeZoom({ ...zoom, time: timeZoom - 1 })}>−</button>
      </div>
      <div className="chart-tool-group" role="group" aria-label="زوم عمودی (قیمت)">
        <span>عمودی</span>
        <button type="button" aria-label="بزرگ‌نمایی عمودی" disabled={priceZoom >= 5}
          onClick={() => changeZoom({ ...zoom, price: priceZoom + 1 })}>+</button>
        <button type="button" aria-label="کوچک‌نمایی عمودی" disabled={priceZoom <= -4}
          onClick={() => changeZoom({ ...zoom, price: priceZoom - 1 })}>−</button>
      </div>
      <div className="chart-tool-group" role="group" aria-label="جابه‌جایی در زمان">
        <button type="button" disabled={position >= maxOffset} onClick={() => pan(1)}>قدیمی‌تر</button>
        <button type="button" disabled={!position} onClick={() => pan(-1)}>جدیدتر</button>
      </div>
      <button type="button" className="chart-reset" disabled={!timeZoom && !priceZoom && !position}
        onClick={() => { changeZoom(INITIAL_ZOOM); setOffset(0); setHover(null); }}>بازنشانی</button>
      <small className="chart-view" aria-live="polite">{fa.format(count)} کندل · مقیاس قیمت {fa.format(Math.round(priceScale * 100))}٪</small>
    </div>
    <div className="ohlc" dir="ltr">
      {active && <><time>{day.format(active.t)} · {clock.format(active.t)}</time>
        {Object.keys({ O: 1, H: 1, L: 1, C: 1 }).map((label, i) =>
          <span key={label}>{label} <b>{number.format(active[['open', 'high', 'low', 'close'][i]])}</b></span>)}
        {active.provisional && <span dir="rtl">کندل موقت</span>}
        {showOil && oilByTime.has(active.t) && <span className="oil-text">WTI <b>{number.format(oilByTime.get(active.t))}</b></span>}
      </>}
    </div>
    <canvas ref={canvas} className="chart" onPointerMove={select} onPointerLeave={() => setHover(null)}
      role="img" aria-label="نمودار کندل‌های طلا و قیمت هم‌زمان نفت خام WTI" />
  </>;
}
