/* 衛星レベル：主と副を並べた棒．番号の下に副の値 */
(function () {
'use strict';
const { el, text } = APP;
const NAME = Object.fromEntries(UM.SYS), MAX = 55;
const db = (o) => (o && o.cn != null ? `${o.cn} dB-Hz` : '—'), deg = (v) => (v == null ? '—' : `${v}°`);
let canvas, main, sub, bars = [];

APP.pane({
  id: 'level', title: '衛星レベル',
  mount(body, head) {
    canvas = el('canvas');
    main = el('span', { class: 'main', 'data-help': 'level.main' });
    sub = el('span', { class: 'slave', 'data-help': 'level.sub' });
    head.append(main, sub, el('span', { 'data-help': 'level.unit' }, 'dB-Hz'));
    body.append(canvas);
    APP.tip(canvas, (x) => {
      const b = bars.find((q) => x >= q.x && x < q.x + q.w);
      return b ? { title: `${NAME[b.key[0]] || ''} ${b.key.slice(1)}`, rows: [['主', db(b.a)], ['副', db(b.b)], ['仰角', deg((b.a || b.b).el)], ['方位角', deg((b.a || b.b).az)]] } : { help: 'level.bars' };
    });
  },
  draw(rx, t) {
    const A = new Map(rx.live('m', t)), B = new Map(rx.live('s', t));
    // 0機と，衛星の行が来ていないことを区別する
    const heard = (re) => Object.keys(rx.msgs).some((k) => re.test(k) && t - rx.msgs[k].last < UM.SAT_STALE);
    text(main, `主 ${A.size || heard(/GSV$/) ? A.size : '—'}`);
    text(sub, `副 ${B.size || heard(/GSVH$/) ? B.size : '—'}`);
    const area = PLOT.fit(canvas);
    if (!area) return;
    const { main: M, sub: S, gray, old } = PLOT.COLOR;
    const { g, w, h } = area, x0 = 30, base = h - 34, y = (v) => base - (Math.min(v, MAX) / MAX) * (base - 20);
    const every = [10, 25, 50].find((s) => (s / MAX) * (base - 20) > 12) || 100; // 低い枠では，字が重ならないように間引く
    for (let v = 0; v <= 50; v += every) {
      PLOT.rule(g, x0, y(v) - 0.5, w - 6, y(v) - 0.5); // 線の太さの真ん中を，値の高さに合わせる
      PLOT.text(g, String(v), x0 - 4, y(v) + 4, { align: 'right', color: gray, size: 11 });
    }
    // 並びは主に合わせ，副だけが見ている衛星も落とさない
    const order = (k) => UM.SYS.findIndex(([c]) => c === k[0]), keys = [...new Set([...A.keys(), ...B.keys()])].sort((a, b) => order(a) - order(b) || a.slice(1) - b.slice(1));
    const step = Math.min(40, (w - x0 - 44) / Math.max(1, keys.length)), size = step < 14 ? 10 : 11, skip = step < 12 ? Math.ceil(14 / step) : 1; // 番号は，14 px空けて並べる
    const wide = Object.fromEntries(UM.SYS.map(([c, name]) => [c, g.measureText(name).width])), many = (c) => keys.filter((k) => k[0] === c).length; // 字の大きさは，目盛りと同じ11 px
    let x = x0 + 4, last = '';
    bars = [];
    keys.forEach((key, i) => {
      if (key[0] !== last) {
        if (last) { x += 8; PLOT.rule(g, x - 5, 14, x - 5, h - 2); }
        const room = key[0] === keys[keys.length - 1][0] ? w - x : many(key[0]) * step + 2;
        PLOT.text(g, wide[key[0]] <= room ? NAME[key[0]] : key[0], x, 13, { color: gray, size: 11 }); // 入らなければ，頭の1文字
        last = key[0];
      }
      const a = A.get(key), b = B.get(key), c = (step - 3) / 2, mid = x + c;
      if (a) { g.fillStyle = M; g.fillRect(x, y(a.cn), c, base - y(a.cn)); }
      if (b) { g.fillStyle = S; g.fillRect(mid, y(b.cn), c, base - y(b.cn)); }
      if (i % skip === 0) {
        PLOT.text(g, key.slice(1), mid, base + 13, { align: 'center', size });
        PLOT.text(g, b ? String(b.cn) : '—', mid, base + 27, { align: 'center', size, color: b ? S : old });
      }
      bars.push({ key, x, w: step, a, b });
      x += step;
    });
  },
});
})();
