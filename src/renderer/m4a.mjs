// Puts compressed sound (AAC) into an .m4a file, which phones, computers and car radios play.

const MOVIE = 1000; // Parts of a second in which the file counts its whole length.

const bytes = (...parts) => {
  const size = parts.reduce((sum, { length }) => sum + length, 0);
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
};
const u8 = (...values) => Uint8Array.from(values);
const u16 = (value) => u8(value >> 8, value & 255);
const u32 = (...values) => {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  values.forEach((value, index) => view.setUint32(index * 4, value));
  return new Uint8Array(view.buffer);
};
const word = (text) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));
const atom = (name, ...parts) => {
  const body = bytes(...parts);
  return bytes(u32(body.length + 8), word(name), body);
};
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
/** A piece of the description of the sound: a kind, a length and what is in it. */
const piece = (kind, ...parts) => {
  const body = bytes(...parts);
  return bytes(u8(kind, 0x80, 0x80, 0x80, body.length), body);
};

/**
 * `frames` are the pieces of sound in order, each `perFrame` samples long, and `config` is what the encoder says
 * about them. Returns the parts of the file, to be put in a Blob.
 */
export function m4a(frames, { rate, config, bitrate, title = '', perFrame = 1024 }) {
  const length = frames.length * perFrame;
  const seconds = length / rate;
  const perChunk = Math.max(1, Math.round(rate / perFrame)); // About a second each.
  const chunks = Math.ceil(frames.length / perChunk);
  const last = frames.length - (chunks - 1) * perChunk;
  const size = frames.reduce((sum, { length: one }) => sum + one, 0);
  const most = frames.reduce((high, { length: one }) => Math.max(high, one), 0);

  const describe = atom(
    'esds',
    u32(0),
    piece(3, u16(1), u8(0), piece(4, u8(0x40, 0x15), u8(0, most >> 8, most & 255), u32(bitrate), u32(Math.round((size * 8) / seconds)), piece(5, config)), piece(6, u8(2))),
  );
  const entry = atom('mp4a', u32(0), u16(0), u16(1), u32(0, 0), u16(1), u16(16), u32(0), u16(rate), u16(0), describe);
  const stsc = last === perChunk || chunks === 1 ? [[1, last]] : [[1, perChunk], [chunks, last]];
  const table = (start) => {
    const places = [];
    let at = start;
    for (let first = 0; first < frames.length; first += perChunk) {
      places.push(at);
      for (let i = first; i < Math.min(frames.length, first + perChunk); i++) at += frames[i].length;
    }
    return atom(
      'stbl',
      atom('stsd', u32(0, 1), entry),
      atom('stts', u32(0, 1, frames.length, perFrame)),
      atom('stsc', u32(0, stsc.length, ...stsc.flatMap(([first, count]) => [first, count, 1]))),
      atom('stsz', u32(0, 0, frames.length), u32List(frames.map(({ length: one }) => one))),
      atom('stco', u32(0, places.length), u32List(places)),
    );
  };
  const whole = Math.round(seconds * MOVIE);
  const name = new TextEncoder().encode(title);
  const named = title
    ? [atom('udta', atom('meta', u32(0), atom('hdlr', u32(0, 0), word('mdirappl'), u32(0, 0), u8(0)), atom('ilst', atom('\xa9nam', atom('data', u32(1, 0), name)))))]
    : [];
  const moov = (start) =>
    atom(
      'moov',
      atom('mvhd', u32(0, 0, 0, MOVIE, whole, 0x10000), u16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(2)),
      atom(
        'trak',
        atom('tkhd', u32(7, 0, 0, 1, 0, whole, 0, 0), u16(0), u16(0), u16(0x100), u16(0), MATRIX, u32(0, 0)),
        atom(
          'mdia',
          atom('mdhd', u32(0, 0, 0, rate, length), u16(0x55c4), u16(0)),
          atom('hdlr', u32(0, 0), word('soun'), u32(0, 0, 0), word('Sound\0')),
          atom('minf', atom('smhd', u32(0, 0)), atom('dinf', atom('dref', u32(0, 1), atom('url ', u32(1)))), table(start)),
        ),
      ),
      ...named,
    );
  const type = atom('ftyp', word('M4A '), u32(0), word('M4A mp42isom'));
  // Where the sound begins depends on the length of what comes before it, which is always the same.
  const start = type.length + moov(0).length + 8;
  return [type, moov(start), u32(size + 8), word('mdat'), ...frames];
}

/** Hours of sound have more pieces than a call can have arguments. */
function u32List(values) {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  for (let i = 0; i < values.length; i++) view.setUint32(i * 4, values[i]);
  return new Uint8Array(view.buffer);
}
