// 環境設定「診断」の効き目．画面は test/ui/_page.js で開く（この名前がないと，Windowsの check.py が画面の試験と見分けられない）
const { effects } = require('./_run.js');
const { sleep } = require('../ui/_page.js');

const row = (key) => async (ui) => (await ui.page.locator(`#diag tr[data-help="diag.${key}"] td`).allTextContents()).slice(1);
/* 直近300行のうち15行（5%）を，読めない行にする */
const garbled = (ui) => ui.ev(() => { src.lines(Array.from({ length: 300 }, (_, i) => (i % 20 ? UM.nmea('GNZDA,1') : '$GN\ufffdA,1*00')), 0); });
/* 方位を1つ．σは0.40°，基線長は0.510 m */
const heading = async (ui) => {
  await ui.feed('ok', 1);
  await ui.ev(() => { APP.act('base', 0.5); src.lines([UM.uni('UNIHEADINGA,89,GPS,FINE,2451,51513000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5100,120.0000,1.0000,0.0000,0.4000,0.8000,"999",29,25,25,21,3,01,3,f3')], 0); });
};
const fixed = async (ui) => { await ui.feed('ok', 1); await ui.ev(() => src.lines([UM.nmea('GNGGA,030000.00,3523.7100,N,13614.7700,E,5,20,0.6,85.0,M,37.0,M,10.0,0001')], 0)); };
const status = (ui) => ui.ev(() => { const n = document.querySelector('#s-diag'); return n.hidden ? '' : n.textContent; });
/* 診断の行と，ステータスバーの知らせ */
const seen = (...keys) => async (ui) => [...await Promise.all(keys.map((k) => row(k)(ui))), await status(ui)];
const feed = (scn) => (ui) => ui.feed(scn, 6);
/* 正しい行が4秒届いていない */
const silence = async (ui) => { await ui.feed('ok', 2); await ui.ev(() => src.lines([], 4000)); };
/* 正しい500行，読めない10行，正しい290行．新しい300行では3.3%，全部（800行）では1.3% */
const early = (ui) => ui.ev(() => { APP.rx.clear(); src.lines(Array.from({ length: 800 }, (_, i) => (i < 500 || i >= 510 ? UM.nmea('GNZDA,1') : '$GN\ufffdA,1*00')), 0); });
const floating = async (ui) => {
  await ui.feed('ok', 1);
  await ui.ev(() => src.lines([UM.uni('UNIHEADINGA,89,GPS,FINE,2451,51513000,0,0,18,11;SOL_COMPUTED,NARROW_FLOAT,0.5000,120.0000,1.0000,0.0000,0.4000,0.8000,"999",29,25,25,21,3,01,3,f3')], 0));
};
/* 知らせ：音を出す装置の代わりに，鳴らした回数と，音の大きさを残す．正常から異常（副アンテナが未接続）にして，waitだけ待つ */
const falls = (set = {}, wait = 250) => async (ui) => {
  for (const [id, v] of Object.entries(set)) await ui.set(id, v);
  await ui.ev(() => {
    window.AudioContext = class { constructor() { this.state = 'running'; this.currentTime = 0; } createGain() { return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime(v) { rung.loud = Math.max(rung.loud, v); } } }; } createOscillator() { return { frequency: {}, connect() {}, start() { rung.tones++; }, stop() {} }; } };
    window.rung = { tones: 0, loud: 0 };
  });
  await ui.feed('ok', 6);
  await ui.draw();
  await ui.ev(() => { rung.tones = rung.loud = 0; calls.splice(0, calls.length, ...calls.filter(([n]) => n !== 'flash')); });
  await ui.feed('noslave', 6);
  await sleep(wait);
};
const tones = (ui) => ui.ev(() => rung.tones), loud = (ui) => ui.ev(() => rung.loud);
/* タスクバーの点滅を頼んだ回数と，2.2秒の間に見えた，ステータスバーの知らせの形 */
const flashes = async (ui) => [(await ui.calls('flash')).length, await ui.ev(async () => { const got = new Set(); for (let i = 0; i < 22; i++) { got.add(document.querySelector('#s-diag').classList.contains('flip')); await new Promise((r) => { setTimeout(r, 100); }); } return got.size; })];

const state = (...keys) => async (ui) => (await Promise.all(keys.map((k) => row(k)(ui)))).map((r) => r[0]);
/* 1つの行と，ステータスバー．悪い行を1つだけ作り，見ない項目にすると，知らせも消える */
const quiet = (key, bad, note, before) => ({ value: false, was: [bad, note], now: [['—', '対象外'], ''], before, see: async (ui) => [await row(key)(ui), await status(ui)] });
const line = (text) => async (ui) => { await ui.feed('ok', 6); await ui.ev((s) => src.lines([UM.nmea(s)], 0), text); };

