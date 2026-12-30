// 統計の試験．期待値は，手計算か，Pythonの標準ライブラリ（math，statistics）で別に計算したもの
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const v8 = require('node:v8');
const vm = require('node:vm');
const FILE = path.join(__dirname, '../web/stats.js');
const S = require(FILE);

const near = (a, b, eps = 1e-9, what = '') => A.ok(typeof a === 'number' && Math.abs(a - b) <= eps, `${what} ${a} と ${b}`);
/* 1 mあたりの角度[°]．曲率半径 N＝a/√(1−e²sin²φ)，M＝a(1−e²)/(1−e²sin²φ)^1.5 をPythonで計算した */
const RADII = { 0: [6378137.0, 6335439.3272928], 35.2952: [6385276.0727573, 6356736.9913444], 78.2: [6398691.9966250, 6396889.1194276], '-33.4': [6384616.1768673, 6354766.3555887] };
const DEG = 180 / Math.PI;
const site = (lat, lon) => { const [N, M] = RADII[lat]; return (e, n, alt = 100, q = 4, t = 0) => ({ t, lat: lat + (n / M) * DEG, lon: lon + (e / (N * Math.cos(lat / DEG))) * DEG, alt, q }); };
const at = site(35.2952, 136.2461);
const item = (r, key) => r.items.find((x) => x.key === key);
/* 静止試験に，方位を [時刻, 方位か null] の並びで入れる */
const heading = (s, list) => { for (const [t, v] of list) s.add({ gga: null, hdg: { t, ok: v != null, hdg: v, pitch: v == null ? null : -1.5, len: v == null ? null : 0.5 } }); };
const every = (from, to, step, v = 10) => { const a = []; for (let t = from; t <= to; t += step) a.push([t, v]); return a; };

test('画面では，大域の名前 STATS を1つだけ出す', () => {
  const page = vm.createContext({});
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), page);
  A.deepEqual(Object.keys(page), ['STATS']);
  A.deepEqual(Object.keys(page.STATS), Object.keys(S));
});

