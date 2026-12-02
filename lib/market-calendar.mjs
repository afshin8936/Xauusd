import { officialCalendar } from './data.mjs';

export const NEWS_WINDOW = 30 * 60_000;

export function marketCalendar(custom = [], coverage = null, extra = []) {
  const internal = officialCalendar.entries.filter(
    event => !coverage || event.t < coverage[0] || event.t >= coverage[1],
  );
  const unique = new Map(
    [...extra, ...custom, ...internal].map(event => [JSON.stringify([event.t, event.title]), event]),
  );
  return {
    events: [...unique.values()].sort((a, b) => a.t - b.t),
    covered: (a, b) => (a >= officialCalendar.from && b < officialCalendar.to) ||
      Boolean(coverage && a >= coverage[0] && b < coverage[1]),
  };
}
