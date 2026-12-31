'use strict';
// The natural voices stumble over numbers, units and abbreviations. Here those become words: "25%" is "vijfentwintig procent".

const { mathOf } = require('./voice-math.js');

/* ---------- numbers to words ---------- */

const NL = ['nul', 'één', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien', 'elf', 'twaalf', 'dertien', 'veertien', 'vijftien', 'zestien', 'zeventien', 'achttien', 'negentien'];
const NL_TENS = ['', '', 'twintig', 'dertig', 'veertig', 'vijftig', 'zestig', 'zeventig', 'tachtig', 'negentig'];
const EN = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const DE = ['null', 'eins', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'];
const DE_TENS = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'];
const FR = ['zéro', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const FR_TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

/** Up to 999. */
const SMALL = {
  nl(n) {
    if (n < 20) return NL[n];
    if (n < 100) return n % 10 ? `${n % 10 === 1 ? 'een' : NL[n % 10]}${/[23]/.test(n % 10) ? 'ën' : 'en'}${NL_TENS[Math.floor(n / 10)]}` : NL_TENS[n / 10];
    return `${n < 200 ? '' : NL[Math.floor(n / 100)]}honderd${n % 100 ? ` ${SMALL.nl(n % 100)}` : ''}`;
  },
  en(n) {
    if (n < 20) return EN[n];
    if (n < 100) return `${EN_TENS[Math.floor(n / 10)]}${n % 10 ? `-${EN[n % 10]}` : ''}`;
    return `${EN[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${SMALL.en(n % 100)}` : ''}`;
  },
  de(n) {
    if (n < 20) return DE[n];
    if (n < 100) return n % 10 ? `${n % 10 === 1 ? 'ein' : DE[n % 10]}und${DE_TENS[Math.floor(n / 10)]}` : DE_TENS[n / 10];
    return `${n < 200 ? 'ein' : DE[Math.floor(n / 100)]}hundert${n % 100 ? ` ${SMALL.de(n % 100)}` : ''}`;
  },
  fr(n) {
    if (n < 20) return FR[n];
    if (n < 100) {
      const ten = Math.floor(n / 10);
      const rest = ten === 7 || ten === 9 ? (n % 10) + 10 : n % 10;
      if (!rest) return n === 80 ? 'quatre-vingts' : FR_TENS[ten];
      return `${FR_TENS[ten]}${(rest === 1 || rest === 11) && ten < 8 ? ' et ' : '-'}${FR[rest]}`;
    }
    return `${n < 200 ? '' : `${FR[Math.floor(n / 100)]} `}cent${n % 100 ? ` ${SMALL.fr(n % 100)}` : n > 100 ? 's' : ''}`;
  },
};
/** Thousand, million, billion: the word for one of it, and for more. */
const SCALES = {
  nl: [['duizend', 'duizend'], ['één miljoen', 'miljoen'], ['één miljard', 'miljard']],
  en: [['one thousand', 'thousand'], ['one million', 'million'], ['one billion', 'billion']],
  de: [['eintausend', 'tausend'], ['eine Million', 'Millionen'], ['eine Milliarde', 'Milliarden']],
  fr: [['mille', 'mille'], ['un million', 'millions'], ['un milliard', 'milliards']],
};

function whole(n, language) {
  if (n < 1000) return SMALL[language](n);
  // "Negentienhonderd vijfennegentig" is right for a year and for a quantity.
  if ((language === 'nl' || language === 'de') && n >= 1100 && n < 2000) return `${SMALL[language](Math.floor(n / 100))}${language === 'nl' ? 'honderd' : 'hundert'}${n % 100 ? ` ${SMALL[language](n % 100)}` : ''}`;
  const words = [];
  for (let scale = 3; scale > 0; scale--) {
    const size = 1000 ** scale;
    const count = Math.floor(n / size) % 1000;
    if (count) words.push(count === 1 ? SCALES[language][scale - 1][0] : `${SMALL[language](count)}${scale === 1 && (language === 'nl' || language === 'de') ? '' : ' '}${SCALES[language][scale - 1][1]}`);
  }
  if (n % 1000) words.push(language === 'en' && n % 1000 < 100 ? `and ${SMALL.en(n % 1000)}` : SMALL[language](n % 1000));
  return words.join(' ');
}

/** Four figures without a point in them are nearly always a year. */
function year(n) {
  const [first, last] = [Math.floor(n / 100), n % 100];
  if (n >= 2000 && n < 2010) return whole(n, 'en');
  return `${SMALL.en(first)} ${!last ? 'hundred' : last < 10 ? `oh ${EN[last]}` : SMALL.en(last)}`;
}

const digits = (text, language) => [...text].map((one) => SMALL[language](Number(one))).join(' ');

/* ---------- the words of each language ---------- */

const LANGUAGES = {
  nl: {
    group: '.', comma: ',', point: 'komma', dot: 'punt', to: 'tot', minus: 'min', hour: (h, m) => `${h} uur${m ? ` ${m}` : ''}`,
    coins: { '€': 'euro', $: 'dollar', '£': 'pond' }, big: 'miljoen|miljard|mln\\.?|mld\\.?',
    signs: { '&': 'en', '§': 'paragraaf', '=': 'is gelijk aan', '+': 'plus', '×': 'maal', '÷': 'gedeeld door', '±': 'plus of min', '≈': 'is ongeveer', '≤': 'is hoogstens', '≥': 'is minstens', '<': 'is kleiner dan', '>': 'is groter dan', '−': 'min', '≠': 'is niet gelijk aan', '→': 'naar', '⇒': 'dus', '∞': 'oneindig', '√': 'de wortel van', '·': 'maal', '*': 'maal', '~': 'ongeveer', '#': 'nummer', '²': 'kwadraat', '³': 'tot de derde' },
    greek: { α: 'alfa', β: 'bèta', γ: 'gamma', δ: 'delta', Δ: 'delta', ε: 'epsilon', θ: 'thèta', λ: 'lambda', μ: 'mu', µ: 'mu', π: 'pi', ρ: 'rho', σ: 'sigma', Σ: 'de som van', τ: 'tau', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega', Ω: 'omega' },
    months: 'januari februari maart april mei juni juli augustus september oktober november december', date: (day, month, year) => `${SMALL.nl(day)} ${month} ${whole(year, 'nl')}`,
    parts: { '1/2': 'een half', '1/4': 'een kwart', '3/4': 'drie kwart' }, part: (n, of) => `${n === 1 ? 'een' : SMALL.nl(n)} ${[10, 20, 100].includes(of) ? `op ${SMALL.nl(of)}` : LANGUAGES.nl.ordered(of)}`,
    at: 'apenstaartje', web: 'punt', ratio: 'op', either: 'hij/zij zij/hij hem/haar haar/hem zijn/haar haar/zijn', or: 'of', times: 'keer', by: 'maal', per: 'dag|week|maand|jaar|uur|persoon|stuk|kg|liter|minuut', power: (n, less) => `tot de ${less ? 'min ' : ''}${LANGUAGES.nl.ordered(n)}`,
    numbered: 'hoofdstuk|deel|bijlage|boek|band|fase|type|klasse|niveau|akte|afdeling|figuur|tabel|artikel|wereldoorlog|WO', war: { WO: 'wereldoorlog' },
    kings: 'Willem|Filips|Filip|Karel|Lodewijk|Leopold|Albert|Boudewijn|Hendrik|Frederik|Napoleon|Elizabeth|Paulus|Benedictus|Pius|Clemens|Gregorius|Innocentius|Urbanus|Leo|Alexander|Nicolaas|Wilhelm|Otto|Ramses|George|Jacobus|Catharina|Peter|Ivan|Philippe|Maximiliaan|Jozef|Christiaan|Gustaaf|Edward|Richard', king: (n) => `de ${LANGUAGES.nl.ordered(n).replace(/^./, (sign) => sign.toUpperCase())}`,
    units: { '%': 'procent', '‰': 'promille', '°C': 'graden Celsius', '°F': 'graden Fahrenheit', '°': 'graden', 'km/u': 'kilometer per uur', 'km/h': 'kilometer per uur', 'm/s²': 'meter per seconde kwadraat', 'dm³': 'kubieke decimeter', 'dm²': 'vierkante decimeter', 'mm²': 'vierkante millimeter', dm: 'decimeter', 'm/s': 'meter per seconde', 'km/s': 'kilometer per seconde', 'km²': 'vierkante kilometer', 'm²': 'vierkante meter', 'cm²': 'vierkante centimeter', 'm³': 'kubieke meter', 'cm³': 'kubieke centimeter', km: 'kilometer', m: 'meter', cm: 'centimeter', mm: 'millimeter', nm: 'nanometer', 'µm': 'micrometer', 'μm': 'micrometer', 'µg': 'microgram', 'μg': 'microgram', 'µl': 'microliter', 'μl': 'microliter', kg: 'kilogram', g: 'gram', mg: 'milligram', l: 'liter', ml: 'milliliter', cl: 'centiliter', 'min.': 'minuten', 'sec.': 'seconden', kWh: 'kilowattuur', kW: 'kilowatt', W: 'watt', V: 'volt', Hz: 'hertz', kJ: 'kilojoule', J: 'joule', N: 'newton', Pa: 'pascal', MB: 'megabyte', GB: 'gigabyte' },
    short: { 'bijv.': 'bijvoorbeeld', 'bv.': 'bijvoorbeeld', 'd.w.z.': 'dat wil zeggen', 'd.m.v.': 'door middel van', 'e.a.': 'en anderen', 'e.d.': 'en dergelijke', 'enz.': 'enzovoort', 'etc.': 'et cetera', 'o.a.': 'onder andere', 'm.a.w.': 'met andere woorden', 'i.p.v.': 'in plaats van', 'i.v.m.': 'in verband met', 'i.h.b.': 'in het bijzonder', 't.o.v.': 'ten opzichte van', 't.g.v.': 'ten gevolge van', 'm.b.t.': 'met betrekking tot', 'm.b.v.': 'met behulp van', 'n.a.v.': 'naar aanleiding van', 'a.d.h.v.': 'aan de hand van', 'a.u.b.': 'alstublieft', 'z.g.': 'zogenaamd', 'zgn.': 'zogenaamd', 't/m': 'tot en met', 'ca.': 'circa', 'nl.': 'namelijk', 'vgl.': 'vergelijk', 'resp.': 'respectievelijk', 'incl.': 'inclusief', 'excl.': 'exclusief', 'evt.': 'eventueel', 'mln.': 'miljoen', 'mld.': 'miljard', 'e.v.': 'en volgende', 'e.v.a.': 'en vele anderen', 'et al.': 'en anderen', 'vs.': 'versus', 'm.n.': 'met name', 'i.t.t.': 'in tegenstelling tot', 't.b.v.': 'ten behoeve van', 't.a.v.': 'ten aanzien van', 'i.s.m.': 'in samenwerking met', 'o.l.v.': 'onder leiding van', 'o.b.v.': 'op basis van', 'n.v.t.': 'niet van toepassing', 's.v.p.': 'alstublieft', 'a.s.': 'aanstaande', 'jl.': 'jongstleden', 'mr.': 'meester', 'ir.': 'ingenieur', 'ing.': 'ingenieur', 'drs.': 'doctorandus', 'mw.': 'mevrouw', 'dr.': 'doctor', 'prof.': 'professor', 'dhr.': 'de heer', 'mevr.': 'mevrouw', 'v.Chr.': 'voor Christus', 'n.Chr.': 'na Christus' },
    counted: { 'blz.': 'bladzijde', 'pag.': 'pagina', 'p.': 'pagina', 'pp.': 'pagina', 'hfst.': 'hoofdstuk', 'nr.': 'nummer', 'fig.': 'figuur', 'afb.': 'afbeelding', 'tab.': 'tabel', 'art.': 'artikel', 'par.': 'paragraaf', 'vb.': 'voorbeeld', 'max.': 'maximaal', 'min.': 'minimaal' },
    ordinal: '(\\d{1,3})(?:e|de|ste)',
    ordered(n) {
      const last = n % 100;
      const own = { 0: 'nulde', 1: 'eerste', 3: 'derde', 8: 'achtste' };
      const ending = own[last] && (last || !n) ? own[last] : `${SMALL.nl(last || n)}${last && last < 20 ? 'de' : 'ste'}`;
      return n >= 100 && last ? `${SMALL.nl(n - last)} ${ending}` : ending;
    },
  },
  en: {
    group: ',', comma: '.', point: 'point', dot: 'point', to: 'to', minus: 'minus', hour: (h, m, n) => (m ? `${h} ${n < 10 ? `oh ${m}` : m}` : /teen|twen/.test(h) ? `${h} hundred` : `${h} o’clock`),
    coins: { '€': 'euros', $: 'dollars', '£': 'pounds' }, big: 'thousand|million|billion|trillion',
    signs: { '&': 'and', '§': 'section', '=': 'equals', '+': 'plus', '×': 'times', '÷': 'divided by', '±': 'plus or minus', '≈': 'is about', '≤': 'is at most', '≥': 'is at least', '<': 'is less than', '>': 'is greater than', '−': 'minus', '≠': 'is not equal to', '→': 'to', '⇒': 'so', '∞': 'infinity', '√': 'the root of', '·': 'times', '*': 'times', '~': 'about', '#': 'number', '²': 'squared', '³': 'cubed' },
    greek: { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', Δ: 'delta', ε: 'epsilon', θ: 'theta', λ: 'lambda', μ: 'mu', µ: 'mu', π: 'pi', ρ: 'rho', σ: 'sigma', Σ: 'the sum of', τ: 'tau', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega', Ω: 'omega' },
    months: 'January February March April May June July August September October November December', date: (day, month, y) => `${month} ${LANGUAGES.en.ordered(day)}, ${y >= 1100 && y < 2100 ? year(y) : whole(y, 'en')}`,
    parts: { '1/2': 'a half', '1/4': 'a quarter', '3/4': 'three quarters' }, part: (n, of) => ([10, 20, 100].includes(of) ? `${SMALL.en(n)} out of ${SMALL.en(of)}` : `${SMALL.en(n)} ${LANGUAGES.en.ordered(of)}${n > 1 ? 's' : ''}`),
    at: 'at', web: 'dot', ratio: 'to', either: 'he/she she/he him/her her/him his/her her/his', or: 'or', times: 'times', by: 'times', per: 'day|week|month|year|hour|person|piece|kg|litre|minute', power: (n, less) => `to the ${less ? 'minus ' : ''}${LANGUAGES.en.ordered(n)}`,
    numbered: 'chapter|part|volume|book|act|appendix|phase|type|class|stage|level|section|figure|table|article|war|WW', war: { WW: 'world war' },
    kings: 'Henry|William|Charles|George|Edward|James|Richard|Louis|Philip|Elizabeth|Mary|Napoleon|Leopold|Albert|Paul|Benedict|Pius|Clement|Gregory|Innocent|Urban|Leo|Alexander|Nicholas|Wilhelm|Otto|Ramses|Ramesses|Catherine|Peter|Ivan|Frederick|Francis|Joseph|Christian|John', king: (n) => `the ${LANGUAGES.en.ordered(n).replace(/^./, (sign) => sign.toUpperCase())}`,
    units: { '%': 'percent', '‰': 'per mille', '°C': 'degrees Celsius', '°F': 'degrees Fahrenheit', '°': 'degrees', 'km/h': 'kilometres per hour', mph: 'miles per hour', 'm/s²': 'metres per second squared', 'dm³': 'cubic decimetres', 'dm²': 'square decimetres', 'mm²': 'square millimetres', dm: 'decimetres', 'm/s': 'metres per second', 'km/s': 'kilometres per second', 'km²': 'square kilometres', 'm²': 'square metres', 'cm²': 'square centimetres', 'm³': 'cubic metres', 'cm³': 'cubic centimetres', km: 'kilometres', m: 'metres', cm: 'centimetres', mm: 'millimetres', nm: 'nanometres', 'µm': 'micrometres', 'μm': 'micrometres', 'µg': 'micrograms', 'μg': 'micrograms', 'µl': 'microlitres', 'μl': 'microlitres', kg: 'kilograms', g: 'grams', mg: 'milligrams', l: 'litres', L: 'litres', ml: 'millilitres', mL: 'millilitres', kWh: 'kilowatt hours', kW: 'kilowatts', W: 'watts', V: 'volts', Hz: 'hertz', kJ: 'kilojoules', J: 'joules', N: 'newtons', Pa: 'pascals', MB: 'megabytes', GB: 'gigabytes' },
    short: { 'e.g.': 'for example', 'i.e.': 'that is', 'etc.': 'et cetera', 'et al.': 'and others', 'approx.': 'approximately', 'ca.': 'about', 'vs.': 'versus', 'cf.': 'compare', 'viz.': 'namely', 'incl.': 'including', 'excl.': 'excluding', 'resp.': 'respectively', 'Jr.': 'Junior', 'Sr.': 'Senior', 'Dr.': 'Doctor', 'Mr.': 'Mister', 'Mrs.': 'Missis', 'Ms.': 'Miz', 'Prof.': 'Professor' },
    counted: { 'p.': 'page', 'pp.': 'pages', 'ch.': 'chapter', 'fig.': 'figure', 'figs.': 'figures', 'no.': 'number', 'vol.': 'volume', 'sec.': 'section', 'eq.': 'equation', 'art.': 'article' },
    ordinal: '(\\d{1,3})(?:st|nd|rd|th)',
    ordered(n) {
      const own = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
      return SMALL.en(n).replace(/[a-z]+$/, (word) => own[word] ?? (word.endsWith('y') ? `${word.slice(0, -1)}ieth` : `${word}th`));
    },
  },
  de: {
    group: '.', comma: ',', point: 'Komma', dot: 'Punkt', to: 'bis', minus: 'minus', hour: (h, m) => `${h === 'eins' ? 'ein' : h} Uhr${m ? ` ${m}` : ''}`,
    coins: { '€': 'Euro', $: 'Dollar', '£': 'Pfund' }, big: 'Millionen|Milliarden|Million|Milliarde|Mio\\.?|Mrd\\.?',
    signs: { '&': 'und', '§': 'Paragraf', '=': 'ist gleich', '+': 'plus', '×': 'mal', '÷': 'geteilt durch', '±': 'plus minus', '≈': 'ist ungefähr', '≤': 'ist höchstens', '≥': 'ist mindestens', '<': 'ist kleiner als', '>': 'ist größer als', '−': 'minus' },
    units: { '%': 'Prozent', '°C': 'Grad Celsius', '°': 'Grad', 'km/h': 'Kilometer pro Stunde', 'm²': 'Quadratmeter', 'm³': 'Kubikmeter', km: 'Kilometer', m: 'Meter', cm: 'Zentimeter', mm: 'Millimeter', kg: 'Kilogramm', g: 'Gramm', mg: 'Milligramm', l: 'Liter', ml: 'Milliliter' },
    short: { 'z.B.': 'zum Beispiel', 'z. B.': 'zum Beispiel', 'd.h.': 'das heißt', 'd. h.': 'das heißt', 'usw.': 'und so weiter', 'u.a.': 'unter anderem', 'bzw.': 'beziehungsweise', 'ca.': 'circa', 'vgl.': 'vergleiche', 'Dr.': 'Doktor', 'Prof.': 'Professor' },
    counted: { 'S.': 'Seite', 'Kap.': 'Kapitel', 'Nr.': 'Nummer', 'Abb.': 'Abbildung', 'Art.': 'Artikel' },
  },
  fr: {
    group: '\u0020\u00a0\u202f', comma: ',', point: 'virgule', dot: 'point', to: 'à', minus: 'moins', hour: (h, m) => `${h === 'un' ? 'une heure' : `${h} heures`}${m ? ` ${m}` : ''}`,
    coins: { '€': 'euros', $: 'dollars', '£': 'livres' }, big: 'millions?|milliards?',
    signs: { '&': 'et', '§': 'paragraphe', '=': 'égale', '+': 'plus', '×': 'fois', '÷': 'divisé par', '±': 'plus ou moins', '≈': 'est environ', '≤': 'est au plus', '≥': 'est au moins', '<': 'est inférieur à', '>': 'est supérieur à', '−': 'moins' },
    units: { '%': 'pour cent', '°C': 'degrés Celsius', '°': 'degrés', 'km/h': 'kilomètres par heure', 'm²': 'mètres carrés', 'm³': 'mètres cubes', km: 'kilomètres', m: 'mètres', cm: 'centimètres', mm: 'millimètres', kg: 'kilogrammes', g: 'grammes', mg: 'milligrammes', l: 'litres', ml: 'millilitres' },
    short: { 'p. ex.': 'par exemple', 'c.-à-d.': 'c’est-à-dire', 'etc.': 'et cetera', 'env.': 'environ', 'cf.': 'voir', 'M.': 'monsieur', 'Mme': 'madame', 'Dr': 'docteur' },
    counted: { 'p.': 'page', 'pp.': 'pages', 'chap.': 'chapitre', 'n°': 'numéro', 'fig.': 'figure', 'art.': 'article' },
  },
};

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** The longest first, or "km" would win from "km/h". */
const oneOf = (words) => Object.keys(words).sort((a, b) => b.length - a.length).map(escaped).join('|');
/** A part of the pattern may not begin or end in the middle of a word. */
const [OPEN, SHUT] = ['(?<![\\p{L}\\p{N}])', '(?![\\p{L}\\p{N}])'];

const ROMAN = { I: 1, V: 5, X: 10 };
/** The value of a Roman numeral up to 39, or 0 for something that only looks like one. */
function roman(text) {
  if (!/^X{0,3}(?:IX|IV|V?I{0,3})$/.test(text)) return 0;
  return [...text].reduce((sum, sign, at) => sum + (ROMAN[sign] < (ROMAN[text[at + 1]] ?? 0) ? -ROMAN[sign] : ROMAN[sign]), 0);
}

/** What people say that isn't on the page as such. Only for the languages that have a natural voice. A rule that finds nothing gives null. */
function habitsOf(code) {
  const own = LANGUAGES[code];
  if (!own.greek) return { web: [], first: [], last: [] };
  const months = own.months.split(' ');
  const small = (n) => SMALL[code](n);
  const date = (day, month, y) => (day >= 1 && day <= 31 && month >= 1 && month <= 12 ? own.date(day, months[month - 1], y) : null);
  // Two letters are spelled out, as in "punt N L".
  const site = (host) => host.replace(/^www\./i, '').split('.').map((part, at, all) => (at === all.length - 1 && part.length === 2 ? [...part.toUpperCase()].join(' ') : part.replace(/[-_]/g, ' '))).join(` ${own.web} `);
  const spelled = (letters) => (letters.length > 1 ? [...letters].join(' ') : letters);
  const numeral = `(${ '[IVX]+' })${SHUT}`;
  return {
    web: [
      [`${OPEN}([\\w.+-]+)@([\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,})${SHUT}`, (_, name, host) => `${name.replace(/[._+-]+/g, (sign) => (sign === '.' ? ` ${own.web} ` : ' '))} ${own.at} ${site(host)}`],
      // Only the name of a site. Nobody reads out what comes after it.
      [`(?:https?://|${OPEN}(?=www\\.))((?:[\\w-]+\\.)+[a-z]{2,})(?::\\d+)?(?:/[^\\s]*[^\\s.,;:!?)\\]}"”’»]|/)?`, (_, host) => site(host)],
      [`${OPEN}((?:[\\w-]+\\.)+(?:com|org|net|edu|gov|nl|be|eu))(/[^\\s]*[^\\s.,;:!?)\\]}"”’»])?${SHUT}`, (_, host) => (/[a-z]$/.test(host) && !/^[a-z]\./.test(host) ? site(host) : null)],
    ],
    first: [
      [`${OPEN}(\\d{1,2})([/.-])(\\d{1,2})\\2((?:1\\d|20)\\d\\d)${SHUT}`, (_, a, sign, b, y) => {
        const [one, two] = [Number(a), Number(b)];
        // In English it can be either way round, and is only sure with a number above 12.
        if (code === 'en' && one <= 12 && two <= 12) return `${small(one)} ${small(two)} ${year(Number(y))}`;
        return two > 12 ? date(two, one, Number(y)) : date(one, two, Number(y));
      }],
      // In a sum it is "min", and between two years "tot".
      [`(?<=\\d\\s?)[-–−](?=\\s?\\d+(?:[.,]\\d+)?\\s?=)`, () => own.minus],
      [`${OPEN}((?:1\\d|20)\\d\\d)-(\\d{2})-(\\d{2})${SHUT}`, (_, y, month, day) => date(Number(day), Number(month), Number(y))],
      [`(?<=\\b(?:verhouding|schaal|ratio|scale|odds)\\P{L}[^.!?,\\d]{0,20})(\\d{1,9})\\s?:\\s?(\\d{1,9})${SHUT}`, (_, a, b) => `${whole(Number(a), code)} ${own.ratio} ${whole(Number(b), code)}`],
      [`${OPEN}(\\d{1,3})/(\\d{1,3})${SHUT}(?!/)`, (text, a, b) => {
        const [n, of] = [Number(a), Number(b)];
        if (own.parts[text]) return own.parts[text];
        return of > 1 && (n < of || (n === of && [10, 20, 100].includes(of))) ? own.part(n, of) : `${small(n)} ${small(of)}`;
      }],
      [`${OPEN}(${own.either.split(' ').join('|')})${SHUT}`, (text) => text.replace('/', ` ${own.or} `)],
      [`${OPEN}(${own.numbered})(\\s?)${numeral}`, (_, word, white, sign) => {
        const n = sign === sign.toUpperCase() ? roman(sign) : 0;
        return n && (white || own.war[word]) ? `${own.war[word] ?? word} ${small(n)}` : null;
      }],
      [`(?<=${OPEN}(?:${own.kings})\\s)${numeral}`, (sign, _numeral, at, text) => (/\p{Lu}\p{Ll}+\s$/u.test(text.slice(0, at)) && sign === sign.toUpperCase() && roman(sign) ? own.king(roman(sign)) : null)],
      [`${OPEN}([IVX]+)(?:e|de|ste|th)(?=\\s(?:eeuw|century))`, (_, sign) => (roman(sign) ? own.ordered(roman(sign)) : null)],
      [`${OPEN}(?!XX${SHUT})([IVX]{2,})${SHUT}(?!-\\p{L})`, (sign) => (sign === sign.toUpperCase() && roman(sign) ? small(roman(sign)) : null)],
      ...(code === 'en' ? [[`${OPEN}['’]?((?:1[1-9]|20)?\\d0)['’]?s${SHUT}`, (_, y) => (y.length === 2 ? small(Number(y)) : y.endsWith('00') && y !== '2000' ? year(Number(y)) : y === '2000' ? 'two thousand' : year(Number(y))).replace(/y$/, 'ie').replace(/$/, 's')]] : []),
    ],
    last: [
      [`${OPEN}(km|m|cm|dm|mm)([²³])`, (_, unit, power) => own.units[`${unit}${power}`] ?? null],
      [`${OPEN}([a-z]{1,3})([²³])`, (_, letters, power) => `${spelled(letters)} ${own.signs[power]}`],
      ['(?<=[\\p{L}\\d)])(?:\\^(-?)(\\d{1,2})(?!\\d)|(⁻?)([⁰¹²³⁴⁵⁶⁷⁸⁹]{1,2}))', (_, less, n, small, raised) => {
        const power = Number(n ?? raised.normalize('NFKC'));
        const sign = { 2: '²', 3: '³' }[power];
        return less || small || !sign ? own.power(power, Boolean(less || small)) : own.signs[sign];
      }],
      ['[²³]', (power) => own.signs[power]],
      [`(?<=\\d\\s?)[x*·](?=\\s?\\d)`, () => own.by],
      [`(?<!:\\d{1,2})(?<=\\d)\\s?:\\s?(?=\\d+(?![\\d:]))`, () => own.ratio],
      [`(?<=[€$£\\d]\\s?)/(?=(?:${own.per})${SHUT})`, () => (code === 'en' ? 'a' : 'per')],
      [`(?<=\\d)x(?=\\s\\p{L})`, () => own.times],
      // Between letters a sign only counts with the same white on both sides, or "C++" would be a sum.
      [`(?<=[\\p{L}\\d)²³]\\s)[=≈≤≥≠<>→⇒+](?=\\s\\S)|(?<=[\\p{L}\\d)²³])[=≈≤≥≠<>→⇒](?=[\\p{L}\\d(√−-])`, (sign) => own.signs[sign]],
      ['[~#](?=\\d)|[√∞⇒→≠]', (sign) => own.signs[sign]],
      [`${OPEN}[αβγδΔεθλμµπρσΣτφχψωΩ]${SHUT}`, (sign) => own.greek[sign] ?? null],
    ],
  };
}

/** Everything that is replaced in a language, as [pattern, how]. Whatever comes first in the text goes first. */
function rulesOf(code) {
  const own = LANGUAGES[code];
  const [group, comma] = [`[${escaped(own.group)}]`, escaped(own.comma)];
  const NUMBER = `\\d{1,3}(?:${group}\\d{3})+(?:${comma}\\d+)?(?!\\d)|\\d+(?:${comma}\\d+)?`;
  const plain = (text) => {
    const [front, back] = text.replace(new RegExp(group, 'g'), '').split(own.comma);
    // A telephone number, a code, or more than there are words for.
    const first = (front.length > 1 && front.startsWith('0')) || front.length > 12 ? digits(front, code) : code === 'en' && text === front && /^(1[1-9]|20)\d\d$/.test(front) ? year(Number(front)) : whole(Number(front), code);
    if (!back) return first;
    const rest = code === 'en' || code === 'de' || back.length > 2 || back.startsWith('0') ? digits(back, code) : whole(Number(back), code);
    return `${first} ${own.point} ${rest}`;
  };
  const amount = (text, coin, big) => {
    const [front, back] = text.split(own.comma);
    if (big) return `${plain(text)} ${big.replace(/^(mln|Mio)\.?$/, SCALES[code][1][1]).replace(/^(mld|Mrd)\.?$/, SCALES[code][2][1])} ${own.coins[coin]}`;
    const cents = back?.length === 2 && Number(back) ? ` ${SMALL[code](Number(back))}` : '';
    const count = Number(front.replace(new RegExp(group, 'g'), ''));
    if (cents && !count) return `${cents.trim()} ${code === 'en' ? 'cents' : code === 'de' ? 'Cent' : 'cent'}`;
    if (back && back.length !== 2) return `${plain(text)} ${own.coins[coin]}`;
    return `${count < 1e12 ? whole(count, code) : digits(front.replace(/\D/g, ''), code)} ${count === 1 && code !== 'nl' && code !== 'de' ? own.coins[coin].slice(0, -1) : own.coins[coin]}${cents}`;
  };
  // "Ms." is a person and "ms." isn't, but "Bijv." is the same as "bijv.".
  // In capitals it is something else: "in de VS." isn't "versus".
  const near = (words) => (found) => /^\p{Lu}{2,}\.$/u.test(found) && !words[found] ? null : words[found] ?? words[found.toLowerCase()] ?? found;
  const BIG = `(?:\\s?(${own.big})${SHUT})?`;
  const rules = [
    [`${OPEN}(${oneOf(own.short)})(?![\\p{L}\\p{N}])`, (text) => near(own.short)(text)],
    [`${OPEN}(${oneOf(own.counted)})(?=\\s?[\\dIVX])`, (text) => near(own.counted)(text)],
    [`([€$£])\\s?(${NUMBER})${BIG}`, (_, coin, text, big) => amount(text, coin, big)],
    [`${OPEN}(${NUMBER})${BIG}\\s?([€$£])`, (_, text, big, coin) => amount(text, coin, big)],
    [`${OPEN}([01]?\\d|2[0-3])[:uh]([0-5]\\d)(?:\\s?(?:uur|u|Uhr|h)${SHUT})?${SHUT}`, (text, h, m) => (/\d:\d/.test(text) || code !== 'en' ? own.hour(SMALL[code](Number(h)), Number(m) ? SMALL[code](Number(m)) : '', Number(m)) : text)],
    // 1.3.2 is a chapter, and so is 1.3 where the point isn't for decimals.
    [`${OPEN}(?!\\d{1,3}(?:\\.\\d{3})+${SHUT})\\d{1,3}(?:\\.\\d{1,3}){2,}${SHUT}|${OPEN}\\d{1,2}\\.\\d{1,2}(?![\\p{L}\\p{N}${escaped(own.comma)}])`, (text) => text.split('.').map((part) => (part.length > 1 && part.startsWith('0') ? digits(part, code) : whole(Number(part), code))).join(` ${own.dot} `)],
    [`(?<=^|[\\s(])-(?=\\d)`, () => own.minus],
    [`(?<=\\d\\s?)[-–](?=\\s?\\d)`, (_sign, at, text) => {
      const [before, after] = [/(\d+)\s?$/.exec(text.slice(0, at)), /^.\s?(\d+)/.exec(text.slice(at))];
      return Number(before?.[1]) < Number(after?.[1]) && !/[-–]\s?$/.test(text.slice(0, before.index)) ? own.to : ',';
    }],
    [`(?<=[\\d]\\s?)(${oneOf(own.units)})${SHUT}`, (text) => own.units[text] ?? null],
    [`(?<=[\\d\\s)])[+=×÷±≈≤≥<>−](?=[\\s\\d(])|[&§]`, (sign) => own.signs[sign] ?? sign],
  ];
  if (own.ordinal) rules.unshift([`${OPEN}${own.ordinal}${SHUT}`, (_, number) => own.ordered(Number(number))]);
  const [habits, math] = [habitsOf(code), mathOf(code, (n) => (n < 1e12 ? whole(n, code) : digits(String(n), code)))];
  rules.unshift(...habits.web, ...math.first, ...habits.first);
  rules.push(...math.last, ...habits.last, [NUMBER, (text) => plain(text)]);
  return rules.map(([pattern, how]) => [new RegExp(pattern, 'giu'), how]);
}
const RULES = new Map();

/**
 * The text as it has to be said, and `place`, which tells where a sign of it was in the text that came in.
 * `length` tells how much there became other words, or undefined where it stayed as it was.
 * A language that isn't here stays as it is.
 */
function plainWords(text, language) {
  if (!LANGUAGES[language]) return { text, place: (at) => at, length: () => undefined };
  if (!RULES.has(language)) RULES.set(language, rulesOf(language));
  const found = [];
  for (const [order, [pattern, how]] of RULES.get(language).entries()) {
    for (const match of text.matchAll(pattern)) found.push({ start: match.index, end: match.index + match[0].length, order, words: () => how(...match, match.index, text) });
  }
  // Of two that overlap, the earlier rule knows more about it.
  found.sort((a, b) => a.order - b.order || a.start - b.start);
  const taken = [];
  for (const one of found) {
    if (one.end === one.start || taken.some((other) => one.start < other.end && other.start < one.end)) continue;
    const words = one.words();
    if (words !== null) taken.push({ ...one, words });
  }
  taken.sort((a, b) => a.start - b.start);

  let said = '';
  const from = [];
  const add = (words, at, moves) => {
    for (let i = 0; i < words.length; i++) from.push(moves ? at + i : at);
    said += words;
  };
  let done = 0;
  for (const { start, end, words } of taken) {
    add(text.slice(done, start), done, true);
    let instead = words;
    if (/[\p{L}\p{N}]$/u.test(said)) instead = ` ${instead}`;
    if (/^[\p{L}\p{N}]/u.test(text.slice(end))) instead += ' ';
    // The point of an abbreviation at the end is that of the sentence as well.
    if (text[end - 1] === '.' && !text.slice(end).trim() && !instead.endsWith('.')) instead += '.';
    add(instead, start, false);
    done = end;
  }
  add(text.slice(done), done, true);
  const length = (at) => taken.find(({ start, end }) => start === at && end > at) ?? null;
  return { text: said, place: (at) => from[Math.min(at, from.length - 1)] ?? 0, length: (at) => (length(at) ? length(at).end - at : undefined) };
}

module.exports = { plainWords, whole, LANGUAGES: Object.keys(LANGUAGES) };
