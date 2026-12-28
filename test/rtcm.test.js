// rtcm.js の試験．期待する座標と距離は pyproj 3.8.0（EPSG:4978→4979，WGS84の測地線），枠の中身は pyrtcm 1.2.4 で別に求めた
const { test } = require('node:test');
const A = require('node:assert/strict');
const R = require('../web/rtcm.js');

const hex = (s) => Uint8Array.from(Buffer.from(s, 'hex'));
const join = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const text = (s) => Uint8Array.from(Buffer.from(s, 'latin1'));
const near = (a, b, eps) => A.ok(a !== null && Math.abs(a - b) <= eps, `${a} と ${b}`);
const read = (...parts) => { const m = new R.Monitor(); parts.forEach((p, i) => m.push(p, i)); return m; };

/* RTCM規格書の1005の例．本体の中に D3 02 02 があり，枠の始まりに見える */
const REF = hex('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98');
/* test/caster.py の基準局：35.32，136.28，130 m */
const SIM = hex('D300133ED02B03B73B9B71AD886249A8BA0889AEAFDD21C1DA');
/* 1006：−33.9，151.2，50 m，アンテナ高1.5 m，局番号4095 */
const SOUTH = hex('D300153EEFFF03352FF885B505F1BCA7CE37C39EF0403A9814B316');
const GPS = hex('D3005043202B0001194200002424000000000000200080007FA3AAA2A59E3FB731E38A73F2164CEB717E6C1FFF38A40CF6001D7A00A1E7FBA3A00AED7FFDDFFFD107FD3DA002BCCCCCCCCC80410418C164D680EE9DFA');
const BDS = hex('D3003346402B00003E8000000018000000000000200200007A1A9B8DC01CDB00F6108B7D500122FFFD32FFF1B200BD64CCC85305B8801015FD');

/* 試験の中で枠を作る．CRCは1ビットずつ計算し，rtcm.jsの表は使わない */
function crc(bytes) {
  let c = 0;
  for (const x of bytes) { c ^= x << 16; for (let i = 0; i < 8; i++) c = c & 0x800000 ? ((c << 1) ^ 0x1864cfb) & 0xffffff : (c << 1) & 0xffffff; }
  return c;
}
function wrap(body) {
  const head = join([0xd3, body.length >> 8, body.length & 255], body), c = crc(head);
  return join(head, [c >> 16, (c >> 8) & 255, c & 255]);
}
function frame(num, size = 10, fill = 0) {
  const body = new Uint8Array(size).fill(fill);
  body[0] = num >> 4;
  body[1] = (num & 15) << 4;
  return wrap(body);
}
/* 時刻の欄（25文字目から30ビット）だけを入れたMSM */
const msm = (num, ms) => wrap(Uint8Array.from((num.toString(2).padStart(12, '0') + '0'.repeat(12) + ms.toString(2).padStart(30, '0')).padEnd(160, '0').match(/.{8}/g), (s) => parseInt(s, 2)));
function arp(num, x, y, z, id = 7) {
  const field = (v, n) => (BigInt.asUintN(n, BigInt(Math.round(v * 1e4)))).toString(2).padStart(n, '0');
  let b = num.toString(2).padStart(12, '0') + id.toString(2).padStart(12, '0') + '0'.repeat(10);
  b += field(x, 38) + '00' + field(y, 38) + '00' + field(z, 38) + (num === 1006 ? '0'.repeat(16) : '');
  return wrap(Uint8Array.from(b.match(/.{8}/g), (s) => parseInt(s, 2)));
}

test('CRC-24Q：枠の末尾まで含めると0．長さ0の枠は 47EA4B', () => {
  for (const f of [REF, SIM, SOUTH, GPS, BDS]) A.equal(R.crc24q(f), 0);
  A.equal(R.crc24q([0xd3, 0, 0]), 0x47ea4b);
  A.equal(R.crc24q([]), 0);
});

