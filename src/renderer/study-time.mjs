// The sums behind the Study time window. Days are texts such as 2027-01-31, so no time zone can shift them.
const DAY = 86_400_000;
/** A tab that someone only passed on the way to another one. */
const PASSED = 5000;
const at = (day) => Date.parse(`${day}T00:00:00Z`);
const text = (time) => new Date(time).toISOString().slice(0, 10);

export const totalOf = (entries = []) => entries.reduce((sum, { ms }) => sum + ms, 0);

/** Whole minutes that are over, as a person would say it. */
export function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return ms > 0 ? 'under a minute' : '0 min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} h`, rest && `${rest} min`].filter(Boolean).join(' ');
}

/** Monday to Sunday of the week that `day` is in, or of a number of weeks before it. */
export function weekOf(day, back = 0) {
  const monday = at(day) - ((new Date(at(day)).getUTCDay() + 6) % 7) * DAY - back * 7 * DAY;
  return Array.from({ length: 7 }, (_, index) => text(monday + index * DAY));
}

/** How many weeks back the first day is on which something was counted. */
export function weeksBack(days, today) {
  const first = Object.keys(days).sort()[0];
  return first && first < today ? Math.round((at(weekOf(today)[0]) - at(weekOf(first)[0])) / (7 * DAY)) : 0;
}

/**
 * The time per document over some days, the most first. Time from another computer may only have the name of a
 * document, as does one that wasn't saved yet: that goes with the document of that name. What took less than a minute is only counted:
 * `short` is how many documents that were, without those that were only passed. Time without a document has no name.
 */
export function perDocument(lists) {
  const found = new Map();
  const entries = lists.flat();
  const places = new Map(entries.filter(({ path }) => path).map(({ path, name }) => [name, path]));
  for (const { path: own, name, ms } of entries) {
    const path = own ?? places.get(name) ?? null;
    const key = path ? `p${path.toLowerCase()}` : name ? `n${name}` : '';
    const entry = found.get(key) ?? { path, ms: 0 };
    found.set(key, Object.assign(entry, { name, ms: entry.ms + ms }));
  }
  const all = [...found.values()].sort((a, b) => b.ms - a.ms);
  return { documents: all.filter(({ ms }) => ms >= 60_000), short: all.filter(({ ms }) => ms < 60_000 && ms >= PASSED).length };
}
