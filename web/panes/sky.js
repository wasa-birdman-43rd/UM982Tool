/* 衛星配置：上が北の上空の図．塗りは主副とも，白抜きは片方だけ */
(function () {
'use strict';
const { el } = APP, NAME = Object.fromEntries(UM.SYS);
let canvas, marks = [];
const deg = (v) => (v == null ? '—' : `${v}°`), db = (o) => (o ? `${o.cn} dB-Hz` : '—');

APP.pane({
  id: 'sky', title: '衛星配置',
  mount(body) {
    canvas = el('canvas');
    body.append(canvas);
    APP.tip(canvas, (x, y) => {
      const near = marks.map((m) => [Math.hypot(m.x - x, m.y - y), m]).sort((a, b) => a[0] - b[0])[0];
      if (!near || near[0] > 9) return { help: 'sky.plot' };
      const { key, a, b } = near[1], s = a || b;
      return { title: `${NAME[key[0]] || ''} ${key.slice(1)}`, rows: [['主', db(a)], ['副', db(b)], ['仰角', deg(s.el)], ['方位角', deg(s.az)]] };
    });
  },
  draw(rx, t) {
    const area = PLOT.fit(canvas);
    if (!area) return;
    const { main: M, sub: S, gray, ink, off, ring, cross, pane } = PLOT.COLOR;
    const { g, w, h } = area, R = Math.max(20, Math.min(h, w) / 2 - 14), cx = w / 2, cy = h / 2;
    g.lineWidth = 1;
    g.strokeStyle = ring;
    const step = PREFS.get('sky.step'), mask = PREFS.get('sky.mask');
    for (let e = 0; e < 90; e += step) { g.beginPath(); g.arc(cx, cy, R * ((90 - e) / 90), 0, 7); g.stroke(); }
    PLOT.rule(g, cx - R, cy, cx + R, cy, cross);
    PLOT.rule(g, cx, cy - R, cx, cy + R, cross);
    const taken = []; // 字と印のある場所．番号を重ねない
    if (mask) { g.strokeStyle = ink; g.setLineDash([4, 3]); g.beginPath(); g.arc(cx, cy, R * ((90 - mask) / 90), 0, 7); g.stroke(); g.setLineDash([]); }
    if (R > 50) for (const e of step === 45 ? [45] : [30, 60]) { // 10°や15°おきでは，数字が重なるので，30°おきに書く
      const y = cy - R * (1 - e / 90) + 11;
      PLOT.text(g, String(e), cx + 2, y, { color: off, size: 10 });
      taken.push([cx, y - 8, cx + 14, y]);
    }
    for (const [n, a, b] of [['N', 0, -1], ['E', 1, 0], ['S', 0, 1], ['W', -1, 0]]) {
      const x = cx + a * (R + 8), y = cy + b * (R + 8);
      PLOT.text(g, n, x, y + 4, { align: 'center', color: gray, size: 11 });
      taken.push([x - 8, y - 5, x + 8, y + 5]); // 左右は，番号との間を空ける
    }
    const A = new Map(rx.live('m', t)), B = new Map(rx.live('s', t));
    marks = [];
    for (const key of new Set([...A.keys(), ...B.keys()])) {
      const a = A.get(key), b = B.get(key), s = a || b;
      if (s.el == null || s.az == null || s.el < 0) continue;
      const r = (R * (90 - s.el)) / 90, z = (s.az * Math.PI) / 180;
      marks.push({ key, a, b, x: cx + r * Math.sin(z), y: cy - r * Math.cos(z) });
    }
    g.lineWidth = g.px;
    const q = R < 60 ? 4 : 8, side = (v) => Math.round((v - (q + g.px) / 2) * g.dpr) / g.dpr + g.px / 2; // 図が小さいときは，印も小さくする．線は画素に合わせる
    for (const m of marks) {
      g.fillStyle = m.a && m.b ? M : pane;
      g.strokeStyle = m.a ? M : S;
      g.fillRect(side(m.x), side(m.y), q, q);
      g.strokeRect(side(m.x), side(m.y), q, q);
    }
    // 番号は，印とほかの番号に重ならないところにだけ書く
    taken.push(...marks.map((m) => [m.x - 5, m.y - 5, m.x + 5, m.y + 5]));
    const free = (a) => a[0] > 0 && a[2] < w && !taken.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);
    if (PREFS.get('sky.numbers')) for (const m of marks) for (const x of [m.x + 7, m.x - 27]) {
      const at = [x, m.y - 5, x + 20, m.y + 5];
      if (!free(at)) continue;
      PLOT.text(g, m.key, x < m.x ? m.x - 7 : x, m.y + 4, { size: 10, align: x < m.x ? 'right' : 'left' });
      taken.push(at);
      break;
    }
    PLOT.text(g, '□ 主のみ', 6, h - 8, { color: M, size: 11 });
    if (marks.some((m) => !m.a)) PLOT.text(g, '□ 副のみ', 6, h - 24, { color: S, size: 11 });
    if (mask) PLOT.text(g, `仰角 ${mask}°`, w - 6, h - 8, { align: 'right', size: 11 });
  },
});
})();
