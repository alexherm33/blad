// The natural voices without the voices: numbers to words, the download, and the process that is started and ended.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import speakerModule from '../src/main/speaker.js';
import engineModule from '../src/main/voice-engine.js';
import filesModule from '../src/main/voice-files.js';
import textModule from '../src/main/voice-text.js';
import list from '../src/main/voices.json' with { type: 'json' };

const { plainWords } = textModule;
const says = (language, pairs) => {
  for (const [text, wanted] of pairs) assert.equal(plainWords(text, language).text, wanted, text);
};

test('Dutch numbers, amounts and abbreviations become words', () => {
  says('nl', [
    ['In 1995 kostte het € 1.250,50, dus 25% meer.', 'In negentienhonderd vijfennegentig kostte het twaalfhonderd vijftig euro vijftig, dus vijfentwintig procent meer.'],
    ['Zie hfst. 3, blz. 45 t/m 47.', 'Zie hoofdstuk drie, bladzijde vijfenveertig tot en met zevenenveertig.'],
    ['Het was -5 °C, bijv. op 14 maart 2019.', 'Het was min vijf graden Celsius, bijvoorbeeld op veertien maart tweeduizend negentien.'],
    ['Het 3e, 21ste en 100e deel van 1.3.', 'Het derde, eenentwintigste en honderdste deel van één punt drie.'],
    ['1.000.000 mensen, 0,05 g en 22 km/u.', 'één miljoen mensen, nul komma nul vijf gram en tweeëntwintig kilometer per uur.'],
    ['€ 0,99 om 9:05, enz.', 'negenennegentig cent om negen uur vijf, enzovoort.'],
    ['Bel 0475 12.', 'Bel nul vier zeven vijf twaalf.'],
    ['Er staat niets bijzonders in.', 'Er staat niets bijzonders in.'],
  ]);
});

test('and English ones, and those of the other languages', () => {
  says('en', [
    ['In 1905 it cost $1,250.50.', 'In nineteen oh five it cost one thousand two hundred and fifty dollars fifty.'],
    ['See pp. 45-47, i.e. the 3rd part.', 'See pages forty-five to forty-seven, that is the third part.'],
    ['Dr. Smith is no. 7; no. 12 & 13 ms.', 'Doctor Smith is number seven; number twelve and thirteen ms.'],
    ['It rose by 3.5% at 6:30 pm.', 'It rose by three point five percent at six thirty pm.'],
    ['£1 or 5 m²', 'one pound or five square metres'],
  ]);
  says('de', [['Das sind 21 %, z.B. auf S. 7.', 'Das sind einundzwanzig Prozent, zum Beispiel auf Seite sieben.']]);
  says('fr', [['En 1995, 81 % à la p. 71.', 'En mille neuf cent quatre-vingt-quinze, quatre-vingt-un pour cent à la page soixante et onze.']]);
  says('sv', [['Det är 25 %.', 'Det är 25 %.']]);
});

test('dates, fractions, kings, formulas and addresses are said the way people say them', () => {
  says('nl', [
    ['Op 12/05/2024, 31-12-2026 en 2026-01-02.', 'Op twaalf mei tweeduizend vierentwintig, eenendertig december tweeduizend zesentwintig en twee januari tweeduizend zesentwintig.'],
    ['3/4 van de klas, 1/3 van 5/8, en een 7/10.', 'drie kwart van de klas, een derde van vijf achtste, en een zeven op tien.'],
    ['Koning Willem II, Karel V en WO II.', 'Koning Willem de Tweede, Karel de Vijfde en wereldoorlog twee.'],
    ['Hoofdstuk IV, type I en de XIXe eeuw.', 'Hoofdstuk vier, type één en de negentiende eeuw.'],
    ['x² + 3x = 10 en E = mc²', 'x kwadraat plus drie x is gelijk aan tien en E is gelijk aan m c kwadraat'],
    ['a ≠ b, 10⁶ en 10⁻³, p<0,05', 'a is niet gelijk aan b, tien tot de zesde en tien tot de min derde, p is kleiner dan nul komma nul vijf'],
    ['DNA → RNA, α en Δ', 'DNA naar RNA, alfa en delta'],
    ['Mail info@school.nl of zie https://www.example.com/a/b?c=1.', 'Mail info apenstaartje school punt N L of zie example punt com.'],
    ['Verhouding 1:10, om 1:10, en 3:1.', 'Verhouding één op tien, om één uur tien, en drie op één.'],
    ['p. 12 e.v., hij/zij, 5x per week, € 5/maand', 'pagina twaalf en volgende, hij of zij, vijf keer per week, vijf euro per maand'],
    ['3 x 4 = 12 en 10-3 = 7', 'drie maal vier is gelijk aan twaalf en tien min drie is gelijk aan zeven'],
    // What only looks like it stays as it was.
    ['In de VS. bij ING. en NL.', 'In de VS. bij ING. en NL.'],
    ['Een CV, een IV-infuus, XX en XY, C++ en Mix.', 'Een CV, een IV-infuus, XX en XY, C++ en Mix.'],
    ['Het is klaar.De auto rijdt met node.js.', 'Het is klaar.De auto rijdt met node.js.'],
  ]);
  says('en', [
    ['On 12/25/2024 and 05/12/2024.', 'On December twenty-fifth, twenty twenty-four and five twelve twenty twenty-four.'],
    ['Henry VIII, World War II and Part I, but I think.', 'Henry the Eighth, World War two and Part one, but I think.'],
    ['The 1990s, the 90s and the 1800s.', 'The nineteen nineties, the nineties and the eighteen hundreds.'],
    ['2/3 and 9/10 of v², a 3:1 ratio, he/she', 'two thirds and nine out of ten of v squared, a three to one ratio, he or she'],
  ]);
});

