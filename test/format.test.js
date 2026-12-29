// 環境設定で変わる書き方と，診断の規則を，画面なしで（Node）：CSVのバイト，行ごとの日付，楕円体高，見ない項目，知らせの間合い
const { test } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../web/prefs.js');
const UM = require('../web/core.js');
const STATS = require('../web/stats.js');
const { Watch } = require('../web/alarm.js');

/* その値の間だけ動かす */
const as = (set, fn) => { try { for (const [id, v] of Object.entries(set)) A.deepEqual(PREFS.set(id, v), { ok: true, why: '' }, id); return fn(); } finally { PREFS.resetAll(); } };
const feed = (list) => { const rx = new UM.Rx(); list.forEach(([t, s]) => rx.feed(s, t)); return rx; };
const gga = (utc, { q = 1, alt = '86.4', geo = '37.1' } = {}) => UM.nmea(`GNGGA,${utc},3523.7100,S,13614.7700,E,${q},20,0.6,${alt},M,${geo},M,,`);
const rmc = (utc, date) => UM.nmea(`GNRMC,${utc},A,3523.7100,S,13614.7700,E,10.0,359.996,${date},,,A,V`);
const uni = (tow, hdg = '359.99996') => UM.uni(`UNIHEADINGA,89,GPS,FINE,2451,${tow},0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5018,${hdg},-0.00001,0.0000,0.1234,0.8000,"999",29,25,25,21,3,01,3,f3`);
const BOM = '\ufeff', lines = (s) => s.slice(1).split('\r\n').map((l) => l.split(','));
/* 日本の0時（15:00 UTC）と，UTCの0時をまたぐ */
const NIGHT = [[0, rmc('145959.90', '271226')], [0, gga('145959.90')], [100, gga('150000.00')], [100, rmc('150000.00', '271226')], [200, gga('235959.90')], [300, gga('000000.00')], [300, rmc('000000.00', '281226')]];

