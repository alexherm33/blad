// Marks that go from one page to another, and pictures for a page that isn't there yet.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch } from './app.mjs';
import { inspect, save, until } from './helpers.mjs';

let t, frame;
before(async () => {
  t = await launch(['report.pdf']);
  await opened();
});
after(() => t?.stop());

async function opened() {
  frame = await t.frame();
  await frame.selectOption('#zoom', '0.5');
  await frame.locator('.page[data-page-number="2"] .textLayer').waitFor();
}
async function reopen() {
  await t.page.click('.tab-close');
  await t.page.locator('iframe').waitFor({ state: 'detached' });
  await t.answer('open', [t.doc('report.pdf')]);
  await t.page.keyboard.press('Control+o');
  await opened();
  await frame.click('button[data-tool=stamp]');
  await frame.locator('.stampEditor canvas').waitFor();
}
const inFile = async () => (await inspect(t.doc('report.pdf'))).pages.map(({ kinds }) => kinds.filter((kind) => kind === 'Stamp').length);
/** The notes on the first two pages, and the windows for a note that belong to no mark. */
const notesInFile = async () =>
  (await inspect(t.doc('report.pdf'))).pages.slice(0, 2).map(({ annotations }) => {
    const windows = annotations.filter(({ subtype }) => subtype === 'Popup').map(({ id }) => id);
    const marks = annotations.filter(({ contentsObj, subtype }) => subtype !== 'Popup' && contentsObj?.str);
    return [...marks.map(({ contentsObj }) => contentsObj.str), ...windows.filter((id) => !marks.some(({ popupRef }) => popupRef === id)).map(() => 'loose window')];
  });
const shown = () => frame.evaluate(() => [...document.querySelectorAll('.stampEditor')].map((mark) => Number(mark.closest('.page').dataset.pageNumber)));

test('a stamp from last time that is dragged to the next page is saved there', async () => {
  await frame.click('button[data-tool=stamp]');
  await frame.click('.rubber >> nth=1');
  await frame.locator('.stampEditor canvas').waitFor();
  await frame.evaluate(() => ([...viewer.tools.ui.getEditors(0)][0].comment = 'Seen by me'));
  await save(t, frame);
  await reopen();
  const mark = await frame.locator('.stampEditor').boundingBox();
  const next = await frame.locator('.page[data-page-number="2"]').boundingBox();
  const middle = [mark.x + mark.width / 2, mark.y + mark.height / 2];
  await t.page.mouse.click(...middle);
  await until(frame, 'the stamp to be selected', () => document.querySelector('.stampEditor.selectedEditor'));
  await t.page.mouse.move(...middle);
  await t.page.mouse.down();
  await t.page.mouse.move(next.x + next.width / 2, next.y + next.height * 0.2, { steps: 20 });
  await t.page.mouse.up();
  await until(frame, 'the stamp to be on page 2', () => document.querySelector('.page[data-page-number="2"] .stampEditor'));
  await save(t, frame);
  assert.deepEqual((await inFile()).slice(0, 3), [0, 1, 0]);
  assert.deepEqual(await notesInFile(), [[], ['Seen by me']]);
});

test('the tools still work afterwards', async () => {
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the pen', () => viewer.tools.current === 'draw');
  await t.page.keyboard.press('Escape');
  await until(frame, 'reading again', () => viewer.tools.current === 'select');
});

test('undo brings the stamp back to its own page, once', async () => {
  await t.page.keyboard.press('Control+z');
  await until(frame, 'the stamp to be on page 1', () => document.querySelector('.page[data-page-number="1"] .stampEditor'));
  assert.deepEqual(await shown(), [1]);
  await save(t, frame);
  assert.deepEqual((await inFile()).slice(0, 3), [1, 0, 0]);
  assert.deepEqual(await notesInFile(), [['Seen by me'], []]);
});

