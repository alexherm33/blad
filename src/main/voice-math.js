'use strict';
// How formulas are said: "(a + b)² = c / 2" is "haakje open a plus b haakje sluiten kwadraat is gelijk aan c gedeeld door twee".

const WORDS = {
  nl: {
    divided: 'gedeeld door', times: 'maal', plus: 'plus', minus: 'min', open: 'haakje open', close: 'haakje sluiten', of: 'van', prime: 'accent', towards: 'gaat naar', factorial: 'faculteit',
    absolute: 'de absolute waarde van', power: 'tot de macht', base: 'met grondtal',
    names: { sin: 'sinus', cos: 'cosinus', tan: 'tangens', ln: 'l n', log: 'log', lim: 'de limiet voor' },
    signs: { '=': 'is gelijk aan', '≈': 'is ongeveer', '≠': 'is niet gelijk aan', '≤': 'is hoogstens', '≥': 'is minstens', '<=': 'is hoogstens', '>=': 'is minstens', '!=': 'is niet gelijk aan', '<': 'is kleiner dan', '>': 'is groter dan', '⇒': 'dus', '=>': 'dus', '⇔': 'als en slechts als', '≡': 'is identiek aan', '∝': 'is evenredig met', '±': 'plus of min' },
    symbols: { '∫': 'de integraal van', '∑': 'de som van', '∏': 'het product van', '∈': 'is een element van', '∉': 'is geen element van', '∩': 'doorsnede', '∪': 'vereniging', '⊂': 'is een deelverzameling van', '⊆': 'is een deelverzameling van', '∠': 'hoek', '⊥': 'staat loodrecht op', '∥': 'is evenwijdig met', '∀': 'voor alle', '∃': 'er bestaat', '∅': 'de lege verzameling', '∂': 'd', '∇': 'nabla', '∆': 'delta', ℝ: 'de reële getallen', ℕ: 'de natuurlijke getallen', ℤ: 'de gehele getallen', ℚ: 'de rationale getallen', ℂ: 'de complexe getallen' },
    // Two letters that are a word, and not two unknowns next to each other.
    words: 'al als an bij dan dat de en er had he het hij ik in is ja je km kg cm mm la me met min na nu of om op te uit van we ze zo ja nee per tot was wat',
  },
  en: {
    divided: 'divided by', times: 'times', plus: 'plus', minus: 'minus', open: 'open bracket', close: 'close bracket', of: 'of', prime: 'prime', towards: 'approaches', factorial: 'factorial',
    absolute: 'the absolute value of', power: 'to the power', base: 'to the base',
    names: { sin: 'sine', cos: 'cosine', tan: 'tangent', ln: 'l n', log: 'log', lim: 'the limit as' },
    signs: { '=': 'equals', '≈': 'is about', '≠': 'is not equal to', '≤': 'is at most', '≥': 'is at least', '<=': 'is at most', '>=': 'is at least', '!=': 'is not equal to', '<': 'is less than', '>': 'is greater than', '⇒': 'so', '=>': 'so', '⇔': 'if and only if', '≡': 'is identical to', '∝': 'is proportional to', '±': 'plus or minus' },
    symbols: { '∫': 'the integral of', '∑': 'the sum of', '∏': 'the product of', '∈': 'is an element of', '∉': 'is not an element of', '∩': 'intersection', '∪': 'union', '⊂': 'is a subset of', '⊆': 'is a subset of', '∠': 'angle', '⊥': 'is perpendicular to', '∥': 'is parallel to', '∀': 'for all', '∃': 'there exists', '∅': 'the empty set', '∂': 'd', '∇': 'nabla', '∆': 'delta', ℝ: 'the real numbers', ℕ: 'the natural numbers', ℤ: 'the integers', ℚ: 'the rational numbers', ℂ: 'the complex numbers' },
    words: 'a all am an and any are as at be but by can did do for get go had has he her him his how i if in is it its km kg cm mm let me my no nor not now of on one or our out she so than the to too two up us was we who you',
  },
};

