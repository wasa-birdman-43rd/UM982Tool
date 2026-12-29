// 環境設定「診断」の効き目．画面は test/ui/_page.js で開く（この名前がないと，Windowsの check.py が画面の試験と見分けられない）
const { effects } = require('./_run.js');

const row = (key) => async (ui) => (await ui.page.locator(`#diag tr[data-help="diag.${key}"] td`).allTextContents()).slice(1);
/* 直近300行のうち15行（5%）を，読めない行にする */
const garbled = (ui) => ui.ev(() => { src.lines(Array.from({ length: 300 }, (_, i) => (i % 20 ? UM.nmea('GNZDA,1') : '$GN\ufffdA,1*00')), 0); });
/* 方位を1つ．σは0.40°，基線長は0.510 m */
const heading = async (ui) => {
  await ui.feed('ok', 1);
  await ui.ev(() => { APP.act('base', 0.5); src.lines([UM.uni('UNIHEADINGA,89,GPS,FINE,2451,51513000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5100,120.0000,1.0000,0.0000,0.4000,0.8000,"999",29,25,25,21,3,01,3,f3')], 0); });
};
const fixed = async (ui) => { await ui.feed('ok', 1); await ui.ev(() => src.lines([UM.nmea('GNGGA,030000.00,3523.7100,N,13614.7700,E,5,20,0.6,85.0,M,37.0,M,10.0,0001')], 0)); };

effects(['diag'], {
  'diag.bad': { value: 10, was: '注意', now: '正常', before: garbled, see: async (ui) => (await row('link')(ui))[0] },
  'diag.sigma': { value: 0.35, was: ['正常', '120.0°　σ 0.40°'], now: ['注意', 'σ 0.40°'], before: heading, see: row('heading') },
  'diag.len': { value: 0.5, was: ['正常', '120.0°　σ 0.40°'], now: ['注意', '基線長 +1.0 cm'], before: heading, see: row('heading') },
  'diag.age': { value: 5, was: ['正常', '10.0 s'], now: ['注意', '10.0 s'], before: fixed, see: row('corr') },
});