effects(['diag'], {
  'diag.silent': { value: 10, was: [['異常', '受信なし'], ['—', ''], '通信：受信なし'], now: ['正常', ['—', '受信待ち'], ''], before: silence, see: async (ui) => { const [link, ...more] = await seen('link', 'main')(ui); return [link[0] === '正常' ? '正常' : link, ...more]; } }, // 正常のときの値は，行の数
  'diag.bad': { value: 10, was: '注意', now: '正常', before: garbled, see: async (ui) => (await row('link')(ui))[0] },
  'diag.badLines': { value: 1000, was: [['注意', '文字化け 3.3%'], '通信：文字化け'], now: [['正常', '10 / 800'], ''], before: early, see: seen('link') },
  'diag.cnMain': { value: 60, was: ['正常', '正常'], now: ['注意', '正常'], before: feed('ok'), see: state('main', 'sub') },
  'diag.cnSub': { value: 60, was: ['正常', '正常'], now: ['正常', '注意'], before: feed('ok'), see: state('main', 'sub') },
  'diag.satMain': { value: 60, was: ['正常', '正常'], now: ['注意', '正常'], before: feed('ok'), see: state('main', 'sub') },
  'diag.satSub': { value: 60, was: ['正常', '正常'], now: ['正常', '注意'], before: feed('ok'), see: state('main', 'sub') },
  'diag.sigma': { value: 0.35, was: ['正常', '120.0°　σ 0.40°'], now: ['注意', 'σ 0.40°'], before: heading, see: row('heading') },
  'diag.len': { value: 0.5, was: ['正常', '120.0°　σ 0.40°'], now: ['注意', '基線長 +1.0 cm'], before: heading, see: row('heading') },
  'diag.age': { value: 5, was: ['正常', '10.0 s'], now: ['注意', '10.0 s'], before: fixed, see: row('corr') },
  // 主アンテナだけを悪くする．衛星の数の下限を上げておく
  'diag.useMain': { value: false, was: ['注意', '主アンテナ：衛星が少ない'], now: ['対象外', ''], before: async (ui) => { await ui.set('diag.satMain', 60); await ui.feed('ok', 6); }, see: async (ui) => { const [st, text] = await row('main')(ui); return [text === '対象外' ? text : st, await status(ui)]; } },
  'diag.useFix': quiet('fix', ['異常', '測位なし'], '測位：測位なし', line('GNGGA,030000.00,,,,,0,,,,M,,M,,')),
  'diag.useSub': { value: false, was: [['異常', '衛星なし'], '副アンテナ：衛星なし'], now: [['—', '対象外'], '方位：解なし'], before: feed('noslave'), see: seen('sub') }, // 方位は，方位の行の印で決まる
  'diag.useHeading': { value: false, was: [['異常', '解なし　観測不足'], '副アンテナ：衛星なし'], now: [['—', '対象外'], '副アンテナ：衛星なし'], before: feed('noslave'), see: seen('heading') },
  'diag.useCorr': quiet('corr', ['注意', '20.0 s'], '補正データ：古い', line('GNGGA,030000.00,3523.7100,N,13614.7700,E,5,20,0.6,85.0,M,37.0,M,20.0,0001')),
  'diag.fixLevel': { value: 'fix', was: [['正常', 'RTK Float'], ''], now: [['注意', 'RTK Float'], '測位：解の種類'], before: fixed, see: seen('fix') },
  'diag.headingInt': { value: true, was: [['正常', '120.0°　σ 0.40°'], ''], now: [['注意', '整数解なし'], '方位：整数解なし'], before: floating, see: seen('heading') },
  'diag.sound': { value: 'bad', was: 0, now: 2, before: falls({ 'diag.hold': 0 }), see: tones },
  'diag.volume': { value: 20, was: 0.5, now: 0.2, before: falls({ 'diag.hold': 0, 'diag.sound': 'bad' }), see: loud },
  'diag.repeat': { value: 1, was: 2, now: 4, before: falls({ 'diag.hold': 0, 'diag.sound': 'bad' }, 1350), see: tones }, // 1回に2つ鳴る
  'diag.flash': { value: 'bad', was: [0, 1], now: [1, 2], before: falls({ 'diag.hold': 0 }), see: flashes },
  'diag.hold': { value: 0, was: 0, now: 2, before: falls({ 'diag.sound': 'bad' }), see: tones },
});
