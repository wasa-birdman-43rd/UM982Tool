// core.js の約束（docs/CONTRACT.md 第2節）．期待値は，docs/UM982.md の実例と手計算から決めた
const { test } = require('node:test');
const A = require('node:assert/strict');
const U = require('../../web/core.js');

// 実例．SFはSparkFunのUM980の例，PXはPX4-GPSDrivers（BSD-3-Clause）の試験と注釈
const HDG = '#UNIHEADINGA,89,GPS,FINE,2251,168052600,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.3718,67.0255,-0.7974,0.0000,0.8065,3.3818,"999",31,21,21,18,3,01,3,f3*ece5bb07';
const HDG2 = '#UNIHEADINGA,88,GPS,FINE,2251,175391000,0,0,18,13;SOL_COMPUTED,NARROW_INT,0.3500,88.4714,-1.5969,0.0000,1.0175,2.8484,"999",28,18,18,12,3,01,3,f3*2888f737';
const GGA = '$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50';
const GGA_WEST = '$GPGGA,172814.0,3723.46587704,N,12202.26957864,W,2,6,1.2,18.893,M,-25.669,M,2.0,0031*4F';
const GGA_NONE = '$GNGGA,181535.00,,,,,0,00,9999.0,,,,,,*43';
const GST = '$GPGST,172814.0,0.006,0.023,0.020,273.6,0.023,0.020,0.031*6A';
const RMC = '$GNRMC,092721.00,A,2926.688113,N,11127.771644,E,0.780,,200520,,,D,V*1D';
const GSV = '$GPGSV,2,1,08,03,29,287,33,04,14,313,23,32,37,141,44,31,65,039,46,1*63';
const GSVH = '$GPGSVH,2,1,08,16,28,217,38,32,39,140,45,03,29,290,32,31,66,033,50,1*2F';
const VERSION = '#VERSION,92,GPS,FINE,2289,167126600,0,0,18,155;UM980,R4.10Build7923,HRPT00-S10C-P,2310415000001-MD22B1224961040,ff3bd496fd7ca68b,2022/09/28*45d62771';
const VERSION_EARLY = '#VERSION,98,GPS,UNKNOWN,1,711000,0,0,18,144;UM980,R4.10Build7923,HRPT00-S10C-P,2310415000001-MD22B1224961040,ff3bd496fd7ca68b,2022/09/28*55f61e51';
const REPLIES = [ // 命令への返事の実例．検査は先頭の文字を含む
  '$command,MODE,response: OK*5D',
  '$command,VERSION,response: OK*04',
  '$command,config,response: OK*54',
  '$command,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO,response: OK*1F',
  '#MODE,97,GPS,FINE,2389,337235000,0,0,18,969;MODE ROVER SURVEY,*18',
  '#MODE,97,GPS,FINE,2283,499142000,0,0,18,22;MODE BASE -1280206.5680 -4716804.4030 4086665.4840,*60',
  '$CONFIG,COM1,CONFIG COM1 115200*23',
  '$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 2*16',
  '$CONFIG,RTK,CONFIG RTK TIMEOUT 120*6C',
  '$CONFIG,MASK,MASK 5.0*25',
  '$devicename,COM3*65',
];
const LIST = '#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;';

const near = (a, b, eps = 1e-9) => A.ok(Math.abs(a - b) <= eps, `${a} と ${b}`);
const rx = (...lines) => { const r = new U.Rx(); lines.forEach((l) => r.feed(l, 1000)); return r; };
const heading = (over = {}, ms = 168052600) => {
  const v = { sol: 'SOL_COMPUTED', type: 'NARROW_INT', len: '0.5000', hdg: '10.0000', pitch: '1.0000', hs: '0.2000', ps: '0.4000', ...over };
  return U.uni(`UNIHEADINGA,89,GPS,FINE,2251,${ms},0,0,18,11;${v.sol},${v.type},${v.len},${v.hdg},${v.pitch},0.0000,${v.hs},${v.ps},"999",31,21,21,18,3,01,3,f3`);
};
const gga = (utc, q = 1) => U.nmea(`GNGGA,${utc},4004.73879510,N,11614.19821957,E,${q},28,0.7,61.8089,M,-8.4923,M,,`);
/* 受信強度cnの衛星をn機 */
const sats = (name, n, cn) => Array.from({ length: Math.ceil(n / 4) }, (_, i) => {
  const ids = Array.from({ length: Math.min(4, n - i * 4) }, (_, k) => i * 4 + k + 1);
  return U.nmea(`${name},${Math.ceil(n / 4)},${i + 1},${n},${ids.map((id) => `${String(id).padStart(2, '0')},45,100,${cn}`).join(',')},1`);
});
const demo = (scn, seconds) => {
  const d = new U.Demo({ start: Date.UTC(2026, 11, 27, 3) }), r = new U.Rx();
  d.scn = scn;
  let t = 0;
  for (let i = 0; i < seconds * 20; i++) { t += 50; d.step(0.05).forEach((l) => r.feed(l, t)); }
  return { d, r, t };
};