test('MSMの番号の名前：1071〜1137の，1の位が1〜7だけ', () => {
  const names = { 107: 'GPS', 108: 'GLONASS', 109: 'Galileo', 110: 'SBAS', 111: 'QZSS', 112: 'BeiDou', 113: 'NavIC' };
  for (let n = 1050; n < 1160; n++) {
    const name = names[Math.floor(n / 10)], type = n % 10;
    A.equal(R.title(n), name && type > 0 && type < 8 ? `${name} MSM${type}` : '', String(n));
  }
  for (const n of [0, 1000, 4072, 4095, -1, NaN, undefined, null]) A.equal(R.title(n), '');
});

test('1005と1006の座標', () => {
  let s = read(SIM).station;
  A.equal(s.id, 43);
  near(s.x, -3765466.2739, 1e-4);
  near(s.lat, 35.320000000217725, 1e-9);
  near(s.lon, 136.2799999993797, 1e-9);
  near(s.h, 130.0000248, 1e-4);
  s = read(SOUTH).station;
  A.equal(s.id, 4095);
  near(s.z, -3537273.2352, 1e-4);
  near(s.lat, -33.90000000016562, 1e-9);
  near(s.lon, 151.19999999988298, 1e-9);
  near(s.h, 50.0000431, 1e-4); // アンテナ高は足さない
});

test('緯度経度への変換：極の近く，赤道，経度180°，西経', () => {
  for (const [x, y, z, lat, lon, h] of [
    [-5.5873, -9.6775, 6359752.3142, 89.99990000020671, -119.99996789563271, 2999.99996],
    [-6378137, 0, 0, 0, 180, 0],
    [2591989.1188, -1041972.9449, 5714647.0417, 64.1000000004039, -21.899999999552993, 59.99999],
  ]) {
    const s = read(arp(1005, x, y, z)).station;
    near(s.lat, lat, 1e-9);
    near(s.lon, lon, 1e-9);
    near(s.h, h, 1e-4);
  }
  A.equal(read(arp(1005, 0, 0, 0)).station, null); // 座標を入れていない基準局
  A.equal(read(frame(1005, 10)).station, null); // 本体が短い
});

test('基準局までの水平距離', () => {
  const at = (lat, lon) => ({ lat, lon, h: 0 });
  near(R.distance(read(SIM).station, 35.2952, 136.2461), 4132.278, 0.01);
  near(R.distance(at(35, 136), 35, 137), 91287.788, 1);
  near(R.distance(at(35, 136), 36, 136), 110949.769, 1);
  near(R.distance(at(35.32, 136.28), 43.06, 141.35), 964009.96, 2000); // 遠いところは0.2%まで
  near(R.distance(at(35, 179.99), 35, -179.99), 1825.763, 0.01);
  near(R.distance(at(35, 136), 35.000001, 136), 0.110941, 1e-4);
  A.equal(R.distance(at(35, 136), undefined, 136), null);
  A.equal(R.distance(at(35, 136), NaN, 136), null);
});

test('1バイトずつ届いても同じ', () => {
  const all = join(REF, GPS, BDS, SIM), m = new R.Monitor();
  all.forEach((b, i) => m.push([b], i));
  A.deepEqual([m.bytes, m.frames, m.bad, m.last], [all.length, 4, 0, all.length - 1]);
  A.deepEqual(m.list(0).map((x) => [x.num, x.n, x.title]), [[1005, 2, '基準局の座標'], [1074, 1, 'GPS MSM4'], [1124, 1, 'BeiDou MSM4']]);
  A.equal(m.station.id, 43);
  A.equal(m.station.t, all.length - 1);
});

test('途中で切れた枠：どこで切れても，次の枠を待たせず，1回だけ数える', () => {
  for (const f of [REF, GPS]) {
    for (let cut = 2; cut < f.length; cut++) {
      const m = read(GPS, f.subarray(0, cut), SIM); // あとに届くのは25バイトだけ
      A.deepEqual([m.frames, m.bad, m.station.id], [2, 1, 43], `${cut}バイトで切れた`);
    }
  }
  A.equal(read(REF, REF.subarray(0, 1), REF).frames, 2);
});

