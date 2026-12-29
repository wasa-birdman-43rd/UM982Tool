// 環境設定「起動と接続」の効き目．画面は test/ui/_page.js で開く（この名前がないと，Windowsの check.py が画面の試験と見分けられない）
const A = require('node:assert/strict');
const { effects } = require('./_run.js');
const { RIG, launch, COM3 } = require('./_link.js');
const { sleep } = require('../ui/_page.js');

const BASIC = ['GPGGA 0.2', 'GPRMC 1', 'GPGST 1', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1'];
const rig = (ui) => ui.ev((code) => { if (!window.rig) (0, eval)(code); }, RIG);
/* つないだときに，送った命令と，呼んだ記録の全部．見たあとは切っておく */
const joins = async (ui) => { await rig(ui); return ui.ev(async () => { const got = [...await rig.join()]; await APP.act('connect'); return got; }); };
const rejoins = async (ui) => { await rig(ui); return ui.ev(async () => { await rig.join(); await rig.drop(); rig.log.length = 0; const got = [...await rig.back()]; await APP.act('connect'); return got; }); };
/* 今の環境設定で，起動し直した画面 */
const fresh = (more, look) => async (ui) => { const at = await launch({ prefs: await ui.ev(() => PREFS.saved()), ...more }); try { const got = await look(at); A.deepEqual(at.errors, []); return got; } finally { await at.close(); } };
/* Pythonへ渡っている値．初期値なら渡らない */
const handed = (id) => async (ui) => (await ui.calls('prefs')).at(-1)?.[0][id] ?? '初期値';
/* 設定のファイルへ書く値．窓を作る前に，Pythonが読む */
const written = (id) => async (ui) => { await ui.ev(() => APP.act('base', Math.random() + 0.1)); await sleep(400); return (await ui.calls('save')).at(-1)[0].prefs[id] ?? '初期値'; };
const layout = async (at) => {
  await sleep(150);
  const shown = await at.ev(() => [document.querySelector('#layout').textContent, [...document.querySelectorAll('#w .p:not([hidden])')].map((n) => n.id).sort().join()]);
  await at.ev(() => APP.act('base', 0.7));
  await sleep(400);
  return [...shown, await at.ev(() => { const [, now, before] = calls.filter(([n]) => n === 'save').at(-1); return now.layout === before.layout ? '保存は前のまま' : now.layout; })];
};
/* 記録中に「接続」を押したときの，確認の文と，そのあとの状態 */
const cut = async (ui) => {
  await rig(ui);
  await ui.ev(async () => { await rig.join(); await APP.act('record'); rig.tell(); });
  await ui.page.keyboard.press('F2');
  await sleep(200);
  const got = await ui.ev(() => [document.querySelector('#ask p')?.textContent || '', APP.link.state]);
  if (got[0]) { await ui.page.keyboard.press('Escape'); await ui.ev(() => { APP.act('connect'); }); await ui.page.locator('#ask').getByText('切断', { exact: true }).click(); await sleep(150); }
  A.equal(await ui.ev(() => APP.link.state), 'closed');
  return got;
};
/* 10 Hzの60秒のログを開き，倍率の字と，0.6秒で進んだ行の数．1倍なら約6行，10倍なら約60行 */
const play = async (ui) => {
  await ui.ev(async () => {
    const at = (i) => `${String(Math.floor(i / 600)).padStart(2, '0')}${String(Math.floor(i / 10) % 60).padStart(2, '0')}.${i % 10}0`;
    const text = Array.from({ length: 600 }, (_, i) => UM.nmea(`GNGGA,03${at(i)},3523.7100,N,13614.7700,E,1,20,0.6,85.0,M,37.0,M,,`)).join('\r\n');
    answers.open_file = () => ({ ok: true, path: 'C:\\a.log', text, error: '' });
    await APP.act('logOpen');
  });
  await sleep(600);
  const got = await ui.ev(() => [document.querySelector('#speed').textContent, APP.src.state.pos]);
  await ui.ev(() => APP.act('connect'));
  return [got[0], got[1] > 40 ? '速い' : 'ふつう'];
};
const PANES = { std: 'p-console,p-diag,p-heading,p-level,p-message,p-nav,p-series,p-sky', conf: 'p-config,p-console,p-diag,p-fields,p-message' };

effects(['start'], {
  'start.connect': { value: true, was: [], now: [['COM3', 'auto']], see: fresh({}, async (at) => { await sleep(600); return at.opened(); }) },
  'start.wait': { value: true, was: [], now: [['COM3', 'auto']], before: (ui) => ui.set('start.connect', true), see: fresh({ ports: [], later: [COM3], shows: 500 }, async (at) => { await sleep(2200); return at.opened(); }) },
  'start.layout': { value: 'conf', was: ['標準', PANES.std, '保存は前のまま'], now: ['設定', PANES.conf, '保存は前のまま'], see: fresh({ layout: 'std' }, layout) },
  'window.restore': { value: true, was: '初期値', now: true, see: written('window.restore'), py: 'test_main.WindowPrefsTest.test_keep_and_restore' },
  'window.max': { value: true, was: '初期値', now: true, see: written('window.max'), py: 'test_main.WindowPrefsTest.test_max' },
  'start.basic': { value: true, was: ['VERSIONA'], now: ['VERSIONA', ...BASIC], see: joins },
  'start.again': { value: true, was: ['VERSIONA'], now: ['VERSIONA', ...BASIC], before: (ui) => ui.set('start.basic', true), see: rejoins },
  'start.record': { value: true, was: ['VERSIONA'], now: ['VERSIONA', '記録', 'VERSIONA'], see: joins },
  'link.bauds': { value: [57600, 115200], was: '初期値', now: [57600, 115200], see: handed('link.bauds'), py: 'test_link.LinkPrefsTest.test_bauds' },
  'link.retry': { value: false, was: '初期値', now: false, see: handed('link.retry'), py: 'test_link.LinkPrefsTest.test_retry' },
  'link.retryGap': { value: 2.5, was: '初期値', now: 2.5, see: handed('link.retryGap'), py: 'test_link.LinkPrefsTest.test_retry_gap' },
  'link.ask': { value: true, was: ['', 'closed'], now: ['記録中　1.2 kB\n切断すると，記録も終わる', 'open'], see: cut },
  'link.play': { value: 10, was: ['×1', 'ふつう'], now: ['×10', '速い'], see: play },
  'quit.ask': { value: 'open', was: '初期値', now: 'open', see: handed('quit.ask'), py: 'test_main.QuitPrefsTest.test_ask' },
});
