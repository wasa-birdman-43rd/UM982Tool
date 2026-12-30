// 版の情報の「ライセンス」：LICENSE と THIRD_PARTY_LICENSES.txt の全部を，選んだときだけ読み，キーで送れて，Escで閉じる
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { open } = require('./_page.js');

const ROOT = path.join(__dirname, '../..'), read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
const WHOLE = `${read('LICENSE')}\n${'='.repeat(78)}\n\n${read('THIRD_PARTY_LICENSES.txt')}`.trimEnd();
/* 送る動きが止まるまで待ち，止まった所を返す．なめらかに動くので，動いている間のキーは，ブラウザが捨てることがある */
const rest = (p) => p.evaluate(() => new Promise((done) => {
  const n = document.querySelector('#ask .long');
  let last = -1, same = 0;
  (function look() { same = n.scrollTop === last ? same + 1 : 0; last = n.scrollTop; if (same < 12) requestAnimationFrame(look); else done({ top: last, end: n.scrollHeight - n.clientHeight }); })();
}));
const focus = (p) => p.evaluate(() => document.activeElement.className);

/* 版の情報から開き，全部のキーを試して，閉じる */
async function walk(p) {
  await p.evaluate(() => { APP.act('about'); });
  A.deepEqual(await p.locator('#ask button').allTextContents(), ['ライセンス', '閉じる']);
  A.equal(await p.evaluate(() => document.activeElement.textContent), '閉じる'); // Enterを押した人は，前と同じに閉じる
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#ask .long');
  A.equal(await p.locator('#ask h2').textContent(), 'ライセンス');
  A.ok((await p.locator('#ask .long').textContent()) === WHOLE, '元のファイルと違う');
  let from = 0;
  for (const key of ['ArrowDown', 'PageDown', 'Space']) { // 開いてすぐ送れる
    await p.keyboard.press(key);
    const { top, end } = await rest(p);
    A.ok(top > from && top < end, `${key} ${from}→${top}`);
    from = top;
  }
  await p.keyboard.press('End');
  const { top, end } = await rest(p);
  A.ok(end > 10000 && top > end - 2, `${top} ${end}`);
  await p.keyboard.press('Home');
  A.equal((await rest(p)).top, 0);
  A.equal(await focus(p), 'long');
  await p.keyboard.press('Tab');
  A.equal(await focus(p), 'btn');
  await p.keyboard.press('Tab');
  A.equal(await focus(p), 'long');
  await p.keyboard.press('F5'); // 後ろの画面には届かない
  await p.keyboard.press('Escape');
  A.equal(await p.locator('#ask').count(), 0);
}

test('exeと同じ開き方（ファイル）：選ぶまで読まず，2回目は読み直さない', async () => {
  const ui = await open(), page = await ui.browser.newPage({ viewport: { width: 1366, height: 768 } }), asked = [], errors = [];
  try {
    page.on('request', (r) => { if (r.url().endsWith('/licenses.js')) asked.push(r.url()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(ROOT, 'web/index.html')).href);
    await page.waitForFunction(() => APP.rx && APP.rx.lines > 20);
    await page.evaluate(() => { APP.act('about'); });
    await page.keyboard.press('Escape');
    A.equal(asked.length, 0);
    await walk(page);
    await walk(page);
    A.equal(asked.length, 1);
    A.deepEqual(errors, []);
  } finally { await ui.close(); }
});

test('文字の大きさ18と，3つの配色と，狭い窓：窓からはみ出さず，字が読める', async () => {
  for (const [w, h] of [[1024, 600], [1440, 860]]) {
    const ui = await open({ size: [w, h] }), p = ui.page;
    try {
      await p.evaluate(() => PREFS.set('look.text', 18));
      for (const theme of ['std', 'contrast', 'dark']) {
        await p.evaluate((t) => { PREFS.set('look.theme', t); APP.act('about'); }, theme);
        await p.locator('#ask button', { hasText: 'ライセンス' }).click();
        await p.waitForSelector('#ask .long');
        const got = await p.evaluate(() => {
          const n = document.querySelector('#ask .long'), box = n.parentNode.getBoundingClientRect(), css = getComputedStyle(n), lum = (s) => { const [r, g, b] = s.match(/\d+/g).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const [a, b] = [lum(css.color), lum(css.backgroundColor)].sort((x, y) => y - x);
          return { inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight, wide: n.scrollWidth - n.clientWidth, tall: n.getBoundingClientRect().height / innerHeight, ratio: (a + 0.05) / (b + 0.05) };
        });
        A.deepEqual([got.inside, got.wide], [true, 0], `${w}×${h} ${theme}`);
        A.ok(got.tall > 0.5 && got.ratio >= 7, `${w}×${h} ${theme} ${JSON.stringify(got)}`);
        await p.keyboard.press('Escape');
      }
      A.deepEqual(ui.errors, []);
    } finally { await ui.close(); }
  }
});

test('文書を読めないとき：理由を出し，閉じられる', async () => {
  const ui = await open({ swap: { 'licenses.js': () => '' } }), p = ui.page;
  try {
    await p.evaluate(() => { APP.act('about'); });
    await p.locator('#ask button', { hasText: 'ライセンス' }).click();
    A.equal(await p.locator('#ask .long').textContent(), 'licenses.jsを読めません');
    await p.keyboard.press('Escape');
    A.equal(await p.locator('#ask').count(), 0);
  } finally { await ui.close(); }
});
