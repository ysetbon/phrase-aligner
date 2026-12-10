// Check the page in a real browser: it opens empty, opens a MIDI file, aligns it, exports it, saves it,
// reopens it, and the score lane and theme work. Runs the local server (aligner.py) on a free port with a
// temporary sessions folder, and headless Chromium through Playwright.
//
//     node --test tests/check_page.mjs
//
// Needs Node 18+ and Playwright: `npm install playwright` then `npx playwright install chromium`.
// Touches nothing in the repository.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { phrase, steady, midi, readMidi } from './fixtures.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PHRASE = phrase(), PHRASE_MID = midi(PHRASE);

let server, browser, base, data;

const freePort = () => new Promise(ok => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

before(async () => {
  data = mkdtempSync(join(tmpdir(), 'aligner-page-'));
  const port = await freePort();
  base = `http://127.0.0.1:${port}/`;
  const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  server = spawn(py, [join(ROOT, 'aligner.py'), '--port', String(port), '--no-open', '--data', data, '--duet', 'off'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try { if ((await fetch(base + 'api/info')).ok) break; } catch { /* not up yet */ }
    if (i > 100) throw new Error('aligner.py did not start');
    await new Promise(r => setTimeout(r, 100));
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.kill();
  rmSync(data, { recursive: true, force: true });
});

// A fresh browser profile per test (its own localStorage), and any script error fails the test.
async function open(t, { viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts\.(googleapis|gstatic)/.test(m.text())) errors.push(m.text()); });
  t.after(async () => { await ctx.close(); assert.deepEqual(errors, [], 'no script errors'); });
  await page.goto(base);
  await page.waitForFunction(() => typeof S === 'object' && document.fonts.status === 'loaded');
  return page;
}

async function openMidi(page, buffer = PHRASE_MID, name = 'phrase.mid') {
  await page.setInputFiles('#file', { name, mimeType: 'audio/midi', buffer });
  await page.waitForFunction(n => S.name === n && S.orig.length > 0, name);
}

const allOnGrid = page => page.evaluate(() => S.notes.every(n => startOk(n)));
const message = page => page.locator('#msg').textContent();

test('opens empty, with no example phrase', async t => {
  const page = await open(t);
  assert.equal(await page.evaluate(() => S.notes.length + S.orig.length), 0);
  assert.equal(await page.locator('#fname').textContent(), 'No file open');
  assert.ok(await page.locator('#empty').isVisible(), 'the empty rolls say what to do');
  assert.equal(await page.locator('#ftag').count(), 0, 'no "example" tag');
  assert.doesNotMatch(await page.content(), /Example phrase/);
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => localStorage.getItem('phrase-aligner-last')), null, 'an empty page is not saved as the last session');
});

test('every control is safe to press before a file is open', async t => {
  const page = await open(t);
  for (const id of ['auto', 'find', 'half', 'dbl', 'shift', 'starts', 'tidy', 'legato', 'handL', 'handR', 'handSplit', 'restart', 'export', 'play', 'play', 'loop', 'scoreBtn', 'magnet'])
    await page.click('#' + id);
  for (const k of ['s', 'Space', 'n', 'k', 'g', '1', 'Delete', '+', '-', 'b', 'Control+z', 'Control+y']) await page.keyboard.press(k);
  await page.mouse.move(700, 400); await page.mouse.down(); await page.mouse.move(900, 500); await page.mouse.up();
  assert.equal(await page.evaluate(() => S.notes.length), 0);
});

test('the empty-state button opens the file chooser', async t => {
  const page = await open(t);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#emptyOpen')]);
  await chooser.setFiles({ name: 'phrase.mid', mimeType: 'audio/midi', buffer: PHRASE_MID });
  await page.waitForFunction(() => S.orig.length > 0);
  assert.ok(await page.locator('#empty').isHidden());
});

test('opens a MIDI file: every note, the beats, and the name', async t => {
  const page = await open(t);
  await openMidi(page);
  const s = await page.evaluate(() => ({ notes: S.notes.length, orig: S.orig.length, beats: S.beats.length, name: $('fname').textContent }));
  assert.equal(s.notes, PHRASE.length);
  assert.equal(s.orig, PHRASE.length);
  assert.ok(s.beats >= 32, `found the beats of 8 bars of 4/4 (got ${s.beats})`);
  assert.equal(s.name, 'phrase.mid');
  assert.ok(await page.locator('#empty').isHidden());
  assert.match(await message(page), new RegExp(`Opened ${PHRASE.length} notes`));
});

