// 環境設定「試験」の効き目．画面は test/ui/_page.js で開く
const { effects } = require('./_run.js');
const { sleep } = require('../ui/_page.js');
const { gga, run } = require('./_graph.js');

const press = (ui, id) => ui.ev((x) => { const b = document.querySelector(`[data-help="${x}"]`); if (!b.disabled) b.click(); }, id);
const off = (id) => (ui) => ui.ev((x) => document.querySelector(`[data-help="${x}"]`).disabled, id);
/* 始めてから，70秒の行を流す */
const still = async (ui) => { await ui.ev(() => { APP.act('show', 'static'); src.lines([], 0); }); await ui.draw(); await press(ui, 'static.stop'); await press(ui, 'static.start'); await ui.feed('ok', 70); await sleep(1100); }; // 計算は1秒に1回
/* 1 Hzの位置を10点 */
const points = async (ui) => { await ui.ev(() => APP.act('show', 'twopoint')); await run(ui, [[gga()]]); await ui.draw(); await press(ui, 'twopoint.stopA'); await press(ui, 'twopoint.startA'); await run(ui, Array.from({ length: 10 }, () => [gga()])); await sleep(1100); };

effects(['test'], {
  'test.staticStop': { value: 1, was: ['0:01:10', false], now: ['0:01:00', true], before: still, see: async (ui) => [await ui.text('[data-help="static.dur"] b'), await off('static.stop')(ui)] },
  'test.pointStop': { value: 5, was: ['10', false], now: ['5', true], before: points, see: async (ui) => [await ui.text('tr[data-help="twopoint.count"] td:nth-child(2)'), await off('twopoint.stopA')(ui)] },
});
