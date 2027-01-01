// 色の意味（docs/UI.md）：正常の緑は状態の欄だけ，注意と異常は行の全部．時系列は，青が主，朱が副，緑が2本を組み合わせて出した値
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const OK = 'rgb(217, 239, 220)', WARN = 'rgb(255, 240, 184)', BAD = 'rgb(255, 217, 214)', NONE = 'rgba(0, 0, 0, 0)';
const BLUE = 'rgb(0, 80, 180)', RED = 'rgb(208, 64, 0)', GREEN = 'rgb(0, 112, 74)';
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: 'window.src = hand(); APP.boot({ source: src });' }); p = ui.page; });
after(() => ui.close());
/* 診断の6行．状態の字と，3つの欄の地 */
const rows = async () => { await sleep(250); return p.locator('#diag tr:has(td)').evaluateAll((all) => all.map((r) => [r.children[1].textContent, ...[...r.children].map((c) => getComputedStyle(c).backgroundColor)])); };
const WANT = { 正常: [NONE, OK, NONE], 注意: [WARN, WARN, WARN], 異常: [BAD, BAD, BAD], '—': [NONE, NONE, NONE] };

test('診断：正常は状態の欄だけ緑．悪くなったら，緑が残らず，行の全部が黄か赤．戻れば緑', async () => {
  for (const [scene, sec, st] of [['ok', 41, '正常'], ['weak', 23, '注意'], ['noslave', 23, '異常'], ['ok', 23, '正常']]) {
    await p.evaluate(([s, n]) => src.feed(s, n), [scene, sec]);
    const seen = await rows();
    A.equal(seen[3][0], st, `${scene} 副アンテナ`);
    for (const [word, ...ground] of seen) A.deepEqual(ground, WANT[word], `${scene} ${word}`);
  }
});
test('時系列：右の値の色と，線の色が同じ意味', async () => {
  await p.evaluate(() => { // 時系列の図に引いた線の色を控える
    window.drawn = [];
    const real = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...a) { if (this.canvas.closest('#p-series')) drawn.push(this.strokeStyle); return real.apply(this, a); };
  });
  const hex = { [BLUE]: '#0050b4', [RED]: '#d04000', [GREEN]: '#00704a' };
  for (const [ids, values, lines] of [
    [['hdg', 'pitch'], [GREEN, GREEN], [GREEN]], [['hs', 'ps'], [GREEN, GREEN], [GREEN]], [['len', 'alt'], [GREEN, BLUE], [GREEN, BLUE]],
    [['sh', 'q'], [BLUE, BLUE], [BLUE]], [['cn'], [BLUE, RED], [BLUE, RED]], [['age'], [BLUE], []], // 補正データがないので，補正の古さの線はない
  ]) {
    await p.evaluate((x) => { PREFS.set('graph.bands.std', x); src.feed('ok', 1); }, ids);
    await sleep(250);
    await p.evaluate(() => { drawn.length = 0; src.feed('ok', 1); });
    await sleep(250);
    A.deepEqual(await p.locator('#p-series .band p').evaluateAll((a) => a.map((n) => getComputedStyle(n).color)), values, ids.join());
    A.deepEqual([...new Set(await p.evaluate(() => drawn))].sort(), lines.map((c) => hex[c]).sort(), `${ids} 線`);
  }
});
test('時系列のヘルプ：主か副の色か，配色を変えている間は，色の名前を書かない', async () => {
  const read = async (id, v) => { await p.evaluate(([k, x]) => k && PREFS.set(k, x), [id, v]); await p.mouse.move(1, 5); await p.locator('#p-series > h2 > span').hover(); await p.locator('#tip').waitFor(); const s = await p.locator('#tip').textContent(); await p.evaluate((k) => k && PREFS.reset(k), id); return s; };
  A.match(await read(), /（緑は，主と副の2本から求めた値）/);
  for (const [id, v] of [['look.main', '#004d40'], ['look.sub', '#006400'], ['look.theme', 'dark']]) { const s = await read(id, v); A.match(s, /値の移り変わり/); A.doesNotMatch(s, /緑/, id); }
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