test('a MIDI file dropped on the rolls opens', async t => {
  const page = await open(t);
  await page.evaluate(bytes => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'dropped.mid', { type: 'audio/midi' }));
    $('wrap').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, [...PHRASE_MID]);
  await page.waitForFunction(() => S.name === 'dropped.mid' && S.orig.length > 0);
});

test('a file that is not MIDI is refused with a message, and nothing breaks', async t => {
  const page = await open(t);
  await page.setInputFiles('#file', { name: 'notes.mid', mimeType: 'audio/midi', buffer: Buffer.from('this is not a midi file') });
  await page.waitForFunction(() => $('msg').textContent.length > 0);
  assert.match(await message(page), /not a MIDI file/);
  assert.equal(await page.evaluate(() => S.orig.length), 0);
  assert.ok(await page.locator('#empty').isVisible());
});

test('Auto-align puts every note start on the grid and leaves the As played roll alone', async t => {
  const page = await open(t);
  await openMidi(page);
  const before = await page.evaluate(() => S.orig.map(n => n.t0));
  assert.equal(await allOnGrid(page), false, 'the played phrase is not on the grid to begin with');
  await page.click('#auto');
  assert.equal(await allOnGrid(page), true);
  assert.deepEqual(await page.evaluate(() => S.orig.map(n => n.t0)), before, 'the notes as played do not change');
  assert.equal(await page.evaluate(() => S.notes.length), PHRASE.length, 'no note is lost');
});

test('a phrase played on the grid is left where it is', async t => {
  const page = await open(t);
  const notes = steady();
  await openMidi(page, midi(notes), 'steady.mid');
  assert.equal(await allOnGrid(page), true, 'every start is on the grid already');
  const t0s = await page.evaluate(() => S.notes.map(n => n.t0));
  await page.click('#auto');
  const moved = await page.evaluate(old => Math.max(...S.notes.map((n, i) => Math.abs(n.t0 - old[i]))), t0s);
  assert.ok(moved < 0.02, `notes moved by at most 20 ms (moved ${moved.toFixed(3)} s)`);
});

test('undo and redo step back and forward through an edit', async t => {
  const page = await open(t);
  await openMidi(page);
  const played = await page.evaluate(() => JSON.stringify(S.notes.map(n => [n.t0, n.t1])));
  await page.click('#auto');
  const aligned = await page.evaluate(() => JSON.stringify(S.notes.map(n => [n.t0, n.t1])));
  assert.notEqual(aligned, played);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => JSON.stringify(S.notes.map(n => [n.t0, n.t1]))), played);
  await page.keyboard.press('Control+y');
  assert.equal(await page.evaluate(() => JSON.stringify(S.notes.map(n => [n.t0, n.t1]))), aligned);
});

test('Start over goes back to the notes as played', async t => {
  const page = await open(t);
  await openMidi(page);
  await page.click('#auto');
  await page.click('#restart');
  assert.equal(await page.evaluate(() => S.notes.every((n, i) => n.t0 === S.orig[i].t0 && n.t1 === S.orig[i].t1)), true);
  assert.match(await message(page), /Back to the notes as played/);
});

test('Export MIDI downloads the aligned notes as a MIDI file', async t => {
  const page = await open(t);
  await openMidi(page);
  await page.click('#auto');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  assert.equal(download.suggestedFilename(), 'phrase-aligned.mid');
  const out = readMidi(readFileSync(await download.path()));
  assert.equal(out.notes, PHRASE.length, 'every note is in the file');
  assert.ok(out.tempos > 1, 'a tempo per beat keeps the timing');
});

test('every time signature and grid aligns without an error', async t => {
  const page = await open(t);
  await openMidi(page);
  const meters = await page.$$eval('#meter option', o => o.map(x => x.value));
  const steps = await page.$$eval('#step option', o => o.map(x => x.value));
  assert.equal(meters.length, 11);
  for (const m of meters) for (const s of steps) {
    await page.selectOption('#meter', m);
    await page.selectOption('#step', s);
    await page.click('#auto');
    assert.equal(await allOnGrid(page), true, `meter ${m}, grid ${s}`);
  }
});

