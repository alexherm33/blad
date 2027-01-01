// Sound as it is, in a .wav file.

/** The first 44 bytes of a .wav file with one channel of 16 bits. */
export function waveHead(size, rate) {
  const head = new DataView(new ArrayBuffer(44));
  const letters = (at, word) => [...word].forEach((letter, index) => head.setUint8(at + index, letter.charCodeAt(0)));
  letters(0, 'RIFF');
  head.setUint32(4, 36 + size, true);
  letters(8, 'WAVEfmt ');
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 1, true);
  head.setUint32(24, rate, true);
  head.setUint32(28, rate * 2, true);
  head.setUint16(32, 2, true);
  head.setUint16(34, 16, true);
  letters(36, 'data');
  head.setUint32(40, size, true);
  return new Uint8Array(head.buffer);
}