test('CSV：初期値では，前の版（v1）とバイトまで同じ', () => {
  const rx = feed([[0, gga('153000.00')], [0, rmc('153000.00', '271226')], [0, UM.nmea('GNGST,153000.00,1.0,,,,0.3,0.4,0.9')], [0, uni(55818000)]]);
  // b727394 の web/core.js に同じ行を渡して出たもの．−0.0000 は，そのまま
  A.equal(UM.csv(rx.rows), `${BOM}UTC,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],標高 [m],使用衛星 [機],HDOP,緯度σ [m],経度σ [m],標高σ [m],対地速度 [m/s],進路 [°],補正の古さ [s],方位 [°],ピッチ [°],方位σ [°],ピッチσ [°],基線長 [m],方位の解,主 平均受信強度 [dB-Hz],副 平均受信強度 [dB-Hz],日付（UTC）\r\n`
    + '15:30:00.000,1,-35.395166667,136.246166667,86.4000,20,0.60,0.3000,0.4000,0.9000,5.144,0.00,,0.0000,-0.0000,0.1234,0.8000,0.5018,NARROW_INT,,,2026-12-27\r\n');
});
test('CSV：日本時間の日付は，行ごとに変わる．UTCでは，0時まで同じ日', () => {
  const rx = feed(NIGHT), days = () => lines(UM.csv(rx.rows)).slice(1, -1).map((r) => [r[0], r.at(-1)]);
  A.deepEqual(days(), [['14:59:59.900', '2026-12-27'], ['15:00:00.000', '2026-12-27'], ['23:59:59.900', '2026-12-27'], ['00:00:00.000', '2026-12-28']]);
  as({ 'fmt.time': 'jst' }, () => {
    A.deepEqual(days(), [['23:59:59.900', '2026-12-27'], ['00:00:00.000', '2026-12-28'], ['08:59:59.900', '2026-12-28'], ['09:00:00.000', '2026-12-28']]);
    A.deepEqual(lines(UM.csv(rx.rows))[0].filter((s) => /日本時間|UTC/.test(s)), ['日本時間', '日付（日本時間）']);
    A.deepEqual(lines(UM.csv(feed([[0, gga('153000.00')]]).rows))[1].at(-1), ''); // 日付が届いていなければ，作らない
  });
});
test('CSV：「UTCとm」なら，画面の単位によらず，初期値のときとバイトまで同じ', () => {
  const rx = feed([...NIGHT, [400, uni(86418100, '270.5')]]), first = UM.csv(rx.rows), other = { 'fmt.time': 'jst', 'fmt.latlon': 'dms', 'fmt.height': 'ell', 'fmt.heading': '180', 'fmt.speed': 'kt', 'fmt.length': 'mm', 'fmt.latlonDigits': 4, 'fmt.heightDigits': 0, 'fmt.angleDigits': 0, 'fmt.speedDigits': 0, 'fmt.lengthDigits': 2 };
  as(other, () => A.notEqual(UM.csv(rx.rows), first));
  as({ ...other, 'fmt.csv': 'fixed' }, () => A.equal(UM.csv(rx.rows), first));
  // 画面の桁だけを変えても，CSVは変わらない
  as(Object.fromEntries(PREFS.ITEMS.filter((x) => /Digits$/.test(x.id)).map((x) => [x.id, x.max === x.init ? x.min : x.max])), () => A.equal(UM.csv(rx.rows), first));
});
test('CSV：緯度と経度は，形を変えても度の小数．列の数と並びは同じ', () => {
  const rx = feed(NIGHT);
  as({ 'fmt.latlon': 'dms' }, () => A.deepEqual(lines(UM.csv(rx.rows))[1].slice(2, 4), ['-35.395166667', '136.246166667']));
  const n = UM.COLUMNS.length;
  as({ 'fmt.height': 'ell', 'fmt.heading': '180', 'fmt.length': 'cm' }, () => { for (const r of lines(UM.csv(rx.rows)).slice(0, -1)) A.equal(r.length, n); });
});
test('楕円体高：標高＋ジオイド高．どちらかがなければ—で，標高で代わりにしない', () => {
  const ell = (more) => { const rx = feed([[0, gga('153000.00', more)]]); return [rx.gga.alt, rx.ell, rx.positions('ell')[0]?.alt, rx.positions('alt')[0]?.alt]; };
  A.deepEqual(ell({}), [86.4, 123.5, 123.5, 86.4]);
  A.deepEqual(ell({ geo: '' }), [86.4, null, null, 86.4]);
  A.deepEqual(ell({ alt: '' }), [null, null, null, null]);
  A.deepEqual(ell({ geo: '-40.0' }), [86.4, 46.400000000000006, 46.400000000000006, 86.4]);
  A.deepEqual(ell({ q: 0 }), [null, null, undefined, undefined]);
  const rx = feed([[0, gga('153000.00')], [100, gga('153000.10', { geo: '' })]]);
  A.equal(rx.ell, null); // 前の値を残さない
  as({ 'fmt.height': 'ell' }, () => A.deepEqual(lines(UM.csv(rx.rows)).slice(1, 3).map((r) => r[4]), ['123.5000', '']));
});
test('楕円体高：点がたまって古いものを捨てても，標高と組がずれない', () => {
  const rx = new UM.Rx({ maxPos: 10 });
  for (let i = 0; i < 9000; i++) rx.feed(UM.nmea(`GNGGA,150000.00,3523.7100,N,13614.7700,E,1,20,0.6,${i},M,0.5,M,,`), i);
  A.deepEqual(rx.positions('ell').map((p) => p.alt), rx.pos.map((p) => p.alt + 0.5));
  A.equal(rx.positions('ell').at(-1).alt, 8999.5);
});
test('静止試験と2点の差のCSV：単位と高さ．「UTCとm」なら，初期値と同じ', () => {
  const run = () => { const s = new STATS.Static(), rx = new UM.Rx(); s.start(0); for (const [i, h] of ['270.2', '270.4'].entries()) for (const l of [gga(`15300${i}.00`, { alt: `8${6 + i}.4` }), uni(55818000 + i * 1000, h)]) { rx.feed(l, i * 1000); s.add(rx); } s.stop(1000); return s; };
  const s = run(), UNITS = require('../web/units.js'), out = () => UNITS.forCsv(() => STATS.staticCsv(s.result(1000, UNITS.heightKey()), 'COM3')), first = out();
  A.deepEqual(lines(first).slice(1, 8).map((r) => r.slice(0, 5)), [['項目', '単位', '点数', '平均', 'σ'], ['方位', '°', '2', '270.3000', '0.1414'], ['ピッチ', '°', '2', '-0.0000', '0.0000'], ['基線長', 'm', '2', '0.5018', '0.0000'], ['東西', 'm', '2', '', '0.0000'], ['南北', 'm', '2', '', '0.0000'], ['高さ', 'm', '2', '86.9000', '0.7071']]);
  const other = { 'fmt.height': 'ell', 'fmt.heading': '180', 'fmt.length': 'mm' };
  as(other, () => A.deepEqual(lines(out()).slice(2, 8).map((r) => r.slice(0, 5)), [['方位', '°，±180', '2', '-89.7000', '0.1414'], ['ピッチ', '°', '2', '-0.0000', '0.0000'], ['基線長', 'mm', '2', '501.8', '0.0'], ['東西', 'mm', '2', '', '0.0'], ['南北', 'mm', '2', '', '0.0'], ['楕円体高', 'm', '2', '124.0000', '0.7071']]));
  as({ ...other, 'fmt.csv': 'fixed' }, () => A.equal(out(), first));
});