test('the last session reopens after a reload', async t => {
  const page = await open(t);
  await openMidi(page);
  await page.click('#auto');
  const aligned = await page.evaluate(() => JSON.stringify(S.notes.map(n => n.t0)));
  await page.waitForFunction(() => localStorage.getItem('phrase-aligner-last'));
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForFunction(() => S.orig.length > 0);
  assert.equal(await page.evaluate(() => JSON.stringify(S.notes.map(n => n.t0))), aligned);
  assert.equal(await page.locator('#fname').textContent(), 'phrase.mid');
  assert.match(await message(page), /Reopened where you left off/);
});

test('Save writes the session, the aligned MIDI and the performance to the sessions folder', async t => {
  const page = await open(t);
  await openMidi(page, PHRASE_MID, 'save-me.mid');
  await page.click('#auto');
  await page.click('#save');
  await page.waitForFunction(() => /^Saved to /.test($('msg').textContent));
  const dir = join(data, 'save-me');
  for (const f of ['session.json', 'aligned.mid', 'performance.mid']) assert.ok(existsSync(join(dir, f)), f);
  assert.equal(readMidi(readFileSync(join(dir, 'aligned.mid'))).notes, PHRASE.length);
  assert.deepEqual(readFileSync(join(dir, 'performance.mid')), PHRASE_MID, 'the performance is kept as it was opened');
  assert.equal(JSON.parse(readFileSync(join(dir, 'session.json'), 'utf8')).notes.length, PHRASE.length);
});

test('the score lane shows with S, and a click on a note in it selects that note', async t => {
  const page = await open(t);
  await openMidi(page);
  await page.click('#auto');
  assert.equal(await page.evaluate(() => SL.h), 0, 'off to begin with');
  await page.keyboard.press('s');
  assert.ok(await page.evaluate(() => S.score && SL.h > 0), 'the lane is drawn');
  assert.equal(await page.locator('#scoreBtn').getAttribute('aria-pressed'), 'true');
  const hit = await page.evaluate(() => SCORE_HITS.find(h => h.x > 200));
  assert.ok(hit, 'note heads are drawn on the staff');
  const box = await page.locator('#cv').boundingBox();
  await page.mouse.click(box.x + hit.x + hit.w / 2, box.y + hit.y + hit.h / 2);
  assert.deepEqual(await page.evaluate(() => [...S.sel]), [hit.id]);
  await page.keyboard.press('s');
  assert.equal(await page.evaluate(() => SL.h), 0, 'S hides it again');
});

test('on a short window the score takes the As played roll\'s place', async t => {
  const page = await open(t, { viewport: { width: 1280, height: 520 } });
  await openMidi(page);
  await page.keyboard.press('s');
  const L = await page.evaluate(() => ({ la: LA.h, sl: SL.h, slHead: SL.head, lb: LB.h }));
  assert.equal(L.la, 0);
  assert.ok(L.sl > 0 && L.lb > 0);
  assert.equal(L.slHead, 28, 'the score sits right under the bar numbers');
});

test('the theme and the score lane are remembered', async t => {
  const page = await open(t);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ui), 'light');
  await page.selectOption('#theme', 'dark');
  await page.keyboard.press('s');
  assert.ok(await page.locator('#paperRow').isVisible(), 'Paper staff shows in dark');
  await page.reload();
  await page.waitForFunction(() => typeof S === 'object');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.ui), 'dark');
  assert.equal(await page.evaluate(() => S.score), true);
  assert.equal(await page.locator('#theme').inputValue(), 'dark');
  await page.selectOption('#theme', 'light');
  assert.ok(await page.locator('#paperRow').isHidden(), 'Paper staff is only for dark');
});

test('the page fits a phone and a small laptop without scrolling sideways', async t => {
  for (const viewport of [{ width: 390, height: 780 }, { width: 1280, height: 720 }]) {
    const page = await open(t, { viewport });
    await openMidi(page);
    await page.keyboard.press('s');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${viewport.width} wide`);
  }
});
