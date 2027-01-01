// Black out: takes pages out of a PDF and puts pictures of them in their place, in such a way that nothing of
// them is left anywhere in the file. What isn't known to be harmless goes, rather than what is known to be harmful.

/** What a page that stays may keep. Its tags, thumbnail, scripts and the private notes of other programs go. */
const PAGE = ['Type', 'Parent', 'Resources', 'MediaBox', 'CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Contents', 'Rotate', 'Group', 'Annots', 'UserUnit', 'Tabs'];
const PICTURED = ['Type', 'Parent', 'Rotate', 'UserUnit'];
const TREE = ['Type', 'Parent', 'Kids', 'Count'];
/** Not the bookmarks, attachments, tags, scripts or details: each can repeat what was on a page. */
const CATALOG = ['Type', 'Version', 'Pages', 'PageLabels', 'PageLayout', 'ViewerPreferences', 'Lang', 'OCProperties', 'AcroForm'];
const FORM = ['Fields', 'DR', 'DA', 'Q', 'NeedAppearances'];
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
/** Marks that carry a file with them. */
const CARRIERS = ['FileAttachment', 'Sound', 'Movie', 'Screen', 'RichMedia', '3D'];
const SAFE_ACTIONS = ['URI', 'GoTo', 'Named'];
const ASIDE = ['Metadata', 'PieceInfo', 'AF', 'StructParent', 'StructParents', 'AA', 'PA', 'LastModified'];
/** Used without being named. */
const IMPLIED = ['DefaultGray', 'DefaultRGB', 'DefaultCMYK'];

/**
 * `pictures` is a Map from page index to { view, width, height, jpeg } or { view, width, height, gray, pixels },
 * with the pixels deflated. Returns the pages that stay but lost something they don't seem to use, which are
 * worth a look afterwards. Throws when it can't be sure: then nothing of this document may be used.
 */
