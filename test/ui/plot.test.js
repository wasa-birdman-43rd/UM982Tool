// plot.js の計算（画面なし）．期待値は手計算
const { test } = require('node:test');
const A = require('node:assert/strict');
const PLOT = require('../../web/plot.js');
const labels = (r) => r.list.map((x) => x[1]).join(' ');

test('ticks：1，2，5の並びで，範囲を含む一番細かい目盛り', () => {
  A.equal(labels(PLOT.ticks(103, 151, { digits: 1, wrap: 360 })), '100 120 140 160'); // 見本の方位の段
  A.equal(labels(PLOT.ticks(0.44, 0.51, { digits: 3 })), '0.40 0.45 0.50 0.55'); // 見本の基線長の段．0.07÷0.02は3を超えるので0.05刻み
  A.equal(labels(PLOT.ticks(0.45, 0.51, { digits: 3 })), '0.44 0.46 0.48 0.50 0.52'); // 0.06÷0.02はちょうど3
  A.equal(labels(PLOT.ticks(-4, 7, { digits: 1 })), '-5 0 5 10'); // 見本のピッチの段
  A.equal(labels(PLOT.ticks(0, 1, { digits: 2, most: 1 })), '0 1');
});
test('ticks：同じ値だけのとき，least より狭いときも幅を持つ', () => {
  A.equal(labels(PLOT.ticks(0.5, 0.5, { least: 0.01, digits: 3 })), '0.495 0.500 0.505');
  const r = PLOT.ticks(3, 3, {});
  A.ok(r.lo < 3 && r.hi > 3 && r.list.length >= 2);
});
test('ticks：下限 floor より下へは広げない．幅は保つ', () => {
  A.equal(labels(PLOT.ticks(0, 0.3, { least: 1, digits: 1, floor: 0 })), '0.0 0.5 1.0'); // 補正の古さが0〜0.3 s．なければ -0.5 から
  A.equal(labels(PLOT.ticks(0, 0.3, { least: 1, digits: 1 })), '-0.5 0.0 0.5 1.0');
  A.equal(labels(PLOT.ticks(0.002, 0.002, { least: 0.01, digits: 3, floor: 0 })), '0.000 0.005 0.010');
  A.equal(labels(PLOT.ticks(0, 0, { floor: 0, digits: 1 })), '0.0 0.5 1.0');
  A.equal(labels(PLOT.ticks(0.45, 0.51, { digits: 3, floor: 0 })), '0.44 0.46 0.48 0.50 0.52'); // 離れていれば，変わらない
});
test('ticks：0°をまたぐ方位は，360を引いた数で書く', () => {
  A.equal(labels(PLOT.ticks(345, 385, { wrap: 360, digits: 1 })), '340 0 20 40');
  A.equal(labels(PLOT.ticks(-15, 25, { wrap: 360, digits: 1 })), '340 0 20 40');
  // 始まりが360°ずれても，同じ目盛り
  A.equal(labels(PLOT.ticks(300, 390, { wrap: 360, digits: 0 })), labels(PLOT.ticks(-60, 30, { wrap: 360, digits: 0 })));
});
test('ticks：1刻みを数えられないほど大きい値や，数でない値でも，止まらない', () => {
  // 倍精度の数は，2の53乗（約9.007e15）を超えると1ずつ増やせない
  for (const [lo, hi] of [[9000000000000001, 9000000000000002], [1e20, 1e20], [0, Infinity], [NaN, NaN]]) A.equal(PLOT.ticks(lo, hi, { least: 1, floor: 0 }).list.length, 0, `${lo} ${hi}`);
  A.ok(PLOT.ticks(-1e300, 1e300, {}).list.length <= 5); // 大きくても，間隔も大きければ数えられる
  A.equal(labels(PLOT.ticks(0, 9e14, { digits: 0 })), '0 500000000000000 1000000000000000');
});
test('ticks：決めた端は，そのまま図の端．目盛りは，間に入るものだけ', () => {
  const show = (...a) => { const r = PLOT.ticks(...a); return [r.lo, r.hi, labels(r)]; };
  A.deepEqual(show(100, 100, { fix: [87, 113], digits: 1, wrap: 360 }), [87, 113, '90 100 110']); // 幅26を3つ以下に：10刻み
  A.deepEqual(show(0, 7, { fix: [1, null], digits: 1 }), [1, 8, '2 4 6 8']); // 上は自動
  A.deepEqual(show(0, 7, { fix: [null, 5], digits: 1 }), [0, 5, '0 2 4']);
  A.deepEqual(show(0, 7, { fix: [10, null], least: 1, digits: 1 }), [10, 11, '10.0 10.5 11.0']); // 値が全部，下の端より下でも，幅を持つ
  A.deepEqual(show(5, 7, { fix: [null, 2], least: 1, digits: 1 }), [1, 2, '1.0 1.5 2.0']);
  A.deepEqual(show(3, 3, { fix: [0, 0.3], floor: 0, digits: 1 }), [0, 0.3, '0.0 0.1 0.2 0.3']);
  A.deepEqual(show(0, 1, { fix: [10.21, 10.29], digits: 2, most: 1 }), [10.21, 10.29, '10.21 10.29']); // 間に目盛りがなければ，端の値
  A.deepEqual(show(0, 0, { fix: [-10, 10], digits: 0, wrap: 360 }), [-10, 10, '350 0 10']);
});
test('ticks：flat は，値が1つだけのときの幅．端を決めないときの標準は1', () => {
  A.equal(labels(PLOT.ticks(5, 5, { digits: 2 })), labels(PLOT.ticks(5, 5, { digits: 2, flat: 1 })));
  A.equal(labels(PLOT.ticks(5, 5, { digits: 3, flat: 0.01 })), '4.995 5.000 5.005');
});
test('window と near：間の点，離れた点，nullの点', () => {
  const p = [[0, 1], [1000, 2], [2000, null], [6000, 4]];
  A.deepEqual(PLOT.window(p, 1000, 5000), [[0, 1], [1000, 2], [2000, null]]); // 前の1点を含む
  A.equal(PLOT.near(p, 1100), 2);
  A.equal(PLOT.near(p, 2100), null);
  A.equal(PLOT.near(p, 4000), null); // どちらからも1.5秒より離れている
  A.equal(PLOT.near(p, 9000), null);
  A.equal(PLOT.near([], 0), null);
});
test('near：3秒以上あいたところでは，点のすぐ近くだけ値を出す', () => {
  const p = [[0, 1], [1000, 2], [4000, null], [6000, 4]]; // 1000で途切れ，4000に切れた印
  A.deepEqual([1400, 1500, 1501, 2400, 3400].map((t) => PLOT.near(p, t)), [2, 2, null, null, null]);
  const q = [[0, 1], [2999, 2], [5999, 3]]; // 2999は，あいたところではない．3000は，あいたところ
  A.deepEqual([1400, 1600, 3499, 3500, 5400, 5500].map((t) => PLOT.near(q, t)), [1, 2, 2, null, null, 3]);
  A.equal(PLOT.near(q, 3500, { hole: 5000 }), 2);
});