test('formulas are said the way a teacher says them, and ordinary brackets stay as they are', () => {
  says('nl', [
    ['x = (−b ± √(b² − 4ac)) ÷ 2a', 'x is gelijk aan haakje open min b plus of min de wortel van haakje open b kwadraat min vier a c haakje sluiten haakje sluiten gedeeld door twee a'],
    ['2(x + 3) = 10', 'twee maal haakje open x plus drie haakje sluiten is gelijk aan tien'],
    ['12/4 = 3 en 6 : 2 = 3', 'twaalf gedeeld door vier is gelijk aan drie en zes gedeeld door twee is gelijk aan drie'],
    ['v = s/t en y = ax + b', 'v is gelijk aan s gedeeld door t en y is gelijk aan a x plus b'],
    ['log₂ 8 = 3, x₁ + x₂ en n! = 6', 'log met grondtal twee van acht is gelijk aan drie, x één plus x twee en n faculteit is gelijk aan zes'],
    ['y = x^n + 2^(n+1)', 'y is gelijk aan x tot de macht n plus twee tot de macht haakje open n plus één haakje sluiten'],
    ['x ∈ ℝ, a = 5 m/s² en H₂O', 'x is een element van de reële getallen, a is gelijk aan vijf meter per seconde kwadraat en H twee O'],
    // Not sums, or only an aside in one.
    ['Hij (Jan) kwam (te laat), en/of m/v, 3 n', 'Hij (Jan) kwam (te laat), en/of m/v, drie n'],
    ['Dag 1 (maandag): 3 + 4, klas 3! Kom.', 'Dag één (maandag): drie plus vier, klas drie! Kom.'],
    ['Log in op je account, de x-as en Tan', 'Log in op je account, de x-as en Tan'],
  ]);
  says('en', [
    ['(a + b)² = 2ab, x - 1 = 4', 'open bracket a plus b close bracket squared equals two a b, x minus one equals four'],
    ['lim x → 0 and 6 ÷ 2 = 3', 'the limit as x approaches zero and six divided by two equals three'],
    ['It cost tangible amounts, a cosy = nice place.', 'It cost tangible amounts, a cosy equals nice place.'],
  ]);
  for (const [text, said] of [['f(x) = 3x', 'f van x is gelijk aan drie x'], ['|x| < 3', 'de absolute waarde van x is kleiner dan drie'], ['sin(x) = 1', 'sinus van x is gelijk aan één']]) assert.equal(plainWords(text, 'nl').text.replace(/\s+/g, ' '), said);
});

test('every word still knows where it was on the page', () => {
  const text = 'Het kost € 1.250,50 bij Jan.';
  const { text: said, place, length } = plainWords(text, 'nl');
  assert.equal(place(said.indexOf('kost')), 4);
  for (const word of ['twaalfhonderd', 'vijftig', 'euro']) assert.equal(place(said.indexOf(word)), 9, word);
  assert.equal(length(9), 10);
  assert.equal(length(4), undefined);
  assert.equal(text.slice(place(said.indexOf('Jan'))), 'Jan.');
  // Whatever comes in, it doesn't fall over and doesn't hang.
  for (const odd of ['', '€', '1.2.3.4.5', '99999999999999999999', '1-', '-', '%%', '0,', '12:99', '( 5', '1 000 000 000 000 000', '1'.repeat(5000)]) for (const language of ['nl', 'en', 'de', 'fr']) assert.equal(typeof plainWords(odd, language).text, 'string');
});