export async function takeOut(doc, lib, pictures) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFString, PDFHexString } = lib;
  const { context, catalog } = doc;
  const N = PDFName.of;
  const isText = (value) => value instanceof PDFString || value instanceof PDFHexString;
  const at = (dict, key) => context.lookup(dict.get(N(key)));
  const nameAt = (dict, key) => (at(dict, key) instanceof PDFName ? at(dict, key).decodeText() : null);
  const only = (dict, allowed) => {
    const kept = new Set(allowed.map(N));
    for (const key of dict.keys()) if (!kept.has(key)) dict.delete(key);
  };
  const refsOf = (value) => (value instanceof PDFRef ? [value, ...listOf(context.lookup(value))] : listOf(value)).filter((one) => one instanceof PDFRef);
  const listOf = (value) => (value instanceof PDFArray ? value.asArray() : []);

  const pages = doc.getPages().map(({ node, ref }) => ({ node, ref }));
  const goes = pages.filter((_, index) => pictures.has(index));
  const stays = pages.filter((_, index) => !pictures.has(index));
  if (goes.length !== pictures.size) throw new Error('A page is missing.');
  const gone = new Set(goes.flatMap(({ node, ref }) => [...refsOf(node.get(N('Contents'))), ...refsOf(node.get(N('Annots')))].filter((one) => one !== ref)));

  // What pages have from above would keep everything in it alive, so each gets its own.
  for (const { node } of pages) {
    for (const key of INHERITED) {
      const value = node.getInheritableAttribute(N(key));
      if (value && !node.get(N(key))) node.set(N(key), value);
    }
  }

  const trim = trimmer(lib, context, at);
  const destinations = destinationsOf(lib, { catalog, context, at, listOf });
  const kept = new Set();
  const trimmed = [];
  for (const { node, ref } of stays) {
    only(node, PAGE);
    const marks = listOf(at(node, 'Annots')).filter((mark) => {
      const dict = context.lookup(mark);
      return dict instanceof PDFDict && !CARRIERS.includes(nameAt(dict, 'Subtype'));
    });
    const dicts = new Set(marks.map((mark) => context.lookup(mark)));
    // The note of a mark that went is of no use either.
    const left = marks.filter((mark) => {
      const dict = context.lookup(mark);
      return nameAt(dict, 'Subtype') !== 'Popup' || !at(dict, 'Parent') || dicts.has(at(dict, 'Parent'));
    });
    for (const mark of left) {
      const dict = context.lookup(mark);
      kept.add(dict);
      tidyMark(dict);
    }
    if (left.length) node.set(N('Annots'), context.obj(left));
    else node.delete(N('Annots'));
    for (const one of [...refsOf(node.get(N('Contents'))), ...left]) gone.delete(one);

    const contents = at(node, 'Contents');
    const streams = contents instanceof PDFArray ? listOf(contents).map((one) => context.lookup(one)) : [contents];
    const resources = at(node, 'Resources');
    if (!(resources instanceof PDFDict)) continue;
    const result = trim(streams.filter((stream) => stream instanceof PDFStream), resources);
    node.set(N('Resources'), result.resources);
    if (result.dropped) trimmed.push(pages.findIndex((page) => page.ref === ref));
  }

  function tidyMark(dict) {
    for (const key of [...ASIDE, 'SD']) dict.delete(N(key));
    const action = at(dict, 'A');
    if (action) {
      const target = action instanceof PDFDict && at(action, 'D');
      if (!(action instanceof PDFDict) || !SAFE_ACTIONS.includes(nameAt(action, 'S'))) dict.delete(N('A'));
      else {
        action.delete(N('Next'));
        action.delete(N('SD'));
        if (isText(target) || target instanceof PDFName) {
          const found = destinations(target);
          if (found) action.set(N('D'), found);
          else dict.delete(N('A'));
        }
      }
    }
    const dest = at(dict, 'Dest');
    if (isText(dest) || dest instanceof PDFName) {
      const found = destinations(dest);
      if (found) dict.set(N('Dest'), found);
      else dict.delete(N('Dest'));
    }
    const looks = at(dict, 'AP');
    if (!(looks instanceof PDFDict)) return;
    const streams = looks.values().map((one) => context.lookup(one)).flatMap((one) => (one instanceof PDFStream ? [one] : one instanceof PDFDict ? one.values().map((state) => context.lookup(state)) : []));
    for (const stream of streams) if (stream instanceof PDFStream) trim.own(stream);
  }

  /* Form fields: only those that still have a place on a page, without scripts and signatures. */
  const seen = new Map();
  const alive = (value) => {
    const dict = context.lookup(value);
    if (!(dict instanceof PDFDict)) return false;
    if (seen.has(dict)) return seen.get(dict);
    seen.set(dict, false); // For a field that is its own parent.
    for (const key of [...ASIDE, 'Lock', 'SV']) dict.delete(N(key));
    // After this change no signature holds, and it has the name of who signed in it.
    if (nameAt(dict, 'FT') === 'Sig') dict.delete(N('V'));
    const kids = at(dict, 'Kids');
    let is = kept.has(dict);
    if (kids instanceof PDFArray) {
      const left = listOf(kids).filter(alive);
      dict.set(N('Kids'), context.obj(left));
      is ||= left.length > 0;
    }
    seen.set(dict, is);
    return is;
  };
  for (const mark of kept) {
    if (nameAt(mark, 'Subtype') !== 'Widget') continue;
    let top = mark;
    for (let steps = 0; steps < 50 && at(top, 'Parent') instanceof PDFDict; steps++) top = at(top, 'Parent');
    alive(top);
  }
  const form = at(catalog, 'AcroForm');
  if (form instanceof PDFDict) {
    only(form, FORM);
    const fields = listOf(at(form, 'Fields')).filter(alive);
    const fonts = at(form, 'DR');
    if (fonts instanceof PDFDict) only(fonts, ['Font', 'Encoding']);
    if (fields.length) form.set(N('Fields'), context.obj(fields));
    else catalog.delete(N('AcroForm'));
  }

  only(catalog, CATALOG);
  const branches = new Set();
  const clean = (value) => {
    const dict = context.lookup(value);
    if (!(dict instanceof PDFDict) || branches.has(dict) || nameAt(dict, 'Type') === 'Page' || !at(dict, 'Kids')) return;
    branches.add(dict);
    only(dict, TREE);
    listOf(at(dict, 'Kids')).forEach(clean);
  };
  clean(catalog.get(N('Pages')));

  for (const [index, picture] of pictures) {
    const { node } = pages[index];
    only(node, PICTURED);
    await putPicture(doc, lib, node, picture);
  }

  delete context.trailerInfo.Info;
  delete context.trailerInfo.ID;
  const reached = sweep(lib, context);
  for (const ref of gone) if (reached.has(ref)) throw new Error('Something of a blacked-out page would be left in the file.');
  return trimmed;
}

/** A page that is nothing but a picture, as large as the page was. */
export async function putPicture(doc, lib, node, { view: [left, bottom, right, top], width, height, jpeg, pixels, gray }) {
  const { PDFName, PDFRawStream } = lib;
  const { context } = doc;
  const image = PDFRawStream.of(
    context.obj({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height, BitsPerComponent: 8, ColorSpace: gray ? 'DeviceGray' : 'DeviceRGB', Filter: jpeg ? 'DCTDecode' : 'FlateDecode' }),
    jpeg ?? pixels,
  );
  const box = () => context.obj([left, bottom, right, top]);
  node.set(PDFName.of('MediaBox'), box());
  node.set(PDFName.of('CropBox'), box());
  node.set(PDFName.of('Resources'), context.obj({ XObject: { Page: context.register(image) } }));
  node.set(PDFName.of('Contents'), context.register(context.stream(`q ${right - left} 0 0 ${top - bottom} ${left} ${bottom} cm /Page Do Q`)));
}