/* ---- 欄の名前，単位，符号 ---- */
test('gga：実例の値と，西経の符号，補正の古さ', () => {
  const g = rx(GGA).gga;
  A.deepEqual(Object.keys(g).sort(), ['age', 'alt', 'hdop', 'lat', 'lon', 'n', 'q', 'stn', 't', 'utc']);
  near(g.lat, 40 + 4.7387951 / 60);
  near(g.lon, 116 + 14.19821957 / 60);
  A.deepEqual([g.t, g.utc, g.q, g.n, g.hdop, g.alt, g.age, g.stn], [1000, '055234.00', 1, 28, 0.7, 61.8089, null, null]);
  const w = rx(GGA_WEST).gga;
  near(w.lon, -(122 + 2.26957864 / 60));
  A.deepEqual([w.q, w.age, w.stn], [2, 2, '0031']);
});
test('gga：測位なしでは，位置とHDOPを値として出さない', () => {
  const g = rx(GGA_NONE).gga;
  A.deepEqual([g.q, g.n, g.lat, g.lon, g.hdop, g.alt, g.age, g.stn], [0, 0, null, null, null, null, null, null]);
  const old = rx(gga('055234.00', 0)).gga; // 種類が0なのに値が残っている行
  A.deepEqual([old.lat, old.lon, old.hdop, old.alt], [null, null, null, null]);
});
test('rmc：m/sに直す．有効でなければ速度を出さない', () => {
  const m = rx(RMC).rmc;
  A.deepEqual([m.t, m.kt, m.crs, m.date], [1000, 0.78, null, '200520']);
  near(m.ms, 0.78 * 1852 / 3600);
  const v = rx(U.nmea('GNRMC,092721.00,V,,,,,0.780,12.0,200520,,,N,V')).rmc;
  A.deepEqual([v.kt, v.ms, v.crs], [null, null, null]);
});
test('gst：水平σは緯度と経度の2乗和の平方根', () => {
  const g = rx(GST).gst;
  A.deepEqual([g.lat, g.lon, g.alt], [0.023, 0.02, 0.031]);
  near(g.h, Math.sqrt(0.023 ** 2 + 0.02 ** 2));
});
test('hdg：実例の値', () => {
  const { t, ...h } = rx(HDG).hdg;
  A.equal(t, 1000);
  A.deepEqual(h, { sol: 'SOL_COMPUTED', type: 'NARROW_INT', len: 0.3718, hdg: 67.0255, pitch: -0.7974, hs: 0.8065, ps: 3.3818, stn: '999', trk: 31, used: 21, ok: true });
});
test('hdg：解がないとき，σが0のときは，0.0000を値として出さない', () => {
  for (const over of [{ sol: 'INSUFFICIENT_OBS', type: 'NONE', len: '0.0000', hdg: '0.0000', pitch: '0.0000', hs: '0.0000', ps: '0.0000' }, { type: 'NONE' }, { hs: '0.0000' }]) {
    const h = rx(heading(over)).hdg;
    A.deepEqual([h.ok, h.len, h.hdg, h.pitch, h.hs, h.ps], [false, null, null, null, null, null]);
  }
});
test('hdg：知らない解の種類は，そのまま出す', () => A.equal(rx(heading({ type: 'WIDE_X' })).hdg.type, 'WIDE_X'));
test('agcとjam：主がm，副がs．負の値は無効', () => {
  const r = rx(U.uni('AGCA,89,GPS,FINE,2251,168052600,0,0,18,11;41,39,44,-1,-1,63,-1,66,-1,-1'),
    U.uni('FREQJAMSTATUSA,89,GPS,FINE,2251,168052600,0,0,18,11;SINGLE,22,0,18,1,25,0,0,0'));
  A.deepEqual(r.agc, { t: 1000, m: [41, 39, 44], s: [63, null, 66] });
  A.deepEqual(r.jam, { t: 1000, r: [22, 18, 25], f: [0, 1, 0] });
});
test('ver：引用符があってもなくても，VERSIONでもVERSIONAでも読める．simは版がSIMで始まるとき', () => {
  A.deepEqual(rx(VERSION).ver, { t: 1000, model: 'UM980', fw: 'R4.10Build7923', date: '2022/09/28', sim: false });
  const q = rx(U.uni('VERSIONA,89,GPS,FINE,2251,168052600,0,0,18,11;"UM982","SIM-ESP32","-","-","-","2026/12/27"')).ver;
  A.deepEqual([q.model, q.fw, q.sim], ['UM982', 'SIM-ESP32', true]);
});
test('衛星：主副を分け，衛星系と番号の順に並べる', () => {
  const r = rx('$GQGSV,1,1,02,02,70,095,50,07,42,163,47,8*64', GSV, GSVH);
  A.deepEqual(r.live('m', 1000).map(([k]) => k), ['G03', 'G04', 'G31', 'G32', 'J02', 'J07']);
  const { sys, id, el, az, cn } = Object.fromEntries(r.live('s', 1000)).G31;
  A.deepEqual([sys, id, el, az, cn], ['G', 31, 66, 33, 50]);
  near(r.avg('s', 1000), (38 + 45 + 32 + 50) / 4);
  A.equal(new U.Rx().avg('m', 1000), null);
  A.deepEqual(U.SYS.map(([, n]) => n).slice(0, 5), ['GPS', 'GLONASS', 'Galileo', 'BeiDou', 'QZSS']);
});
test('衛星：受信強度が空の衛星は，受信中に数えない．信号IDのない行も読める', () => {
  const r = rx('$GPGSV,4,1,13,02,02,213,,03,-3,000,,11,00,121,,14,13,172,05*67');
  A.deepEqual(r.live('m', 1000).map(([k, o]) => [k, o.cn]), [['G14', 5]]);
  for (let t = 2000; t <= 6000; t += 1000) r.feed(U.nmea(`GPGSV,1,1,01,14,13,172,${40 - t / 1000}`), t);
  A.equal(r.live('m', 6000)[0][1].cn, 34);
  near(r.rate('GPGSV', 6000), 1, 1e-6);
});
test('範囲外の値は出さない', () => {
  A.equal(rx(U.nmea('GNGGA,055234.00,9504.7,N,11614.1,E,1,28,0.7,61.8,M,-8.4,M,,')).gga.lat, null);
  A.equal(rx(U.nmea('GNGGA,055234.00,4061.0,N,11614.1,E,1,28,0.7,61.8,M,-8.4,M,,')).gga.lat, null);
  A.equal(rx(U.nmea('GPGSV,1,1,01,03,29,287,100,1')).live('m', 1000).length, 0);
  const o = rx(U.nmea('GPGSV,1,1,01,03,91,361,40,1')).live('m', 1000)[0][1];
  A.deepEqual([o.el, o.az, o.cn], [null, null, 40]);
});

