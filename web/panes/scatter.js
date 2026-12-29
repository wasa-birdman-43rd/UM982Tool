/* 位置の散らばり：平均位置を中心にした同心円．解の種類で点の形を変える．
   目盛りの数字は円の上に書かない（点が隠れて，数字も読めなくなる）．円の間隔と，一番外の円の半径を，図の上の隅に出す */
(function () {
'use strict';
const { el, text } = APP;
/* 解の種類ごとの点の形．並びは凡例の順．四角は，縁がにじまないように画素に合わせる */
const SHAPES = [
  [4, 'Fix', (g, x, y) => g.fillRect(Math.round(x) - 2, Math.round(y) - 2, 4, 4)],
  [5, 'Float', (g, x, y) => { g.beginPath(); g.moveTo(x, y - 3.5); g.lineTo(x + 3.5, y + 2.5); g.lineTo(x - 3.5, y + 2.5); g.closePath(); g.stroke(); }],
  [2, 'DGNSS', (g, x, y) => { g.beginPath(); g.moveTo(x - 3, y); g.lineTo(x + 3, y); g.moveTo(x, y - 3); g.lineTo(x, y + 3); g.stroke(); }],
  [1, '単独', (g, x, y) => { g.beginPath(); g.moveTo(x - 2.5, y - 2.5); g.lineTo(x + 2.5, y + 2.5); g.moveTo(x + 2.5, y - 2.5); g.lineTo(x - 2.5, y + 2.5); g.stroke(); }],
  [null, 'ほか', (g, x, y) => g.strokeRect(Math.round(x) - 2.5, Math.round(y) - 2.5, 5, 5)],
];
const shape = (q) => SHAPES.find(([k]) => k === q) || SHAPES[SHAPES.length - 1];
const ROWS = [['r50', '50%', 'length'], ['r95', '95%', 'length'], ['count', '点数', ''], ['lat', '平均緯度', 'lat'], ['lon', '平均経度', 'lon'], ['alt', '平均', 'height']]; // 3つ目は，値の種類（units.js）
const cells = {}, units = {};
let high;
let canvas, box, now = null, seen = null, marks = [], at = -Infinity, drawn = '', turn = 0;

/* 一番外の点が入る円．目盛りは1，2，5の並びで，3〜5本 */
function rings(far) {
  const want = Math.max(far, 0.005), e = 10 ** Math.floor(Math.log10(want / 3));
  const step = [1, 2, 5, 10].map((k) => k * e).find((s) => want / s <= 5), n = Math.max(3, Math.ceil(want / step - 1e-9));
  return { step, n, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) };
}
function far(pts) { let m = 0; for (const p of pts) m = Math.max(m, Math.hypot(p.e, p.n)); return m; }
function plot() {
  const area = PLOT.fit(canvas);
  if (!area) return;
  const { main: M, gray, ink, ring, cross } = PLOT.COLOR;
  const { g, w, h } = area, R = Math.max(20, Math.min(w / 2 - 20, h / 2 - 16)), cx = Math.round(w / 2), cy = Math.round(h / 2);
  const { step, n, digits } = rings(now ? far(now.pts) : 1), k = R / (n * step);
  g.lineWidth = 1;
  g.strokeStyle = ring;
  for (let i = 1; i <= n; i++) { g.beginPath(); g.arc(cx, cy, i * step * k, 0, 7); g.stroke(); }
  PLOT.rule(g, cx - R, cy, cx + R, cy, cross);
  PLOT.rule(g, cx, cy - R, cx, cy + R, cross);
  for (const [s, a, b] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) PLOT.text(g, s, cx + a * (R + 9), cy + b * (R + 8) + 4, { align: 'center', color: gray, size: 11 });
  marks = [];
  if (now) {
    g.fillStyle = g.strokeStyle = M;
    for (const p of now.pts) { const x = cx + p.e * k, y = cy - p.n * k; shape(p.q)[2](g, x, y); marks.push([x, y, p]); }
    g.strokeStyle = ink;
    for (const [r, dash] of [[now.r50, []], [now.r95, [4, 3]]]) if (r) { g.setLineDash(dash); g.beginPath(); g.arc(cx, cy, r * k, 0, 7); g.stroke(); }
    g.setLineDash([]);
  }
  if (now) {
    const [most, gap] = [n * step, step].map((v) => `${UNITS.length(v, digits)} ${UNITS.unit('length')}`), look = { color: gray, size: 11 }, wide = (t) => g.measureText(t).width + 4;
    PLOT.text(g, most, w - 6, 14, { ...look, align: 'right' });
    PLOT.text(g, '外側の円', w - 6 - wide(most), 14, { ...look, align: 'right' });
    PLOT.text(g, '円の間隔', 6, 14, look);
    PLOT.text(g, gap, 6 + wide('円の間隔'), 14, look);
  }
  let y = h - 8;
  const used = now ? SHAPES.filter((s) => now.pts.some((p) => shape(p.q) === s)) : [];
  for (const [, name, f] of [...used].reverse()) { g.fillStyle = g.strokeStyle = M; f(g, 12, y - 4); PLOT.text(g, name, 20, y, { color: gray, size: 11 }); y -= 16; }
  if (now) for (const [i, [name, dash]] of [['95%', [4, 3]], ['50%', []]].entries()) { g.strokeStyle = ink; g.setLineDash(dash); g.beginPath(); g.moveTo(w - 46, h - 12 - i * 16); g.lineTo(w - 32, h - 12 - i * 16); g.stroke(); g.setLineDash([]); PLOT.text(g, name, w - 6, h - 8 - i * 16, { align: 'right', color: gray, size: 11 }); }
}

APP.pane({
  id: 'scatter', title: '位置の散らばり',
  mount(body) {
    canvas = el('canvas');
    box = el('div', { id: 'spread' }, canvas);
    body.append(box, el('table', null, ROWS.map(([id, name]) => el('tr', { 'data-help': `scatter.${id}` }, (high = el('th', { style: 'width:84px' }, name)), (cells[id] = el('td', { class: 'r' })), (units[id] = el('td', { style: 'width:34px' }))))));
    APP.tip(canvas, (x, y) => {
      let best = null, d = 8;
      for (const m of marks) { const q = Math.hypot(m[0] - x, m[1] - y); if (q <= d) { d = q; best = m[2]; } }
      return best && seen ? { title: `${UNITS.time(seen.utc(best.t))} ${UNITS.name('time')}`, rows: [['東西', best.e], ['南北', best.n]].map(([k, v]) => [k, `${UNITS.length(v)} ${UNITS.unit('length')}`]).concat([['解', UM.QUAL[best.q] || '—']]) } : { help: 'scatter.plot' };
    });
    for (const ev of ['reset', 'prefs']) APP.on(ev, () => { at = -Infinity; });
  },
  draw(rx) {
    const time = performance.now(), b = APP.rect(box), size = [b.left, b.top, b.width, b.height, devicePixelRatio, PLOT.scale, PLOT.painted].join(' '); // canvasの大きさは，描いたときに決めた値のままなので，入れ物で比べる
    // 3600点の計算と描画は毎秒1回まで．大きさが変わったら，前の結果ですぐ描き直す
    if (rx !== seen || time - at >= 1000 || !rx.pos.length !== !now) { at = time; seen = rx; now = STATS.scatter(rx.positions(UNITS.heightKey())); turn++; }
    if (drawn === `${size} ${turn}`) return;
    drawn = `${size} ${turn}`;
    plot();
    text(high, `平均${UNITS.name('height')}`);
    for (const [id, , kind] of ROWS) {
      text(cells[id], kind ? UNITS[kind](now && (now.n > 1 || !/^r/.test(id)) ? now[id] : null) : String(now ? now.n : 0));
      text(units[id], UNITS.unit(kind));
    }
  },
});
})();
