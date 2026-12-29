// 環境設定「補正データ」の効き目．画面は test/ui/_page.js で開く．つなぎ直しと待つ時間は，Pythonの試験（127.0.0.1の偽の配信局）で見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { effects } = require('./_run.js');
const { open, sleep } = require('../ui/_page.js');

const told = (id) => async (ui) => { const last = (await ui.calls('prefs')).at(-1); return last && Object.hasOwn(last[0], id) ? last[0][id] : 'なし'; };
const py = (id, value, name) => ({ value, was: 'なし', now: value, see: told(id), py: `test_ntrip.PrefsTest.${name}` });
/* RTCM規格書の1005の例 */
const REF = [0xd3, 0x00, 0x13, 0x3e, 0xd7, 0xd3, 0x02, 0x02, 0x98, 0x0e, 0xde, 0xef, 0x34, 0xb4, 0xbd, 0x62, 0xac, 0x09, 0x41, 0x98, 0x6f, 0x33, 0x36, 0x0b, 0x98];
const corr = (more) => ({ state: 'open', kind: 'ntrip', name: 'TEST', bytes: 25, sent: 25, rate: 5, age: 0, sent_age: 0, rtcm: true, error: '', ...more });
/* 12秒前に，1つの枠が届いてから，何も来ていない */
const late = (ui) => ui.ev(([ref, c]) => { APP.act('layout', 'corr'); APP.mon.reset(); APP.mon.push(new Uint8Array(ref), 1000); APP.poller.onStatus({ now: 13000, state: 'closed', corr: c }); }, [REF, corr({ rate: 0, age: 12, sent_age: 12 })]);
const stages = (ui) => ui.ev(() => ['caster', 'pc', 'um982'].map((id) => document.querySelector(`#stages tr[data-help="corr.${id}"]`).className));
const field = (ui) => ui.text('#p-corr tr[data-help="corr.gga"] button');
/* 欄に出ている値と，つなぐときに渡る値 */
const given = async (ui) => { await ui.ev(() => APP.act('corr')); return [await field(ui), (await ui.calls('corr_open')).at(-1)[0].gga]; };
const host = async (ui) => {
  await ui.ev((c) => { APP.act('layout', 'corr'); APP.poller.onStatus({ now: 1000, state: 'closed', corr: c }); }, corr({ state: 'closed', bytes: 0, sent: 0, age: null, sent_age: null }));
  for (const [id, v] of [['host', '127.0.0.1'], ['mount', 'TEST']]) await ui.page.fill(`#p-corr tr[data-help="corr.${id}"] input`, v);
};

effects(['corr'], {
  'corr.retryMin': py('corr.retryMin', 5, 'test_retry'),
  'corr.retryMax': py('corr.retryMax', 60, 'test_retry'),
  'corr.silence': py('corr.silence', 90, 'test_silence'),
  'corr.answer': py('corr.answer', 25, 'test_answer'),
  'corr.gga': { value: 10, was: ['送らない', 0], now: ['10', 10], before: host, see: given },
  'corr.old': { value: 10, was: ['', 'O', 'O'], now: ['W', 'W', 'O'], before: late, see: stages },
});

/* ---- 位置の送信間隔の初期値：自分で選んだ値を替えない ---- */
const BOOT = `
const ok = { ok: true, error: '' };
window.saved = [];
window.api = new Proxy({}, { get: (_, name) => async (a) => { if (name === 'save') saved.push(structuredClone(a)); return { load: window.stored, info: { version: '1' }, ports: [], poll: { ...ok, state: 'closed' } }[name] || ok; } });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api, source: src }).then(() => { APP.act('layout', 'corr'); window.done = true; });`;
let ui;
const start = async (stored = {}) => {
  if (ui) await ui.close();
  ui = await open({ boot: BOOT, init: (s) => { window.stored = s; }, arg: { version: 1, ...stored } });
  await ui.page.waitForFunction(() => window.done);
};
const text = () => ui.page.locator('#p-corr tr[data-help="corr.gga"] button').textContent();
const set = (v) => ui.page.evaluate((x) => PREFS.set('corr.gga', x), v);
const state = (s) => ui.page.evaluate((c) => APP.poller.onStatus({ now: 1000, state: 'closed', corr: c }), corr({ state: s }));
const pick = async (name) => { await ui.page.click('#p-corr tr[data-help="corr.gga"] button'); await ui.page.click(`.pop >> text="${name}"`); };
const last = async () => { await sleep(400); return ui.page.evaluate(() => saved.at(-1)); };
before(() => start());
after(() => ui.close());

test('欄が初期値のままなら替わる．自分で選んだ値は，初期値を変えても替わらない', async () => {
  await set(5);
  A.equal(await text(), '5');
  await set(30);
  A.equal(await text(), '30');
  await pick('1');
  await set(60);
  A.equal(await text(), '1');
  await set(0);
  A.equal(await text(), '1');
});
test('つないでいる間は替えず，切ったあとに替える', async () => {
  await start();
  await state('open');
  await set(10);
  await sleep(130);
  A.equal(await text(), '送らない');
  A.equal(await ui.page.evaluate(() => APP.corrConfig), null);
  await state('closed');
  A.equal(await text(), '10');
});
test('保存した欄の値と初期値：選んだ「送らない」は残る．つないだまま終わったときは，次の起動で替わる', async () => {
  await start({ corr: { gga: 0, ggaUsual: 5 }, prefs: { 'corr.gga': 5 } }); // 初期値は5で，利用者が「送らない」を選んだ
  A.equal(await text(), '送らない');
  await start({ corr: { gga: 0 }, prefs: { 'corr.gga': 5 } }); // 初期値を5にしたとき，つないでいて，欄が替わらないまま終わった
  A.equal(await text(), '5');
  const { corr: now } = await last();
  A.deepEqual([now.gga, now.ggaUsual], [5, 5]);
  await start({ corr: { gga: 5, ggaUsual: 5 }, prefs: { 'corr.gga': 5 } });
  A.equal(await text(), '5');
  await ui.page.evaluate(() => PREFS.reset('corr.gga'));
  A.equal(await text(), '送らない');
  A.equal('ggaUsual' in (await last()).corr, false);
  await start({ corr: { gga: 7, ggaUsual: 'x' }, prefs: { 'corr.gga': 99 } }); // 壊れた値
  A.deepEqual(ui.errors, []);
});
test('古さの注意：「はじめ」が「最長」より長い組にはできない．切断のときは赤のまま', async () => {
  await start();
  A.deepEqual(await ui.page.evaluate(() => [PREFS.set('corr.retryMin', 16), PREFS.set('corr.retryMax', 20), PREFS.set('corr.retryMin', 16), PREFS.set('corr.retryMax', 15), PREFS.resetAll()].map((r) => r.ok)), [false, true, true, false, true]);
  await ui.page.evaluate(() => PREFS.set('corr.old', 5));
  const caster = async (c) => { await ui.page.evaluate((x) => APP.poller.onStatus({ now: 1000, state: 'closed', corr: x }), corr(c)); await sleep(130); return ui.page.locator('#stages tr[data-help="corr.caster"]').getAttribute('class'); };
  A.deepEqual([await caster({ age: 4 }), await caster({ age: 6 }), await caster({ age: null, bytes: 0, rate: 0 }), await caster({ age: 6, state: 'lost' }), await caster({ age: 6, state: 'closed' })].map((x) => x || ''), ['', 'W', '', 'B', 'O']);
});