/* ---- 診断 ---- */
const sats = (n, cn, talk) => UM.nmea(`${talk},1,1,${n},01,45,100,${cn},02,45,200,${cn},03,45,300,${cn},04,45,30,${cn},1`);
const judge = (rx, more = {}) => Object.fromEntries(UM.diagnose(rx, { now: 1000, state: 'open', since: 0, base: 0.5, ...more }).map((r) => [r.key, r]));
test('見ない項目は，ほかの項目の処置を変えない．通信は外せない', () => {
  const rx = feed([[0, gga('153000.00', { q: 0 })], [0, sats('04', '20', 'GPGSV')], [0, UM.uni('UNIHEADINGA,89,GPS,FINE,2451,55818000,0,0,18,11;INSUFFICIENT_OBS,NONE,0,0,0,0,0,0,"999",0,0,0,0,3,01,3,f3')]]), was = judge(rx);
  as({ 'diag.useMain': false, 'diag.useSub': false }, () => {
    const now = judge(rx);
    A.deepEqual([now.main, now.sub].map((r) => [r.st, r.text, r.fix, r.note]), [['off', '対象外', null, null], ['off', '対象外', null, null]]);
    A.deepEqual([now.link, now.fix, now.heading, now.corr], [was.link, was.fix, was.heading, was.corr]);
  });
  A.ok(!PREFS.item('diag.useLink'));
});
test('要る解の種類：単独，DGNSS，Float，Fixの順．手入力や推測は，どれにも届かない', () => {
  const st = (level) => as({ 'diag.fixLevel': level }, () => [1, 2, 5, 4, 3, 6, 7, 8].map((q) => judge(feed([[0, gga('153000.00', { q })]])).fix.st === 'ok'));
  A.deepEqual(['any', 'dgnss', 'float', 'fix'].map(st), [[true, true, true, true, true, true, true, true], [false, true, true, true, false, false, false, false], [false, false, true, true, false, false, false, false], [false, false, false, true, false, false, false, false]]);
});
test('受信なしとみなす時間：3秒より長くしても，古い値で「衛星なし」などを出さない．短くすると早い', () => {
  const rx = feed([[0, gga('153000.00')], [0, uni(55818000, '90')]]), at = (now) => Object.values(judge(rx, { now })).map((r) => r.text);
  A.equal(at(2999)[0], '0 / 2');
  A.deepEqual(at(3000), ['受信なし', '', '', '', '', '']);
  as({ 'diag.silent': 10 }, () => { A.deepEqual(at(9999), ['0 / 2', '受信待ち', '受信待ち', '受信待ち', '受信待ち', '受信待ち']); A.deepEqual(at(10000), ['受信なし', '', '', '', '', '']); });
  as({ 'diag.silent': 1 }, () => A.deepEqual([at(999)[0], at(1000)[0]], ['0 / 2', '受信なし']));
});
test('基線長の差：上限ちょうどは正常．単位を変えても，境目は動かない', () => {
  const st = (len) => judge(feed([[0, UM.uni(`UNIHEADINGA,89,GPS,FINE,2451,55818000,0,0,18,11;SOL_COMPUTED,NARROW_INT,${len},90,1,0,0.1,0.8,"999",29,25,25,21,3,01,3,f3`)]])).heading.st;
  A.deepEqual([st('0.5300'), st('0.5301'), st('0.4699')], ['ok', 'warn', 'warn']);
  as({ 'diag.len': 2.9, 'fmt.length': 'mm' }, () => A.deepEqual([st('0.5290'), st('0.5291')], ['ok', 'warn']));
});