/** Go to a page and paste a picture before that page is drawn. */
const pasteWhileJumping = (page, next) =>
  frame.evaluate(async ([number, next]) => {
    const canvas = new OffscreenCanvas(200, 120);
    canvas.getContext('2d').fillRect(0, 0, 200, 120);
    const data = new DataTransfer();
    data.items.add(new File([await canvas.convertToBlob()], `dark-${number}.png`, { type: 'image/png' }));
    const field = document.querySelector('#page');
    field.value = String(number);
    field.dispatchEvent(new Event('change', { bubbles: true }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    if (next) setTimeout(() => void viewer.tools.use(next.tool), next.after);
  }, [page, next]);

test('a picture pasted during a jump lands on the new page', async () => {
  await frame.click('button[data-tool=draw]');
  await until(frame, 'the pen', () => viewer.tools.current === 'draw');
  await pasteWhileJumping(9);
  await frame.locator('.page[data-page-number="9"] .stampEditor canvas').waitFor();
  await until(frame, 'the image tool', () => viewer.tools.current === 'image');
  await save(t, frame);
  assert.equal((await inFile())[8], 1);
});

test('taking up the pen right after pasting never makes an empty drawing of the picture', async () => {
  for (const [page, after] of [[5, 0], [6, 15], [7, 60]]) {
    await pasteWhileJumping(page, { tool: 'draw', after });
    await frame.locator(`.page[data-page-number="${page}"] .stampEditor canvas`).waitFor();
    assert.equal(await frame.locator('.inkEditor').count(), 0);
    await save(t, frame);
    assert.equal((await inFile())[page - 1], 1, `page ${page}`);
  }
});

test('a tool taken up during a jump works, also with a mark still selected', async () => {
  await frame.click('button[data-tool=stamp]');
  await until(frame, 'the stamps', () => viewer.tools.current === 'stamp');
  await frame.locator('.page[data-page-number="7"] .stampEditor').click();
  await until(frame, 'the picture to be selected', () => document.activeElement.matches('.stampEditor.selectedEditor'));
  await frame.evaluate(() => {
    const field = document.querySelector('#page');
    field.value = '1';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    void viewer.tools.use('text');
  });
  await until(frame, 'the text tool', () => viewer.tools.current === 'text');
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the highlighter', () => viewer.tools.current === 'highlight');
});

test('a note keeps the keyboard after a click on the tab', async () => {
  await frame.fill('#page', '9');
  await frame.press('#page', 'Enter');
  await frame.click('button[data-tool=stamp]');
  await frame.locator('.page[data-page-number="9"] .stampEditor canvas').waitFor();
  await frame.evaluate(() => viewer.tools.ui.setSelected([...viewer.tools.ui.getEditors(8)][0]));
  await frame.click('.selectedEditor .editToolbar button.comment');
  await frame.locator('.note-dialog').waitFor();
  await t.page.click('.tab-name');
  await t.page.keyboard.type('Typed after the click');
  assert.equal(await frame.inputValue('.note-dialog textarea'), 'Typed after the click');
  await t.page.keyboard.press('Escape');
  await frame.locator('.note-dialog').waitFor({ state: 'hidden' });
});

test('highlighting works next to a page that is not drawn yet', async () => {
  await frame.fill('#page', '1');
  await frame.press('#page', 'Enter');
  await frame.locator('.page[data-page-number="2"] .textLayer span').first().waitFor();
  await frame.click('button[data-tool=highlight]');
  await until(frame, 'the highlighter', () => viewer.tools.current === 'highlight');
  await frame.evaluate(() => viewer.tools.ui.removeLayer(viewer.tools.ui.getLayer(0))); // As while it is being drawn.
  const line = await frame.locator('.page[data-page-number="2"] .textLayer span').nth(3).boundingBox();
  await t.page.mouse.move(line.x + 2, line.y + line.height / 2);
  await t.page.mouse.down();
  await t.page.mouse.move(line.x + line.width - 2, line.y + line.height / 2, { steps: 8 });
  await t.page.mouse.up();
  await frame.locator('.page[data-page-number="2"] .highlightEditor').waitFor({ state: 'attached' });
});

test('nothing was logged as an error', () => assert.deepEqual(t.problems, []));
