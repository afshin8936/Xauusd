import Dashboard from './dashboard';
import { analyze } from '../lib/engine.mjs';
import { demoData, officialCalendar } from '../lib/data.mjs';

export default function Page() {
  const demo = demoData();
  const initial = analyze({
    ...demo, mode: 'demo', cost: 0.6, newsCovered: true, upcoming: officialCalendar.entries,
    events: [...demo.events, ...officialCalendar.entries].sort((a, b) => a.t - b.t),
  });
  return <Dashboard initial={initial} />;
}
