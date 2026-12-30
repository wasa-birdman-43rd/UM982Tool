// 枠の配置：仕切り線，最大化，差し替え，閉じる，保存と復元，登録されていない枠
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 偽のAPI．保存した設定は saves にたまる */
const API = (saved) => `window.saves = []; window.src = hand();
window.api = { load: async () => (${JSON.stringify(saved)}), save: async (s) => { saves.push(s); return { ok: true, error: '' }; }, ports: async () => [], info: async () => ({ version: '1.2.3' }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
APP.boot({ source: src, api }).then(() => src.feed('ok', 3));`;
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: API({}) }); p = ui.page; await p.locator('#p-nav').waitFor(); await sleep(150); });
after(() => ui.close());
const box = (id) => p.locator(`#p-${id}`).boundingBox();
const drag = async (key, dx, dy) => {
  const g = await p.locator(key).boundingBox(), x = g.x + g.width / 2, y = g.y + g.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await p.mouse.move(x + dx / 2, y + dy / 2);
  await sleep(120); // 途中で描き直させる
  await p.mouse.move(x + dx, y + dy);
  await p.mouse.up();
};
const menu = async (id, item) => { await p.click(`#p-${id} h2`, { button: 'right', position: { x: 20, y: 8 } }); await p.locator('.pop').getByText(item, { exact: true }).click(); };
const shown = () => p.locator('.p:not([hidden])').evaluateAll((a) => a.map((n) => n.id.slice(2)).sort());
const STD = ['console', 'diag', 'heading', 'level', 'message', 'nav', 'series', 'sky'];