/* ---- 古さ ---- */
test('古い：3000 msちょうどから．衛星は4000 msちょうどから', () => {
  const r = rx(GGA, GSV);
  A.equal(U.STALE, 3000);
  A.equal(r.fresh(r.gga, 3999), r.gga);
  A.equal(r.fresh(r.gga, 4000), null);
  A.equal(r.fresh(null, 1000), null);
  A.equal(r.live('m', 4999).length, 4);
  A.equal(r.live('m', 5000).length, 0);
});

/* ---- 行の読み方（PLAN第5節の不具合1〜3を含む） ---- */
test('不具合1：命令への返事の検査．先頭の文字を含んでも含まなくても読む', () => {
  for (const line of REPLIES) {
    const r = new U.Rx(), body = line.slice(0, -2);
    A.notEqual(r.feed(line, 1), null, line);
    A.notEqual(r.feed(body + U.nmeaSum(line.slice(1, -3)), 1), null, '先頭を含まない ' + line);
    A.equal(r.bad, 0);
    A.equal(r.feed(body + '00', 1), null, '違う検査 ' + line);
    A.equal(r.bad, 1);
    A.deepEqual(r.raw.map((x) => x.kind), ['rs', 'rs', 'er']);
  }
});
test('不具合1：ふつうのNMEAとUnicoreは，1通りの検査だけ', () => {
  A.equal(new U.Rx().feed(GGA.slice(0, -2) + '74', 1), null); // 50と$（24）のXOR
  A.equal(new U.Rx().feed(HDG.slice(0, -8) + U.nmeaSum(HDG.slice(0, -9)), 1), null);
});
test('不具合2：前にゴミが付いても，途中の$か#から読む', () => {
  for (const junk of ['@@x', '$GNGGA,0552', '#UNIHEADINGA,89,GPS*', '\x00\xff$', '4.1,M,,*5']) {
    const r = new U.Rx();
    A.equal(r.feed(junk + GGA, 1), 'GNGGA', junk);
    A.deepEqual([r.lines, r.bad, r.raw.map((x) => x.kind).join()], [1, 1, 'er,']);
    A.equal(r.feed(junk + HDG, 1), 'UNIHEADINGA', junk);
  }
});
test('くっついた2つの文は両方読む．エラーに数えない', () => {
  const r = rx(HDG + HDG2 + GGA);
  A.deepEqual([r.lines, r.bad, r.msgs.UNIHEADINGA.n, r.hdg.hdg, r.gga.n], [1, 0, 2, 88.4714, 28]);
});
test('途中で切れた行は捨てて，1件と数える', () => {
  for (const line of [HDG.slice(0, 90), GGA.slice(0, -1), GGA.slice(3), 'abc']) {
    const r = rx(line);
    A.deepEqual([r.lines, r.bad, r.last, r.gga, r.hdg], [1, 1, null, null, null], line);
    A.equal(r.raw[0].text, line);
  }
});
test('空の行は数えない．前後の空白は無視する', () => {
  const r = rx('', '\r\n', GGA + '\r');
  A.deepEqual([r.lines, r.bad, r.last], [1, 0, 1000]);
});
test('長すぎる行：16384文字まで読む', () => {
  const head = 'OBSVMA,97,GPS,FINE,2190,364831000,0,0,18,1;';
  const make = (n) => U.uni(head + 'x'.repeat(n - U.uni(head).length));
  const r = new U.Rx();
  A.equal(make(16384).length, 16384);
  A.equal(r.feed(make(16384), 1), 'OBSVMA');
  A.equal(r.feed(make(16385), 1), null);
  A.deepEqual([r.lines, r.bad], [2, 1]);
});
test('不具合3：エラーの割合は直近300行', () => {
  const r = new U.Rx();
  A.equal(r.badRate(), 0);
  for (let i = 0; i < 100; i++) r.feed('xx', 1);
  A.equal(r.badRate(), 1);
  for (let i = 0; i < 299; i++) r.feed(GGA, 1);
  near(r.badRate(), 1 / 300);
  r.feed(GGA, 1);
  A.deepEqual([r.badRate(), r.bad, r.lines], [0, 100, 400]);
});
test('起動中の行と，検査のない出力の一覧は，エラーに数えない', () => {
  const r = rx('$devicename,COM3*65', LIST, '2', 'GNGGA COM1 1', 'HWSTATUSA COM1 1');
  A.deepEqual([r.bad, r.port, Object.keys(r.msgs)], [0, 'COM3', []]);
  A.equal(rx('GNGGA COM1 1').bad, 1); // 一覧の途中でなければ読めない行
});

