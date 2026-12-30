import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { launch } from './app.mjs';
import { until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  frame = await t.frame();
});
after(() => t?.stop());
const current = () => frame.evaluate(() => viewer.pdfViewer.currentPageNumber);

test('opening a document changes nothing in it', async () => {
  assert.equal(await frame.evaluate(() => viewer.dirty), false);
  assert.equal(await frame.textContent('#page-count'), '/ 12');
  assert.ok(await frame.isDisabled('#save'));
});

test('pages can be reached by button, number, key and rail', async () => {
  await frame.click('#next');
  assert.equal(await current(), 2);
  await frame.fill('#page', '9');
  await t.page.keyboard.press('Enter');
  assert.equal(await current(), 9);
  await frame.fill('#page', '999');
  await t.page.keyboard.press('Enter');
  assert.equal(await current(), 9);
  assert.equal(await frame.inputValue('#page'), '9');
  await frame.click('#sheets li[data-index="7"]');
  assert.equal(await current(), 8);
  await t.page.keyboard.press('ArrowDown');
  assert.equal(await current(), 9);
});

test('zoom works from the buttons, the list and the keyboard', async () => {
  const scale = () => frame.evaluate(() => viewer.pdfViewer.currentScale);
  await frame.selectOption('#zoom', '1.5');
  assert.equal(await scale(), 1.5);
  await frame.click('#zoom-in');
  assert.ok((await scale()) > 1.5);
  assert.equal(await frame.inputValue('#zoom'), 'custom');
  await t.page.keyboard.press('Control+0');
  assert.equal(await frame.inputValue('#zoom'), 'page-fit');
  await t.page.keyboard.press('Control+2');
  assert.equal(await frame.inputValue('#zoom'), 'page-width');
});

test('zooming right after a jump stays on the new page', async () => {
  const landed = await frame.evaluate(async () => {
    const zoom = document.querySelector('#zoom');
    const pages = [];
    for (const [page, scale] of [[9, 'page-fit'], [2, 'page-width'], [7, 'page-fit']]) {
      viewer.pdfViewer.currentPageNumber = page;
      zoom.value = scale;
      zoom.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 200));
      pages.push(viewer.pdfViewer.currentPageNumber);
    }
    return pages;
  });
  assert.deepEqual(landed, [9, 2, 7]);
});

test('find counts matches, steps through them and jumps to the page', async () => {
  await t.page.keyboard.press('Control+f');
  await frame.fill('#findbar input[type=search]', 'chapter');
  await until(frame, '12 matches', () => /of 12$/.test(document.querySelector('#findbar output').value));
  await frame.fill('#findbar input[type=search]', 'marker-11');
  await until(frame, 'one match', () => document.querySelector('#findbar output').value === '1 of 1');
  await until(frame, 'page 11', () => viewer.pdfViewer.currentPageNumber === 11);
  await frame.fill('#findbar input[type=search]', 'zebra');
  await until(frame, 'no matches', () => document.querySelector('#findbar output').value === 'No matches');
  await t.page.keyboard.press('Escape');
  assert.ok(await frame.isHidden('#findbar'));
});

test('text can be selected from beside a line, between lines and from any letter', async () => {
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.selectOption('#zoom', 'page-fit');
  await until(frame, 'page 1', () => viewer.pdfViewer.currentPageNumber === 1 && document.querySelector('.page[data-page-number="1"][data-loaded="true"] .textLayer .endOfContent'));
  await t.page.waitForTimeout(300);
  for (const number of [4, 6, 11, 14, 20]) {
    const span = frame.locator('.page[data-page-number="1"] .textLayer span').nth(number);
    const [line, text] = [await span.boundingBox(), await span.textContent()];
    const y = line.y + line.height / 2;
    for (const [x, startY] of [[line.x - 25, y], [line.x - 3, y], [line.x + 30.4, y], [line.x + 41.7, y], [line.x - 6, line.y - 2]]) {
      await t.page.mouse.move(x, startY);
      await t.page.mouse.down();
      await t.page.mouse.move(line.x + line.width * 0.8, y, { steps: 5 });
      const selected = await frame.evaluate(() => String(getSelection()));
      await t.page.mouse.up();
      assert.ok(selected.length > 25 && text.includes(selected), `line ${number} from ${Math.round(x - line.x)}: "${selected}"`);
      if (x < line.x) assert.ok(text.startsWith(selected), 'from beside the line, it begins at the first letter');
    }
  }
  // A single click still selects nothing.
  await t.page.mouse.click(500, 400);
  assert.equal(await frame.evaluate(() => String(getSelection())), '');
});

test('bookmarks and links lead to their page, and Alt+Left leads back', async () => {
  await frame.click('[data-panel=outline]');
  await frame.click('.outline-link:text("Part 3")');
  await until(frame, 'page 7', () => viewer.pdfViewer.currentPageNumber === 7);
  await frame.click('[data-panel=pages]');
  await frame.evaluate(() => (viewer.pdfViewer.currentPageNumber = 1));
  await frame.waitForSelector('.page[data-page-number="1"] .linkAnnotation a');
  await frame.click('.page[data-page-number="1"] .linkAnnotation a');
  await until(frame, 'page 7', () => viewer.pdfViewer.currentPageNumber === 7);
  await t.page.keyboard.press('Alt+ArrowLeft');
  await until(frame, 'page 1', () => viewer.pdfViewer.currentPageNumber === 1);
});

test('going back before the linked page is drawn stays back', async () => {
  for (const target of [11, 9, 12]) {
    await frame.evaluate((page) => {
      viewer.pdfViewer.currentPageNumber = 1;
      viewer.pdfViewer.linkService.goToDestination([page - 1, { name: 'Fit' }]);
    }, target);
    await until(frame, 'the linked page', (page) => viewer.pdfViewer.currentPageNumber === page, target);
    await t.page.keyboard.press('Alt+ArrowLeft');
    await t.page.waitForTimeout(700);
    assert.equal(await current(), 1, `after a link to page ${target}`);
  }
});

test('a 600-page document opens fast and only draws what is visible', async () => {
  const start = Date.now();
  await t.answer('open', [t.doc('long.pdf')]);
  await t.page.keyboard.press('Control+o');
  await t.page.waitForSelector('.tab.active:has-text("long.pdf")');
  const long = await t.frame();
  assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
  await long.fill('#page', '580');
  await t.page.keyboard.press('Enter');
  await until(long, 'page 580 drawn', () => document.querySelector('.page[data-page-number="580"] canvas'));
  assert.ok((await long.evaluate(() => document.querySelectorAll('.page canvas').length)) < 25);
  assert.ok((await long.evaluate(() => document.querySelectorAll('#sheets canvas').length)) < 60);
});

test('tabs switch with the keyboard and the place is remembered', async () => {
  await t.page.keyboard.press('Control+Tab');
  assert.match(await t.page.textContent('.tab.active'), /report/);
  await t.page.keyboard.press('Control+Shift+Tab');
  await t.page.keyboard.press('Control+w');
  await t.page.waitForFunction(() => document.querySelectorAll('.tab').length === 1);
  await t.page.click('#home-button');
  await t.page.waitForSelector('#recents tbody tr:has-text("long.pdf") td:has-text("580 / 600")');
  await t.page.click('.recent:has-text("long.pdf")');
  const again = await t.frame();
  await until(again, 'page 580 again', () => viewer.pdfViewer.currentPageNumber === 580);
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
