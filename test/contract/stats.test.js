// stats.js の約束（docs/CONTRACT.md 第4節）．中身ができるまでは todo．作った担当Fが印を外す
const { test } = require('node:test');
const A = require('node:assert/strict');
const S = require('../../web/stats.js');
const TODO = { todo: '担当F' };

const near = (a, b, eps = 1e-9) => A.ok(typeof a === 'number' && Math.abs(a - b) <= eps, `${a} と ${b}`);
/* 北緯35度，東経136度，高さ0での，1 mあたりの角度．WGS84の子午線と卯酉線の曲率半径 6356426.696，6385172.175 から */
const DEG = 180 / Math.PI, N1 = DEG / 6356426.696, E1 = DEG / (6385172.175 * Math.cos(35 / DEG));
const at = (e, n, alt = 100, q = 1, t = 0) => ({ t, lat: 35 + n * N1, lon: 136 + e * E1, alt, q });

test('形：0点のとき', () => {
  A.deepEqual([S.mean([]), S.sd([1]), S.circMean([]), S.circSd([1]), S.percentile([], 50), S.scatter([]), S.avgPos([])], [null, null, null, null, null, null, null]);
  const r = new S.Static().result(0);
  A.deepEqual(Object.keys(r).sort(), ['dur', 'items', 'lat', 'lon', 'on']);
  A.deepEqual([r.on, r.dur, r.lat, r.lon], [false, 0, null, null]);
  A.deepEqual(r.items.map((x) => [x.key, x.label, x.unit]), [['hdg', '方位', '°'], ['pitch', 'ピッチ', '°'], ['len', '基線長', 'm'], ['e', '東西', 'm'], ['n', '南北', 'm'], ['u', '高さ', 'm']]);
  for (const x of r.items) A.deepEqual([x.n, x.mean, x.sd, x.max, x.miss], [0, null, null, null, 0]);
});
test('平均とσ（n−1）．nullは除く', TODO, () => {
  near(S.mean([1, 2, 3, 4]), 2.5);
  near(S.sd([1, 2, 3, 4]), Math.sqrt(5 / 3));
  near(S.mean([1, null, 3]), 2);
  near(S.sd([1, null, 3]), Math.SQRT2);
});
test('角度の平均とσ：0°と360°をまたぐ', TODO, () => {
  for (const [v, m, s] of [[[350, 0, 10], 0, 10], [[359, 1], 0, Math.SQRT2], [[10, 20, 30], 20, 10], [[170, 180, 190], 180, 10], [[340, 350, 0], 350, 10]]) {
    const c = S.circMean(v);
    A.ok(c >= 0 && c < 360, String(c));
    near(Math.abs(((c - m + 540) % 360) - 180), 0, 1e-9);
    near(S.circSd(v), s, 1e-9);
  }
});
test('unwrapとdiffDeg', TODO, () => {
  A.deepEqual(S.unwrap([350, 0, 10, null, 350, 340]), [350, 360, 370, null, 350, 340]);
  A.deepEqual(S.unwrap([10, 350, 340]), [10, -10, -20]);
  A.deepEqual([S.diffDeg(10, 350), S.diffDeg(350, 10), S.diffDeg(180, 0), S.diffDeg(0, 180), S.diffDeg(5, 5)], [20, -20, 180, 180, 0]);
});
test('percentile：並べた値の間は直線でつなぐ', TODO, () => {
  const v = [4, 1, 3, 2];
  A.deepEqual([S.percentile(v, 0), S.percentile(v, 50), S.percentile(v, 100)], [1, 2.5, 4]);
  near(S.percentile(v, 95), 3.85);
  A.deepEqual(v, [4, 1, 3, 2]); // 元の配列を並べ替えない
});
test('enu：東，北，上が正．楕円体で計算する', TODO, () => {
  const ref = { lat: 35, lon: 136, alt: 0 };
  const n = S.enu(ref, { lat: 35 + 1 / 60, lon: 136, alt: 0 }), e = S.enu(ref, { lat: 35, lon: 136 + 1 / 60, alt: 0 });
  near(n.n, 1849.01, 0.02);
  near(n.e, 0, 1e-6);
  near(e.e, 1521.47, 0.02);
  near(S.enu(ref, { lat: 35, lon: 136, alt: 10 }).u, 10, 1e-6);
  near(n.u, 0, 1e-9); // uは標高の差．接平面の上向き成分（ここでは −0.27 m）ではない
  near(S.enu(ref, { lat: 34.999, lon: 135.999, alt: 0 }).e, -91.29, 0.05);
  A.ok(S.enu(ref, { lat: 34.999, lon: 136, alt: 0 }).n < 0);
  A.equal(S.enu(ref, { lat: 35, lon: 136, alt: null }).u, null);
  A.equal(S.enu({ ...ref, alt: null }, { lat: 35, lon: 136, alt: 10 }).u, null);
});
test('scatter：中心は平均．50%と95%は水平距離', TODO, () => {
  const r = S.scatter([at(1, 0, 101, 4, 5), at(-1, 0, 99), at(0, 1), at(0, -1)]);
  A.deepEqual(Object.keys(r).sort(), ['alt', 'lat', 'lon', 'n', 'pts', 'r50', 'r95']);
  A.equal(r.n, 4);
  near(r.lat, 35, 1e-9);
  near(r.alt, 100);
  near(r.r50, 1, 1e-4);
  near(r.r95, 1, 1e-4);
  const p = r.pts[0];
  A.deepEqual([p.t, p.q], [5, 4]);
  near(p.e, 1, 1e-4);
  near(p.n, 0, 1e-4);
  near(p.u, 1, 1e-4);
});
test('avgPos：σは標本標準偏差[m]．解の種類が混ざればnull', TODO, () => {
  const a = S.avgPos([at(1, 0, 101), at(-1, 0, 99), at(0, 2), at(0, -2)]);
  A.deepEqual(Object.keys(a).sort(), ['alt', 'lat', 'lon', 'n', 'q', 'se', 'sn', 'su']);
  near(a.se, Math.sqrt(2 / 3), 1e-4);
  near(a.sn, Math.sqrt(8 / 3), 1e-4);
  near(a.su, Math.sqrt(2 / 3), 1e-4);
  A.deepEqual([a.n, a.q], [4, 1]);
  A.equal(S.avgPos([at(0, 0, 0, 4), at(0, 0, 0, 5)]).q, null);
  A.equal(S.avgPos([at(0, 0)]).se, null);
});
test('twoPoint：aから見たb', TODO, () => {
  const p = (e, n, u, s = {}) => ({ ...at(e, n, u), n: 10, se: 0.3, sn: 0.4, su: 1, q: 4, ...s });
  const r = S.twoPoint(p(0, 0, 0), p(3, 4, 12, { se: 0, sn: 1.2 }));
  for (const [k, v] of Object.entries({ e: 3, n: 4, u: 12, h: 5, d: 13, sh: 1.3 })) near(r[k], v, 2e-4);
  near(r.az, 36.8699, 5e-3);
  near(S.twoPoint(p(3, 4, 12), p(0, 0, 0)).az, 216.8699, 5e-3);
  A.equal(S.twoPoint(p(0, 0, 0), p(0, 0, 0)).az, null);
  A.equal(S.twoPoint(p(0, 0, 0), p(1, 0, 0, { se: null })).sh, null);
  const flat = S.twoPoint(p(0, 0, 0), p(3, 4, null));
  A.deepEqual([flat.u, flat.d], [null, null]);
  near(flat.h, 5, 2e-4);
});
test('静止試験：またぐ方位，欠落，開始前と停止後', TODO, () => {
  const s = new S.Static(), rx = { hdg: null, gga: null };
  const hdg = (t, over = {}) => { rx.hdg = { t, ok: true, hdg: (t / 100) % 2 ? 1 : 359, pitch: 2, len: 0.5, hs: 0.2, ps: 0.4, ...over }; s.add(rx); };
  const gga = (t, e) => { rx.gga = { ...at(e, 0, 100 + e), t }; s.add(rx); };
  hdg(0);
  s.start(1000);
  let k = 0;
  for (let t = 1100; t <= 11000; t += 100) { // 100回．うち5回は届かず，3回は解がない
    const i = (t - 1100) / 100;
    if (i >= 40 && i < 45) continue;
    if (i >= 60 && i < 63) hdg(t, { ok: false, hdg: null, pitch: null, len: null, hs: null, ps: null });
    else hdg(t);
    if (i % 2 === 0) gga(t, k++ % 2 ? 1 : -1);
    s.add(rx); // ほかの行が届いたとき．同じ値を2回数えない
  }
  s.stop(11000);
  hdg(11100);
  const r = s.result(20000), of = (key) => r.items.find((x) => x.key === key);
  A.deepEqual([r.on, r.dur], [false, 10]);
  A.deepEqual([of('hdg').n, of('hdg').miss, of('pitch').miss, of('len').n], [92, 8, 8, 92]);
  near(Math.abs(((of('hdg').mean + 180) % 360) - 180), 0, 0.03);
  near(of('hdg').sd, 1, 0.01);
  near(of('hdg').max, 1, 0.03);
  A.deepEqual([of('pitch').mean, of('pitch').sd, of('pitch').max], [2, 0, 0]);
  A.deepEqual([of('e').n, of('e').mean, of('n').mean], [k, null, null]);
  A.equal(of('e').miss, of('n').miss);
  near(of('e').sd, 1, 0.02);
  near(of('e').max, 1, 0.05);
  near(of('n').max, 0, 1e-3);
  near(of('u').mean, 100, 0.05);
  near(r.lat, 35, 1e-9);
  s.start(30000);
  A.deepEqual([s.result(31000).on, s.result(31000).dur, s.result(31000).items[0].n], [true, 1, 0]);
});
test('静止試験：最後まで無音，最初の無音，1回に2つ届いた行', TODO, () => {
  const s = new S.Static(), rx = { hdg: null, gga: null }, h = (t) => ({ t, ok: true, hdg: 10, pitch: 2, len: 0.5, hs: 0.2, ps: 0.4 });
  const miss = (t, key) => s.result(t).items.find((x) => x.key === key).miss;
  rx.gga = { ...at(0, 0), t: 500 };
  s.start(1000); // 開始より前の位置が残っている
  for (let t = 3000; t <= 11000; t += 100) { rx.hdg = h(t); s.add(rx); }
  A.equal(s.result(11000).items.find((x) => x.key === 'e').n, 0);
  A.equal(miss(11000, 'hdg'), 19); // 最初の2.0秒．周期0.1秒が20回ぶんで，1を引く
  A.equal(miss(61000, 'hdg'), 19 + 499); // 続けている途中でも，今までの無音を数える
  s.stop(61000);
  A.equal(miss(99000, 'hdg'), 19 + 499);
  s.start(100000);
  rx.hdg = h(100100); // くっついた1行で，両方が新しくなった
  rx.gga = { ...at(0, 0), t: 100100 };
  s.add(rx);
  A.deepEqual(s.result(100200).items.map((x) => x.n), [1, 1, 1, 1, 1, 1]);
});
test('CSV：BOM，CRLF，1行目は列名', TODO, () => {
  const s = new S.Static();
  s.start(0);
  const a = { ...at(0, 0), n: 10, se: 0.3, sn: 0.4, su: 1, q: 4 };
  for (const text of [S.staticCsv(s.result(1000)), S.twoPointCsv(S.twoPoint(a, { ...a, ...at(3, 4) }))]) {
    A.equal(text[0], '\ufeff');
    const lines = text.slice(1).split('\r\n');
    A.equal(lines.at(-1), '');
    A.ok(lines.length >= 3);
    A.ok(!text.includes('undefined') && !text.includes('NaN') && !text.includes('null'));
  }
  A.match(S.staticCsv(s.result(1000)), /方位[\s\S]*ピッチ[\s\S]*基線長[\s\S]*東西[\s\S]*南北[\s\S]*高さ/);
});
