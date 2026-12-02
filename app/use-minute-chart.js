import { useEffect, useState } from 'react';

const empty = { chart: null, busy: false, error: '' };

export function useMinuteChart(active, auto) {
  const [state, setState] = useState(empty);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!active) {
      setState(empty);
      return;
    }
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      setState(previous => ({ ...previous, error: '', busy: true }));
      try {
        const response = await fetch('/api/chart/minute', { signal: controller.signal, cache: 'no-store' });
        const chart = await response.json();
        if (!response.ok) throw new Error(chart.error || 'دریافت نمودار ۱ دقیقه‌ای ناموفق بود.');
        if (!controller.signal.aborted) setState({ chart, busy: false, error: '' });
      } catch (issue) {
        if (!controller.signal.aborted) {
          setState(previous => ({ ...previous, busy: false, error: issue.message }));
        }
      } finally {
        pending = false;
      }
    }

    load();
    const interval = auto ? setInterval(() => { if (!document.hidden) load(); }, 60_000) : null;
    return () => {
      controller.abort();
      if (interval !== null) clearInterval(interval);
    };
  }, [active, auto, revision]);

  return { ...state, refresh: () => setRevision(previous => previous + 1) };
}