test('長さの欄の異常', () => {
  for (const [high, low, bad] of [[0xff, 0xff, 0], [0x04, 0x13, 0], [0x03, 0xff, 1], [0x00, 0x03, 1], [0x00, 0x14, 1]]) {
    const f = Uint8Array.from(REF);
    [f[1], f[2]] = [high, low];
    const m = read(GPS, f, GPS, SIM, GPS); // 上位6ビットが0でなければ，枠とみなさない
    A.deepEqual([m.frames, m.station && m.station.id], [4, 43], `${high} ${low}`);
    if (bad) A.equal(m.bad, 1, `${high} ${low}`); // 上位6ビットが化けたものは，CRCのエラーに数えない
  }
});

test('CRCエラーの数え方', () => {
  const flip = (f, i) => f.map((x, k) => (k === i ? x ^ 0x10 : x));
  // 枠の中に始まりのように見える所があっても，壊れた枠1つにつき1回
  let m = read(flip(REF, 20), flip(REF, 20), flip(REF, 20), REF);
  A.deepEqual([m.frames, m.bad], [1, 3]);
  A.equal(m.list(0)[0].bad, 0); // 番号の数え方は，先に正しく届いた番号だけ
  // 番号ごと
  m = read(GPS, BDS, flip(GPS, 30), flip(GPS, 40), flip(BDS, 30), GPS);
  A.deepEqual([m.frames, m.bad, m.list(5).map((x) => [x.num, x.n, x.bad])], [3, 3, [[1074, 2, 2], [1124, 1, 1]]]);
  // 番号が化けて，知らない番号になったもの
  m = read(GPS, flip(GPS, 3), GPS);
  A.deepEqual([m.frames, m.bad, m.list(2).map((x) => [x.num, x.n, x.bad])], [2, 1, [[1074, 2, 0]]]);
  // 途中で切れたものも，番号まで届いていれば数える
  m = read(GPS, GPS.subarray(0, 40), GPS);
  A.deepEqual([m.bad, m.list(2)[0].bad], [1, 1]);
});

test('間の文字，長さ0の枠', () => {
  const m = read(text('$command,MODE,response: OK*5D\r\n'), REF, text('\r\n\xd3\xd3\xd3'), GPS, text('ICY 200 OK\r\n\r\n'), hex('D3000047EA4B'), SIM);
  A.deepEqual([m.frames, m.bad, m.list(9).map((x) => x.num)], [4, 0, [1005, 1074]]);
});

test('周期：同じ時刻に続けて届いた枠，止まったあとの1回目', () => {
  const m = new R.Monitor(), row = (t) => { const x = m.list(t)[0]; return [x.n, x.period, x.rate, x.last]; };
  m.push(join(GPS, GPS), 100);
  A.deepEqual(row(100), [2, null, 0, 100]);
  m.reset();
  for (let t = 0; t <= 4000; t += 1000) m.push(GPS, t);
  A.deepEqual(row(6999), [5, 1, 1, 4000]);
  A.deepEqual(row(7000), [5, 1, 0, 4000]); // 止まっても，周期は消さない
  m.push(GPS, 20000);
  A.deepEqual(row(20000), [6, null, 0, 20000]); // 間の16秒を周期にしない
  m.push(GPS, 21000);
  A.deepEqual(row(21000), [7, 1, 1, 21000]);
  // 長く動いたあとで周期が変わっても，古い周期を引きずらない
  for (let t = 21500; t <= 31500; t += 500) m.push(GPS, t);
  A.deepEqual(row(31500).slice(1, 3), [0.5, 2]);
});

