/* poll() の返事が遅れたとき．本物の SRC.poller と SRC.serial を使い，返事を遅らせられるapiにつなぐ */
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const BOOT = `
const ok = { ok: true, error: '' }, off = { on: false, path: '', bytes: 0 };
window.now = { state: 'closed', opens: 0, port: null, baud: null, error: '', dropped: 0, rec: off };
window.calls = [];
window.gate = null; // あれば，聞いたときの答えを，開くまで持っておく
window.api = { load: async () => ({ port: { device: 'COM3', id: 'A' } }), save: async () => ok, info: async () => ({ version: '1.2.3' }), prefs: async () => ok, ports: async () => [{ device: 'COM3', name: 'CH340', id: 'A' }],
  open: async () => { now = { ...now, state: 'open', opens: now.opens + 1, port: 'COM3', baud: 115200 }; return { ...ok, baud: 115200 }; }, close: async () => { now = { ...now, state: 'closed' }; return ok; }, write: async () => ok,
  poll: async () => { const p = { ...now, lines: [], t: [], rtcm: [], now: performance.now(), corr: { state: 'closed', error: '' } }; if (gate) await gate; return p; },
  record: async (on) => { calls.push(on); const { rec } = now; now = { ...now, rec: on ? { on: true, path: 'C:/log/a.log', bytes: 5 } : off }; return { ...ok, path: on ? now.rec.path : rec.path, bytes: 0 }; } };
window.hold = (ms) => { window.gate = new Promise((done) => setTimeout(() => { window.gate = null; done(); }, ms)); };
APP.boot({ api });`;
let ui, p;
before(async () => { ui = await open({ boot: BOOT }); p = ui.page; await p.waitForFunction(() => document.querySelector('#port').textContent.startsWith('COM3')); await p.keyboard.press('F2'); await p.waitForFunction(() => APP.link.state === 'open'); });
after(() => ui.close());
/* 記録の欄に出た字の頭を，替わるたびに残す */
const watch = () => p.evaluate(() => { const node = document.querySelector('#s-rec'), read = () => (node.hidden ? '' : node.textContent.replace(/[\d:. ].*/, '')); window.seen = [read()]; new MutationObserver(() => { if (read() !== seen.at(-1)) seen.push(read()); }).observe(node, { attributes: true, childList: true, characterData: true, subtree: true }); });

test('記録を始めたときに返事が遅れても，始める前の結果で「記録終了」にしない．止めると，止まる', async () => {
  await watch();
  await p.evaluate(() => hold(900)); // 0.5秒を過ぎると，前の結果のまま，時計だけが進む
  await sleep(120);
  await p.keyboard.press('F3');
  await sleep(1500);
  A.deepEqual(await p.evaluate(() => [seen, APP.rec.on, APP.recEnd, calls]), [['', '記録'], true, null, [true]]);
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length === 2);
  await sleep(300);
  A.deepEqual(await p.evaluate(() => [seen, APP.rec.on, calls, document.querySelector('#s-rec').className]), [['', '記録', '記録終了'], false, [true, false], '']);
});

test('始めた記録が，聞く前に終わっていたら，始めたあとに聞いた結果で「記録終了」にする', async () => {
  await p.evaluate(() => { const { record } = api; api.record = async (on) => { const r = await record(on); now = { ...now, rec: { on: false, path: '', bytes: 0 }, error: '記録を止めました．空き容量なし' }; api.record = record; return r; }; hold(900); });
  await sleep(120);
  await p.keyboard.press('F3');
  await sleep(1500);
  A.deepEqual(await p.evaluate(() => [seen.at(-1), APP.rec.on, document.querySelector('#s-rec').className]), ['記録終了', false, 'x']);
  A.deepEqual(ui.errors, []);
});
