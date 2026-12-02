'use client';
import { useEffect, useRef, useState } from 'react';
import { signalTimeframes, strategies, strategyTimeframe } from '../lib/strategies.mjs';

const price = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const time = new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', timeStyle: 'medium' });

function beep(context) {
  if (context?.state !== 'running') return;
  for (const [offset, frequency] of [[0, 660], [0.19, 880]]) {
    const tone = context.createOscillator(), gain = context.createGain();
    const start = context.currentTime + offset;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.13, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
    tone.connect(gain).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.18);
  }
}

export default function SignalAlerts({ oilFilter }) {
  const [queue, setQueue] = useState([]);
  const [audioState, setAudioState] = useState('off');
  const dialog = useRef(null);
  const audio = useRef(null);
  const openedAt = useRef(null);
  const seen = useRef(new Map());
  const current = queue[0];

  useEffect(() => {
    openedAt.current ??= Date.now();
    const controller = new AbortController();
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      try {
        const response = await fetch('/api/paper/alerts?oil=' + Number(oilFilter), {
          signal: controller.signal, cache: 'no-store',
        });
        if (!response.ok) return;
        const { now, signals } = await response.json();
        if (controller.signal.aborted) return;
        for (const [id, expiration] of seen.current) {
          if (expiration <= now) seen.current.delete(id);
        }
        const fresh = signals.filter(signal => signal.recordedAt >= openedAt.current && !seen.current.has(signal.id));
        if (!fresh.length) return;
        for (const signal of fresh) seen.current.set(signal.id, signal.validUntil);
        beep(audio.current);
        setQueue(previous => [...previous.filter(signal => signal.validUntil > now), ...fresh]);
      } catch {
        // The next poll retries temporary connection failures.
      } finally {
        pending = false;
      }
    }
    void poll();
    const interval = setInterval(poll, 5_000);
    return () => { controller.abort(); clearInterval(interval); };
  }, [oilFilter]);

  useEffect(() => {
    const element = dialog.current;
    if (current && !element.open) element.showModal();
    if (!current && element.open) element.close();
  }, [current]);

  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(() => setQueue(previous => previous.filter(signal => signal.validUntil > Date.now())),
      Math.max(0, current.validUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [current]);

  useEffect(() => () => { void audio.current?.close(); audio.current = null; }, []);

  async function toggleAudio() {
    if (audioState === 'on') {
      await audio.current?.suspend().catch(() => {});
      setAudioState('off');
      return;
    }
    try {
      const Context = window.AudioContext ?? window.webkitAudioContext;
      audio.current ??= new Context();
      await audio.current.resume();
      setAudioState('on');
      beep(audio.current);
    } catch {
      setAudioState('unavailable');
    }
  }

  const dismiss = () => setQueue(previous => previous.slice(1));
  return <>
    <button className="chart-reset" type="button" aria-pressed={audioState === 'on'} onClick={toggleAudio}>
      {audioState === 'on' ? 'قطع صدای سیگنال' : 'فعال‌کردن صدای سیگنال'}
    </button>
    {audioState === 'unavailable' && <p className="footnote" role="status">صدا در این مرورگر در دسترس نیست.</p>}
    <dialog className="signal-modal" ref={dialog} aria-labelledby="signal-modal-title" onCancel={event => {
      event.preventDefault();
      dismiss();
    }}>
      {current && <>
        <h2 id="signal-modal-title">سیگنال {current.direction > 0 ? 'خرید' : 'فروش'} · {signalTimeframes[strategyTimeframe(current.strategy)]}</h2>
        <p>{strategies[current.strategy]} · معتبر تا {time.format(current.validUntil)} تهران</p>
        <dl className="levels">
          <div><dt>ورود مرجع</dt><dd>{price.format(current.entry)}</dd></div>
          <div><dt>حد ضرر</dt><dd>{price.format(current.stop)}</dd></div>
          <div><dt>حد سود</dt><dd>{price.format(current.target)}</dd></div>
        </dl>
        <button className="primary" type="button" onClick={dismiss}>{queue.length > 1 ? 'سیگنال بعدی' : 'بستن'}</button>
      </>}
    </dialog>
  </>;
}
