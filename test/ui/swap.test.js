// 枠の差し替えと幅：どの組でも，横に送らずに全部の列が見え，表の字が切れない．コンソールは，折り返さずに流れる字なので除く
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');
const { ruler, frames, fill, swaps, widths } = require('./_look.js'); // Windowsのexeの試験（test/windows/look.js）と同じもの

const BOOT = `window.src = hand(); APP.boot({ source: src }).then(${fill});`;
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: BOOT, init: frames }); p = ui.page; await p.locator('#p-nav').waitFor(); await p.evaluate(ruler); await sleep(200); });
after(() => ui.close());

// 1024×600は窓の一番小さい大きさ，911×512は1366×768の150%
for (const [w, h] of [[1440, 860], [1366, 768], [1024, 600], [911, 512]]) test(`差し替えの総当たり：${w}×${h}`, async () => {
  await p.setViewportSize({ width: w, height: h });
  await sleep(150);
  const { n, bad, tight } = await swaps(p);
  A.equal(n, (8 + 6 + 7 + 5) * 14); // 4つの配置の枠の数と，ほかの14枠
  A.deepEqual(bad, []);
  if (w >= 1024) A.equal(tight, 0); else A.ok(tight < 30, String(tight)); // 911では，3列に要る幅が，どうしても窓に入らない組がある（docs/OPEN.md）
});
test('表のある枠は，要る幅から上のどの幅でも，縦のスクロールバーがあっても，横に送らずに見える', async () => {
  await p.setViewportSize({ width: 1440, height: 860 });
  A.deepEqual(await widths(p), []);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