/* ---- 数の列 ---- */
test('平均とσ：1点，2点，全部同じ，null，0', () => {
  A.deepEqual([S.mean([7]), S.sd([7])], [7, null]);
  A.deepEqual([S.mean([1, 3]), S.sd([1, 3])], [2, Math.SQRT2]); // (1²+1²)/(2−1)
  A.deepEqual([S.mean([0.1, 0.1, 0.1]), S.sd([0.1, 0.1, 0.1])], [0.1, 0]); // 足して割ると0.10000000000000002になる
  A.deepEqual([S.mean([null, null]), S.sd([null, 5, null]), S.mean([null, 5])], [null, null, 5]);
  A.equal(S.mean([0, 0, 3]), 1); // 0は値．nullではない
});
test('σ：大きな値に小さなばらつき', () => {
  // 差は −6，−3，3，6．(36+9+9+36)/3＝30
  const v = [1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16];
  A.equal(S.mean(v), 1e9 + 10);
  near(S.sd(v), Math.sqrt(30));
});
test('percentile：1点，2点，重なり，負の値，null，範囲の両端', () => {
  A.deepEqual([S.percentile([5], 0), S.percentile([5], 95), S.percentile([null], 50)], [5, 5, null]);
  near(S.percentile([10, 20], 95), 19.5);
  near(S.percentile([10, 9, -1, 2], 50), 5.5); // 並べると −1，2，9，10．文字の順ではない
  A.equal(S.percentile([3, null, 1, null, 2], 50), 2);
  // statistics.quantiles(d, n=20, method='inclusive') の10番目と19番目
  const d = [20, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  near(S.percentile(d, 50), 6);
  near(S.percentile(d, 95), 15);
});

/* ---- 角度 ---- */
test('diffDeg：±180°，何周もした値，負の角，null', () => {
  for (const [a, b, want] of [[270, 90, 180], [90, 270, 180], [-180, 0, 180], [540, 0, 180], [0, 360, 0], [360, 0, 0], [720.5, 0, 0.5], [179, -179, -2], [-179, 179, 2], [181, 0, -179]]) A.equal(S.diffDeg(a, b), want, `${a}−${b}`);
  near(S.diffDeg(0.1, 359.9), 0.2);
  near(S.diffDeg(359.9, 0.1), -0.2);
  A.deepEqual([S.diffDeg(null, 10), S.diffDeg(10, null)], [null, null]); // 0°との差にしない
});
test('方位の平均とσ：0°をまたぐ偏った列', () => {
  // 180°を超える値から360を引き，statistics.mean と stdev で計算した
  const v = [358.2, 359.9, 0.4, 1.7, 359.1, 0.0, 2.3];
  near(S.circMean(v), 0.22857142857142693);
  near(S.circSd(v), 1.4162324264449981);
  near(S.circMean([359, 359, 359, 1]), 359.5); // (−1−1−1+1)/4＝−0.5
  near(S.circMean([null, 359, null, 0]), 359.5);
  near(S.circSd([null, 359, null, 1]), Math.SQRT2);
});
test('方位の平均とσ：0°をまたがない列では，ふつうの平均とσに等しい', () => {
  // 40，√((30²+20²+50²)/2)＝√1900
  near(S.circMean([10, 20, 90]), 40);
  near(S.circSd([10, 20, 90]), Math.sqrt(1900));
});
test('方位の平均：1点，全部同じ，360にならない，向きが決まらない', () => {
  A.deepEqual([S.circMean([123.4]), S.circSd([123.4])], [123.4, null]);
  for (const x of [0, 90, 144.3, 180, 270, 359.9]) {
    near(S.circMean([x, x, x]), x, 1e-12);
    A.equal(S.circSd([x, x, x]), 0);
  }
  A.equal(S.circMean([360, 0]), 0);
  for (const v of [[359.99999999999994], [359.99999999999994, 0], [1e-15, 359.99999999999994]]) A.ok(S.circMean(v) >= 0 && S.circMean(v) < 360, String(S.circMean(v)));
  A.deepEqual([S.circMean([0, 180]), S.circSd([0, 180]), S.circMean([0, 90, 180, 270])], [null, null, null]); // 打ち消し合う
  A.equal(S.circMean([null]), null);
});
test('unwrap：何周もする列，頭のnull，元の列を変えない', () => {
  const v = Object.freeze([null, 270, 0, 90, 180, 270, 0, null, 90]);
  A.deepEqual(S.unwrap(v), [null, 270, 360, 450, 540, 630, 720, null, 810]);
  A.deepEqual(S.unwrap([10, 280, 190, 100, 10]), [10, -80, -170, -260, -350]);
  A.deepEqual([S.unwrap([]), S.unwrap([350])], [[], [350]]);
  A.deepEqual(S.unwrap([350, null, 10, null, 340]), [350, null, 370, null, 340]); // nullの前後で0°をまたぐ
});

/* ---- 位置 ---- */
test('enu：数mmのずれ．赤道，日本，高緯度，南緯で西経', () => {
  for (const [lat, lon] of [[0, 0], [35.2952, 136.2461], [78.2, 15.6], [-33.4, -70.6]]) {
    const p = site(lat, lon);
    for (const [e, n] of [[0.003, 0.004], [-0.003, 0.004], [-0.003, -0.004], [0.003, -0.004]]) {
      const d = S.enu(p(0, 0), p(e, n));
      near(d.e, e, 1e-7, lat);
      near(d.n, n, 1e-7, lat);
    }
    A.deepEqual(S.enu(p(0, 0), p(0, 0)), { e: 0, n: 0, u: 0 });
  }
});
/* Pythonで書いたVincentyの逆解法（WGS84）の距離sと方位azから，e＝s sin(az)，n＝s cos(az)．
   その計算は，下の公表値（オーストラリアの測量の例題）と，0.2 mm，0.004秒まで合った */
const FAR = [
  ['緯度1分と経度1分', [35, 136], [35 + 1 / 60, 136 + 1 / 60], 1521.16094, 1849.13904],
  ['30 km', [35.2952, 136.2461], [35.5, 136.5], 23036.21602, 22751.66534],
  ['赤道', [0, 0], [0.05, 0.05], 5565.97314, 5528.71451],
  ['赤道の上を東へ', [0, 10], [0, 10.1], 11131.94908, 0],
  ['高緯度', [78.2, 15.6], [78.3, 16.2], 13587.95803, 11234.36899],
  ['南緯で西経', [-33.4, -70.6], [-33.5, -70.7], -9292.25763, -11095.71697],
  ['経度180°をまたぐ', [-17.8, 179.95], [-17.75, -179.98], 7423.72569, 5532.50674],
  ['経度0°をまたぐ', [51.4779, -0.01], [51.48, 0.02], 2084.12712, 234.06749],
];
test('enu：数kmから数十km．経度0°と180°をまたぐ', () => {
  for (const [name, [lat, lon], [lat2, lon2], e, n] of FAR) {
    const d = S.enu({ lat, lon, alt: 0 }, { lat: lat2, lon: lon2, alt: 0 });
    near(d.e, e, 1e-3, name);
    near(d.n, n, 1e-3, name);
  }
});
test('2点の差：公表されている測量の答え（55 km）', () => {
  // Flinders Peak → Buninyong．GRS80で 54972.271 m，方位 306°52'05.37"，逆向き 127°10'25.07"．WGS84との差は1 µm未満
  const dms = (d, m, s) => d + m / 60 + s / 3600, some = { alt: 0, n: 1, se: 0, sn: 0, su: 0, q: 4 };
  const a = { lat: -dms(37, 57, 3.7203), lon: dms(144, 25, 29.5244), ...some }, b = { lat: -dms(37, 39, 10.1561), lon: dms(143, 55, 35.3839), ...some };
  near(S.twoPoint(a, b).h, 54972.271, 1e-3);
  near(S.twoPoint(b, a).h, 54972.271, 1e-3);
  near(S.twoPoint(a, b).az, dms(306, 52, 5.37), 5e-6);
  near(S.twoPoint(b, a).az, dms(127, 10, 25.07), 5e-6);
});
test('高さは標高の差．水平の値は標高によらない', () => {
  const a = at(0, 0, 100), b = at(3, 4, 88);
  A.equal(S.enu(a, b).u, -12);
  A.deepEqual(S.enu({ ...a, alt: 3000 }, b).e, S.enu(a, b).e);
  A.equal(S.enu({ ...a, alt: 0 }, { ...b, alt: 0 }).u, 0); // 標高0 mは値
});

test('scatter：50%と95%の取り方．mmのばらつき', () => {
  // 東西に ±1，±2，…，±10 mm の20点．並べた距離は 1,1,2,2,…,10,10．50%は9.5番目で(5+6)/2，95%は18.05番目で10
  const pos = [];
  for (let k = 1; k <= 10; k++) pos.push(at(k / 1000, 0), at(-k / 1000, 0));
  const r = S.scatter(Object.freeze(pos));
  A.equal(r.n, 20);
  near(r.r50, 0.0055, 1e-7);
  near(r.r95, 0.01, 1e-7);
  // 遠くの1点．0 mが19点と20 mが1点なら，中心は1 m東．距離は1 mが19個と19 m．95%は18.05番目で 1+18×0.05
  const one = S.scatter([...Array(19).fill(at(0, 0)), at(20, 0)]);
  near(one.r50, 1, 1e-5);
  near(one.r95, 1.9, 1e-5);
});
test('scatter：1点，全部同じ，値のない点，標高のない点', () => {
  const p = at(0, 0, 100, 1, 7), one = S.scatter([p]);
  A.deepEqual(one, { n: 1, lat: p.lat, lon: one.lon, alt: 100, pts: [{ t: 7, e: 0, n: 0, u: 0, q: 1 }], r50: 0, r95: 0 });
  near(one.lon, p.lon, 1e-12);
  const same = S.scatter([p, p, p]);
  A.deepEqual([same.n, same.r50, same.r95, same.alt], [3, 0, 0, 100]);
  const r = S.scatter([at(1, 0, 90), { t: 0, lat: null, lon: null, alt: null, q: 0 }, at(-1, 0, null), at(0, 0, 110)]);
  A.deepEqual([r.n, r.alt, r.pts.map((x) => x.u)], [3, 100, [-10, null, 10]]);
  A.deepEqual(S.scatter([at(0, 0, 0, 1, 5), at(0, 0, 0, 5, 6), at(0, 0, 0, 4, 7)]).pts.map((x) => [x.t, x.q]), [[5, 1], [6, 5], [7, 4]]); // 点ごとの時刻と解の種類
  A.equal(S.scatter([{ t: 0, lat: null, lon: null, alt: null, q: 0 }]), null);
});
test('scatter：基準の位置を渡すと，ずれはそこから．平均の緯度経度と標高は，点の平均のまま', () => {
  // 東へ3 m，北へ4 m と，東へ6 m，北へ8 m．基準からの距離は5と10．50%は中央で7.5，95%は 5+0.95×5
  const ref = at(0, 0), pos = [at(3, 4, 100), at(6, 8, 102)], r = S.scatter(pos, { lat: ref.lat, lon: ref.lon }), m = S.scatter(pos);
  near(r.r50, 7.5, 1e-4);
  near(r.r95, 9.75, 1e-4);
  near(r.pts[1].e, 6, 1e-4);
  near(r.pts[1].n, 8, 1e-4);
  A.deepEqual([r.lat, r.lon, r.alt, r.pts.map((p) => p.u)], [m.lat, m.lon, 101, [-1, 1]]);
  near(m.r50, 2.5, 1e-4); // 渡さなければ，平均から
  A.equal(S.scatter([], ref), null);
  // 1点だけでも，基準からの距離になる
  near(S.scatter([at(0, 1)], ref).r50, 1, 1e-4);
  // 経度180°をはさむ．赤道で0.00002°は 2.2263898 m
  near(S.scatter([{ t: 0, lat: 0, lon: -179.99999, alt: 0, q: 1 }], { lat: 0, lon: 179.99999 }).pts[0].e, 2.2263898, 1e-6);
});
test('scatterとavgPos：経度180°と0°をまたぐ．南緯', () => {
  // 赤道の上で±0.00001°は ±1.1131949 m（6378137×π/180×0.00001）
  const pt = (lat, lon) => ({ t: 0, lat, lon, alt: 0, q: 1 });
  const r = S.scatter([pt(0, 179.99999), pt(0, -179.99999)]);
  near(Math.abs(r.lon), 180, 1e-12);
  near(r.pts[0].e, -1.1131949, 1e-6);
  near(r.pts[1].e, 1.1131949, 1e-6);
  // 180°からの差は −0.00002，+0.00001，+0.00001，+0.00004．平均は +0.00001
  near(S.avgPos([pt(-17.8, 179.99998), pt(-17.8, -179.99999), pt(-17.8, -179.99999), pt(-17.8, -179.99996)]).lon, -179.99999, 1e-12);
  const z = S.avgPos([pt(51, 0.00003), pt(51, -0.00001)]);
  near(z.lon, 0.00001, 1e-12);
  const w = S.avgPos([pt(-33.4, -70.6), pt(-33.6, -70.8)]);
  near(w.lat, -33.5, 1e-12);
  near(w.lon, -70.7, 1e-12);
});
test('avgPos：σは n−1．標高がない点，全部ないとき，1点，解の種類', () => {
  // 東西 1,−1,0,0 → √(2/3)，南北 0,0,3,−3 → √(18/3)
  const a = S.avgPos([at(0.001, 0, 100), at(-0.001, 0, null), at(0, 0.003, 104), at(0, -0.003, null)]);
  near(a.se, 0.001 * Math.sqrt(2 / 3), 1e-7);
  near(a.sn, 0.001 * Math.sqrt(6), 1e-7);
  A.equal(a.alt, 102);
  near(a.su, Math.sqrt(8)); // 標高は2点だけ．(2²+2²)/1
  A.equal(a.n, 4);
  const none = S.avgPos([at(0, 0, null, 1), at(1, 0, null, 1)]);
  A.deepEqual([none.alt, none.su, none.q], [null, null, 1]);
  const { se, sn, su, n, q } = S.avgPos([at(0, 0, 100, 5)]);
  A.deepEqual([se, sn, su, n, q], [null, null, null, 1, 5]);
  const same = S.avgPos([at(2, 2), at(2, 2), at(2, 2)]);
  A.deepEqual([same.se, same.sn, same.su], [0, 0, 0]);
  A.equal(S.avgPos([at(0, 0, 0, 1), at(0, 0, 0, 4), at(0, 0, 0, 1)]).q, null);
});
test('2点の差：8方位．aからb，真北から時計回り', () => {
  const avg = (e, n, u = 100) => S.avgPos([at(e, n, u)]);
  for (const [e, n, az] of [[0, 1, 0], [1, 1, 45], [1, 0, 90], [1, -1, 135], [0, -1, 180], [-1, -1, 225], [-1, 0, 270], [-1, 1, 315]]) {
    const r = S.twoPoint(avg(0, 0), avg(e, n));
    near(Math.abs(S.diffDeg(r.az, az)), 0, 1e-4, `方位${az}`);
    A.ok(r.az >= 0 && r.az < 360);
    near(r.h, Math.hypot(e, n), 1e-6);
  }
});
test('2点の差：水平σ，低い方へ，標高なし，片方がない', () => {
  const p = (e, n, alt, se, sn) => ({ ...at(e, n, alt), n: 10, se, sn, su: 9 });
  const r = S.twoPoint(p(0, 0, 100, 0.01, 0.02), p(0, 0.6, 99.2, 0.02, 0.04)); // √(1+4+4+16)＝5．高さのσは入らない
  near(r.sh, 0.05);
  near(r.u, -0.8, 1e-9);
  near(r.d, 1, 1e-6);
  for (const key of [0, 1, 2, 3]) {
    const s = [1, 1, 1, 1];
    s[key] = null;
    A.equal(S.twoPoint(p(0, 0, 0, s[0], s[1]), p(1, 1, 0, s[2], s[3])).sh, null);
  }
  A.deepEqual([S.twoPoint(null, p(0, 0, 0, 1, 1)), S.twoPoint(p(0, 0, 0, 1, 1), null)], [null, null]);
});

/* ---- 静止試験 ---- */
test('静止試験：0°をまたぐ方位の最大の偏り', () => {
  // −1，0，1，4 の平均は1．差は −2，−1，0，3．σは √((4+1+0+9)/3)
  const s = new S.Static();
  s.start(0);
  heading(s, [[100, 359], [200, 0], [300, 1], [400, 4]]);
  const x = item(s.result(400), 'hdg');
  near(x.mean, 1);
  near(x.sd, Math.sqrt(14 / 3));
  near(x.max, 3);
  heading(s, [[500, 346]]); // −14が加わり，平均は−2．差は 1，2，3，6，−12
  near(item(s.result(500), 'hdg').mean, 358);
  near(item(s.result(500), 'hdg').max, 12);
  const p = item(s.result(500), 'pitch');
  A.deepEqual([p.mean, p.sd, p.max], [-1.5, 0, 0]);
});
test('静止試験：欠落の境目．1.5倍ちょうどは数えない', () => {
  const miss = (gap) => { // 100 msが20回のあと，1回だけgap
    const s = new S.Static();
    s.start(0);
    heading(s, [...every(100, 2100, 100), [2100 + gap, 10]]);
    return item(s.result(2100 + gap), 'hdg').miss;
  };
  // 間隔÷周期を四捨五入して1を引く
  for (const [gap, want] of [[100, 0], [150, 0], [151, 1], [200, 1], [249, 1], [250, 2], [300, 2], [1000, 9], [60000, 599]]) A.equal(miss(gap), want, `${gap} ms`);
});
test('静止試験：始めと終わりの無音．止めたあとは増えない', () => {
  const s = new S.Static();
  s.start(0);
  A.equal(item(s.result(9000), 'hdg').miss, 0); // 1回も届かない．周期が分からない
  heading(s, [[1000, null]]);
  A.equal(item(s.result(9000), 'hdg').miss, 1); // 解のない1回だけ
  heading(s, [[1100, 10]]); // 周期100 ms．始めの1000 msで9回
  A.equal(item(s.result(1100), 'hdg').miss, 1 + 9);
  A.equal(item(s.result(1250), 'hdg').miss, 1 + 9); // 150 msはまだ数えない
  A.equal(item(s.result(2100), 'hdg').miss, 1 + 9 + 9);
  s.stop(3100);
  heading(s, every(3200, 9000, 100)); // 止めたあとに届いたもの
  s.stop(9000); // 2度目は効かない
  const r = s.result(99000);
  A.deepEqual([r.on, r.dur, item(r, 'hdg').n, item(r, 'hdg').miss], [false, 3.1, 1, 1 + 9 + 19]);
});
test('静止試験：周期を途中で変えると，約束のとおり，全体の中央値で数える', () => {
  // 100 msが100回，200 msが50回．中央値は100 msなので，あとの50回が1つずつ抜けたことになる
  const s = new S.Static();
  s.start(0);
  heading(s, [...every(0, 10000, 100), ...every(10200, 20000, 200)]);
  A.equal(item(s.result(20000), 'hdg').miss, 50);
  heading(s, every(20200, 50000, 200)); // 200 msが200回になると，中央値は200 msで，0になる
  A.equal(item(s.result(50000), 'hdg').miss, 0);
});
test('静止試験：全部同じ時刻に届いたら，周期が決まらないので，無音は数えない', () => {
  const s = new S.Static();
  s.start(0);
  heading(s, [[1000, 10], [1000, 11], [1000, null]]); // まとめて届いた3回．間隔は0 ms
  A.equal(item(s.result(9000), 'hdg').miss, 1); // 解のない1回だけ．無限大にしない
  heading(s, [[1100, 10], [1200, 10], [1300, 10]]); // 間隔は 0，0，100，100，100．周期100 ms
  A.equal(item(s.result(1300), 'hdg').miss, 1 + 9); // 始めの1000 msで9回
});
/* 受信機の時刻つきの方位．listは [届いた時刻, 受信機の時刻ms か null] */
const DAY = 86400e3;
const timed = (s, list) => { for (const [t, ms] of list) s.add({ gga: null, hdg: { t, ok: true, hdg: 10, pitch: 1, len: 0.5 }, utc: () => (ms == null ? null : ((ms % DAY) + DAY) % DAY) }); };
const missed = (list, to = list.at(-1)[0], from = list[0][0]) => { const s = new S.Static(); s.start(from); timed(s, list); return item(s.result(to), 'hdg').miss; };
const line = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('静止試験：何行かまとまって届いても，受信機の時刻が続いていれば欠落にしない', () => {
  // 50 msごとの行が，100 msごとに2行ずつ．200回と201回のどちらでも0．届いた時刻だけで数えると，0と100になる
  const pair = (n, skip = []) => line(n, (i) => [100 + 100 * (i >> 1), 5e6 + 50 * i]).filter((_, i) => !skip.includes(i));
  for (const n of [200, 201]) for (const late of [0, 50, 99]) A.equal(missed(pair(n), 100 + 100 * ((n - 1) >> 1) + late, 0), 0, `${n} ${late}`);
  A.equal(missed(pair(201, [40, 41, 42, 77])), 4); // 本当に抜けた4回は数える
  A.equal(missed(pair(200), 10050 + 2000, 0), 40); // 最後の行（10000）のあとの2.05秒．50 msが41回ぶんで，1を引く
  // PCが2秒止まって，40回ぶんがまとまって届いた．そのうち3回が抜けている
  const stall = line(200, (i) => [i >= 60 && i < 100 ? 5000 : 50 * i, 5e6 + 50 * i]);
  A.equal(missed(stall), 0);
  A.equal(missed(stall.filter((_, i) => i < 70 || i > 72)), 3);
});
test('静止試験：1秒に1回の長い行の束で次の行が遅れても，始めと終わりを欠落にしない', () => {
  /* 115200 bpsは1秒に11520字．1秒に1回の束が2700字なら，234 msの間ふさがる．方位（130字，11 ms）は，その後ろに続けて出る．
     Windowsの刻み（15.625 ms）でも，刻みがなくても同じ */
  for (const tick of [1e-6, 15.625]) {
    let free = 0;
    const list = line(80, (i) => {
      const at = 100 * i;
      if (i % 10 === 0) free = Math.max(free, at) + 234;
      free = Math.max(free, at) + 11;
      return [Math.floor(free / tick) * tick, 5e6 + at];
    });
    const wide = Math.max(...list.slice(1).map(([t], i) => t - list[i][0]));
    A.ok(Math.abs(wide - 334) < 16, `一番長い間隔 ${wide}`); // 100＋234 ms．周期の3倍を超えている
    // 押すのは，いつでもありうる．始めと終わりを10 msずつずらして，2秒から7秒の試験をする
    for (let from = 1000; from < 2000; from += 10) for (let to = from + 2000; to < 7000; to += 370) {
      const inside = list.filter(([t]) => t > from && t <= to);
      A.equal(missed(inside, to, from), 0, `刻み${tick}　${from}から${to}`);
    }
    A.equal(missed(list.filter((_, i) => i < 33 || i > 35)), 3); // 本当に抜けた3回は数える
    A.equal(missed(list.filter((_, i) => i !== 31)), 1); // 束のところで抜けた1回も
    A.ok(missed(list, list.at(-1)[0] + 1000) >= 9); // 止まってから1秒
  }
});
test('静止試験：0時をまたぐ．受信機の時刻がない回と，時刻が飛んだところは，届いた時刻で数える', () => {
  const flow = (utc, n = 100) => line(n, (i) => [100 * i, utc(i)]);
  A.equal(missed(flow((i) => DAY - 5000 + 100 * i)), 0);
  A.equal(missed(flow((i) => DAY - 5000 + 100 * i).filter((_, i) => i < 48 || i > 52)), 5); // 0時をはさんで5回
  A.equal(missed(flow((i) => (i % 7 ? 100 * i : null))), 0);
  A.equal(missed(flow((i) => (i < 50 ? null : 100 * i)).filter((_, i) => i !== 20 && i !== 80)), 2);
  A.equal(missed(flow((i) => 1e6 + 100 * i + (i < 50 ? 0 : 18000))), 0); // うるう秒を知って，18秒進んだ
  A.equal(missed(flow((i) => 1e6 + 100 * i - (i < 50 ? 0 : 5000))), 0); // 5秒戻った
  // ログの再生は，3秒を超える空白を3秒に縮める．1 Hzで，600秒の空白は599回，5秒の空白は4回．0時をまたいでも同じ
  const log = (gap, from = 1e6) => line(20, (i) => [1000 * i + (i < 10 ? 0 : 2000), from + 1000 * i + (i < 10 ? 0 : gap - 1000)]);
  A.deepEqual([missed(log(600e3)), missed(log(5000)), missed(log(600e3, DAY - 60e3))], [599, 4, 599]);
  // 途切れている間に時刻が戻ったときは，届いた時刻の3秒（2回）
  A.equal(missed(log(-600e3)), 2);
});
test('静止試験：途切れた記録を再生しても，つないでいたときと同じ欠落と経過時間', () => {
  // 方位10 Hz，位置5 Hzを120秒．60秒のところに空白．どちらも受信機の時刻が同じなので，抜けた回数は 空白の秒数×周期
  for (const gap of [0, 2, 5, 6, 60, 600, 3600]) {
    const live = new S.Static(), replay = new S.Static(), cut = Math.max(0, gap - 3) * 1000; // 再生では，空白を3秒に縮める
    const rows = line(1201, (i) => [100 * i + (i < 600 ? 0 : gap * 1000), i % 2 === 0]);
    const play = (s, shrink) => {
      const rx = { gga: null, hdg: null }, first = 1000;
      let t;
      s.start(first);
      for (const [ms, both] of rows) {
        t = first + ms - (ms >= 60e3 + gap * 1000 ? shrink : 0);
        rx.utc = () => (DAY - 30e3 + ms) % DAY; // 途中で0時をまたぐ
        if (both) rx.gga = at(0, 0, 100, 1, t);
        rx.hdg = { t, ok: true, hdg: 10, pitch: 1, len: 0.5 };
        s.add(rx);
      }
      return s.result(t);
    };
    const a = play(live, 0), b = play(replay, cut), show = (r) => [r.dur, ...['hdg', 'e', 'u'].map((k) => item(r, k).miss)];
    A.deepEqual(show(a), [120 + gap, gap * 10, gap * 5, gap * 5], `つないでいたとき ${gap}秒`);
    A.deepEqual(show(b), show(a), `再生 ${gap}秒`);
  }
});
test('静止試験：core.jsの受信機の時刻を，そのまま使える', () => {
  const UM = require('../web/core.js'), demo = new UM.Demo({ start: Date.UTC(2026, 11, 27, 23, 59, 50) }), rx = new UM.Rx(), s = new S.Static();
  for (const [name] of UM.OUTPUTS) demo.per[name] = 0;
  Object.assign(demo.per, { UNIHEADINGA: 0.05, GPGGA: 0.05 });
  s.start(0);
  let t = 0;
  for (let i = 0; i < 201; i++) { // 50 msごとに作り，2回ぶんを同じ時刻に渡す
    if (i % 2 === 0) t += 100;
    for (const text of demo.step(0.05)) if (i !== 101 && i !== 150 && rx.feed(text, t)) s.add(rx);
  }
  const r = s.result(t);
  A.deepEqual(r.items.map((x) => [x.n, x.miss]), Array(6).fill([199, 2]));
});
test('静止試験：緯度，経度，標高，方位の0は値．解があってもピッチだけ読めない回', () => {
  const s = new S.Static();
  s.start(0);
  s.add({ gga: { t: 100, lat: 0, lon: 0, alt: 0, q: 1 }, hdg: { t: 100, ok: true, hdg: 0, pitch: 0, len: 0.5 } });
  s.add({ gga: { t: 200, lat: 0, lon: 0, alt: 3, q: 1 }, hdg: { t: 200, ok: true, hdg: 2, pitch: null, len: 0.5 } }); // ピッチは範囲外でnull
  const r = s.result(200);
  A.deepEqual(r.items.map((x) => [x.key, x.n, x.miss]), [['hdg', 2, 0], ['pitch', 1, 1], ['len', 2, 0], ['e', 2, 0], ['n', 2, 0], ['u', 2, 0]]);
  A.deepEqual([r.lat, r.lon, item(r, 'u').mean, item(r, 'u').max, item(r, 'pitch').mean, item(r, 'pitch').sd, item(r, 'pitch').max], [0, 0, 1.5, 1.5, 0, null, 0]);
  near(item(r, 'hdg').mean, 1);
});
test('静止試験：GGAと方位は別々に数える．標高だけない回', () => {
  const s = new S.Static(), rx = { gga: null, hdg: null };
  s.start(0);
  for (let t = 0; t <= 10000; t += 100) {
    rx.hdg = { t, ok: true, hdg: 10, pitch: 2, len: 0.5 };
    s.add(rx);
    if (t % 1000) continue;
    const fix = at(t % 2000 ? 1 : -1, 0, t === 3000 ? null : 100, 1, t); // 1 Hzで11回．3秒に標高なし，5秒に測位なし，7秒は届かない
    if (t !== 7000) rx.gga = t === 5000 ? { t, lat: null, lon: null, alt: null, q: 0 } : fix;
    s.add(rx);
    s.add(rx); // ほかの行．数えない
  }
  rx.hdg = { ...rx.hdg, t: 10100, ok: false }; // okでなければ，値が残っていても数えない
  s.add(rx);
  const r = s.result(10100), of = (key) => { const x = item(r, key); return [x.n, x.miss]; };
  A.deepEqual(['hdg', 'pitch', 'len', 'e', 'n', 'u'].map(of), [[101, 1], [101, 1], [101, 1], [9, 2], [9, 2], [8, 3]]);
  // 残りは東に −1 が6回（0，2，4，6，8，10秒），+1 が3回（1，3，9秒）．平均 −1/3，最大の偏り 4/3，σ √((6×(2/3)²+3×(4/3)²)/8)＝1
  near(item(r, 'e').max, 4 / 3, 1e-5);
  near(item(r, 'e').sd, 1, 1e-5);
  near(S.enu(at(0, 0), { lat: r.lat, lon: r.lon, alt: 0 }).e, -1 / 3, 1e-6);
});
test('静止試験：始める前，始めた時刻ちょうど，やり直し', () => {
  const s = new S.Static(), rx = { gga: at(0, 0, 100, 1, 900), hdg: { t: 1000, ok: true, hdg: 20, pitch: 0, len: 0.5 } };
  s.add(rx);
  s.stop(500);
  A.deepEqual([s.result(1000).dur, item(s.result(1000), 'hdg').n], [0, 0]);
  s.start(1000);
  s.add(rx); // 900は前，1000は開始と同じ
  A.deepEqual([item(s.result(1000), 'hdg').n, item(s.result(1000), 'e').n], [1, 0]);
  rx.gga = at(0, 0, 100, 1, 1100);
  s.add(rx);
  const r = s.result(3500);
  A.deepEqual([r.on, r.dur, item(r, 'hdg').n, item(r, 'e').n], [true, 2.5, 1, 1]);
  s.start(4000);
  s.add(rx);
  A.deepEqual(s.result(4000).items.map((x) => [x.n, x.miss, x.max]), Array(6).fill([0, 0, null]));
  A.equal(s.result(4000).lat, null);
});
test('静止試験：1時間，20 Hz．1秒ごとに呼べる速さと，メモリ', () => {
  v8.setFlagsFromString('--expose_gc');
  const gc = vm.runInNewContext('gc'), heap = () => { gc(); return process.memoryUsage().heapUsed / 2 ** 20; };
  const s = new S.Static(), rx = { gga: null, hdg: null }, N = 72000, before = heap();
  s.start(0);
  for (let i = 0; i < N; i++) { // 方位は 359.5，0.5 の繰り返し．東西は ±5 mm
    const t = i * 50, w = i % 2 ? 1 : -1;
    rx.gga = at(0.005 * w, 0, 100 + w, 4, t);
    s.add(rx);
    rx.hdg = { t, ok: true, hdg: w > 0 ? 0.5 : 359.5, pitch: w, len: 0.5 };
    s.add(rx);
    s.add(rx);
  }
  const used = heap() - before;
  let ms = Infinity, r;
  const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; }; // 計算に使った時間[ms]．混んだPCで順番を待たされた時間は入らない
  for (let i = 0; i < 3; i++) { const t0 = cpu(); r = s.result(N * 50); ms = Math.min(ms, cpu() - t0); }
  A.ok(used < 30, `${used} MB`); // 実測は約5 MB
  A.ok(ms < 500, `${ms} ms`); // 実測は約40 ms
  for (const x of r.items) A.deepEqual([x.n, x.miss], [N, 0]);
  const one = Math.sqrt(N / (N - 1)); // ±1 の標本標準偏差
  for (const [key, sd, max] of [['hdg', one / 2, 0.5], ['pitch', one, 1], ['e', 0.005 * one, 0.005], ['u', one, 1]]) {
    near(item(r, key).sd, sd, 1e-7, key);
    near(item(r, key).max, max, 1e-7, key);
  }
  near(Math.abs(S.diffDeg(item(r, 'hdg').mean, 0)), 0);
});

