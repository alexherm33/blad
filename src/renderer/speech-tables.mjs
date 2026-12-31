// Where the tables on a page are, so that they are read row by row and every cell as a whole.
// A PDF can say so itself. Otherwise the lines around the cells tell it, and without lines the white between them.
// A table is a list of rows, a row a list of cells from left to right, and a cell the pieces of text in it.

const median = (values) => (values.length ? [...values].sort((a, b) => a - b)[values.length >> 1] : 0);
const boxOf = (some) => ({
  left: Math.min(...some.map((one) => one.left)),
  right: Math.max(...some.map((one) => one.right)),
  top: Math.min(...some.map((one) => one.top)),
  bottom: Math.max(...some.map((one) => one.bottom)),
});

/** Is there anything on this page that could be a table: a few lines with white in them? */
export function besideEachOther(pieces) {
  const sorted = [...pieces].sort((p, q) => p.base - q.base || p.left - q.left);
  let lines = 0;
  let last = -Infinity;
  for (const [at, piece] of sorted.entries()) {
    if (piece.base - last < piece.size * 0.5) continue;
    for (let next = at + 1; next < sorted.length && sorted[next].base - piece.base < piece.size; next++) {
      const other = sorted[next];
      if (other.left - piece.right < piece.size * 0.5 && piece.left - other.right < piece.size * 0.5) continue;
      lines++;
      last = piece.base;
      break;
    }
    if (lines > 1) return true;
  }
  return false;
}

/* ---------- what the PDF says ---------- */

/** The tables in the structure of a page, as PDF.js gives it. `pieces` know the mark they stand in. */
export function tablesByTags(tree, pieces) {
  const marked = new Map();
  for (const piece of pieces) if (piece.mark) marked.set(piece.mark, [...(marked.get(piece.mark) ?? []), piece]);
  if (!tree || !marked.size) return [];
  const inside = (node) => (node.type === 'content' ? (marked.get(node.id) ?? []) : (node.children ?? []).flatMap(inside));
  const rowsIn = (node) => (node.children ?? []).flatMap((child) => (child.role === 'TR' ? [child] : /^T(Head|Body|Foot)$/.test(child.role) ? rowsIn(child) : []));
  const tables = [];
  const look = (node) => {
    if (node.role !== 'Table') return (node.children ?? []).forEach(look);
    const rows = rowsIn(node).map((row) => row.children.filter(({ role }) => role === 'TD' || role === 'TH').map(inside).filter((cell) => cell.length)).filter((row) => row.length);
    if (sound(rows)) tables.push(rows);
  };
  look(tree);
  return tables;
}

/** Do these rows really lie under each other? Not every program that makes PDFs gets this right. */
function sound(rows) {
  if (rows.length < 2 || !rows.some((row) => row.length > 1)) return false;
  const middles = rows.map((row) => Math.min(...row.map((cell) => Math.min(...cell.map(({ base }) => base)))));
  return middles.every((middle, at) => !at || middle >= middles[at - 1] - rows[at][0][0].size * 0.5);
}

/* ---------- the lines around the cells ---------- */

const MOST_LINES = 6000;
const NEAR = 2.5;