/* ---- 数えるもの，ためるもの ---- */
test('rate：周期．止まれば0．msgsには返事を入れない', () => {
  const r = new U.Rx();
  for (let t = 0; t <= 5000; t += 100) { r.feed(HDG, t); if (t % 1000 === 0) r.feed(REPLIES[0], t); }
  near(r.rate('UNIHEADINGA', 5000), 10, 1e-6);
  near(r.rate('UNIHEADINGA', 7999), 10, 1e-6);
  A.equal(r.rate('UNIHEADINGA', 8000), 0);
  A.equal(r.rate('ない', 5000), 0);
  A.deepEqual(Object.keys(r.msgs), ['UNIHEADINGA']);
  A.deepEqual([r.msgs.UNIHEADINGA.kind, r.msgs.UNIHEADINGA.n, r.msgs.UNIHEADINGA.last, r.msgs.UNIHEADINGA.f[0]], ['uni', 51, 5000, 'SOL_COMPUTED']);
});
test('rate：周期の長い出力は，平均の周期の2.5倍まで止まったとみなさない．止まったあとは数え直す', () => {
  const r = new U.Rx();
  for (let t = 0; t <= 30000; t += 5000) r.feed(HDG, t);
  near(r.rate('UNIHEADINGA', 30000 + 12499), 0.2, 1e-9);
  A.equal(r.rate('UNIHEADINGA', 30000 + 12500), 0);
  for (let t = 100e3; t <= 100500; t += 100) r.feed(HDG, t);
  near(r.rate('UNIHEADINGA', 100500), 10, 1e-6); // 前の周期や，止まっていた時間が混ざらない
});
test('rate：GSVは，何行あっても，信号IDごとの組があっても1回', () => {
  const r = new U.Rx(), g = (b) => U.nmea('GPGSV,' + b);
  for (let t = 0; t <= 5000; t += 1000)
    ['2,1,05,01,45,100,40,02,45,100,40,03,45,100,40,04,45,100,40,1', '2,2,05,05,45,100,40,1', '1,1,01,01,45,100,38,6', '1,1,01,01,45,100,39,8'].forEach((b, i) => r.feed(g(b), t + i * 6));
  near(r.rate('GPGSV', 5018), 1, 1e-6);
  A.equal(r.live('m', 5018).length, 5);
  A.equal(Object.fromEntries(r.live('m', 5018)).G01.cn, 40); // 信号のうち一番強いもの
});
test('raw：種類，通し番号，上限', () => {
  const r = rx(GGA, REPLIES[0], 'xx');
  r.note('tx', 'VERSIONA', 1500);
  A.deepEqual(r.raw.map((x) => [x.seq, x.kind, x.t]), [[1, '', 1000], [2, 'rs', 1000], [3, 'er', 1000], [4, 'tx', 1500]]);
  A.equal(r.raw[0].text, GGA);
  r.reset();
  A.deepEqual(r.raw, []);
  for (let i = 0; i < 2100; i++) r.note('', 'x', 1);
  A.deepEqual([r.raw.length, r.raw[1999].seq], [2000, 2104]);
});
test('series：届くたびに足し，解がないときと，3000 msあいたときは線を切る', () => {
  const r = new U.Rx();
  r.feed(heading({ hdg: '10.0000' }), 0);
  r.feed(heading({ hdg: '11.0000' }), 2999);
  r.feed(heading({ hdg: '12.0000' }), 5999);
  r.feed(heading({ sol: 'INSUFFICIENT_OBS', type: 'NONE' }), 6099);
  A.deepEqual(r.series('hdg').map(([, v]) => v), [10, 11, null, 12, null]);
  A.deepEqual(r.series('hdg').filter(([, v]) => v != null).map(([t]) => t), [0, 2999, 5999]);
  for (const k of ['pitch', 'hs', 'ps', 'len']) A.equal(r.series(k).length, 5, k);
  A.deepEqual(r.series('alt'), []);
  r.feed(GGA, 6100);
  r.feed(GST, 6100);
  r.feed(GSV, 6100);
  r.feed(GSVH, 6100);
  A.deepEqual([r.series('alt'), r.series('q'), r.series('age')], [[[6100, 61.8089]], [[6100, 1]], [[6100, null]]]);
  near(r.series('sh')[0][1], Math.hypot(0.023, 0.02));
  A.deepEqual([r.series('cm').at(-1), r.series('cs').at(-1)], [[6100, 36.5], [6100, 41.25]]);
});
test('series：600秒ぶんだけ残す', () => {
  const r = new U.Rx();
  for (let t = 0; t <= 700e3; t += 1000) r.feed(HDG, t);
  A.equal(r.series('hdg')[0][0], 100e3);
});
test('pos：測位できた点だけ．3600点まで．clear()で消える', () => {
  const r = rx(GGA_NONE, GGA);
  A.deepEqual(Object.keys(r.pos[0]).sort(), ['alt', 'lat', 'lon', 'q', 't']);
  A.equal(r.pos.length, 1);
  for (let i = 0; i < 3700; i++) r.feed(GGA, 2000 + i);
  A.deepEqual([r.pos.length, r.pos.at(-1).t], [3600, 5699]);
  r.clear();
  A.deepEqual([r.pos, r.series('alt'), r.lines, r.bad, r.badRate()], [[], [], 0, 0, 0]);
  A.ok(r.gga && r.raw.length && r.rows.length);
});
test('rows：同じUTCの値を1行にまとめる．Unicoreの時刻はうるう秒を引く', () => {
  const r = rx(gga('224034.60'), U.nmea('GNRMC,224034.60,A,,,,,1.0,90.0,050323,,,A,V'), HDG, gga('224034.80'));
  A.equal(r.rows.length, 2);
  const [a, b] = r.rows;
  A.deepEqual([a.utc, a.hdg, a.len, a.q, a.crs, a.type], [81634600, 67.0255, 0.3718, 1, 90, 'NARROW_INT']);
  near(a.v, 1852 / 3600);
  A.equal(b.hdg, undefined);
  const small = new U.Rx({ maxRows: 2 });
  ['000001.00', '000002.00', '000003.00'].forEach((u, i) => small.feed(gga(u), i));
  A.deepEqual(small.rows.map((x) => x.utc), [2000, 3000]);
  A.equal(new U.Rx().maxRows, 72000);
});