test('a long text goes in parts, at the end of a sentence where that can be', () => {
  const { parts } = engineModule;
  const text = `${'Een zin met een paar woorden erin. '.repeat(20)}${'Een lange zin, met veel komma’s, '.repeat(5)}${'woord '.repeat(100)}`;
  const count = (piece) => piece.trim().split(/\s+/).length;
  const all = parts(text, count, 30);
  assert.ok(all.every(([, piece]) => count(piece) <= 30));
  assert.equal(all.map(([, piece]) => piece).join(''), text);
  assert.ok(all.every(([start, piece]) => text.startsWith(piece, start)));
  assert.match(all[0][1], /erin\. $/);
  assert.equal(count(all[0][1]), 28, 'as many sentences as fit');
  assert.deepEqual(parts('… – !', count, 30), [], 'nothing to say');
  const huge = 'x'.repeat(700);
  assert.deepEqual(parts(huge, (piece) => piece.length, 30), [[0, huge]], 'one word is never cut');
});

test('the voices get plain signs, and every sign knows where it was', () => {
  const { readable } = engineModule;
  const same = (text, wanted) => {
    const { signs, from } = readable(text);
    assert.equal(signs, wanted);
    assert.equal(from.length, signs.length);
    for (const [index, sign] of [...signs].entries()) if (/[a-z]/.test(sign)) assert.equal(text[from[index]], sign, text);
  };
  same('«Één» – 🙂 naïef', 'Één, naïef');
  same('Hij zei: “ja”, en (later) ‘nee’.', "Hij zei: ja, en later 'nee'.");
  same('  dubbel \n spatie –', 'dubbel spatie');
  same('Wat?, zei hij', 'Wat? zei hij');
  same('🙂 –', '');
});

test('a text is cut into the pieces of words that a voice knows', () => {
  const vocab = [['<unk>', 0], ...Array.from({ length: 256 }, (_, byte) => [`<0x${byte.toString(16).toUpperCase().padStart(2, '0')}>`, 0]), ['▁', -3], ['▁de', -1], ['▁d', -2], ['e', -2], ['n', -2], ['en', -2.5]];
  const pieces = new engineModule.Pieces({ model: { unk_id: 0, vocab } });
  const id = (piece) => vocab.findIndex(([one]) => one === piece);
  assert.deepEqual(pieces.ids('den de'), [id('▁de'), id('n'), id('▁de')]);
  assert.deepEqual(pieces.ids('de'), [id('▁de')]);
  assert.deepEqual(pieces.ids('den'), [id('▁de'), id('n')]);
  assert.deepEqual(pieces.ids('é'), [id('▁'), id('<0xC3>'), id('<0xA9>')]);
});

test('where the words are: spread by length, and set right by a silence at a comma', () => {
  const rate = 24_000;
  // A faint click, silence, 1 s of sound, 0.4 s of silence, 2 s of sound, silence.
  const samples = new Float32Array(4.2 * rate);
  const sound = (from, to, loud) => {
    for (let i = from * rate; i < to * rate; i++) samples[i] = loud * Math.sin(i / 10);
  };
  sound(0.05, 0.08, 0.04);
  sound(0.3, 1.3, 0.3);
  sound(1.7, 3.7, 0.3);
  const { begins, end } = engineModule.timing(['Een', 'huis,', 'en', 'daarna', 'nog', 'iets', 'langers.'], samples);
  const seconds = begins.map((one) => one / rate);
  assert.ok(Math.abs(seconds[0] - 0.3) < 0.02, `the click is no word: ${seconds}`);
  assert.ok(Math.abs(seconds[2] - 1.7) < 0.02, `after the comma: ${seconds}`);
  assert.ok(seconds.every((one, index) => !index || one > seconds[index - 1]), 'one after the other');
  assert.ok(Math.abs(end / rate - 3.7) < 0.02);
});

/* ---------- the download ---------- */

async function shop(changes = {}) {
  const folder = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'blad-voices-')), 'voices');
  const bytes = { 'a.json': randomBytes(1000), 'b.onnx': randomBytes(300_000) };
  const files = Object.entries(bytes).map(([name, data]) => ({ name, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }));
  const asked = [];
  const seen = [];
  const fetch = async (url, { headers, signal }) => {
    const name = url.split('/').at(-1);
    asked.push(`${name} ${headers.range ?? ''}`.trim());
    const from = Number(/\d+/.exec(headers.range ?? '')?.[0] ?? 0);
    const data = (changes.serve?.(name, asked.length) ?? bytes[name]).subarray(from);
    const cut = changes.cut?.(name, asked.length);
    let at = 0;
    const body = new ReadableStream({
      async pull(stream) {
        if (cut && at >= cut) return changes.hang ? new Promise((resolve) => signal.addEventListener('abort', resolve)) : stream.close();
        if (at >= data.length) return stream.close();
        stream.enqueue(new Uint8Array(data.subarray(at, (at += 50_000))));
      },
    });
    return { ok: true, status: headers.range ? 206 : 200, body };
  };
  const make = () => new filesModule.VoiceFiles({ folder, list: { release: 'voices-1', files }, fetch, onChange: ({ status }) => seen.at(-1) !== status && seen.push(status), silence: 300 });
  return { folder, bytes, asked, seen, make, there: () => fs.readdir(folder).catch(() => []), end: () => fs.rm(path.dirname(folder), { recursive: true, force: true }) };
}