/** The straight lines on a page, and the edges of its boxes, turned like the pieces: { across: [{ at, from, to }], down: [...] }. */
export function linesOf({ fnArray, argsArray }, OPS, angle = 0) {
  const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const across = [];
  const down = [];
  const kept = [];
  const times = ([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
  let now = [1, 0, 0, 1, 0, 0];
  const place = (x, y) => {
    const [px, py] = [now[0] * x + now[2] * y + now[4], now[1] * x + now[3] * y + now[5]];
    return [px * cos + py * sin, px * sin - py * cos];
  };
  const add = ([x1, y1], [x2, y2]) => {
    if (Math.abs(y1 - y2) < 0.7 && Math.abs(x1 - x2) > 3) across.push({ at: (y1 + y2) / 2, from: Math.min(x1, x2), to: Math.max(x1, x2) });
    else if (Math.abs(x1 - x2) < 0.7 && Math.abs(y1 - y2) > 4) down.push({ at: (x1 + x2) / 2, from: Math.min(y1, y2), to: Math.max(y1, y2) });
  };
  const drawn = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (const [index, name] of fnArray.entries()) {
    const args = argsArray[index];
    if (name === OPS.save) kept.push(now);
    else if (name === OPS.restore) now = kept.pop() ?? now;
    else if (name === OPS.transform) now = times(now, args);
    else if (name === OPS.paintFormXObjectBegin) {
      kept.push(now);
      if (args?.[0]) now = times(now, args[0]);
    } else if (name === OPS.paintFormXObjectEnd) now = kept.pop() ?? now;
    else if (name === OPS.constructPath && drawn.has(args[0])) {
      const path = args[1]?.[0];
      if (!path || typeof path !== 'object') continue;
      const size = path.length ?? Object.keys(path).length;
      let start = null;
      let last = null;
      for (let i = 0; i < size; ) {
        const step = path[i++];
        if (step === 4) {
          if (last && start) add(last, start);
          last = start;
          continue;
        }
        // Of a curve only the end counts.
        i += step === 2 ? 4 : step === 3 ? 2 : 0;
        const point = place(path[i], path[i + 1]);
        i += 2;
        if (step === 0) start = point;
        else if (step === 1 && last) add(last, point);
        last = point;
      }
      if (across.length + down.length > MOST_LINES) return { across: [], down: [], bars: [] };
    }
  }
  // The line over a root lies right under that of the fraction it is in.
  return { across: joined(across), down: joined(down), bars: joined(across, 0.6, 0.5) };
}

/** Borders are often drawn cell by cell. Put what lies in one line together. */
function joined(lines, height = 1.2, gap = NEAR) {
  const done = [];
  for (const line of lines.sort((p, q) => p.at - q.at || p.from - q.from)) {
    const other = done.findLast((one, back) => line.at - one.at < height && line.from <= one.to + gap && line.to >= one.from - gap && back >= 0);
    if (other) Object.assign(other, { from: Math.min(other.from, line.from), to: Math.max(other.to, line.to) });
    else done.push({ ...line });
  }
  return done;
}

/** Lines that touch each other belong to one table. */
function framesOf({ across, down }) {
  const all = [...across.map((line) => ({ ...line, flat: true })), ...down.map((line) => ({ ...line, flat: false }))];
  const group = all.map((_, index) => index);
  const root = (index) => {
    while (group[index] !== index) index = group[index] = group[group[index]];
    return index;
  };
  for (let i = 0; i < across.length; i++) {
    for (let j = across.length; j < all.length; j++) {
      const [flat, tall] = [all[i], all[j]];
      if (tall.at > flat.from - NEAR && tall.at < flat.to + NEAR && flat.at > tall.from - NEAR && flat.at < tall.to + NEAR) group[root(i)] = root(j);
    }
  }
  const frames = new Map();
  for (const [index, line] of all.entries()) frames.set(root(index), [...(frames.get(root(index)) ?? []), line]);
  return [...frames.values()].filter((lines) => lines.length > 3).map((lines) => {
    const [flat, tall] = [lines.filter((line) => line.flat), lines.filter((line) => !line.flat)];
    const reach = (one, other) => [Math.min(...one.map(({ from }) => from), ...other.map(({ at }) => at)), Math.max(...one.map(({ to }) => to), ...other.map(({ at }) => at))];
    const [[left, right], [top, bottom]] = [reach(flat, tall), reach(tall, flat)];
    return { flat, tall, left, right, top, bottom };
  });
}

/** The lines of text in a cell. */
function linesIn(pieces) {
  const lines = [];
  for (const piece of [...pieces].sort((p, q) => p.base - q.base || p.left - q.left)) {
    const line = lines.at(-1);
    if (line && piece.base - line.base < Math.min(piece.size, line.size) * 0.45) {
      line.pieces.push(piece);
      if (piece.size > line.size) Object.assign(line, { size: piece.size, base: piece.base });
    } else lines.push({ base: piece.base, size: piece.size, pieces: [piece] });
  }
  return lines.map((line) => {
    line.pieces.sort((p, q) => p.left - q.left);
    return { ...line, ...boxOf(line.pieces), text: line.pieces.map(({ str }) => str).join(' ').trim() };
  });
}

/**
 * Many tables have a line under every few rows only. What stands between two lines is then several rows, when the lines
 * of text in the cells stand next to each other and don't run on.
 */
function apart(cells, bullet) {
  const whole = [cells.map((cell) => cell.pieces)];
  const columns = cells.map((cell) => ({ ...cell, lines: linesIn(cell.pieces) }));
  if (columns.filter(({ lines }) => lines.length > 1).length < 2 || columns.filter(({ lines }) => lines.length > 1 && bullet.test(lines[0].text)).length > 1) return whole;
  const cuts = [];
  for (const { base, size } of columns.reduce((most, one) => (one.lines.length > most.lines.length ? one : most)).lines.slice(1)) {
    let [here, fresh, on] = [0, 0, 0];
    for (const { lines, left, right } of columns) {
      const at = lines.findIndex((line) => Math.abs(line.base - base) < size * 0.3);
      if (at < 0) continue;
      here++;
      const [line, before] = [lines[at], lines[at - 1]];
      const room = right - left - 2 * Math.min(...lines.map((one) => one.left - left));
      const word = (line.right - line.left) * ((/^\S+/.exec(line.text)?.[0].length ?? 0) / Math.max(1, line.text.length));
      const fits = !before || room - (before.right - before.left) > word + line.size * 0.4;
      const small = /^\p{Ll}/u.test(line.text);
      // A small letter under a capital goes on with the same cell, however short the line above is.
      if (line.text === before?.text || !/\p{L}{2}/u.test(line.text) || (fits && !(small && before && !/^\p{Ll}/u.test(lines[0].text)))) fresh++;
      else if (small && !fits) on++;
    }
    if (here > 1 && here >= columns.length / 2 && !on && fresh >= here / 2) cuts.push(base - size * 0.6);
  }
  if (!cuts.length) return whole;
  const rows = [-Infinity, ...cuts].map((from, at) => columns.map(({ lines }) => lines.filter((line) => line.base > from && !(line.base > (cuts[at] ?? Infinity))).flatMap((line) => line.pieces)).filter((cell) => cell.length));
  return rows.filter((row) => row.length);
}

export function tablesByLines(lines, pieces, bullet) {
  const tables = [];
  const taken = new Set();
  const frames = framesOf(lines).sort((p, q) => (p.right - p.left) * (p.bottom - p.top) - (q.right - q.left) * (q.bottom - q.top));
  for (const { flat, tall, left, right, top, bottom } of frames) {
    const cells = new Map();
    for (const piece of pieces) {
      const y = piece.base - piece.size * 0.3;
      const x = Math.min(piece.left + piece.size * 0.5, (piece.left + piece.right) / 2);
      if (taken.has(piece) || x < left || x > right || y < top || y > bottom) continue;
      const near = (some, at, across, edge, side) => some.reduce((best, line) => (line.from - NEAR < across && line.to + NEAR > across && (side < 0 ? line.at <= at && line.at > best : line.at > at && line.at < best) ? line.at : best), edge);
      const cell = { top: near(flat, y, x, top, -1), bottom: near(flat, y, x, bottom, 1), left: near(tall, x, y, left, -1), right: near(tall, x, y, right, 1) };
      const key = [cell.top, cell.left].map((at) => Math.round(at / 2)).join();
      if (!cells.has(key)) cells.set(key, { ...cell, pieces: [] });
      cells.get(key).pieces.push(piece);
    }
    // Cells that start at the same height are a row. One that goes on beside the next rows belongs to the first of them.
    const rows = [];
    for (const cell of [...cells.values()].sort((p, q) => p.top - q.top || p.left - q.left)) {
      if (rows.length && cell.top - rows.at(-1)[0].top < 3) rows.at(-1).push(cell);
      else rows.push([cell]);
    }
    if (rows.length < 2 || rows.filter((row) => row.length > 1).length < 2) continue;
    // Boxes around the words of a sentence stand as close together as the words.
    const gaps = rows.flatMap((row) => row.slice(1).map((cell, at) => (boxOf(cell.pieces).left - boxOf(row[at].pieces).right) / cell.pieces[0].size));
    if (median(gaps) < 0.4) continue;
    // In a table the cells share their sides. Boxes with room between them are a drawing.
    const pairs = rows.flatMap((row) => row.slice(1).map((cell, at) => Math.abs(cell.left - row[at].right) < 3));
    if (pairs.filter(Boolean).length < pairs.length * 0.8) continue;
    for (const cell of cells.values()) for (const piece of cell.pieces) taken.add(piece);
    tables.push(rows.flatMap((row) => apart(row.sort((p, q) => p.left - q.left), bullet)));
  }
  return tables;
}

/* ---------- the white between the cells ---------- */

/** The lines of one column, put together where the text runs on: a word that would have fitted on the line above starts something new. */
function blocksOf(lines, usual, ruled) {
  const widest = Math.max(...lines.map((line) => line.right - line.left));
  const blocks = [];
  let before = null;
  for (const line of lines) {
    const word = (line.right - line.left) * ((/^\s*\S+/.exec(line.text)?.[0].length ?? 0) / Math.max(1, line.text.length));
    const runsOn = before && !ruled(before, line) && line.base - before.base < usual * 1.3 && widest - (before.right - before.left) < word + line.size * 0.4;
    if (runsOn) blocks.at(-1).push(line);
    else blocks.push([line]);
    before = line;
  }
  return blocks;
}

/** A line that may start something new does so when the line next to it surely does, or when all lines at that height may. */
function together(columns, size) {
  const small = (line) => /^\s*\p{Ll}/u.test(line.text);
  const beside = (line, column) => columns.flatMap((blocks, other) => (other === column ? [] : blocks.flatMap((lines, at) => lines.flatMap((one, index) => (Math.abs(one.base - line.base) < size * 0.25 ? [{ small: small(one), sure: at > 0 && index === 0 }] : [])))));
  return columns.map((blocks, column) =>
    blocks.flatMap((lines) => {
      const parts = [[lines[0]]];
      for (const line of lines.slice(1)) {
        const others = small(line) ? [] : beside(line, column);
        if (others.some(({ sure }) => sure) || (others.length && !others.some((one) => one.small))) parts.push([line]);
        else parts.at(-1).push(line);
      }
      return parts.map((some) => ({ lines: some, ...boxOf(some) }));
    }),
  );
}

/** Blocks next to each other are a row. */
function rowsFrom(blocks, size) {
  const rows = [];
  for (const block of blocks.flatMap((some, column) => some.map((one) => ({ ...one, column }))).sort((p, q) => p.top - q.top)) {
    const row = rows.at(-1);
    if (row && block.top < row.bottom - size * 0.3) {
      row.blocks.push(block);
      row.bottom = Math.max(row.bottom, block.bottom);
    } else rows.push({ blocks: [block], bottom: block.bottom });
  }
  return rows;
}

/**
 * The rows of a table in lines of text with the same white between them, or null when these are columns of text.
 * `lines` are those of every column: [[{ left, right, top, bottom, base, size, text, pieces }]].
 * In a table the cells next to each other start together, and wait for each other. `rules` are the lines drawn across the page.
 */
export function rowsByWhite(columns, bullet, rules = []) {
  const ruled = (above, below) => rules.some(({ at, from, to }) => at > above.base - above.size * 0.2 && at < below.base - below.size * 0.5 && from < above.left + above.size && to > above.left + above.size);
  const all = columns.flat();
  const size = median(all.map((line) => line.size));
  const steps = columns.flatMap((lines) => lines.slice(1).map((line, at) => line.base - lines[at].base)).sort((a, b) => a - b);
  const usual = Math.min(steps[Math.floor(steps.length / 5)] ?? Infinity, size * 1.5);
  const sure = columns.map((lines) => blocksOf(lines, usual, ruled));
  const blocks = sure.map((some) => some.map((lines) => ({ lines, ...boxOf(lines) })));
  // Two lists next to each other, such as what is for and what is against.
  if (blocks.filter((some) => some.filter(({ lines }) => bullet.test(lines[0].text)).length >= some.length / 2).length > 1) return null;
  const rows = rowsFrom(blocks, size);
  const filled = (row) => new Set(row.blocks.map(({ column }) => column)).size;
  let [from, to] = [0, rows.length];
  while (from < to && filled(rows[from]) < 2) from++;
  while (to > from && filled(rows[to - 1]) < 2) to--;
  const some = rows.slice(from, to);
  // In columns of text most lines are full and run on. In a table the shorter cells leave their part of the row empty.
  const flowing = sure.filter((parts) => parts.flat().length - parts.length > parts.flat().length * 0.6).length;
  if (flowing > 1 && some.length < columns.flat().length / 6) return null;
  if (some.length < 3 || some.filter((row) => filled(row) > 1).length < some.length * 0.7) return null;
  const inner = blocks.flat().flatMap(({ lines }) => lines.slice(1).map((line, at) => line.base - lines[at].base));
  const step = inner.length ? median(inner) : size * 1.2;
  // White that goes on in all columns, or in the one that was done first.
  const clear = some.slice(1).filter((row, at) => {
    const gaps = columns.map((_, column) => {
      const above = some[at].blocks.filter((one) => one.column === column).at(-1)?.lines.at(-1);
      const below = row.blocks.find((one) => one.column === column)?.lines[0];
      return above && below ? (ruled(above, below) ? Infinity : below.base - above.base) : null;
    }).filter((gap) => gap !== null);
    return gaps.length && (Math.min(...gaps) >= step * 1.3 || Math.max(...gaps) >= step * 1.7);
  }).length;
  if (clear < 2 || clear < (some.length - 1) * 0.8) return null;
  // The cells of a row start at the same height, or have their middle there.
  const level = some.filter((row) => {
    const cells = columns.map((_, column) => row.blocks.filter((one) => one.column === column)).filter((cell) => cell.length).map((cell) => ({ first: cell[0].lines[0].base, middle: (cell[0].top + cell.at(-1).bottom) / 2 }));
    return ['first', 'middle'].some((where) => Math.max(...cells.map((cell) => cell[where])) - Math.min(...cells.map((cell) => cell[where])) < size * 0.35);
  }).length;
  if (level < some.length * 0.8) return null;
  const [start, end] = [some[0].blocks[0].top, some.at(-1).bottom];
  const finer = rowsFrom(together(sure, size), size).filter((row) => row.bottom > start && row.bottom <= end + 0.1);
  return finer.map((row) => columns.map((_, column) => row.blocks.filter((one) => one.column === column).flatMap(({ lines }) => lines.flatMap((line) => line.pieces))).filter((cell) => cell.length));
}
