// 描画の重さ：20 Hzの出力が600秒ぶんたまった状態で，1回の描画（見えている枠の全部）の時間を測る．長く流しても，部品とメモリが増え続けない
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 描画は100 msごとの setInterval．その中身の時間を times にためる */
const INIT = () => { window.times = []; const real = window.setInterval; window.setInterval = (fn, ms, ...rest) => real(ms === 100 ? () => { const a = performance.now(); fn(); times.push(performance.now() - a); } : fn, ms, ...rest); };
let ui, p;
before(async () => {
  ui = await open({ size: [1920, 1080], init: INIT, boot: 'window.src = hand(); APP.boot({ source: src }).then(() => { for (const k of ["GPGGA", "GPRMC", "GPGST", "UNIHEADINGA"]) src.machine.per[k] = 0.05; src.feed("ok", 600); });' });
  p = ui.page;
  await p.waitForFunction(() => window.times.length > 2 && APP.rx.series('hdg').length === 12000);
});
after(() => ui.close());

for (const [id, bands] of [['std'], ['head'], ['corr'], ['conf'], ['std', ['hdg', 'pitch', 'hs', 'ps', 'len', 'alt', 'sh', 'q', 'age', 'cn']]]) {
  test(`${id}${bands ? ' 全部の段' : ''}：時系列10分で，1回の描画が30 ms以内（中央値）`, async (c) => {
    await p.evaluate(([id, bands]) => { APP.act('layout', id); APP.view.span = 600; if (bands) APP.view.bands = bands; }, [id, bands]);
    await sleep(200);
    const t = await p.evaluate(async () => { times.length = 0; const run = setInterval(() => src.lines(src.machine.step(0.05)), 50); await new Promise((r) => setTimeout(r, 2500)); clearInterval(run); return times.sort((a, b) => a - b); });
    c.diagnostic(`中央値 ${t[t.length >> 1].toFixed(1)} ms，最大 ${t.at(-1).toFixed(1)} ms，${t.length}回`);
    A.ok(t.length >= 10 && t.length <= 27, `毎秒10回まで：${t.length}`);
    A.ok(t[t.length >> 1] < 30, `${t[t.length >> 1]}`);
    await p.evaluate(() => APP.act('layoutReset'));
  });
}
test('15分流しても，画面の部品と，枠が持つものは増えない', async () => {
  const count = () => p.evaluate(async () => { await new Promise((r) => setTimeout(r, 250)); return [document.querySelectorAll('*').length, document.getElementById('raw').childElementCount]; });
  await p.evaluate(() => APP.act('layout', 'std'));
  await p.evaluate(() => src.feed('ok', 60));
  const a = await count();
  await p.evaluate(() => src.feed("ok", 900));
  const b = await count();
  A.ok(b[0] <= a[0] + 20, `${a} → ${b}`);
  A.ok(b[1] <= 200, `${b}`);
  // 停止して，さかのぼって見ている間も，行は受信の側の上限（2000件）まで
  await p.click('[data-help="console.hold"]');
  await p.evaluate(() => src.feed('ok', 60));
  A.ok((await count())[1] <= 2000);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