/* ---- 知らせ ---- */
const row = (st, key = 'sub') => [{ key, st }];
test('知らせ：holdだけ続いたら1回．短い途切れでは知らせない．よくなって，また悪くなれば，もう1回', () => {
  const w = new Watch(), set = { sound: 'bad', flash: 'off', hold: 2, repeat: 0 }, at = (t, st) => w.step(row(st), t, set).sound;
  A.deepEqual([[0, 'bad'], [1900, 'bad'], [1950, 'ok'], [2000, 'bad'], [3900, 'bad'], [4000, 'bad'], [4100, 'bad'], [9000, 'bad'], [9100, 'off'], [9200, 'bad'], [11200, 'bad']].map(([t, st]) => at(t, st)), [false, false, false, false, false, true, false, false, false, false, true]);
});
test('知らせ：「異常」では注意で鳴らない．「異常と注意」では，注意と，注意から異常で1回ずつ．行ごとに数える', () => {
  const run = (sound, list) => { const w = new Watch(); return list.map((rows, i) => w.step(rows, i, { sound, flash: 'off', hold: 0, repeat: 0 }).sound); };
  A.deepEqual(run('bad', [row('warn'), row('bad'), row('bad'), row('warn'), row('bad')]), [false, true, false, false, true]);
  A.deepEqual(run('warn', [row('warn'), row('bad'), row('warn'), row('ok'), row('bad')]), [true, true, false, false, true]);
  A.deepEqual(run('bad', [row('bad'), [...row('bad'), ...row('bad', 'main')], [...row('ok'), ...row('bad', 'main')]]), [true, true, false]);
});
test('知らせ：音の繰り返し．点滅は繰り返さず，悪い間は続く．clear で数え直す', () => {
  const w = new Watch(), set = { sound: 'bad', flash: 'warn', hold: 0, repeat: 5 }, at = (t, st) => { const r = w.step(row(st), t, set); return [r.sound, r.flash, r.on]; };
  A.deepEqual([at(0, 'bad'), at(4999, 'bad'), at(5000, 'bad'), at(6000, 'warn'), at(12000, 'warn'), at(12100, 'ok')], [[true, true, true], [false, false, true], [true, false, true], [false, false, true], [false, false, true], [false, false, false]]);
  at(20000, 'bad');
  w.clear();
  A.deepEqual(at(20100, 'bad'), [true, true, true]);
});