test('the voices come in, are checked, and are there the next time', async () => {
  const s = await shop();
  const voices = s.make();
  assert.equal(await voices.look(), false);
  assert.equal((await voices.download()).status, 'ready');
  assert.deepEqual(s.seen, ['loading', 'ready']);
  assert.deepEqual(await fs.readFile(path.join(s.folder, 'b.onnx')), s.bytes['b.onnx']);
  const later = s.make();
  await later.look();
  assert.equal(later.state.status, 'ready');
  await later.download();
  assert.equal(s.asked.length, 2, 'nothing twice');
  await fs.writeFile(path.join(s.folder, 'mine.txt'), 'x');
  await later.remove();
  assert.deepEqual(await s.there(), ['mine.txt'], 'only its own files');
  assert.equal(later.state.status, 'none');
  await s.end();
});

test('a download that was cut off goes on where it stopped', async () => {
  const s = await shop({ cut: (name, count) => count === 2 && 100_000 });
  const voices = s.make();
  const { status, message } = await voices.download();
  assert.equal(status, 'failed');
  assert.match(message, /internet connection/);
  const again = s.make();
  assert.equal(await again.look(), true, 'someone wanted these');
  assert.equal((await again.download()).status, 'ready');
  assert.deepEqual(s.asked, ['a.json', 'b.onnx', 'b.onnx bytes=100000-']);
  assert.deepEqual(await fs.readFile(path.join(s.folder, 'b.onnx')), s.bytes['b.onnx']);
  await s.end();
});

test('something else than was expected is thrown away', async () => {
  const s = await shop({ serve: (name, count) => (count === 2 ? Buffer.alloc(300_000) : null) });
  const voices = s.make();
  assert.match((await voices.download()).message, /damaged/);
  assert.deepEqual(await s.there(), ['a.json']);
  assert.equal((await voices.download()).status, 'ready');
  await s.end();
});

test('stopping leaves nothing behind, and a connection that says nothing is given up', async () => {
  const s = await shop({ cut: (name) => name === 'b.onnx' && 100_000, hang: true });
  const voices = s.make();
  const running = voices.download();
  while (s.asked.length < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  await voices.stop();
  assert.equal((await running).status, 'none');
  assert.deepEqual(await s.there(), []);
  assert.equal((await voices.download()).status, 'failed');
  await s.end();
});

test('the list only has plain names, and all that the engine needs', () => {
  const names = list.files.map(({ name }) => name);
  assert.ok(names.every((name) => /^[\w-]+\.(json|onnx|safetensors|txt)$/.test(name)));
  assert.ok(list.files.every(({ size, sha256 }) => size > 0 && /^[0-9a-f]{64}$/.test(sha256)));
  for (const language of Object.keys(engineModule.SPEAKERS)) for (const name of ['tokenizer.json', 'voice.safetensors', 'talk.onnx', 'sound.onnx']) assert.ok(names.includes(`${language}-${name}`), `${language}-${name}`);
  assert.ok(names.includes('voices-license.txt'));
});

/* ---------- the process ---------- */

test('the voice process starts when it is needed, ends when it isn’t, and may fall over', async () => {
  const made = [];
  const start = () => {
    const child = Object.assign(new EventEmitter(), { got: [], postMessage: (message) => child.got.push(message), kill: () => setImmediate(() => child.emit('exit')) });
    made.push(child);
    return child;
  };
  const speaker = new speakerModule.Speaker({ start, idle: 40 });
  const text = { text: 'Hallo', language: 'nl' };
  for (const wrong of [{}, { ...text, language: '../nl' }, { ...text, language: 'x' }, { ...text, text: '' }, { ...text, text: 'x'.repeat(20_001) }]) await assert.rejects(speaker.say(wrong));
  assert.equal(made.length, 0);
  const first = speaker.say(text);
  speaker.hush();
  assert.deepEqual(made[0].got, [{ id: 1, text }, { hush: true, id: 1 }]);
  made[0].emit('message', { id: 1, sound: null });
  assert.equal(await first, null);
  const second = speaker.say(text);
  made[0].emit('exit');
  await assert.rejects(second, /stopped/);
  const third = speaker.say(text);
  assert.equal(made.length, 2);
  made[1].emit('message', { id: 3, sound: 'sound' });
  assert.equal(await third, 'sound');
  await new Promise((resolve) => setTimeout(resolve, 80));
  const fourth = speaker.say(text);
  assert.equal(made.length, 3, 'a new one after a rest');
  await speaker.end();
  assert.equal(await fourth, null);
});
