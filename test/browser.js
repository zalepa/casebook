// Runs the real extension in Chromium against stand-in Scholar pages.
// The pages copy the element ids and classes Scholar uses, not its full markup.
// Usage: node test/browser.js [folder for screenshots]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EXT = path.resolve(__dirname, '../extension');
const shots = process.argv[2];
const ALICE = '13246485469093906211';
const MAYO = '18289645485312725767';

const result = (cid, href, title, byline) => `
  <div class="gs_r gs_or gs_scl" data-cid="${cid}"><div class="gs_ri">
    <h3 class="gs_rt"><a id="${cid}" href="${href}">${title}</a></h3>
    <div class="gs_a">${byline}</div>
    <div class="gs_rs">… the claims at issue are drawn to a patent-ineligible concept …</div>
    <div class="gs_fl gs_flb"><a href="#">Save</a> <a href="#">Cite</a> <a href="#">Cited by 100</a></div>
  </div></div>`;
const style = `<style>body{font:13px Arial;margin:30px 150px}.gs_rt{font:17px Arial;margin:0}.gs_a{color:#006621}.gs_r{margin-bottom:26px;width:620px}.gs_fl a{margin-right:12px}a{color:#1a0dab;text-decoration:none}</style>`;
const RESULTS = `<!doctype html><title>patent eligible - Google Scholar</title>${style}
  ${result('aa', `/scholar_case?case=${ALICE}&amp;q=x&amp;hl=en`, '<b>Alice</b> Corp. v. CLS Bank…', '134 S. Ct. 2347, 573 US 208, 189 L. Ed. 2d 296&nbsp;- Supreme Court, 2014 - Google Scholar')}
  ${result('bb', `/scholar_case?case=${MAYO}`, 'Mayo Collaborative Services v. Prometheus Laboratories, Inc.', '132 S. Ct. 1289, 566 US 66 - Supreme Court, 2012 - Google Scholar')}
  ${result('cc', 'https://example.com/article', 'An article, not a case', 'J Smith - Law Review, 2015')}`;
const CASE = `<!doctype html><title>Alice Corp. v. CLS Bank Intern., 134 S. Ct. 2347 - Supreme Court 2014 - Google Scholar</title>${style}
  <div id="gsl_reference">Alice Corp. v. CLS Bank Intern., 134 S. Ct. 2347 - Supreme Court 2014</div>
  <div id="gs_opinion"><center><h3 id="gsl_case_name">ALICE CORPORATION PTY. LTD., Petitioner v. CLS BANK INTERNATIONAL et al.</h3></center>
  ${'<p>The patents at issue in this case disclose a computer-implemented scheme.</p>'.repeat(60)}</div>`;
