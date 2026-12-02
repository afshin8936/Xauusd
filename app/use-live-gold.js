import { useEffect, useState } from 'react';
import { appendTick, updateNativeBar } from '../lib/live-candles.mjs';

const empty = { status: 'connecting', bars: [] };

export function useLiveGold(active) {
  const [state, setState] = useState(empty);
  useEffect(() => {
    if (!active) {
      setState(empty);
      return;
    }
    const source = new EventSource('/api/chart/live');
    source.addEventListener('stream-status', event => {
      const { state: status } = JSON.parse(event.data);
      setState(previous => ({ ...previous, status }));
      if (status === 'denied') source.close();
    });
    source.addEventListener('tick', event => {
      const tick = JSON.parse(event.data);
      setState(previous => ({
        status: 'live',
        bars: appendTick(previous.bars, tick),
      }));
    });
    source.addEventListener('bar', event => {
      const bar = JSON.parse(event.data);
      setState(previous => ({ status: 'live', bars: updateNativeBar(previous.bars, bar) }));
    });
    source.onerror = () => {
      setState(previous => ({ ...previous, status: 'reconnecting' }));
    };
    return () => source.close();
  }, [active]);
  return state;
}
