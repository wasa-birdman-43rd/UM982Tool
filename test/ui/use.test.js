// 使い勝手：表示倍率，キー，ヘルプの置き場所，仕切り線と基線長の欄
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep, pixels, MOCK } = require('./_page.js');

const HINTS = { 'series.pane': { title: '時系列の枠', what: '試験の文．' }, 'console.raw': { title: '受信文字列', what: '試験の文．'.repeat(20), guide: '試験の文．', src: '試験の文．' } };
let ui, p;
before(async () => { ui = await open({ size: [1366, 768], boot: MOCK, hints: HINTS }); p = ui.page; await sleep(300); });
after(() => ui.close());
const tip = () => p.evaluate(() => { const n = document.getElementById('tip'), r = n && n.isConnected && n.getBoundingClientRect(); return r ? { text: n.textContent, x: r.left, y: r.top, r: r.right, b: r.bottom } : null; });

for (const [zoom, size] of [[1.25, [1093, 614]], [1.5, [911, 512]], [1.75, [1097, 617]]]) {
  test(`表示倍率${zoom * 100}%：図の線はにじまず，方位の枠に要らないスクロールバーが出ない`, async () => {
    const z = await open({ size, zoom, boot: MOCK });
    try {
      await sleep(400);
      const at = await z.page.evaluate(() => [devicePixelRatio, ...['p-level', 'p-series', 'p-sky'].map((id) => { const c = document.querySelector(`#${id} canvas`), r = c.getBoundingClientRect(), d = devicePixelRatio; return { id, box: [r.left * d, r.top * d, r.right * d, r.bottom * d], size: [c.width, c.height] }; })]);
      A.equal(at.shift(), zoom);
      for (const { id, box, size: [w, h] } of at) {
        for (const v of box) A.ok(Math.abs(v - Math.round(v)) < 0.05, `${id} ${box}`); // 端が画面の画素に合う
        A.deepEqual([Math.round(box[2] - box[0]), Math.round(box[3] - box[1])], [w, h], id);
      }
      // 時系列の縦の線．図の下の端に近い，波形のない行で，灰色は決めた色が1画素ずつ
      const img = await pixels(z.page, await z.page.screenshot()), [, { box }] = at, seen = [];
      const y = Math.round(box[1]) + 3;
      for (let x = Math.round(box[0]) + Math.ceil(52 * zoom) + 4; x < box[2] - 92 * zoom - 4; x++) { const c = img.at(x, y); if (c[0] === c[1] && c[1] === c[2] && c[0] < 255) seen.push([x, c[0]]); }
      A.ok(seen.length >= 2, JSON.stringify(seen));
      seen.forEach(([x, c], i) => { A.equal(c, 0xd9, JSON.stringify(seen)); if (i) A.ok(x - seen[i - 1][0] > 10, JSON.stringify(seen)); });
      const [ow, cw, oh, ch] = await z.page.evaluate(() => { const b = document.querySelector('.pane-heading'); return [b.offsetWidth, b.clientWidth, b.offsetHeight, b.clientHeight]; });
      A.deepEqual([ow - cw, oh - ch], [0, 0]);
      A.deepEqual(z.errors, []);
    } finally { await z.close(); }
  });
}
test('時系列：Tabで移ると枠のヘルプ，Enterで段の一覧．Escで戻る', async () => {
  await p.locator('#p-series h2 button').last().focus();
  await p.keyboard.press('Tab');
  A.equal(await p.evaluate(() => document.activeElement === document.querySelector('#p-series canvas')), true);
  A.notEqual(await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');
  await sleep(700);
  A.match((await tip()).text, /^時系列の枠/);
  // そのあとカーソルを乗せれば，その場所の値になる
  const b = await p.locator('#p-series canvas').boundingBox();
  await p.mouse.move(b.x + 200, b.y + 40);
  await p.mouse.move(b.x + 202, b.y + 40);
  await sleep(700);
  A.match((await tip()).text, /^14:18:\d\d/); // 見本の終わりは 14:18:49
  await p.mouse.move(700, 5);
  await p.evaluate(() => document.querySelector('#p-series canvas').focus());
  await p.keyboard.press('Enter');
  const pop = await p.locator('.pop').boundingBox();
  A.ok(Math.abs(pop.x - b.x - 52) <= 1 && Math.abs(pop.y - b.y) <= 1, JSON.stringify([pop, b])); // 図の左上
  await p.keyboard.press('Escape');
  A.equal(await p.evaluate(() => document.activeElement === document.querySelector('#p-series canvas')), true);
});
test('ヘルプ：周りに空きがない大きい項目では，カーソルの隣．端で切れず，カーソルに重ならない', async () => {
  await p.keyboard.press('Escape');
  await p.locator('#p-console h2').dblclick({ position: { x: 60, y: 8 } });
  await sleep(200);
  const b = await p.locator('#raw').boundingBox();
  A.ok(b.width > 1200 && b.height > 500, JSON.stringify(b)); // 最大化した
  for (const [x, y] of [[b.x + 300, b.y + 200], [b.x + b.width - 40, b.y + b.height - 20]]) {
    await p.mouse.move(700, 5);
    await p.mouse.move(x, y, { steps: 3 });
    await sleep(700);
    const t = await tip();
    A.ok(t, 'ヘルプが出ない');
    A.ok(t.x >= 0 && t.y >= 0 && t.r <= 1366 && t.b <= 768, JSON.stringify(t));
    A.ok(t.x > x || t.r < x || t.y > y || t.b < y, `重なる ${JSON.stringify(t)}`);
    A.ok(Math.max(t.x - x, x - t.r, t.y - y, y - t.b) <= 24, `遠い ${JSON.stringify([x, y, t])}`);
  }
  await p.mouse.move(700, 5);
  await p.locator('#p-console h2').dblclick({ position: { x: 60, y: 8 } });
  // キーで移ったときは，前にカーソルがあった場所ではなく，その項目の左上
  await p.locator('#p-series h2').dblclick({ position: { x: 60, y: 8 } });
  await p.evaluate(() => { HELP['series.pane'].what = '試験の文．'.repeat(20); });
  await p.locator('#p-series h2 button').last().focus();
  await p.keyboard.press('Tab');
  await sleep(700);
  const t = await tip(), c = await p.locator('#p-series canvas').boundingBox();
  A.ok(t && t.x - c.x < 24 && t.y - c.y < 24, JSON.stringify([t, c]));
  await p.keyboard.press('Escape');
  await p.locator('#p-series h2').dblclick({ position: { x: 60, y: 8 } });
});
test('方位の枠を最大化しても，値は図の隣', async () => {
  await p.locator('#p-heading h2').dblclick({ position: { x: 60, y: 8 } });
  await sleep(200);
  const [ring, side] = await p.evaluate(() => [document.querySelector('#dial circle'), document.getElementById('hv')].map((n) => { const r = n.getBoundingClientRect(); return [r.left, r.right]; }));
  A.ok(side[0] - ring[1] >= 20 && side[0] - ring[1] <= 60, JSON.stringify([ring, side]));
  await p.locator('#p-heading h2').dblclick({ position: { x: 60, y: 8 } });
});
test('仕切り線：見える隙間の外側2 pxでもつまめる', async () => {
  for (const kind of ['v', 'h']) {
    const hit = await p.evaluate((k) => { const n = document.querySelector(`.gut.${k}`), r = n.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2; return [-1.5, 1.5].map((d) => (k === 'v' ? document.elementFromPoint(d < 0 ? r.left + d : r.right + d, y) : document.elementFromPoint(x, d < 0 ? r.top + d : r.bottom + d)) === n); }, kind);
    A.deepEqual(hit, [true, true], kind);
  }
});
test('基線長の欄：入れられる一番大きい値まで，切れずに見える', async () => {
  const n = p.locator('#base');
  for (const v of ['50.0', '1000.0', '10000.0']) {
    await n.fill(v);
    A.deepEqual(await n.evaluate((e) => e.scrollWidth <= e.clientWidth), true, v);
  }
  await n.fill('50.0');
  await n.press('Enter');
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
