// 見た目の物差し（_look.js）：わざと作った切れ，はみ出し，重なりを見つけること．4つの配置 × 大きさ × 倍率で，1件もないこと
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');
const { ruler, frames, fill, every, none, digest, SIZES } = require('./_look.js');

let ui, p, session;
before(async () => {
  ui = await open({ size: [1440, 860], boot: `window.src = hand(); APP.boot({ source: src }).then(${fill});`, init: frames });
  p = ui.page;
  await p.locator('#p-nav').waitFor();
  session = await p.context().newCDPSession(p);
  await p.evaluate(ruler);
  await sleep(1300);
});
after(() => ui.close());

test('わざと作った不具合を，どこの，何が，何 px，まで言う', async () => {
  A.deepEqual(await p.evaluate(() => ruler.look()), []);
  const got = await p.evaluate(async () => {
    const out = {}, wait = () => new Promise((r) => setTimeout(r, 250)), look = async (name) => { await wait(); out[name] = ruler.look(); };
    const style = async (name, sel, css) => { const n = document.querySelector(sel), before = n.style.cssText; n.style.cssText += css; await look(name); n.style.cssText = before; };
    await style('ツールバー', '#port', ';width:20px;min-width:0;padding:0');
    await style('ステータスバー', '#s-lines', ';max-width:40px');
    await style('横の送り', '#nav', ';min-width:400px');
    await style('見出し', '#p-level h2', ';width:90px');
    await style('重なり', '#hv > div:nth-child(2)', ';margin-top:-12px');
    APP.act('show', 'static');
    await style('升', '#static td.r', ';letter-spacing:99px');
    APP.act('layoutReset');
    const real = PLOT.text;
    PLOT.text = (g, s, x, y, o) => { real(g, s, x - (s === '40' ? 20 : 0), y, o); if (s === '50') real(g, s, x, y + 4, o); }; // 衛星レベルの目盛り：40は左の外へ，50は少しずらして2回
    await look('図');
    PLOT.text = real;
    await look('戻したあと');
    return out;
  });
  const has = (name, ...all) => { for (const re of all) A.ok(got[name].some((s) => re.test(s)), `${name}：${re} がない\n${got[name].join('\n')}`); };
  has('ツールバー', /^tb「デモ」 6 px足りない$/); // 12 pxの2文字に，枠線の内側18 px
  has('ステータスバー', /^sb「\d+ 行 エラー 0」 [\d.]+ px足りない$/);
  has('横の送り', /^p-nav 横に送る [\d.]+ px（中身400，枠\d+）$/);
  has('見出し', /^p-level「主 \d+」 横に[\d.]+ px切れる$/, /^p-level「dB-Hz」 横に[\d.]+ px切れる$/);
  has('重なり', /^p-heading「方位」と「σ」が重なる（横[\d.]+ px，縦[\d.]+ px）$/);
  has('升', /^p-static「[-\d.]+」 [\d.]+ px足りない$/);
  has('図', /^p-level「40」 横に[\d.]+ px切れる$/, /^p-level「50」と「50」が重なる（横[\d.]+ px，縦[\d.]+ px）$/);
  A.deepEqual(got['戻したあと'], []);
  // 同じところの同じ字は，大きさごとの長さを並べて1行にする．Windowsの注釈（1件4096バイト）に入れるため
  A.deepEqual(digest([['標準 1366×768 100%', 'p-nav「水平 σ」 3 px足りない'], ['標準 1024×600 125%', 'p-nav「水平 σ」 4.2 px足りない'], ['方位 1024×600 125%', 'p-diag 横に送る 1 px（中身251，枠250）']]),
    ['p-nav「水平 σ」 足りない：標準 1366×768 100%（3 px），標準 1024×600 125%（4.2 px）', 'p-diag 横に送る （中身251，枠250）：方位 1024×600 125%（1 px）']);
  A.throws(() => none([['標準', 'p-nav「水平 σ」 3 px足りない']]), /1種類\np-nav「水平 σ」 足りない：標準（3 px）/);
});
test('4つの配置 × 大きさ × 倍率：字の切れ，横の送り，はみ出し，重なりが1件もない', async () => {
  const { bad, count } = await every(p, session);
  none(bad);
  A.ok(count > 100 * 4 * SIZES.length, String(count)); // 1つの画面で，見出しと表だけでも100か所を超える
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