/* ---- CSV ---- */
const table = (text) => {
  A.deepEqual([...Buffer.from(text, 'utf8').subarray(0, 4)], [0xef, 0xbb, 0xbf, Buffer.from(text.slice(1), 'utf8')[0]]); // BOMは先頭に1つ
  A.ok(!text.slice(1).includes('\ufeff') && !/[^\r]\n|\r[^\n]|"/.test(text)); // 改行はCRLFだけ
  const rows = text.slice(1).split('\r\n').slice(0, -1).map((x) => x.split(','));
  A.equal(new Set(rows.map((r) => r.length)).size, 1); // どの行も同じ数の欄
  return rows;
};
test('静止試験のCSV', () => {
  const s = new S.Static(), rx = { gga: null, hdg: null };
  s.start(0);
  for (const [t, hdg, e, alt] of [[100, 359, -1, 99], [200, 1, 1, 101]]) {
    rx.hdg = { t, ok: true, hdg, pitch: -2.5, len: 0.5012 };
    rx.gga = at(e, 0, alt, 4, t);
    s.add(rx);
  }
  s.stop(1200); // 2点のσは差÷√2．終わりの無音1000 msで9回
  const rows = table(S.staticCsv(s.result(5000)));
  A.deepEqual(rows, [
    ['項目', '単位', '点数', '平均', 'σ', '最大の偏り', '欠落 [回]', '経過時間 [s]'],
    ['方位', '°', '2', '0.0000', '1.4142', '1.0000', '9', '1.2'],
    ['ピッチ', '°', '2', '-2.5000', '0.0000', '0.0000', '9', '1.2'],
    ['基線長', 'm', '2', '0.5012', '0.0000', '0.0000', '9', '1.2'],
    ['東西', 'm', '2', '', '1.4142', '1.0000', '9', '1.2'],
    ['南北', 'm', '2', '', '0.0000', '0.0000', '9', '1.2'],
    ['高さ', 'm', '2', '100.0000', '1.4142', '1.0000', '9', '1.2'],
    ['緯度', '°', '2', '35.295200000', '', '', '', '1.2'],
    ['経度', '°', '2', '136.246100000', '', '', '', '1.2'],
    ['解（0なし 1単独 2DGNSS 4Fix 5Float）', '', '2', '4', '', '', '', '1.2'],
  ]);
  s.start(0);
  heading(s, [[100, 359.99996], [200, 359.99996]]);
  A.equal(table(S.staticCsv(s.result(200)))[1][3], '0.0000'); // 丸めて360.0000にしない
  const empty = table(S.staticCsv(new S.Static().result(0)));
  A.deepEqual(empty[1], ['方位', '°', '0', '', '', '', '0', '0.0']);
  A.deepEqual(empty.at(-1).slice(1, 4), ['', '0', '']);
});
test('静止試験：解の種類．途中で変わったら，ひとつの種類とは言わない', () => {
  // 補正データが切れて，FixからFloat，単独測位へ落ちると，ばらつきの大きい位置が混ざる
  const run = (qs) => { const s = new S.Static(); s.start(0); qs.forEach((q, i) => { const p = at(0, 0, 100, q, i * 200 + 100); s.add({ gga: q ? p : { ...p, lat: null, lon: null, alt: null }, hdg: null }); }); const r = s.result(qs.length * 200); return [r.q, item(r, 'e').n, table(S.staticCsv(r)).at(-1)[3]]; };
  A.deepEqual(run([4, 4, 4]), [4, 3, '4']);
  A.deepEqual(run([4, 4, 5, 1]), [null, 4, '混在']);
  A.deepEqual(run([4, 0, 4]), [4, 2, '4']); // 測位のない回は，位置に入らない
  A.deepEqual(run([0, 0]), [null, 0, '']);
});
test('CSVの受信元と，2点の値．省けば今までと同じ', () => {
  const s = new S.Static(), r = s.result(0), p = site(35.2952, 136.2461), a = { ...p(0, 0, 100.5), n: 240, se: 0.3, sn: 0.4, su: 1.25, q: 4 }, b = { ...p(3, 4, null), n: 12, se: null, sn: 0.1, su: null, q: null }, two = S.twoPoint(a, b);
  const plain = S.staticCsv(r), diff = S.twoPointCsv(two), rest = (text) => text.slice(1);
  A.equal(S.staticCsv(r, '偽データ'), '\ufeff受信元,偽データ\r\n' + rest(plain));
  A.equal(S.twoPointCsv(two, 'COM3'), '\ufeff受信元,COM3\r\n' + rest(diff));
  A.equal(S.staticCsv(r, 'a,"b".log').split('\r\n')[0], '\ufeff受信元,"a,""b"".log"'); // ログの名前にはカンマが入ることがある
  A.equal(S.staticCsv(r, 'a\nb').split('\r\n')[0], '\ufeff受信元,"a\nb"');
  const points = ['', '点,点数,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],標高 [m],東西σ [m],南北σ [m],高さσ [m]',
    'A,240,4,35.295200000,136.246100000,100.5000,0.3000,0.4000,1.2500', `B,12,混在,${b.lat.toFixed(9)},${b.lon.toFixed(9)},,,0.1000,`, ''].join('\r\n');
  A.equal(S.twoPointCsv(two, '擬似UM982', { a, b }), '\ufeff受信元,擬似UM982\r\n' + rest(diff) + points);
  A.equal(S.twoPointCsv(two, undefined, { a, b }), diff + points);
});
test('2点の差のCSV．値がなければ空欄', () => {
  const head = ['東西 [m]', '南北 [m]', '高さ [m]', '水平距離 [m]', '距離 [m]', '方位 [°]', '水平σ [m]'];
  const p = (e, n, alt, s) => ({ ...site(0, 0)(e, n, alt), n: 1, se: s, sn: 0, su: s }); // 赤道の上なら，緯線に沿った長さと距離が同じ
  // 桁の区切りのカンマを入れない
  A.deepEqual(table(S.twoPointCsv(S.twoPoint(p(0, 0, 100, 0.3), p(-3000, 0, 4100, 0.4)))), [head, ['-3000.0000', '0.0000', '4000.0000', '3000.0000', '5000.0000', '270.0000', '0.5000']]);
  A.equal(table(S.twoPointCsv({ e: -0.0001, n: 200, u: 0, h: 200, d: 200, az: 359.99997, sh: 0 }))[1][5], '0.0000');
  A.deepEqual(table(S.twoPointCsv(S.twoPoint(p(0, 0, null, null), p(0, 0, 1, 1)))), [head, ['0.0000', '0.0000', '', '0.0000', '', '', '']]);
});