const BLOCKED = '<!doctype html><title>https://scholar.google.com/scholar_case</title><p>Our systems have detected unusual traffic.</p>';

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'casebook-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1000, height: 700 },
    deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  const errors = [];
  ctx.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  try {
    await ctx.route('https://scholar.google.com/**', (route) => {
      const url = route.request().url();
      const page = url.includes('blocked') ? BLOCKED : url.includes('/scholar_case') ? CASE : RESULTS;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: page });
    });
    const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
    const base = `chrome-extension://${new URL(sw.url()).host}`;
    const lib = () => sw.evaluate(async () => (await chrome.storage.local.get('library')).library);
    const until = async (check, what) => {
      for (let i = 0; i < 50; i++) {
        if (await check()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out: ${what}`);
    };
    const shot = (page, name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });

    // Results page
    const results = await ctx.newPage();
    await results.goto('https://scholar.google.com/scholar?q=patent+eligible');
    const buttons = results.locator('.cbk-btn');
    await buttons.first().waitFor();
    assert.equal(await buttons.count(), 2, 'only the two cases get a button');

    await buttons.first().click();
    const find = results.getByRole('combobox');
    await find.fill('Patents > Eligibility > Abstract ideas');
    await find.press('Enter');
    await until(async () => (await buttons.first().textContent()) === 'Abstract ideas', 'button shows topic');
    let saved = (await lib()).cases[ALICE];
    assert.equal(saved.cite, '134 S. Ct. 2347, 573 US 208, 189 L. Ed. 2d 296');
    assert.equal(saved.court, 'Supreme Court');
    assert.equal(saved.year, '2014');
    assert.equal(saved.title, 'Alice Corp. v. CLS Bank…');

    await results.getByRole('textbox', { name: 'Note' }).fill('Two-step test');
    await results.keyboard.press('Escape'); // closing saves a note still being typed
    await until(async () => (await lib()).cases[ALICE].note === 'Two-step test', 'note saved');
    assert.equal(await find.count(), 0);

    // Subtopic button, then keyboard selection
    await buttons.nth(1).click();
    await results.getByRole('option', { name: 'Eligibility' }).first().hover();
    await results.getByRole('button', { name: 'Add subtopic under Eligibility' }).click();
    await results.getByPlaceholder('New topic under Eligibility').fill('Laws of nature');
    await results.keyboard.press('Enter');
    await until(async () => (await buttons.nth(1).textContent()) === 'Laws of nature', 'subtopic');
    await results.getByRole('combobox').fill('abstract');
    await results.keyboard.press('Enter');
    await until(async () => (await buttons.nth(1).textContent()) === '2 topics', 'second topic');
    await shot(results, 'results');

    // Remove and undo inside the picker
    await results.getByRole('button', { name: 'Remove bookmark' }).click();
    await until(async () => !(await lib()).cases[MAYO], 'removed');
    await results.getByRole('button', { name: 'Undo remove' }).click();
    await until(async () => (await lib()).cases[MAYO]?.topics.length === 2, 'undone');

    // Case page completes the shortened title, and its button works after scrolling
    const page = await ctx.newPage();
    await page.goto(`https://scholar.google.com/scholar_case?case=${ALICE}&q=x`);
    await until(async () => (await lib()).cases[ALICE].title === 'Alice Corp. v. CLS Bank Intern.', 'title completed');
    await page.mouse.wheel(0, 900);
    await page.locator('.cbk-page').click();
    await page.getByRole('combobox').waitFor();
    await shot(page, 'case');
    const box = await page.getByRole('dialog').boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 700 && box.x + box.width <= 1000, 'picker is on screen');

    // Google's block page gets no button
    const blocked = await ctx.newPage();
    await blocked.goto(`https://scholar.google.com/scholar_case?case=${ALICE}&blocked=1`);
    await blocked.waitForTimeout(1000);
    assert.equal(await blocked.locator('.cbk-btn').count(), 0, 'no button on the block page');
    await blocked.close();

    // Library
    const library = await ctx.newPage();
    await library.goto(`${base}/library.html`);
    assert.equal(await library.locator('.case').count(), 3);
    await library.getByRole('button', { name: 'New topic' }).click();
    await library.getByRole('textbox', { name: 'Name' }).fill('Contracts');
    await library.getByRole('button', { name: 'Create topic' }).click();
    const contracts = library.locator('.topic', { hasText: 'Contracts' });
    await contracts.waitFor();
    await shot(library, 'library');

    // Drag a case to another topic, then a topic above another
    await library.locator('.case', { hasText: 'Alice' }).dragTo(contracts);
    await until(async () => {
      const l = await lib();
      return Core(l, l.cases[ALICE].topics) === 'Contracts';
    }, 'case moved');
    await contracts.dragTo(library.locator('.topic', { hasText: 'Patents' }), { targetPosition: { x: 60, y: 3 } });
    await until(async () => (await lib()).topics.filter((t) => !t.parent)[0].name === 'Contracts', 'topic reordered');

    // The picker stays open while the outline redraws beneath it
    await library.locator('.case', { hasText: 'Alice' }).hover();
    await library.getByRole('button', { name: /Edit topics and note for Alice/ }).click();
    await library.getByRole('option', { name: 'Patents' }).first().click();
    await until(async () => (await lib()).cases[ALICE].topics.length === 2, 'topic added in library');
    assert.equal(await library.getByRole('combobox', { name: /Find or create/ }).count(), 1);
    await library.keyboard.press('Escape');

    await library.getByRole('searchbox').fill('two-step');
    assert.equal(await library.locator('.case').count(), 2);
    await library.getByRole('searchbox').fill('');

    // Delete keeps cases; Remove can be undone
    await library.locator('.topic', { hasText: 'Patents' }).hover();
    await library.getByRole('button', { name: 'Delete Patents' }).click();
    assert.match(await library.locator('#delete-text').textContent(), /3 subtopics.*1 case filed only here/);
    await library.getByRole('button', { name: 'Delete topic' }).click();
    await library.locator('.topic', { hasText: 'Unfiled' }).waitFor();
    await library.locator('.case', { hasText: 'Mayo' }).hover();
    await library.getByRole('button', { name: /Remove Mayo/ }).click();
    await until(async () => !(await lib()).cases[MAYO], 'case removed');
    await library.getByRole('button', { name: 'Undo' }).click();
    await until(async () => !!(await lib()).cases[MAYO], 'case restored');
    await until(async () => (await buttons.nth(1).textContent()) === 'Unfiled', 'open Scholar tab updated');

    // Export, wipe, import
    const [download] = await Promise.all([
      library.waitForEvent('download'),
      library.getByRole('button', { name: 'Export' }).click(),
    ]);
    const file = path.join(profile, 'backup.json');
    await download.saveAs(file);
    const before = await lib();
    await sw.evaluate(() => chrome.storage.local.remove('library'));
    await library.getByText('No topics yet').waitFor();
    await library.locator('#file').setInputFiles(file);
    await library.locator('#toast', { hasText: 'Added 1 topic and 2 cases' }).waitFor();
    assert.deepEqual({ ...(await lib()), recent: [] }, { ...before, recent: [] });

    // Side panel width
    await library.setViewportSize({ width: 360, height: 640 });
    assert.ok(await library.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits the side panel');
    await library.locator('.case').first().hover();
    await shot(library, 'panel');

    assert.deepEqual(errors, []);
    console.log('Browser test passed');
  } finally {
    await ctx.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

function Core(lib, ids) {
  return ids.map((id) => lib.topics.find((t) => t.id === id).name).join();
}