test('はじめの大きさは，見本と同じ', async () => {
  // docs/ui/mock.html の grid の値：左264，右336，間隔4．行は 190，222と172，262と236
  const want = { message: [4, 58, 264, 582], diag: [4, 644, 264, 190], level: [272, 58, 824, 222], series: [272, 284, 824, 374], console: [272, 662, 824, 172], heading: [1100, 58, 336, 262], sky: [1100, 324, 336, 236], nav: [1100, 564, 336, 270] };
  for (const [id, [x, y, width, height]] of Object.entries(want)) A.deepEqual(await box(id), { x, y, width, height }, id);
});
test('仕切り線：ドラッグした分だけ動き，隣だけが変わる', async () => {
  const a = await box('level'), b = await box('series'), c = await box('console');
  await drag('.gut.h >> nth=1', 0, 60);
  A.deepEqual([(await box('level')).height, (await box('series')).height, (await box('series')).y], [a.height + 60, b.height - 60, b.y + 60]);
  A.deepEqual(await box('console'), c);
  const w = await box('heading');
  await drag('.gut.v >> nth=1', -50, 0);
  A.deepEqual([(await box('heading')).width, (await box('level')).width], [w.width + 50, a.width - 50]);
  // 端まで引いても，なくならない
  await drag('.gut.h >> nth=1', 0, 700);
  const s = await box('series');
  A.equal(s.height, 44);
  await drag('.gut.h >> nth=1', 0, -400);
});
test('最大化：見出しのダブルクリックで広がり，もう一度で戻る', async () => {
  const before = await box('series');
  await p.dblclick('#p-series h2 span');
  A.deepEqual(await box('series'), { x: 4, y: 58, width: 1432, height: 776 });
  A.deepEqual(await shown(), ['series']);
  A.equal(await p.locator('.gut').count(), 0);
  await p.dblclick('#p-series h2 span');
  A.deepEqual(await box('series'), before);
  A.deepEqual(await shown(), STD);
  // 表示メニューの最大化は，最後に押した枠に効く
  await p.click('#p-sky h2');
  await p.locator('#menu span').nth(1).click();
  await p.click('.pop >> text=最大化');
  A.deepEqual(await shown(), ['sky']);
  await p.keyboard.press('Control+Digit1');
  A.deepEqual(await shown(), STD);
});
test('差し替え：出ている枠どうしは入れ替わる', async () => {
  const a = await box('sky'), b = await box('level');
  await menu('sky', '衛星レベル');
  A.deepEqual([await box('level'), await box('sky')], [a, b]);
  await menu('level', '衛星配置');
  A.deepEqual([await box('level'), await box('sky')], [b, a]);
});
test('閉じる：残りの枠が場所を埋め，ウィンドウメニューから元の順に戻る', async () => {
  await menu('sky', '閉じる');
  A.deepEqual(await shown(), STD.filter((x) => x !== 'sky'));
  const h = await box('heading'), n = await box('nav');
  A.deepEqual([h.y, h.y + h.height + 4, n.y + n.height], [58, n.y, 834]);
  await p.locator('#menu span').nth(5).click();
  await p.click('.pop >> text=衛星配置');
  A.deepEqual(await shown(), STD);
  const s = await box('sky');
  A.ok((await box('heading')).y < s.y && s.y < (await box('nav')).y);
});
test('配置ごとに保存し，次の起動で復元する．パスワードは書かない', async () => {
  await p.keyboard.press('Control+Digit2');
  await p.locator('#p-series canvas').click({ button: 'right', position: { x: 200, y: 100 } });
  await p.locator('.pop').getByText('標高', { exact: true }).click();
  await p.click('[data-help="series.span"]');
  await p.click('.pop >> text=2 min');
  await p.fill('#base', '123.4');
  await p.evaluate(() => { APP.set.corr = { host: 'a', password: 'x', user: 'u' }; APP.save(); });
  await sleep(500);
  const saved = await p.evaluate(() => saves.at(-1));
  A.deepEqual([saved.version, saved.layout, saved.base, saved.baud, saved.hints], [1, 'head', 1.234, 'auto', true]);
  A.deepEqual(saved.layouts.head.bands, ['hdg', 'pitch', 'hs', 'len', 'alt']);
  A.equal(saved.layouts.head.span, 120);
  A.deepEqual(saved.corr, { host: 'a', user: 'u' });
  A.ok(!/pass|pw/i.test(JSON.stringify(saved)), JSON.stringify(saved));
  const next = await open({ size: [1440, 860], boot: API(saved) });
  try {
    await next.page.locator('.band').first().waitFor();
    A.equal(await next.page.locator('#layout').textContent(), '方位');
    A.deepEqual(await next.page.locator('.band > div').allTextContents(), ['方位', 'ピッチ', '方位のσ', '基線長', '標高']);
    A.equal(await next.page.locator('[data-help="series.span"]').textContent(), '2 min');
    A.equal(await next.page.inputValue('#base'), '123.4');
    A.deepEqual(await next.page.locator('#p-series').boundingBox(), await box('series'));
    await next.page.keyboard.press('Control+Digit1');
    A.notEqual((await next.page.locator('#p-level').boundingBox()).height, 222);
    A.deepEqual(next.errors, []);
  } finally { await next.close(); }
});
test('配置を初期状態に戻す', async () => {
  await p.keyboard.press('Control+Digit1');
  A.notEqual((await box('level')).width, 824);
  await p.locator('#menu span').nth(1).click();
  await p.click('.pop >> text=配置を初期状態に戻す');
  A.deepEqual(await box('level'), { x: 272, y: 58, width: 824, height: 222 });
  A.deepEqual(await box('heading'), { x: 1100, y: 58, width: 336, height: 262 });
});
test('仕切り線を端まで引いて枠を最も細くしても，例外が出ず，戻せる', async () => {
  ui.errors.length = 0;
  await drag('.gut.v >> nth=1', 900, 0); // 右の列（方位，衛星配置，測位）
  await sleep(150);
  A.ok((await box('heading')).width < 124); // 方位の値の欄より細い
  await drag('.gut.v >> nth=1', -900, 0);
  await drag('.gut.v >> nth=0', -900, 0);
  await sleep(150);
  A.deepEqual(ui.errors, []);
  await p.locator('#menu span').nth(1).click();
  await p.click('.pop >> text=配置を初期状態に戻す');
  await sleep(150);
  A.equal((await box('heading')).width, 336);
});
test('Tabキーは，見えている順（左の列から，上から下）に枠を回る．入れ替えても，送った位置と入力中の欄は残る', async () => {
  const order = () => p.evaluate(() => [...document.querySelectorAll('.p:not([hidden])')].map((n) => { const b = n.getBoundingClientRect(); return [n.id.slice(2), b.left, b.top]; }));
  for (const key of ['Digit4', 'Digit3', 'Digit2', 'Digit1']) {
    await p.keyboard.press(`Control+${key}`);
    const got = await order();
    A.deepEqual(got.map((x) => x[0]), [...got].sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]), key);
  }
  await p.setViewportSize({ width: 1440, height: 500 });
  // 縮めた窓に枠が合って，送れるようになるまで待つ（決まった時間だけでは，PCが忙しいと足りない）
  await p.waitForFunction(() => { const n = document.getElementById('tree'); return n.scrollHeight - n.clientHeight >= 40; });
  A.equal(await p.evaluate(() => { const n = document.getElementById('tree'); n.scrollTop = 40; return n.scrollTop; }), 40);
  await p.fill('#cmd input', 'MO');
  await menu('diag', '衛星配置');
  A.deepEqual((await order()).map((x) => x[0]).slice(0, 2), ['message', 'sky']);
  A.equal(await p.evaluate(() => document.getElementById('tree').scrollTop), 40);
  await p.click('#cmd input');
  await p.keyboard.press('Control+Digit3');
  await p.keyboard.type('DE');
  A.equal(await p.inputValue('#cmd input'), 'MODE');
  await p.fill('#cmd input', '');
  await p.keyboard.press('Control+Digit1');
  await menu('sky', '診断');
  await p.setViewportSize({ width: 1440, height: 860 });
  await sleep(150);
});
test('窓が小さくなっても収まり，戻すと元の大きさ', async () => {
  const at = async (width, height) => { await p.setViewportSize({ width, height }); await sleep(150); return p.evaluate(() => [...document.querySelectorAll('.p:not([hidden])')].every((n) => { const b = n.getBoundingClientRect(); return b.right <= innerWidth && b.bottom <= innerHeight - 22 && b.width > 100 && b.height >= 40; })); };
  A.equal(await at(1024, 600), true);
  A.equal(await at(2560, 1400), true);
  await at(1440, 860);
  A.deepEqual(await box('series'), { x: 272, y: 284, width: 824, height: 374 });
});
test('登録されていない枠があっても動き，あとから登録した枠は出せる．壊れた枠はほかを止めない', async () => {
  for (const k of [3, 4]) { await p.keyboard.press(`Control+Digit${k}`); await sleep(120); A.ok((await shown()).length >= 3); }
  const drawn = await p.evaluate(async () => {
    window.n = 0;
    APP.pane({ id: 'static', title: '静止試験', mount(el) { el.textContent = 'x'; }, draw() { n++; } });
    APP.pane({ id: 'rtcm', title: 'RTCM', mount() {}, draw() { throw new Error('わざと'); } });
    const wait = () => new Promise((r) => setTimeout(r, 350)), out = [], twice = async () => { const at = n; for (let i = 0; i < 20 && n < at + 2; i++) await wait(); return n - at; }; // 1回の350 msで済む．混んだPCでは，その間に1回しか描けないことがある
    APP.act('layout', 'std'); await wait(); out.push(n); // 見えていないので描かない
    APP.act('show', 'static'); out.push(await twice());
    APP.act('show', 'rtcm'); await wait();
    out.push(await twice());
    return out;
  });
  A.equal(drawn[0], 0);
  A.ok(drawn[1] >= 2 && drawn[1] <= 6, `毎秒10回まで：${drawn}`);
  A.ok(drawn[2] >= 2, `${drawn}`);
  A.deepEqual(ui.errors.filter((e) => !/わざと/.test(e)), []);
});
test('壊れた保存は使わず，はじめの配置にする', async () => {
  const bad = { layout: 'std', base: '50', baud: 1, hints: 'x', layouts: { std: { cols: [1, 2], panes: 'x' }, head: null, corr: { cols: [1, 1, 1], panes: [[['nav', 1], ['nav', 1]], [], []], bands: ['q'], span: 60 }, conf: { cols: [500, 660, 264], panes: [[['config', 776]], [['fields', 776]], [['diag', 776]]], bands: ['hdg'], span: 60, thin: 5 } } };
  const next = await open({ size: [1440, 860], boot: API(bad) });
  try {
    await sleep(200);
    A.deepEqual(await next.page.locator('#p-level').boundingBox(), { x: 272, y: 58, width: 824, height: 222 });
    A.deepEqual(await next.page.evaluate(() => [APP.base, APP.set.baud, APP.set.hints, Object.keys(APP.set.layouts)]), [null, 'auto', true, []]);
    A.deepEqual(next.errors, []);
  } finally { await next.close(); }
});