test('周期：衛星ごとに続けて届く番号と，2枠に分かれたMSMは，まとめて1回と数える', () => {
  const row = (m, t) => { const x = m.list(t)[0]; return [x.n, x.period, R.stopped(x, t)]; };
  // 60秒おきに，軌道情報（1019）が10機ぶん．115200 bpsの2台目のシリアルなら，1枠に約6 msかかる
  for (const gap of [0, 0.3, 6, 20]) {
    const m = new R.Monitor();
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 10; i++) m.push(frame(1019, 61, i), k * 60000 + i * gap);
      A.deepEqual(row(m, k * 60000 + 5000), [10 * (k + 1), k ? 60 : null, false], `${gap} ms，${k + 1}回目`);
    }
  }
  // 1 Hzの1074が，2枠ずつ
  const two = new R.Monitor();
  for (let k = 0; k < 20; k++) for (const more of [0, 0.5]) two.push(msm(1074, k * 1000), k * 1000 + more);
  A.deepEqual(row(two, 19500), [40, 1, false]);
  // 回線が遅れて，時刻の違うMSMが2回ぶんまとまって届いた．1回ずつ数える
  const late = new R.Monitor();
  for (let k = 0; k < 12; k++) late.push(msm(1074, k * 1000), k === 6 ? 6999 : k * 1000);
  A.deepEqual(row(late, 11000), [12, 1, false]);
});

test('流量：直近5秒．枠でないバイトも数える', () => {
  const m = new R.Monitor();
  m.push(text('x'.repeat(500)), 1000);
  A.equal(m.rate(1000), 100);
  A.equal(m.rate(5999), 100);
  A.equal(m.rate(6000), 0);
  m.push(new Uint8Array(0), 7000);
  A.deepEqual([m.bytes, m.rate(7000)], [500, 0]);
});

test('でたらめな切り方と混じりもの：切り方で結果が変わらない', () => {
  let seed = 9713;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 60; round++) {
    const parts = [];
    let good = 0;
    for (let i = 0; i < 40; i++) {
      const f = frame(1070 + rnd(60), 2 + rnd(rnd(4) ? 60 : 1000), rnd(3) ? rnd(256) : 0xd3), kind = rnd(5);
      if (kind === 0) parts.push(f.subarray(0, 1 + rnd(f.length - 1)));
      else if (kind === 1) parts.push(f.map((x, k) => (k === 3 + (f.length >> 1) ? x ^ 1 : x)));
      else if (kind === 2) parts.push(Uint8Array.from({ length: rnd(30) }, () => rnd(256)));
      else { parts.push(f); good++; }
    }
    parts.push(GPS); // 最後は正しい枠
    good++;
    const all = join(...parts), whole = new R.Monitor(), split = new R.Monitor();
    whole.push(all, 0);
    for (let i = 0; i < all.length;) { const n = 1 + rnd(rnd(3) ? 20 : 400); split.push(all.subarray(i, i + n), 0); i += n; }
    A.equal(whole.frames, good, `${round}回目`);
    A.deepEqual([split.bytes, split.frames, split.bad, split.list(0)], [whole.bytes, whole.frames, whole.bad, whole.list(0)], `${round}回目`);
  }
});

test('stopped：1回だけ届いたものは30秒まで．2回目からは「止まった」の決まり（3秒と周期の2.5倍の長い方）', () => {
  const m = new R.Monitor(), at = (t) => R.stopped(m.list(t)[0], t);
  m.push(REF, 1000);
  A.deepEqual([at(1000), at(30999), at(31000)], [false, false, true]);
  m.push(REF, 11000); // 10秒おき
  A.deepEqual([at(35999), at(36000)], [false, true]);
});
test('base64の写しから読む', () => {
  const m = new R.Monitor();
  for (const s of [Buffer.from(REF).toString('base64'), '', Buffer.from(GPS).toString('base64')]) m.push(R.fromBase64(s), 0);
  A.equal(m.frames, 2);
});