/* ---- 時刻とCSV ---- */
test('lineTime：その日のUTCのms', () => {
  A.equal(U.lineTime(GGA), ((5 * 60 + 52) * 60 + 34) * 1000);
  A.equal(U.lineTime(RMC), ((9 * 60 + 27) * 60 + 21) * 1000);
  A.equal(U.lineTime(GST), ((17 * 60 + 28) * 60 + 14) * 1000);
  A.equal(U.lineTime(HDG), 168052600 - 18000 - 86400000); // 週の始まりから1日と22:40:34.6
  A.equal(U.lineTime(heading({}, 5000)), 86400000 - 13000); // うるう秒で前の日へ
  for (const line of [GSV, REPLIES[0], VERSION_EARLY, GGA.replace('*50', '*51'), GGA_NONE.replace('181535.00', ''), '', 'xx']) A.equal(U.lineTime(line), null, line);
});
test('utc：受信元の時刻を，その日のUTCに直す．飛んだところの前と後を分ける', () => {
  const r = new U.Rx(), at = (ms) => { const d = new Date(ms).toISOString(); return gga(d.slice(11, 13) + d.slice(14, 16) + d.slice(17, 22)); };
  A.equal(r.utc(1000), null);
  r.feed(GSV, 500);
  A.equal(r.utc(1000), null); // 時刻のない行だけ
  r.feed(at(51529300), 1000); // 14:18:49.30
  A.deepEqual([r.utc(1000), r.utc(1500), r.utc(900)], [51529300, 51529800, 51529200]);
  r.feed(at(51530300), 2010); // 届くのが10 ms遅れた
  A.equal(r.utc(2010), 51530300);
  r.feed(at(52130300), 5010); // ログの再生で，600秒の空白を3秒に縮めたとき
  A.deepEqual([r.utc(5010), r.utc(2010)], [52130300, 51530300]);
  const day = new U.Rx();
  day.feed(at(86399900), 0);
  A.equal(day.utc(200), 100); // 0時をまたぐ
  day.feed(at(100), 210);
  A.equal(day.utc(210), 100);
  near(day.utc(0), 86399900, 10);
  day.reset();
  A.equal(day.utc(0), null);
});
test('hms：時刻の書き方', () => {
  A.deepEqual([U.hms(51529320), U.hms(0), U.hms(86399999), U.hms(null)], ['14:18:49.3', '00:00:00.0', '23:59:59.9', '—']);
});
test('csv：BOM，列名と単位，CRLF，値がなければ空欄', () => {
  const text = U.csv(rx(gga('224034.60'), HDG).rows), lines = text.split('\r\n');
  A.equal(text[0], '\ufeff');
  A.equal(lines.length, 3);
  A.equal(lines[2], '');
  const head = lines[0].slice(1).split(','), cells = lines[1].split(',');
  A.equal(head.length, U.COLUMNS.length);
  A.equal(cells.length, head.length);
  const at = (word) => cells[head.findIndex((h) => h.startsWith(word))];
  A.equal(at('UTC'), '22:40:34.600');
  A.equal(+at('方位 [°]'), 67.0255);
  near(+at('緯度 [°]'), 40.0789799183, 1e-8);
  A.equal(at('対地速度 [m/s]'), '');
  A.equal(U.csv([{ utc: 0, type: 'A,"B"' }]).split('\r\n')[1].includes('"A,""B"""'), true);
});

