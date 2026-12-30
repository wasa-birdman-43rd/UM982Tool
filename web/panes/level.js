/* 衛星レベル：主と副を並べた棒．番号の下に副の値（環境設定で替わる） */
(function () {
'use strict';
const { el, text } = APP;
const NAME = Object.fromEntries(UM.SYS);
const db = (o) => (o && o.cn != null ? `${o.cn} dB-Hz` : '—'), deg = (v) => (v == null ? '—' : `${v}°`);
let canvas, main, sub, bars = [], before = [];
/* 並び替えに使う値．大きいものが先．片方だけの衛星は，差が一番大きいとみなす．主で受けていないもの，仰角のないものは最後 */
const RANK = { cn: (a) => (a ? a.cn : -1), el: (a, b) => (a || b).el ?? -1, diff: (a, b) => (a && b ? Math.abs(a.cn - b.cn) : Infinity) };
/* 衛星系ごとに並べる．値が同じ間は，前の並びのまま．棒がむだに入れ替わらないように */
function arrange(A, B) {
  const order = (k) => UM.SYS.findIndex(([c]) => c === k[0]), keys = [...new Set([...A.keys(), ...B.keys()])].sort((a, b) => order(a) - order(b) || a.slice(1) - b.slice(1)); // 副だけが見ている衛星も落とさない
  const rank = RANK[PREFS.get('level.sort')];
  if (!rank) { before = []; return keys; }
  const at = new Map(keys.map((k, i) => { const was = before.indexOf(k); return [k, [rank(A.get(k), B.get(k)), was < 0 ? before.length + i : was]]; }));
  before = keys.sort((a, b) => { const [x, i] = at.get(a), [y, j] = at.get(b); return order(a) - order(b) || (x === y ? i - j : x > y ? -1 : 1); });
  return before;
}
/* 番号の下の字．[字, 色] */
function under(a, b, { main: M, sub: S, ink, old }) {
  const kind = PREFS.get('level.under'), one = (o, color) => (o ? [String(o.cn), color] : ['—', old]);
  if (kind === 'diff') return a && b ? [UNITS.signed(String(a.cn - b.cn)), ink] : ['—', old];
  return kind === 'main' ? one(a, M) : one(b, S);
}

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
    const { main: M, sub: S, gray, ink, pane } = PLOT.COLOR, MAX = PREFS.get('level.max'), numbers = PREFS.get('level.numbers'), more = PREFS.get('level.under') !== 'off';
    const { g, w, h } = area, x0 = 30, base = h - 6 - 14 * (numbers + more), y = (v) => base - (Math.min(v, MAX) / MAX) * (base - 20);
    const every = [10, 25, 50].find((s) => (s / MAX) * (base - 20) > 12) || 100; // 低い枠では，字が重ならないように間引く
    for (let v = 0; v <= MAX; v += every) {
      PLOT.rule(g, x0, y(v) - 0.5, w - 6, y(v) - 0.5); // 線の太さの真ん中を，値の高さに合わせる
      PLOT.text(g, String(v), x0 - 4, y(v) + 4, { align: 'right', color: gray, size: 11 });
    }
    const keys = arrange(A, B), room = more && PREFS.get('level.under') === 'diff' ? 24 : 14; // 番号は，14 px空けて並べる．差は，符号の分だけ広く
    const step = Math.min(40, (w - x0 - 44) / Math.max(1, keys.length)), size = step < 14 ? 10 : 11, skip = step < room - 2 ? Math.ceil(room / step) : 1;
    const wide = Object.fromEntries(UM.SYS.map(([c, name]) => [c, g.measureText(name).width])), many = (c) => keys.filter((k) => k[0] === c).length; // 字の大きさは，目盛りと同じ11 px
    let x = x0 + 4, last = '';
    bars = [];
    keys.forEach((key, i) => {
      if (key[0] !== last) {
        if (last) { x += 8; PLOT.rule(g, x - 5, 14, x - 5, h - 2); }
        const free = key[0] === keys[keys.length - 1][0] ? w - x : many(key[0]) * step + 2;
        PLOT.text(g, wide[key[0]] <= free ? NAME[key[0]] : key[0], x, 13, { color: gray, size: 11 }); // 入らなければ，頭の1文字
        last = key[0];
      }
      const a = A.get(key), b = B.get(key), c = (step - 3) / 2, mid = x + c;
      if (a) { g.fillStyle = M; g.fillRect(x, y(a.cn), c, base - y(a.cn)); }
      if (b) { g.fillStyle = S; g.fillRect(mid, y(b.cn), c, base - y(b.cn)); }
      if (i % skip === 0) {
        if (numbers) PLOT.text(g, key.slice(1), mid, base + 13, { align: 'center', size });
        if (more) { const [s, color] = under(a, b, PLOT.COLOR); PLOT.text(g, s, mid, h - 7, { align: 'center', size, color }); }
      }
      bars.push({ key, x, w: step, a, b });
      x += step;
    });
    if (PREFS.get('level.guide')) { // 診断の下限．棒の上に引く．見ないもの（0）と，図に入らないものは引かない
      const least = [PREFS.get('diag.cnMain'), PREFS.get('diag.cnSub')], lines = least[0] === least[1] ? [[least[0], ink]] : [[least[0], M], [least[1], S]];
      g.lineWidth = 1;
      for (const [v, color] of lines) if (v > 0 && v <= MAX) for (const [c, dash] of [[pane, []], [color, [4, 3]]]) { g.strokeStyle = c; g.setLineDash(dash); g.beginPath(); g.moveTo(x0, y(v)); g.lineTo(w - 6, y(v)); g.stroke(); } // 同じ色の棒の上でも見えるように，切れ目は地の色
      g.setLineDash([]);
    }
  },
});
})();
