// 数を文字にする所（web/units.js）．環境設定の表の代わりを渡して，どの形でも確かめる
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const INIT = { 'fmt.time': 'utc', 'fmt.latlon': 'deg', 'fmt.latlonDigits': 8, 'fmt.height': 'msl', 'fmt.heightDigits': 2, 'fmt.heading': '360', 'fmt.angleDigits': 1, 'fmt.speed': 'ms', 'fmt.speedDigits': 2, 'fmt.length': 'm', 'fmt.lengthDigits': 3 };
const values = {};
const U = (() => {
  const module = { exports: {} }, prefs = { item: (id) => (id in INIT ? { init: INIT[id] } : undefined), get: (id) => values[id] ?? INIT[id] };
  new Function('module', 'require', fs.readFileSync(path.join(__dirname, '../web/units.js'), 'utf8'))(module, () => prefs); // eslint-disable-line no-new-func
  return module.exports;
})();
/* その形の間だけ動かす */
const as = (more, fn) => { Object.assign(values, Object.fromEntries(Object.entries(more).map(([k, v]) => [`fmt.${k}`, v]))); try { return fn(); } finally { for (const k of Object.keys(values)) delete values[k]; } };
const H = 3600e3;

test('値がなければ，どの形でも—', () => {
  for (const more of [{}, { time: 'jst', latlon: 'dms', heading: '180', speed: 'kt', length: 'mm' }]) as(more, () => {
    for (const f of ['length', 'speed', 'height', 'heading', 'lat', 'lon', 'time', 'hms']) for (const v of [null, undefined]) A.equal(U[f](v), '—', f);
    A.deepEqual([U.shift(''), U.shift(null), U.shift('12')], ['—', '—', '—']);
  });
});
test('方位：0〜360と±180．丸めて端に来る値', () => {
  A.deepEqual([359.96, 359.94, 0, 180, 180.04].map((v) => U.heading(v)), ['0.0', '359.9', '0.0', '180.0', '180.0']);
  as({ heading: '180' }, () => A.deepEqual([0, 90, 180, 180.04, 180.06, 270, 359.96, 359.94].map((v) => U.heading(v)), ['0.0', '90.0', '180.0', '180.0', '-179.9', '-90.0', '0.0', '-0.1']));
});
test('長さ：mで丸めた字の小数点を動かす', () => {
  const list = [0.5018, 0.0005, -0.0251, 12.3456, 0, -0.0001];
  A.deepEqual(list.map((v) => U.length(v)), ['0.502', '0.001', '-0.025', '12.346', '0.000', '0.000']);
  as({ length: 'cm' }, () => A.deepEqual(list.map((v) => U.length(v)), ['50.2', '0.1', '-2.5', '1234.6', '0.0', '0.0']));
  as({ length: 'mm' }, () => A.deepEqual(list.map((v) => U.length(v)), ['502', '1', '-25', '12346', '0', '0']));
  as({ length: 'mm' }, () => A.equal(U.length(0.5, 2), '500')); // mmは，mの3桁より粗くしない
});
test('速さと高さ', () => {
  A.equal(U.speed(10), '10.00');
  as({ speed: 'kmh' }, () => A.deepEqual([U.speed(10), U.unit('speed')], ['36.00', 'km/h']));
  as({ speed: 'kt' }, () => A.deepEqual([U.speed(1852 / 3600), U.unit('speed')], ['1.00', 'kt']));
  as({ height: 'ell', length: 'mm' }, () => A.deepEqual([U.height(85.876), U.unit('height'), U.name('height')], ['85.88', 'm', '楕円体高'])); // 高さは，いつもm
});
test('緯度と経度：度，度分，度分秒．60に繰り上がらない', () => {
  A.equal(U.lat(35.39520272), '35.39520272');
  as({ latlon: 'dm' }, () => A.deepEqual([U.lat(35.5), U.lon(-136.25), U.lat(35.9999999999), U.lat(-1e-12), U.unit('lat')], ['35°30.000000′', '-136°15.000000′', '36°00.000000′', '0°00.000000′', '']));
  as({ latlon: 'dms' }, () => A.deepEqual([U.lat(35.5), U.lon(-136.2625), U.lat(35.9999999999)], ['35°30′00.0000″', '-136°15′45.0000″', '36°00′00.0000″']));
  as({ latlon: 'dms', latlonDigits: 4 }, () => A.equal(U.lat(35.5001), '35°30′00″'));
});
test('時刻と日付：日本時間は9時間あと', () => {
  const day = Date.UTC(2026, 11, 27), ms = 15 * H + 18 * 60e3 + 49.3e3;
  A.deepEqual([U.time(ms), U.time(ms, 0), U.time(ms, 3), U.shift('151849.30'), U.date(day, ms), U.name('time')], ['15:18:49.3', '15:18:49', '15:18:49.300', '15:18:49.30', '2026-12-27', 'UTC']);
  as({ time: 'jst' }, () => {
    A.deepEqual([U.time(ms), U.shift('151849.30'), U.date(day, ms), U.date(day, 14 * H), U.name('time')], ['00:18:49.3', '00:18:49.30', '2026-12-28', '2026-12-27', '日本時間']);
    A.equal(U.hms(ms), '15:18:49.3'); // いつもUTC
  });
  A.equal(U.time(24 * H - 10), '23:59:59.9'); // 24:00:00.0 と書かない
});
test('CSVの列名．fixed の間は，はじめの形', () => {
  const names = () => [U.column('time', 'UTC'), U.column('date', '日付（UTC）'), U.column('height', '標高σ [m]'), U.column('heading', '方位 [°]'), U.column('length', '基線長 [m]'), U.column('speed', '対地速度 [m/s]'), U.column('lat', '緯度 [°]')];
  const first = ['UTC', '日付（UTC）', '標高σ [m]', '方位 [°]', '基線長 [m]', '対地速度 [m/s]', '緯度 [°]'];
  A.deepEqual(names(), first);
  as({ time: 'jst', height: 'ell', heading: '180', length: 'cm', speed: 'kmh', latlon: 'dms' }, () => {
    A.deepEqual(names(), ['日本時間', '日付（日本時間）', '楕円体高σ [m]', '方位 [°，±180]', '基線長 [cm]', '対地速度 [km/h]', '緯度 [°]']);
    A.deepEqual(U.fixed(names), first);
    A.equal(U.fixed(() => U.heading(270)), '270.0');
    A.throws(() => U.fixed(() => { throw new Error('x'); }));
    A.equal(U.heading(270), '-90.0'); // 例外のあとも，元の形に戻る
  });
});
test('CSVの欄：区切りか引用符か改行があれば，引用符で囲む', () => {
  A.deepEqual([U.cell(null), U.cell(1.25, 3), U.cell(3), U.cell('a,b'), U.cell('a"b'), U.cell('a\nb'), U.cell('a,b', null, '\t'), U.cell('a\tb', null, '\t')], ['', '1.250', '3', '"a,b"', '"a""b"', '"a\nb"', 'a,b', '"a\tb"']);
});