/* ---- 設定（不具合7） ---- */
test('不具合7：読むまで今の設定はない．読めた項目だけが入る', () => {
  const r = rx(GGA, HDG);
  A.deepEqual(r.cfg, {});
  r.feed('$CONFIG,COM1,CONFIG COM1 115200*23', 2000);
  r.feed(REPLIES[4], 2000);
  r.feed(U.reply('$CONFIG,HEADING,CONFIG HEADING OFFSET 90.0 -1.5'), 2000);
  r.feed(U.reply('$CONFIG,HEADING,CONFIG HEADING LENGTH 50 2'), 2000);
  r.feed(U.reply('$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6'), 2000);
  A.deepEqual(r.cfg.COM1, { value: 115200, t: 2000, raw: '$CONFIG,COM1,CONFIG COM1 115200*23' });
  A.deepEqual(U.values(r.cfg), { COM1: 115200, MODE: 'ROVER SURVEY', 'HEADING.OFFSET': 90, 'HEADING.PITCH': -1.5, 'HEADING.LENGTH': 50, 'HEADING.TOL': 2, SIGNALGROUP: '3 6' });
});
test('cfg：出力の一覧は，数がそろってから入る．載っていない出力は0', () => {
  const r = rx(LIST, '3', 'GNGGA COM1 0.2', 'UNIHEADINGA COM1 0.1');
  A.deepEqual(r.cfg, {});
  r.feed(HDG, 1000); // 間に別の行が入ってもよい
  r.feed('HWSTATUSA COM1 1', 1000);
  const v = U.values(r.cfg);
  A.deepEqual([v['OUT.GPGGA'], v['OUT.UNIHEADINGA'], v['OUT.GPGSV'], Object.keys(v).length], [0.2, 0.1, 0, 8]);
});
test('cfg：ポートが2つ以上あるときは，つないでいるポートの分だけ', () => {
  const list = [LIST, '2', 'GPGGA COM1 1', 'GPGGA COM2 0.05'];
  A.deepEqual(rx(...list).cfg, {});
  A.equal(rx(U.reply('$devicename,COM2'), ...list).cfg['OUT.GPGGA'].value, 0.05);
});
test('cfg：命令にOKが返った項目は，読み直すまで消える', () => {
  const read = [U.reply('$CONFIG,HEADING,CONFIG HEADING OFFSET 90 0'), REPLIES[4], LIST, '1', 'GPGGA COM1 1'];
  const after = (cmd, result = 'OK') => Object.keys(rx(...read, U.reply(`$command,${cmd},response: ${result}`)).cfg);
  A.equal(after('CONFIG').length, 11);
  A.equal(after('config heading offset 0 0').length, 9);
  A.equal(after('GPGGA 0.2').length, 10);
  A.equal(after('UNLOG').length, 3);
  A.equal(after('SAVECONFIG').length, 11);
  A.equal(after('FRESET').length, 0);
  A.equal(after('RESET').length, 0);
  A.equal(after('CONFIG SIGNALGROUP 4 5').length, 0);
  A.equal(after('GPGGA 0.2', 'PARSING FAILD NO MATCHING FUNC  GPGGA 0.2').length, 11);
  A.equal(Object.keys(rx(...read, '$devicename,COM3*65').cfg).length, 0);
});
test('renew：基板の中身だけを忘れる．ためた値は残す', () => {
  const r = rx('$devicename,COM3*65', VERSION, REPLIES[4], GGA, HDG);
  r.renew();
  A.deepEqual([r.cfg, r.ver, r.port, r.last], [{}, null, null, null]);
  A.equal(U.diagnose(r, { now: 20000, state: 'open', since: 20000 })[0].text, '受信待ち'); // 切れていた間を「受信なし」にしない
  A.ok(r.gga && r.pos.length && r.rows.length && r.series('hdg').length);
  A.equal(r.lines, 5);
});
test('replies：命令と結果', () => {
  const r = rx('$command,MODE,response: OK*5D', '$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40', REPLIES[3]);
  A.deepEqual(r.replies.map(({ t, cmd, ok }) => [t, cmd, ok]), [[1000, 'MODE', true], [1000, 'badResponse', false], [1000, 'CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO', true]]);
  A.equal(r.replies[1].text, 'PARSING FAILD NO MATCHING FUNC  BADRESPONSE');
});
test('SETTINGS：項目の形と，そろっていること', () => {
  const keys = U.SETTINGS.map((s) => s.key);
  A.equal(new Set(keys).size, keys.length);
  for (const k of [...U.OUTPUTS.map(([n]) => 'OUT.' + n), 'HEADING.LENGTH', 'HEADING.TOL', 'HEADING.OFFSET', 'HEADING.PITCH', 'MODE', 'SIGNALGROUP', 'COM1', 'COM2', 'COM3']) A.ok(keys.includes(k), k);
  for (const s of U.SETTINGS) {
    A.ok(s.group && s.label && typeof s.unit === 'string', s.key);
    A.ok(['select', 'number', 'read'].includes(s.type), s.key);
    if (s.type === 'select') for (const [v] of s.options) A.ok(U.valid(s.key, v), `${s.key} ${v}`);
    if (s.type === 'number') A.deepEqual([U.valid(s.key, s.min), U.valid(s.key, s.max), U.valid(s.key, s.max + 1), U.valid(s.key, s.min - 1)], [true, true, false, false], s.key);
    if (s.type === 'read') A.equal(U.valid(s.key, 115200), false);
  }
  const of = (k) => U.SETTINGS.find((s) => s.key === k);
  A.deepEqual([of('HEADING.OFFSET').min, of('HEADING.OFFSET').max, of('HEADING.PITCH').min, of('HEADING.PITCH').max, of('HEADING.LENGTH').unit], [-180, 180, -90, 90, 'cm']);
});
test('commands：変えた分だけ．組の相手が分からなければ作らない', () => {
  const now = { 'OUT.GPGGA': 1, 'OUT.GPGSV': 1, 'HEADING.OFFSET': 90, 'HEADING.PITCH': -1.5, MODE: 'ROVER SURVEY', SIGNALGROUP: '3 6' };
  A.deepEqual(U.commands(now, {}), { list: [], need: [] });
  A.deepEqual(U.commands(now, { ...now }), { list: [], need: [] });
  A.deepEqual(U.commands(now, { SIGNALGROUP: '4 5', 'OUT.GPGGA': 0.2, 'OUT.GPGSV': 0, 'HEADING.OFFSET': 0, MODE: 'ROVER UAV' }).list,
    ['CONFIG SIGNALGROUP 4 5', 'CONFIG HEADING OFFSET 0 -1.5', 'MODE ROVER UAV', 'GPGGA 0.2', 'UNLOG GPGSV']); // 再起動するものは最初．保存していないほかの設定が消えるため
  A.deepEqual(U.commands({}, { 'HEADING.LENGTH': 50 }), { list: [], need: ['HEADING.TOL'] });
  A.deepEqual(U.commands({}, { 'HEADING.LENGTH': 50, 'HEADING.TOL': 2 }), { list: ['CONFIG HEADING LENGTH 50 2'], need: [] });
});
test('danger：4つの命令だけ．大文字小文字と空白によらない', () => {
  for (const [cmd, name] of [['FRESET', 'FRESET'], [' reset ', 'RESET'], ['SaveConfig', 'SAVECONFIG'], ['config   signalgroup 3 6', 'CONFIG SIGNALGROUP'], ['$RESET*55', 'RESET']]) {
    const d = U.danger(cmd);
    A.equal(d && d.name, name, cmd);
    A.equal(d.restart, name !== 'SAVECONFIG', cmd);
    A.ok(d.text && !d.text.includes('\n'), cmd);
  }
  for (const cmd of ['', 'VERSIONA', 'CONFIG', 'CONFIG COM1 115200', 'UNLOG', 'MODE ROVER SURVEY', 'RESETX', ...U.BASIC, ...U.READ]) A.equal(U.danger(cmd), null, cmd);
});
test('設定ファイル：書き出して読むと戻る．危険な命令と，分からない行は取り込まない', () => {
  const v = { 'OUT.GPGGA': 0.2, 'OUT.GPGSV': 0, 'HEADING.LENGTH': 50.5, 'HEADING.TOL': 2, 'HEADING.OFFSET': -90, 'HEADING.PITCH': 0, MODE: 'ROVER SURVEY', SIGNALGROUP: '3 6' };
  const text = U.exportConfig({ ...v, COM1: 115200 });
  A.deepEqual(U.importConfig(text), { values: v, ignored: [] });
  A.deepEqual(text.trim().split(/\r?\n/).filter((l) => l[0] !== '#').sort(), ['CONFIG HEADING LENGTH 50.5 2', 'CONFIG HEADING OFFSET -90 0', 'CONFIG SIGNALGROUP 3 6', 'GPGGA 0.2', 'MODE ROVER SURVEY', 'UNLOG GPGSV']);
  const r = U.importConfig('\ufeff# 注釈\r\n\r\nFRESET\nreset\nSAVECONFIG\nCONFIG HEADING OFFSET 200 0\nGPGGA COM2 1\ngngga 1\nよく分からない行\nCONFIG COM1 9600\n');
  A.deepEqual(r.values, { 'OUT.GPGGA': 1 });
  A.deepEqual(r.ignored, ['FRESET', 'reset', 'SAVECONFIG', 'CONFIG HEADING OFFSET 200 0', 'GPGGA COM2 1', 'よく分からない行', 'CONFIG COM1 9600']);
});
test('基本の出力：NMEAはGPで頼む', () => {
  A.deepEqual(U.BASIC, ['GPGGA 0.2', 'GPRMC 1', 'GPGST 1', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1']);
  A.deepEqual([...U.READ].sort(), ['CONFIG', 'MODE', 'UNILOGLIST', 'VERSIONA']);
});
test('fieldNames：中身と同じ長さ', () => {
  const r = rx(GGA, HDG, GSV, GSV.replace(',1*63', '*') + U.nmeaSum(GSV.slice(1, -5)), VERSION, U.uni('ABCA,1,GPS,FINE,2251,1,0,0,18,1;1,2'));
  for (const [name, m] of Object.entries(r.msgs)) {
    const n = U.fieldNames(name, m.f);
    A.equal(n.length, m.f.length, name);
    A.ok(n.every((x) => typeof x === 'string' && x), name);
  }
  const names = U.fieldNames('GPGSV', GSV.slice(1, -3).split(',').slice(1));
  A.equal(names.at(-1), '信号ID');
});

/* ---- 診断 ---- */
const KEYS = ['link', 'main', 'fix', 'sub', 'heading', 'corr'];
const check = (rows) => {
  A.deepEqual(rows.map((x) => x.key), KEYS);
  A.deepEqual(rows.map((x) => x.title), ['通信', '主アンテナ', '測位', '副アンテナ', '方位', '補正データ']);
  for (const x of rows) {
    A.deepEqual(Object.keys(x).sort(), ['fix', 'key', 'note', 'st', 'text', 'title']);
    A.ok(typeof x.text === 'string');
    if (x.st === 'warn' || x.st === 'bad') A.ok(x.fix && x.note.startsWith(x.title + '：'), x.key);
    else A.equal(x.note, null, x.key);
  }
  return rows;
};
const st = (rows) => check(rows).map((x) => x.st).join(' ');
const good = (over = {}) => rx(...sats('GPGSV', 12, 40), ...sats('GPGSVH', 12, 40), GGA, heading(over));
const diag = (r, o = {}) => U.diagnose(r, { now: 1000, state: 'open', ...o });
const row = (rows, key) => rows.find((x) => x.key === key);

test('診断：PLANの表のとおり', () => {
  const want = { ok: 'ok ok ok ok ok off', weak: 'ok ok ok warn warn off', noslave: 'ok ok ok bad bad off', noant: 'ok bad bad ok bad off', mute: 'bad off off off off off', rtk: 'ok ok ok ok ok ok' };
  for (const [scn, w] of Object.entries(want)) {
    const { r, t } = demo(scn, 15);
    for (const base of [null, 0.5]) A.equal(st(U.diagnose(r, { now: t, state: 'open', base })), w, `${scn} ${base}`);
  }
  const g = demo('garbage', 15);
  A.equal(row(check(U.diagnose(g.r, { now: g.t, state: 'open' })), 'link').st, 'warn');
});
test('診断：5秒の無音で通信が異常になり，再開すると正常に戻る', () => {
  const { d, r, t } = demo('ok', 5);
  d.scn = 'cut';
  let now = t;
  const at = [];
  for (let i = 0; i < 200; i++) { now += 50; d.step(0.05).forEach((l) => r.feed(l, now)); at.push(U.diagnose(r, { now, state: 'open' })[0].st); }
  A.equal(at[58], 'ok'); // 2.95秒
  A.equal(at[60], 'bad'); // 3.05秒
  A.equal(at[98], 'bad');
  A.equal(at.at(-1), 'ok');
});
test('診断：つないでいない．判定中．途切れた．つないだ直後', () => {
  const link = (state) => {
    const rows = U.diagnose(good(), { now: 1000, state });
    A.match(st(rows), / off off off off off$/);
    return [rows[0].st, rows[0].text, rows[0].note];
  };
  A.deepEqual(link('closed'), ['off', '未接続', null]);
  A.deepEqual(link('opening'), ['off', '接続中', null]);
  A.deepEqual(link('lost'), ['bad', '切断', '通信：切断']); // 新しい値が残っていても，すぐ異常にする
  const r = new U.Rx();
  A.equal(st(diag(r, { now: 3999, since: 1000 })), 'off off off off off off');
  A.equal(st(diag(r, { now: 4000, since: 1000 })), 'bad off off off off off');
});
test('診断：値の書き方', () => {
  const r = diag(good());
  A.deepEqual(r.map((x) => x.text), ['0 / 8', '12 機　40 dB-Hz', '単独測位', '12 機　40 dB-Hz', '10.0°　σ 0.20°', '']);
  A.equal(row(diag(good({ len: '0.4590' }), { base: 0.5 }), 'heading').text, '基線長 -4.1 cm');
  A.equal(row(diag(good({ len: '0.5410' }), { base: 0.5 }), 'heading').text, '基線長 +4.1 cm');
  A.equal(row(diag(rx(...sats('GPGSV', 12, 40), ...sats('GPGSVH', 12, 27), GGA, HDG)), 'sub').note, '副アンテナ：受信が弱い');
});
test('不具合8：基線長は，未設定なら比べない．差がちょうど3 cmなら正常', () => {
  const h = (len, base) => row(diag(good({ len }), { base }), 'heading').st;
  A.equal(h('0.9000', null), 'ok');
  A.deepEqual([h('0.5300', 0.5), h('0.4700', 0.5), h('0.5301', 0.5), h('0.4699', 0.5)], ['ok', 'ok', 'warn', 'warn']);
  A.deepEqual([h('0.3300', 0.3), h('1.1300', 1.1)], ['ok', 'ok']); // 小数の誤差で外れない
});
test('baseDiff：受信機の計算値 − ツールバーの値．0.1 mmに丸めてから比べる', () => {
  const d = (len, base, over) => U.baseDiff(rx(heading({ len, ...over })).hdg, base);
  A.deepEqual(d('0.5300', 0.5), { diff: 0.03, over: false }); // 0.53 − 0.5 は 0.030000000000000027
  A.deepEqual(d('0.4590', 0.5), { diff: -0.041, over: true });
  A.deepEqual([d('0.5300', null), d('0.5300', 0.5, { type: 'NONE' }), U.baseDiff(null, 0.5)], [null, null, null]);
});
test('診断：しきい値の境目', () => {
  A.deepEqual(['1.0000', '1.0001'].map((hs) => row(diag(good({ hs })), 'heading').st), ['ok', 'warn']);
  const sub = (n, cn) => row(diag(rx(...sats('GPGSV', 12, 40), ...sats('GPGSVH', n, cn), GGA, HDG)), 'sub').st;
  A.deepEqual([sub(10, 35), sub(9, 35), sub(10, 34)], ['ok', 'warn', 'warn']);
  A.equal(row(diag(rx(...sats('GPGSV', 12, 40), U.nmea('GPGSVH,1,1,00,1'), GGA, HDG)), 'sub').st, 'bad'); // 0機の行
  const link = (bad) => { const r = new U.Rx(); for (let i = 0; i < 300; i++) r.feed(i < bad ? 'xx' : GGA, 1000); return diag(r)[0].st; };
  A.deepEqual([link(6), link(7)], ['ok', 'warn']); // 2.0%と2.3%
});
test('診断：古い値を使わない', () => {
  const r = good();
  r.feed(VERSION, 3500);
  A.equal(st(diag(r, { now: 4000 })), 'ok ok warn ok warn off');
});
test('診断：まだ届いていない項目は，衛星は4秒，ほかは3秒まで「受信待ち」．そのあと異常か注意', () => {
  const r = rx(VERSION), at = (now) => { r.feed(VERSION, now); return st(diag(r, { now })); };
  A.deepEqual(diag(r).slice(1, 5).map((x) => [x.st, x.text, x.note]), Array(4).fill(['off', '受信待ち', null]));
  A.deepEqual([3999, 4000, 4999, 5000].map(at), ['ok off off off off off', 'ok off warn off warn off', 'ok off warn off warn off', 'ok bad warn bad warn off']);
});
test('診断：補正データの状態', () => {
  const c = (q, corr) => row(diag(rx(gga('055234.00', q)), { corr }), 'corr').st;
  A.deepEqual([c(1, null), c(1, { state: 'closed' }), c(1, { state: 'connecting' }), c(1, { state: 'open' }), c(1, { state: 'lost' })], ['off', 'off', 'off', 'warn', 'bad']);
  A.deepEqual([c(2, null), c(4, { state: 'open' }), c(5, { state: 'open' }), c(4, { state: 'lost' })], ['ok', 'ok', 'ok', 'bad']);
});

/* ---- 偽データ ---- */
test('Demo：時刻は進めた分だけ進む．型番と版で偽データと分かる', () => {
  const { r, d } = demo('ok', 10);
  A.equal(r.bad, 0);
  A.equal(r.gga.utc, '030010.00');
  A.equal(r.rows.length, 100);
  d.command('VERSIONA').forEach((l) => r.feed(l, 1e4));
  A.deepEqual([r.ver.model, r.ver.sim], ['UM982', true]);
});
test('Demo：命令で状態と設定が変わり，読み直せる', () => {
  const d = new U.Demo(), r = new U.Rx(), send = (c) => d.command(c).forEach((l) => r.feed(l, 1000));
  A.deepEqual(d.command('badResponse'), ['$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40']);
  A.deepEqual(d.command('MODE')[0], '$command,MODE,response: OK*5D');
  send('CONFIG HEADING LENGTH 50 2');
  send('GPGGA 0.1');
  U.READ.forEach(send);
  const v = U.values(r.cfg);
  for (const s of U.SETTINGS) A.ok(s.key in v, s.key);
  A.deepEqual([r.bad, v['HEADING.LENGTH'], v['OUT.GPGGA']], [0, 50, 0.1]);
  send('SIM NOSLAVE');
  A.equal(d.scn, 'noslave');
  A.throws(() => { d.scn = 'ない'; });
  d.scn = 'mute';
  A.deepEqual(d.command('VERSIONA'), []);
  send('SIM OK');
  A.equal(d.scn, 'ok');
});
test('Demo：再起動する命令のあとは2秒黙り，命令も捨てる．そのあと$devicenameを1行出す', () => {
  for (const [cmd, outputs] of [['RESET', true], ['FRESET', false], ['CONFIG SIGNALGROUP 4 5', true]]) {
    const d = new U.Demo();
    d.command('CONFIG HEADING OFFSET 90 0');
    A.equal(d.command(cmd)[0], U.reply(`$command,${cmd},response: OK`));
    const quiet = [];
    for (let i = 0; i < 39; i++) quiet.push(...d.step(0.05), ...d.command('MODE'));
    A.deepEqual(quiet, [], cmd);
    A.deepEqual(d.step(0.05), ['$devicename,COM1*67']);
    A.equal(d.command('MODE').length, 2);
    const lines = [];
    for (let i = 0; i < 40; i++) lines.push(...d.step(0.05));
    A.equal(lines.length > 0, outputs, cmd);
    const kept = d.command('CONFIG');
    A.equal(kept.some((l) => l.includes('OFFSET 90 0')), false, cmd); // 保存していない設定は消える
    A.equal(kept.some((l) => l.includes('SIGNALGROUP 4 5')), cmd.startsWith('CONFIG'), cmd); // 信号の組だけは自動で保存する
  }
  const same = new U.Demo();
  same.command('CONFIG SIGNALGROUP 3 6'); // 変わらなければ再起動しない
  A.equal(same.command('MODE').length, 2);
});
test('Demo：CUTの間は返事もしない．GARBAGEでも返事と版の行は化けない', () => {
  const d = new U.Demo(), r = new U.Rx();
  A.equal(d.command('SIM CUT').length, 1);
  A.deepEqual(d.command('VERSIONA'), []);
  for (let i = 0; i < 101; i++) d.step(0.05);
  A.equal(d.command('VERSIONA').length, 2);
  d.scn = 'garbage';
  for (let i = 0; i < 20; i++) d.command('VERSIONA').forEach((l) => r.feed(l, i));
  A.deepEqual([r.bad, r.ver.sim], [0, true]);
});