/** Takes out every object that nothing leads to any more. Returns what is left. */
function sweep({ PDFName, PDFDict, PDFArray, PDFRef, PDFStream }, context) {
  const reached = new Set();
  const todo = [context.trailerInfo.Root];
  while (todo.length) {
    const value = todo.pop();
    if (value instanceof PDFRef) {
      if (reached.has(value)) continue;
      reached.add(value);
      todo.push(context.lookup(value));
    } else if (value instanceof PDFArray) todo.push(...value.asArray());
    else if (value instanceof PDFStream || value instanceof PDFDict) {
      const dict = value instanceof PDFStream ? value.dict : value;
      // In a list of names, such as that of the fonts on a page, these could be anyone's name.
      if (value instanceof PDFStream || dict.has(PDFName.of('Type')) || dict.has(PDFName.of('Subtype'))) for (const key of ASIDE) dict.delete(PDFName.of(key));
      todo.push(...dict.values());
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref)) context.delete(ref);
  return reached;
}

/** Where a name leads, as a place on a page. The list of names itself goes: names are often made from titles. */
function destinationsOf({ PDFDict, PDFArray, PDFName }, { catalog, context, at, listOf }) {
  let all;
  const keyOf = (value) => (value instanceof PDFName ? value.decodeText() : value.asString());
  const read = () => {
    all = new Map();
    const old = at(catalog, 'Dests');
    if (old instanceof PDFDict) for (const [name, value] of old.entries()) all.set(name.decodeText(), value);
    const names = at(catalog, 'Names');
    const todo = names instanceof PDFDict ? [at(names, 'Dests')] : [];
    const seen = new Set();
    while (todo.length) {
      const node = todo.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      const pairs = listOf(at(node, 'Names'));
      for (let i = 0; i + 1 < pairs.length; i += 2) all.set(keyOf(context.lookup(pairs[i])), pairs[i + 1]);
      todo.push(...listOf(at(node, 'Kids')).map((kid) => context.lookup(kid)));
    }
  };
  return (name) => {
    if (!all) read();
    let place = context.lookup(all.get(keyOf(name)));
    if (place instanceof PDFDict) place = at(place, 'D');
    return place instanceof PDFArray ? place : null;
  };
}

/**
 * Many programs give all pages one list of every picture and font in the document. A page that stays would then
 * keep the pictures of a page that goes. So each list is cut down to the names that occur where it is used.
 */
function trimmer(lib, context, at) {
  const { PDFName, PDFDict, PDFStream, PDFRawStream, decodePDFRawStream } = lib;
  const N = PDFName.of;
  const done = new Set();
  const textOf = (stream) => {
    const bytes = stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream.getUnencodedContents();
    let text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return text;
  };
  const addNames = (names, stream) => {
    for (const [, name] of textOf(stream).matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]+)/g)) names.add(N(name));
  };
  /** What an entry draws with: streams, and the list they use if they have one of their own. */
  const inside = (value) => {
    if (value instanceof PDFStream) {
      const draws = at(value.dict, 'Subtype') === N('Form') || at(value.dict, 'PatternType');
      return draws ? { streams: [value], holder: value.dict } : null;
    }
    if (!(value instanceof PDFDict)) return null;
    const letters = at(value, 'CharProcs');
    if (letters instanceof PDFDict) return { streams: letters.values().map((one) => context.lookup(one)).filter((one) => one instanceof PDFStream), holder: value };
    const mask = at(value, 'SMask');
    const group = mask instanceof PDFDict && at(mask, 'G');
    return group instanceof PDFStream ? { streams: [group], holder: group.dict } : null;
  };

  function trim(streams, resources) {
    const names = new Set(IMPLIED.map(N));
    for (const stream of streams) addNames(names, stream);
    const lists = resources.entries().map(([kind, list]) => [kind, context.lookup(list)]);
    const looked = new Set();
    for (let size = -1; size !== names.size; ) {
      size = names.size;
      for (const [, list] of lists) {
        if (!(list instanceof PDFDict)) continue;
        for (const [name, entry] of list.entries()) {
          const value = context.lookup(entry);
          if (!names.has(name) || looked.has(value)) continue;
          looked.add(value);
          const part = inside(value);
          if (!part) continue;
          if (at(part.holder, 'Resources') instanceof PDFDict) cut(part);
          else for (const stream of part.streams) addNames(names, stream);
        }
      }
    }
    const result = context.obj({});
    let dropped = false;
    for (const [kind, list] of lists) {
      if (!(list instanceof PDFDict)) {
        if (list) result.set(kind, resources.get(kind));
        continue;
      }
      const left = context.obj({});
      for (const [name, entry] of list.entries()) {
        if (names.has(name)) left.set(name, entry);
        else dropped = true;
      }
      result.set(kind, left);
    }
    return { resources: result, dropped };
  }

  function cut({ streams, holder }) {
    if (done.has(holder)) return;
    done.add(holder); // Before looking inside: a drawing can contain itself.
    holder.set(N('Resources'), trim(streams, at(holder, 'Resources')).resources);
  }
  trim.own = (stream) => at(stream.dict, 'Resources') instanceof PDFDict && cut({ streams: [stream], holder: stream.dict });
  return trim;
}
