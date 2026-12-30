/* 時系列：段ごとに縦の目盛りを持ち，時間軸を共有する．縦線のところの値はヒントに出す */
(function () {
'use strict';
const { el, text } = APP, { main: M, sub: S } = PLOT.COLOR;
/* least は，縦の目盛りの最小の幅．細かいゆらぎを大きく見せないため．floor は，負にならない値の下の端 */
const BANDS = {
  hdg: { title: '方位', unit: '°', digits: 1, least: 1, wrap: 360, spread: (v) => STATS.circSd(v) },
  pitch: { title: 'ピッチ', unit: '°', digits: 1, least: 1, spread: (v) => STATS.sd(v) },
  hs: { title: '方位のσ', unit: '°', digits: 2, least: 0.1, floor: 0 },
  ps: { title: 'ピッチのσ', unit: '°', digits: 2, least: 0.1, floor: 0 },
  len: { title: '基線長', unit: 'm', digits: 3, least: 0.01, floor: 0, spread: (v) => STATS.sd(v) },
  alt: { title: '標高', unit: 'm', digits: 2, least: 0.05, spread: (v) => STATS.sd(v) },
  sh: { title: '水平 σ', unit: 'm', digits: 3, least: 0.01, floor: 0 },
  q: { title: '解の種類', unit: '', digits: 0, names: [[0, 'なし'], [6, '推測'], [8, '模擬'], [7, '手入力'], [1, '単独'], [3, 'PPS'], [2, 'DGNSS'], [5, 'Float'], [4, 'Fix']], show: (v) => UM.QUAL[v] },
  age: { title: '補正の古さ', unit: 's', digits: 1, least: 1, floor: 0 },
  cn: { title: '受信強度', unit: 'dB-Hz', digits: 0, least: 5, floor: 0, keys: [['cm', M, '主'], ['cs', S, '副']] },
};
const SPANS = [[30, '30 s'], [60, '60 s'], [120, '2 min'], [300, '5 min'], [600, '10 min']];
const keysOf = (id) => BANDS[id].keys || [[id, M, '']];
const show = (id, v) => (v == null ? '—' : BANDS[id].show ? BANDS[id].show(v) : `${(BANDS[id].wrap ? APP.deg : APP.num)(v, BANDS[id].digits)} ${BANDS[id].unit}`);
let body, canvas, cursor, span, labels = [], shape = '', plot = null, seen = null, sigmaAt = -Infinity;

const chosen = () => { const a = APP.view.bands.filter((id) => BANDS[id]); return a.length ? a : ['hdg']; };
function toggle(id) {
  const now = chosen();
  APP.view.bands = !now.includes(id) ? [...now, id] : now.length > 1 ? now.filter((x) => x !== id) : now;
  APP.keep();
}
function menu(e) {
  e.preventDefault();
  const r = canvas.getBoundingClientRect(), at = e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: r.left + PLOT.LEFT, y: r.top }; // キーで開いたときは，図の左上
  APP.popup(Object.entries(BANDS).map(([id, b]) => ({ label: b.title, check: chosen().includes(id), help: `series.${id}`, run: () => toggle(id) })), at);
}
/* 段の高さで決まる，右の欄の形．題，値，σの3行．低ければ題と値の2行，もっと低ければ1行 */
const TALL = 57, SHORT = 35;
/* 右の欄．段の数か大きさが変わったときだけ作り直す */
function build(ids, top, height) {
  const key = `${ids}|${top}|${height}`;
  if (key === shape) return;
  shape = key;
  sigmaAt = -Infinity;
  labels.forEach((l) => l.node.remove());
  labels = ids.map((id, i) => {
    const values = keysOf(id).map(([k, , who]) => el('p', { class: who === '副' ? 'slave' : 'main' })), sigma = BANDS[id].spread && height >= TALL ? el('small') : null;
    const node = el('div', { class: `band${height < SHORT ? ' flat' : height < TALL ? ' low' : ''}`, 'data-help': `series.${id}` }, el('div', null, BANDS[id].title), values, sigma);
    node.style.top = `${top[i] + 1}px`;
    node.style.height = `${Math.floor(height) - 1}px`;
    body.append(node);
    return { id, node, values, sigma };
  });
}
function look(x, y) {
  if (!plot || !seen || y >= plot.bottom) return { help: 'series.pane' };
  if (x < plot.x0 || x > plot.x1) return { help: `series.${seen.bands[Math.max(0, plot.top.findLastIndex((v) => y >= v))].id}` }; // 縦の目盛りの数字のところは，その段の説明
  const at = plot.at(x), rows = [];
  for (const { id, lines } of seen.bands) lines.forEach((l, i) => rows.push([`${BANDS[id].title}${keysOf(id)[i][2] && `　${keysOf(id)[i][2]}`}`, show(id, PLOT.near(l.raw, at, { hole: UM.STALE, now: seen.t }))]));
  return { title: `${UM.hms(seen.rx.utc(at))}　${((at - seen.t) / 1000).toFixed(1)} s`, rows };
}
APP.pane({
  id: 'series', title: '時系列',
  mount(node, head) {
    body = node;
    canvas = el('canvas', { tabindex: 0, role: 'img', 'aria-label': '時系列', onkeydown: (e) => { if (e.key === 'Enter') menu(e); } });
    cursor = el('div', { class: 'cur', hidden: true });
    span = el('button', { class: 'lk', 'aria-haspopup': 'menu', 'data-help': 'series.span', onclick: () => APP.popup(SPANS.map(([s, n]) => ({ label: n, check: APP.view.span === s, run: () => { APP.view.span = s; APP.keep(); } })), span) });
    head.append(span);
    body.append(canvas, cursor);
    body.addEventListener('contextmenu', menu);
    canvas.addEventListener('pointermove', (e) => {
      const x = e.offsetX, on = !!plot && x >= plot.x0 && x <= plot.x1;
      cursor.hidden = !on;
      if (on) { cursor.style.left = `${x}px`; cursor.style.height = `${plot.bottom}px`; }
    });
    canvas.addEventListener('pointerleave', () => { cursor.hidden = true; });
    APP.tip(canvas, look);
  },
  draw(rx, t) {
    const ids = chosen(), ms = APP.view.span * 1000, height = (body.clientHeight - PLOT.AXIS) / ids.length;
    text(span, (SPANS.find(([s]) => s === APP.view.span) || [0, `${APP.view.span} s`])[1]);
    const bands = ids.map((id) => ({ ...BANDS[id], id, lines: keysOf(id).map(([key, color]) => {
      const raw = PLOT.window(rx.series(key), t - ms, t);
      // 0°と360°をまたいでも線が続くように，段差のない列にして描く
      const flat = BANDS[id].wrap ? STATS.unwrap(raw.map((p) => p[1])) : null;
      return { raw, color, points: flat ? raw.map((p, i) => [p[0], flat[i]]) : raw };
    }) }));
    plot = PLOT.bands(canvas, bands, { t, span: ms, right: height < SHORT ? 152 : 92 });
    if (!plot) return;
    seen = { rx, t, bands };
    build(ids, plot.top, plot.height);
    const now = performance.now(), slow = now - sigmaAt >= 1000; // σは毎秒1回
    if (slow) sigmaAt = now;
    labels.forEach(({ id, values, sigma }, i) => {
      bands[i].lines.forEach((l, k) => { const p = l.raw[l.raw.length - 1]; const s = show(id, p && t - p[0] < UM.STALE ? p[1] : null); text(values[k], k + 1 < values.length && plot.height < TALL ? s.split(' ')[0] : s); }); // 2つを1行に並べるときは，単位は後ろの1つだけ
      if (!sigma || !slow) return;
      const s = BANDS[id].spread(bands[i].lines[0].raw.filter((p) => p[0] >= t - ms).map((p) => p[1]));
      text(sigma, `σ ${s == null ? '—' : s.toFixed(BANDS[id].digits + 1)}`);
    });
  },
});
})();