const LOW = '₀₁₂₃₄₅₆₇₈₉';
/** Is there something to work out in this text? Brackets, slashes and dashes only mean something else in that case. */
const isSum = (text) => /[=≈≤≥≠√∫∑∏±×÷²³⁰¹⁴⁵⁶⁷⁸⁹^∈∩∪]|\d\s?[+·⋅*]\s?[\d\p{L}(]|(?:(?<![\p{L}\d])\p{L}|[|)])\s?[+<>−]\s?(?:\d|\p{L}(?!\p{L})|(?:sin|cos|tan|log|ln)(?!\p{L}))|(?<!\p{L})[fgh]['’′]?\(\p{L}\)|(?<!\p{L})(?:sin|cos|tan)\s?\(/u.test(text);

/** What every bracket in a text is there for: Map of place → 'open' | 'close' | 'times' | 'of' | 'end'. */
function bracketsOf(text) {
  const kinds = new Map();
  const waiting = [];
  if (!isSum(text)) return kinds;
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '(') waiting.push(at);
    if (text[at] !== ')' || !waiting.length) continue;
    const start = waiting.pop();
    const [before, inside, after] = [text.slice(0, start), text.slice(start + 1, at), text.slice(at + 1)];
    const name = /(\p{L}+)[²³⁻¹'’′₀-₉]*$/u.exec(before)?.[1];
    if (name && (/^(?:[fghpFGHPEV]|ln|sin|cos|tan|log)$/.test(name) || (name.length > 2 && !/^\p{Ll}{1,2}$/u.test(inside)))) {
      kinds.set(start, 'of');
      kinds.set(at, /[-+−±·/]/.test(inside.trim().slice(1)) ? 'end' : 'nothing');
    } else if (/\p{L}{3}|[=<>≤≥≈]/u.test(inside.replace(/sin|cos|tan|log|lim/g, ''))) {
      // "(see page 3)" and "(n = 25)" are asides, also in a sum.
      continue;
    } else if (/(?:[\d²³)=+−±×·⋅*/÷√^<>≤≥≈≠-]|(?:^|[^\p{L}])\p{L})\s?$/u.test(before) || /^\s?(?:[²³⁰¹⁴-⁹^(=+−±×·⋅*/÷<>≤≥≈≠!]|-\s?[\d\p{L}(])/u.test(after)) {
      // Around one thing they don't change anything.
      const alone = /^\s*[-−]?(?:\p{L}|\d+(?:[.,]\d+)?)\s*$/u.test(inside) && !/^\s?[²³⁰¹⁴-⁹^]/.test(after);
      kinds.set(start, alone ? 'nothing' : /(?:[\d²³)]|(?:^|[^\p{L}])\p{L})$/u.test(before) ? 'times' : 'open');
      kinds.set(at, alone ? 'nothing' : 'close');
    }
  }
  return kinds;
}

/**
 * The rules for formulas, as [pattern, how]: `first` go before everything else and `last` before the single signs.
 * `small` makes a number into words. A `how` that gives null leaves the text as it is.
 */
