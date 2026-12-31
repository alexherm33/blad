// Which commands belong to what someone types. It forgives accents, capitals, letters left out and small slips.

/** 'Één café' becomes 'een cafe'. */
export const plain = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** How many letters have to change to make one word the other, up to `most`. Swapped neighbours count as one. */
export function slips(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [older, old] = [null, Array.from({ length: b.length + 1 }, (_, index) => index)];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (older && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, older[j - 2] + 1);
      row.push(cost);
    }
    if (Math.min(...row) > most) return most + 1;
    [older, old] = [old, row];
  }
  return old[b.length];
}

/** The letters in their order, with others in between: 'nxtp' in 'next page'. Only from the first letter of a word. */
function scattered(word, text) {
  let at = text.search(new RegExp(`(?:^| )${word[0]}`));
  if (at < 0) return false;
  let gaps = 0;
  if (text[at] === ' ') at++;
  for (const letter of word) {
    const next = text.indexOf(letter, at);
    if (next < 0) return false;
    if (next > at) gaps++;
    at = next + 1;
  }
  return gaps <= Math.max(2, word.length / 2);
}

/** How well one typed word fits a text, from 0 to 1. */
function fits(word, text) {
  if (!text) return 0;
  const words = text.split(' ');
  if (words.includes(word)) return 1;
  if (words.some((other) => other.startsWith(word))) return 0.9;
  if (word.length >= 3 && text.includes(word)) return 0.65;
  if (/\d/.test(word)) return 0; // Another number is something else.
  const most = word.length >= 7 ? 2 : word.length >= 4 ? 1 : 0;
  if (most && words.some((other) => slips(word, other, most) <= most || (other.length > word.length && slips(word, other.slice(0, word.length), 1) <= 1))) return 0.5;
  if (word.length >= 3 && scattered(word, text)) return 0.3;
  return 0;
}

/** The score of an entry { label, words, group } for a query, 0 when it doesn't belong. Every word has to fit somewhere. */
export function score(entry, query) {
  const wanted = plain(query);
  if (!wanted) return 1;
  const label = (entry.plainLabel ??= plain(entry.label));
  const others = (entry.plainWords ??= plain(entry.words ?? ''));
  const group = (entry.plainGroup ??= plain(entry.group ?? ''));
  if (label === wanted) return 10;
  let total = 0;
  const all = wanted.split(' ');
  for (const word of all) {
    const best = Math.max(fits(word, label), fits(word, others) * 0.85, fits(word, group) * 0.45);
    if (!best) return 0;
    total += best;
  }
  total /= all.length;
  if (label.startsWith(wanted)) total += 1;
  else if (all.length > 1 && label.includes(wanted)) total += 0.6;
  else if (all.length > 1 && others.includes(wanted)) total += 0.4;
  return total;
}

/**
 * The entries that fit, best first. `used` says how often and when each command was chosen: { id: { count, last } }.
 * What can't be done now comes lower, as does what has nothing to do with where someone is.
 */
export function search(entries, query, { used = {}, now = Date.now(), limit = 60 } = {}) {
  const habit = ({ id }) => {
    const use = used[id];
    if (!use) return 0;
    const days = Math.max(0, (now - use.last) / 86_400_000);
    return Math.min(0.2, Math.log2(1 + use.count) * 0.04) + 0.15 / (1 + days);
  };
  const found = entries
    .map((entry, index) => ({ entry, index, points: score(entry, query) }))
    .filter(({ points }) => points > 0);
  // Next to something that really fits, what only looks a little like it is in the way.
  const least = found.reduce((most, { points }) => Math.max(most, points), 0) >= 0.75 ? 0.52 : 0;
  return found
    .filter(({ points }) => points >= least)
    .map((one) => ({ ...one, points: one.points + habit(one.entry) + (query ? (one.entry.weight ?? 0) : 0) - (one.entry.disabled ? 0.35 : 0) }))
    .sort((a, b) => b.points - a.points || a.index - b.index)
    .slice(0, limit)
    .map(({ entry }) => entry);
}

/** What the first sign means: '>' commands, '@' open documents, '#' bookmarks, ':' a page and '*' pinned documents. */
export function readQuery(text) {
  const [, sign, rest] = /^\s*([>@#:*])?\s*(.*)$/s.exec(text);
  return { kind: { '>': 'commands', '@': 'open', '#': 'bookmarks', ':': 'page', '*': 'pinned' }[sign] ?? 'all', query: rest.trim() };
}
