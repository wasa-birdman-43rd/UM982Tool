// 環境設定「単位と書式」の効き目．画面は test/ui/_page.js で開く
const { effects } = require('./_run.js');

/* 2026-12-27 15:30 UTC（日本時間では28日 0:30）の1組．北緯35度23.71分，標高86.4 m，ジオイド高37.1 m，10ノット，方位270.1234°，基線長0.5018 m */
const SET = [
  ['nmea', 'GNGGA,153000.00,3523.7100,N,13614.7700,E,1,20,0.6,86.4,M,37.1,M,,'], ['nmea', 'GNRMC,153000.00,A,3523.7100,N,13614.7700,E,10.0,200.0,271226,,,A,V'], ['nmea', 'GNGST,153000.00,1.0,,,,0.3,0.4,0.9'],
  ['uni', 'UNIHEADINGA,89,GPS,FINE,2451,55818000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5018,270.1234,1.2345,0.0000,0.1234,0.8000,"999",29,25,25,21,3,01,3,f3'],
];
const put = (ui, list = SET) => ui.ev((set) => src.lines(set.map(([kind, s]) => UM[kind](s)), 0), list);
const now = async (ui) => { await ui.feed('ok', 1); await put(ui); };
/* 表の1行の，全部の欄の字 */
const row = (id, sel = `tr[data-help="${id}"]`) => (ui) => ui.ev((s) => [...document.querySelector(s).children].map((n) => n.textContent), sel);
const side = (id) => row(id, `#hv [data-help="${id}"]`);
/* 静止試験を始めて，1組だけ測る */
const still = async (ui) => {
  await ui.ev(() => { APP.act('show', 'static'); src.lines([], 0); document.querySelector('[data-help="static.start"]').click(); });
  await put(ui);
  await ui.ev(() => document.querySelector('[data-help="static.stop"]').click());
};
const mean = (id) => async (ui) => { const r = await row(id)(ui); return [r[0], r[1], r[4]]; };
/* CSVを書き出し，列の名前と，その行の値の組を返す */
const csv = (...names) => async (ui) => {
  await ui.ev(() => APP.act('csv'));
  const text = (await ui.calls('save_file')).at(-1)[1], lines = text.slice(1).split('\r\n').map((l) => l.split(',')), last = lines.findLast((l) => /:30:00\.000$/.test(l[0]));
  return names.map((n) => [lines[0][n], last[n]]);
};

effects(['fmt'], {
  'fmt.time': { value: 'jst', was: ['UTC', '15:30:00.00', ''], now: ['日本時間', '00:30:00.00', ''], before: now, see: row('nav.utc') },
  'fmt.latlon': { value: 'dms', was: ['緯度', '35.39516667', '°'], now: ['緯度', '35°23′42.6000″', ''], before: now, see: row('nav.lat') },
  'fmt.latlonDigits': { value: 4, was: ['経度', '136.24616667', '°'], now: ['経度', '136.2462', '°'], before: now, see: row('nav.lon') },
  'fmt.height': { value: 'ell', was: ['標高', '86.40', 'm'], now: ['楕円体高', '123.50', 'm'], before: now, see: row('nav.alt') },
  'fmt.heightDigits': { value: 1, was: ['標高', '86.40', 'm'], now: ['標高', '86.4', 'm'], before: now, see: row('nav.alt') },
  'fmt.heading': { value: '180', was: ['方位', '270.1', '°'], now: ['方位', '-89.9', '°'], before: now, see: side('heading.hdg') },
  'fmt.angleDigits': { value: 3, was: [['方位', '270.1', '°'], ['ピッチ', '1.2', '°']], now: [['方位', '270.123', '°'], ['ピッチ', '1.234', '°']], before: now, see: async (ui) => [await side('heading.hdg')(ui), await side('heading.pitch')(ui)] },
  'fmt.sigmaDigits': { value: 4, was: ['σ', '0.12', '°'], now: ['σ', '0.1234', '°'], before: now, see: side('heading.sigma') },
  'fmt.testAngleDigits': { value: 1, was: ['方位', '270.123', '°'], now: ['方位', '270.1', '°'], before: still, see: mean('static.hdg') },
  'fmt.speed': { value: 'kmh', was: ['対地速度', '5.14', 'm/s'], now: ['対地速度', '18.52', 'km/h'], before: now, see: row('nav.speed') },
  'fmt.speedDigits': { value: 0, was: ['対地速度', '5.14', 'm/s'], now: ['対地速度', '5', 'm/s'], before: now, see: row('nav.speed') },
  'fmt.length': { value: 'cm', was: ['基線長', '0.502', 'm'], now: ['基線長', '50.2', 'cm'], before: now, see: side('heading.len') },
  'fmt.lengthDigits': { value: 4, was: ['水平 σ', '0.500', 'm'], now: ['水平 σ', '0.5000', 'm'], before: now, see: row('nav.sigma') },
  'fmt.testLengthDigits': { value: 3, was: ['基線長', '0.5018', 'm'], now: ['基線長', '0.502', 'm'], before: still, see: mean('static.len') },
  'fmt.cnDigits': { value: 1, was: '3 機　41 dB-Hz', now: '3 機　41.3 dB-Hz', before: async (ui) => { await ui.ev(() => { APP.rx.reset(); }); await put(ui, [['nmea', 'GPGSV,1,1,03,01,45,100,40,02,45,200,41,03,45,300,43,1']]); }, see: (ui) => ui.text('#diag tr[data-help="diag.main"] td:last-child') },
  'fmt.csv': { value: 'fixed', was: [['日本時間', '00:30:00.000'], ['基線長 [cm]', '50.18'], ['日付（日本時間）', '2026-12-28']], now: [['UTC', '15:30:00.000'], ['基線長 [m]', '0.5018'], ['日付（UTC）', '2026-12-27']],
    before: async (ui) => { await ui.set('fmt.time', 'jst'); await ui.set('fmt.length', 'cm'); await now(ui); }, see: csv(0, 17, 21) },
});
