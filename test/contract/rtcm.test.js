// rtcm.js の約束（docs/CONTRACT.md 第3節）．中身ができるまでは todo．作った担当Dが印を外す
const { test } = require('node:test');
const A = require('node:assert/strict');
const R = require('../../web/rtcm.js');
const TODO = { todo: '担当D' };

/* RTCM規格書の1005の例．座標は 1114104.5999，-4850729.7108，3975521.4643．
   緯度，経度，高さは，別に書いたPythonの計算（繰り返し法）で求めた */
const REF = Uint8Array.from(Buffer.from('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98', 'hex'));
const near = (a, b, eps) => A.ok(a !== null && Math.abs(a - b) <= eps, `${a} と ${b}`);
const join = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
/* 試験用に枠を作る．CRCはこの試験の中で計算する */
function frame(num, size = 10) {
  const body = new Uint8Array(size), crc = (b) => {
    let c = 0;
    for (const x of b) { c ^= x << 16; for (let i = 0; i < 8; i++) c = c & 0x800000 ? ((c << 1) ^ 0x1864cfb) & 0xffffff : (c << 1) & 0xffffff; }
    return c;
  };
  body[0] = num >> 4;
  body[1] = (num & 15) << 4;
  const head = join([0xd3, size >> 8, size & 255], body), c = crc(head);
  return join(head, [c >> 16, (c >> 8) & 255, c & 255]);
}

test('Monitorの形', () => {
  const m = new R.Monitor();
  A.deepEqual([m.bytes, m.frames, m.bad, m.last, m.station, m.rate(0), m.list(0)], [0, 0, 0, null, null, 0, []]);
  A.deepEqual([...R.fromBase64('0wAT')], [0xd3, 0, 0x13]);
  A.equal(R.title(9999), '');
});
test('crc24q：よく知られた検査値', TODO, () => A.equal(R.crc24q(Buffer.from('123456789')), 0xcde703));
test('title：番号の内容', TODO, () => {
  A.equal(R.title(1074), 'GPS MSM4');
  A.equal(R.title(1127), 'BeiDou MSM7');
  for (const n of [1005, 1006, 1033, 1077, 1084, 1087, 1094, 1097, 1114, 1117, 1124, 1230]) A.ok(R.title(n), String(n));
});
test('1005の例を読む', TODO, () => {
  const m = new R.Monitor();
  m.push(REF, 1000);
  A.deepEqual([m.bytes, m.frames, m.bad, m.last], [25, 1, 0, 1000]);
  const s = m.station;
  A.deepEqual(Object.keys(s).sort(), ['h', 'id', 'lat', 'lon', 't', 'x', 'y', 'z']);
  A.deepEqual([s.id, s.t], [2003, 1000]);
  near(s.x, 1114104.5999, 1e-4);
  near(s.y, -4850729.7108, 1e-4);
  near(s.z, 3975521.4643, 1e-4);
  near(s.lat, 38.804759430425, 1e-9);
  near(s.lon, -77.064773599803, 1e-9);
  near(s.h, 114.561138, 1e-3);
  A.deepEqual(m.list(1000), [{ num: 1005, title: R.title(1005), n: 1, bad: 0, period: null, rate: 0, last: 1000 }]);
  m.reset();
  A.deepEqual([m.bytes, m.frames, m.station, m.list(1000)], [0, 0, null, []]);
});
test('細切れで届いても読む．番号の順に並べる', TODO, () => {
  const m = new R.Monitor(), all = join(frame(1084), frame(1074), REF);
  for (let i = 0; i < all.length; i += 3) m.push(all.subarray(i, i + 3), i);
  A.deepEqual([m.frames, m.bad], [3, 0]);
  A.deepEqual(m.list(100).map((x) => x.num), [1005, 1074, 1084]);
});
test('周期と流量', TODO, () => {
  const m = new R.Monitor(), f = frame(1074, 94); // 100バイト
  for (let t = 0; t <= 10000; t += 1000) m.push(f, t);
  near(m.list(10000)[0].period, 1, 1e-6);
  A.equal(m.list(10000)[0].n, 11);
  near(m.rate(10000), 100, 21); // 直近5秒に5〜6回
  A.equal(m.rate(16000), 0);
});
test('止まった判定：3秒と，平均の周期の2.5倍の，長い方．止まったあとは数え直す', TODO, () => {
  const m = new R.Monitor(), at = (t) => { const x = m.list(t)[0]; return [x.period, x.rate]; };
  for (let t = 0; t <= 30000; t += 10000) m.push(frame(1005), t);
  A.deepEqual(at(30000 + 24999), [10, 0.1]);
  A.deepEqual(at(30000 + 25000), [10, 0]);
  for (let t = 90000; t <= 92000; t += 500) m.push(frame(1005), t);
  A.deepEqual(at(92000), [0.5, 2]);
  A.deepEqual(at(94999), [0.5, 2]);
  A.deepEqual(at(95000), [0.5, 0]);
  A.equal(m.list(95000)[0].n, 9);
});
test('壊れた枠，切れた枠，間のごみから読み直す', TODO, () => {
  const good = frame(1074), broken = frame(1074).map((x, i) => (i === 8 ? x ^ 1 : x));
  const m = new R.Monitor();
  m.push(join(good, broken, good), 0);
  A.deepEqual([m.frames, m.bad, m.list(0)[0].bad], [2, 1, 1]);
  const cut = new R.Monitor();
  cut.push(join(good, frame(1084, 60).subarray(0, 20), good, good, good, good), 0); // 途中で切れた枠のあとに正しい枠が4つ
  A.equal(cut.frames, 5);
  const junk = new R.Monitor();
  junk.push(join(Buffer.from('$command,MODE,response: OK*5D\r\n'), good, [0xd3, 0xff, 0xff], good), 0); // 長さの欄の異常
  A.equal(junk.frames, 2);
});
test('distance：水平距離', TODO, () => {
  const s = { lat: 35, lon: 136, h: 500 };
  A.equal(R.distance(null, 35, 136), null);
  A.equal(R.distance(s, null, 136), null);
  near(R.distance(s, 35, 136), 0, 1e-6);
  // 子午線の1分：北緯35度の子午線曲率半径 a(1−e²)/(1−e²sin²φ)^1.5 = 6356426.7 m の 1/60度
  near(R.distance(s, 35 + 1 / 60, 136), 1849.01, 0.3);
});