function mathOf(code, small) {
  const own = WORDS[code];
  if (!own) return { first: [], last: [] };
  const words = new Set(own.words.split(' '));
  const only = (how) => (...all) => (isSum(all.at(-1)) ? how(...all) : null);
  const spelled = (letters) => [...letters].join(' ');
  let known = [null, null];
  const bracket = (at, text) => {
    if (known[0] !== text) known = [text, bracketsOf(text)];
    return known[1].get(at);
  };
  const ONE = '(?:\\d|(?<![\\p{L}])\\p{L})'; // A number, or one letter on its own.
  const END = "[\\d)²³⁰¹⁴⁵⁶⁷⁸⁹₀-₉!°%|'’′]";
  return {
    first: [
      ['\\^\\(', () => `${own.power} ${own.open}`],
      ['\\(', (_, at, text) => ({ open: own.open, times: `${own.times} ${own.open}`, of: own.of, nothing: '' })[bracket(at, text)] ?? null],
      ['\\)', (_, at, text) => ({ close: own.close, end: ',', nothing: '' })[bracket(at, text)] ?? null],
      // "12 / 4", and "12/4 = 3", but "3/4" is a fraction and "24/7" isn't a sum.
      ['(?<=[\\d)\\p{L}²³]\\s)/(?=\\s[\\d(\\p{L}√])|(?<=[)²³])/|/(?=[(√])', only(() => own.divided)],
      ['(?<=[=+×·−]\\s?\\d+)/(?=\\d)|(?<=\\d)/(?=\\d+\\s?[=+×·−])', only((_, at, text) => (Number(/\d+$/.exec(text.slice(0, at))?.[0] ?? 0) >= Number(/^\d+/.exec(text.slice(at + 1))?.[0] ?? 0) ? own.divided : null))],
      [`(?<=(?<![\\p{L}\\d])(?:\\d*\\p{L}|\\d+))/(?=(?:\\d*\\p{L}|\\d+)(?![\\p{L}\\d/]))`, only((_, at, text) => (/\p{L}$/u.test(text.slice(0, at)) || /^\/\d*\p{L}/u.test(text.slice(at)) ? (/m\/v|km?\/[hu]|m\/s/.test(text.slice(at - 2, at + 2)) ? null : own.divided) : null))],
      ['÷|(?<=(?<!\\p{L})\\p{L}\\s):(?=\\s\\p{L}(?!\\p{L}))', only(() => own.divided)],
      ['(?<=(?<!\\p{L})lim\\s?\\p{L}\\s?)(?:→|->)', () => own.towards],
      ['(?<=\\d\\s)[:÷](?=\\s\\d)|(?<=\\d)[:÷](?=\\d+(?:[.,]\\d+)?\\s?=)', () => own.divided],
      ['(?<![\\p{L}\\d])log([₀-₉]+)(\\s?)(?=\\(?\\p{L}|\\(?\\d)', (_, low, _white, at, text) => `log ${own.base} ${small(Number(low.normalize('NFKC')))}${text[at + _.length] === '(' ? '' : ` ${own.of}`}`],
      [`(?<![\\p{L}\\d])lim(?=\\s?\\p{L}\\s?(?:→|->))`, () => own.names.lim],
      ['(?<![\\p{L}])(sin|cos|tan|ln|log)(?=[²⁻(]|\\s?(?:\\d|[αβγθφωπ√]|[xz](?!\\p{L}))|\\s[a-z](?!\\p{L}))', (_, name) => own.names[name] ?? null],
      ["(?<=(?<!\\p{L})[fghyFG])['’′](?=\\s?[(=])", () => own.prime],
      // The bars of an absolute value, two by two.
      ['\\|', only((_, at, text) => {
        const bars = [...text.matchAll(/\|/g)].map(({ index }) => index);
        return bars.length % 2 ? null : bars.indexOf(at) % 2 ? '' : own.absolute;
      })],
      [`(?<=(?<![\\p{L}\\d])[nkrm]|(?<![\\p{L}\\d])\\d{1,3}|\\))!(?!=)(?=\\s?[=/+·×−(-]|\\s*$|[,;.)])`, (_, at, text) => (/[nkrm)]$/.test(text.slice(0, at)) || isSum(text) ? own.factorial : null)],
      ['<=|>=|!=|=>', only((sign) => own.signs[sign])],
      [`(?<=(?:${ONE}|${END}|\\p{L})\\s?)[=≈≠≤≥⇒⇔≡∝±](?=\\s?[\\p{L}\\d(√|∞−∑∫+-])`, (sign) => own.signs[sign]],
      [`(?<=(?:${ONE}|${END})\\s?)[<>](?=\\s?(?:[\\d(√|−-]|\\p{L}(?!\\p{L})))`, only((sign) => own.signs[sign])],
      [`(?<=(?:${ONE}|${END})\\s?)\\+(?=\\s?(?:[\\d(√|∞]|\\p{L}))`, only(() => own.plus)],
      ['−(?=\\s?[\\p{L}\\d(√∞|])', () => own.minus],
      // "x - 1" and "(-b", but "x-as" is a word.
      [`(?<=(?:${ONE}|[)²³])\\s?|[(=<>|]\\s?)-(?=\\s?(?:\\(|√|\\d*\\p{L}(?!\\p{L}))|\\s\\d)`, only(() => own.minus)],
      [`(?<=(?<!\\p{L})\\p{L}|[)²³])-(?=\\d)`, only(() => own.minus)],
      [`(?<=(?:${ONE}|${END}|\\d*\\p{L})\\s?)[·⋅∙×*](?=\\s?(?:[\\d(√]|\\p{L}))`, only(() => own.times)],
      ['(?<=[\\p{L}\\d)])\\^(-?)(\\p{L})(?!\\p{L})', (_, less, letter) => `${own.power} ${less ? `${own.minus} ` : ''}${letter}`],
      ['[∫∑∏∈∉∩∪⊂⊆∠⊥∥∀∃∅∂∇∆ℝℕℤℚℂ]', (sign) => own.symbols[sign] ?? null],
    ],
    last: [
      [`[${LOW}]+`, (low) => small(Number(low.normalize('NFKC')))],
      // Unknowns next to each other: "4ac", "ax + b", "dx".
      ['(?<=\\d)[a-z]{2,3}(?![\\p{L}\\d.])', only((letters) => spelled(letters))],
      ['(?<![\\p{L}\\d.])[a-z]{2}(?![\\p{L}\\d.])', only((letters, at, text) => (words.has(letters) || !(/(?:[=+−±×·*/<>≤≥√(]|\s-)\s?$/.test(text.slice(0, at)) || /^\s?[=+−±×·*/<>≤≥²³]/.test(text.slice(at + letters.length)) || /^d[a-z]$/.test(letters)) ? null : spelled(letters)))],
    ],
  };
}

module.exports = { mathOf, isSum };
