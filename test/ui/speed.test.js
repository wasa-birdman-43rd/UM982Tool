// 描画の重さ：20 Hzの出力が600秒ぶんたまった状態で，1回の描画（見えている枠の全部）の計算の時間を測る．長く流しても，部品とメモリが増え続けない
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 描画は100 msごとの setInterval．その中身の時間を times にためる */
const INIT = () => { window.times = []; const real = window.setInterval; window.setInterval = (fn, ms, ...rest) => real(ms === 100 ? () => { const a = performance.now(); fn(); times.push(performance.now() - a); } : fn, ms, ...rest); };
/* 画面が計算に使った時間[ms]．スクリプトと，枠の配置．混んだPCで順番を待たされた時間は入らない */
const used = async () => (await cdp.send('Performance.getMetrics')).metrics.reduce((sum, m) => sum + (['ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'].includes(m.name) ? m.value * 1000 : 0), 0);
let ui, p, cdp;
before(async () => {
  ui = await open({ size: [1920, 1080], init: INIT, boot: 'window.src = hand(); APP.boot({ source: src }).then(() => { for (const k of ["GPGGA", "GPRMC", "GPGST", "UNIHEADINGA"]) src.machine.per[k] = 0.05; src.feed("ok", 600); });' });
  p = ui.page;
  cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable', { timeDomain: 'threadTicks' });
  await p.waitForFunction(() => window.times.length > 2 && APP.rx.series('hdg').length === 12000);
});
after(() => ui.close());

for (const [id, bands] of [['std'], ['head'], ['corr'], ['conf'], ['std', ['hdg', 'pitch', 'hs', 'ps', 'len', 'alt', 'sh', 'q', 'age', 'cn']]]) {
  test(`${id}${bands ? ' 全部の段' : ''}：時系列10分で，1回の描画の計算が30 ms以内（平均）`, async (c) => {
    await p.evaluate(([id, bands]) => { APP.act('layout', id); APP.view.span = 600; if (bands) APP.view.bands = bands; }, [id, bands]);
    await sleep(200);
    const before = await used();
    const [t, ms] = await p.evaluate(async () => {
      times.length = 0;
      const from = performance.now(), run = setInterval(() => src.lines(src.machine.step(0.05)), 50);
      do await new Promise((r) => setTimeout(r, 2500)); while (times.length < 10 && performance.now() - from < 20000); // 1回で済む．混んだPCでは，10回描くまで続ける
      clearInterval(run);
      return [times.sort((a, b) => a - b), performance.now() - from];
    });
    const mean = (await used() - before) / t.length; // 受信の計算も入る
    c.diagnostic(`計算の平均 ${mean.toFixed(1)} ms．かかった時間は，中央値 ${t[t.length >> 1].toFixed(1)} ms，最大 ${t.at(-1).toFixed(1)} ms，${t.length}回`);
    A.ok(t.length >= 10 && t.length <= ms / 100 + 2, `毎秒10回まで：${t.length}`);
    A.ok(mean > 0 && mean < 30, `${mean}`);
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