test('near：線の始まりの前と，途切れて戻っていない線の終わりでは，点のすぐ近くだけ値を出す', () => {
  const p = [[5000, 1], [6000, 2]];
  A.deepEqual([4400, 4499, 4500, 5000].map((t) => PLOT.near(p, t, { now: 6500 })), [null, null, 1, 1]); // 始まりの前
  A.deepEqual([6500, 7000, 7500].map((t) => PLOT.near(p, t, { now: 8999 })), [2, 2, 2]); // 1 Hzの値が続いている間（3秒たつまで）
  A.deepEqual([6500, 6501, 7000, 7500].map((t) => PLOT.near(p, t, { now: 9000 })), [2, null, null, null]); // 3秒たった
});

/* 描いた命令を記録するだけの相手 */
const pen = () => { const ops = []; return { ops, beginPath() {}, stroke() {}, moveTo: (x, y) => ops.push(['M', x, y]), lineTo: (x, y) => ops.push(['L', x, y]) }; };
const same = (v) => v;
test('trace：nullと，0°と360°の段差では線を切る', () => {
  let g = pen();
  PLOT.trace(g, [[0, 1], [10, 2], [20, null], [30, 3], [40, 4]], same, same);
  A.deepEqual(g.ops, [['M', 0, 1], ['L', 10, 2], ['M', 30, 3], ['L', 40, 4]]);
  g = pen();
  PLOT.trace(g, [[0, 358], [10, 359], [20, 1], [30, 2]], same, same, { jump: 180 });
  A.deepEqual(g.ops, [['M', 0, 358], ['L', 10, 359], ['M', 20, 1], ['L', 30, 2]]);
});
test('trace：前後が切れて1点だけの値は，短い横線にする', () => {
  const g = pen();
  PLOT.trace(g, [[0, null], [10, 2], [20, null], [30, 3], [40, 4], [50, null], [60, 5]], same, same);
  A.deepEqual(g.ops, [['M', 10, 2], ['M', 9, 2], ['L', 11, 2], ['M', 30, 3], ['L', 40, 4], ['M', 60, 5], ['M', 59, 5], ['L', 61, 5]]);
});
test('trace：階段（解の種類）は，変わった時刻で垂直に動く', () => {
  const g = pen();
  PLOT.trace(g, [[0, 1], [10, 1], [20, 4]], same, same, { steps: true });
  A.deepEqual(g.ops, [['M', 0, 1], ['L', 10, 1], ['L', 20, 1], ['L', 20, 4]]);
});
test('trace：点が多くても，1画素の列あたり数点．山と谷は残す', () => {
  const g = pen(), points = Array.from({ length: 12000 }, (_, i) => [i, i === 6001 ? 99 : i === 6002 ? -99 : Math.sin(i)]);
  PLOT.trace(g, points, (t) => (t / 12000) * 600, same);
  A.ok(g.ops.length < 600 * 2 * 4 + 10, String(g.ops.length));
  const y = g.ops.map((o) => o[2]);
  A.deepEqual([Math.max(...y), Math.min(...y)], [99, -99]);
});
/* 書いた文字と位置を記録するだけのcanvas */
function paper(w, h) {
  const texts = [], g = { texts, fillText: (s, x, y) => texts.push({ s, x, y, align: g.textAlign }) };
  for (const f of ['setTransform', 'clearRect', 'fillRect', 'save', 'restore', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'stroke']) g[f] = () => {};
  return { parentElement: { getBoundingClientRect: () => ({ left: 0, top: 0, right: w, bottom: h }) }, style: {}, width: 0, height: 0, getContext: () => g, texts };
}
test('時間軸：幅が狭くても，数字が重ならない．両端は残る', () => {
  for (const [w, span] of [[260, 60e3], [330, 60e3], [260, 600e3], [820, 60e3], [260, 30e3]]) {
    const c = paper(w, 200);
    PLOT.bands(c, [{ lines: [{ points: [[0, 1], [1000, 2]], color: '#000' }], digits: 1, least: 1 }], { t: 1000, span });
    // 数字の幅は，11 pxの字で1文字およそ6.5 px
    const axis = c.texts.filter((o) => o.y > 190).map((o) => { const n = o.s.length * 6.5; return [o.align === 'left' ? o.x : o.x - n / 2, o.align === 'left' ? o.x + n : o.x + n / 2, o.s]; }).sort((a, b) => a[0] - b[0]);
    A.ok(axis.length >= 3, `${w} ${axis.length}`);
    axis.slice(1).forEach((o, i) => A.ok(o[0] > axis[i][1] + 2, `${w}：${axis[i][2]} と ${o[2]}`));
    A.equal(axis[0][2], span === 60e3 ? '-60' : span === 30e3 ? '-30' : '-10');
    A.match(axis.at(-1)[2], /^0 /);
  }
});
