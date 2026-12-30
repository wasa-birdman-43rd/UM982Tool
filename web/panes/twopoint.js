/* 2点の差：点Aと点Bを順に測り，Aから見たBを出す．枠を閉じていても続く */
(function () {
'use strict';
const { el, text } = APP;
/* 値の種類（units.js）ごとの字と単位 */
const show1 = (kind, v) => UNITS[kind](v, /^l(at|on)$/.test(kind) ? undefined : PREFS.get(kind === 'heading' ? 'fmt.testAngleDigits' : 'fmt.testLengthDigits'));
const POINT = [ // 番号，項目，値の種類，表示
  ['count', '点数', '', (p) => String(p.n)], ['quality', '解', '', (p) => (p.q == null ? '混在' : UM.QUAL[p.q])], ['lat', '緯度', 'lat'], ['lon', '経度', 'lon'], ['alt', '', 'height'],
  ['se', '東西 σ', 'length'], ['sn', '南北 σ', 'length'], ['su', '高さ σ', 'height'],
];
const DIFF = [['e', '東西', 'length'], ['n', '南北', 'length'], ['u', '高さ', 'height'], ['h', '水平距離', 'length'], ['d', '距離', 'length'], ['az', '方位', 'heading'], ['sh', '水平 σ', 'length']];
const points = [{ pos: [], ell: [], on: false, avg: null, from: '' }, { pos: [], ell: [], on: false, avg: null, from: '' }]; // 点Aと点B．fromは，測ったときの受信元の名前．ellは，posと同じ並びの楕円体高
const cells = {}, units = [];
let high;
/* 点の平均位置．高さは，今の基準で */
const mean = (p) => STATS.avgPos(UNITS.heightKey() === 'ell' ? p.pos.map((x, i) => ({ ...x, alt: p.ell[i] })) : p.pos);
let last = null, diff = null, at = -Infinity, cost = 0, csv, mark;

function start(p) { p.pos = []; p.ell = []; p.avg = null; p.on = true; last = APP.rx.gga; show(true); } // 押す前に届いた値は入れない
function stop(p) { p.on = false; show(true); }
/* 受信が終わった．つなぎ直しを待つ間（途切れ）は続ける */
function finish(list = points.filter((p) => p.on)) {
  if (!list.length) return;
  for (const p of list) p.on = false;
  show(true);
  APP.say('2点の差　停止');
}
/* 決めた時間がたった点を止める．最初の点から，受信元の時計で測る */
function due() {
  const ms = PREFS.get('test.pointStop') * 1000, i = points.findIndex((p) => p.on && p.pos.length && ms > 0 && APP.t - p.pos[0].t >= ms);
  if (i < 0) return;
  stop(points[i]);
  APP.say(`点${'AB'[i]}　自動で停止`);
}
function take() {
  due();
  const g = APP.rx.gga;
  if (!g || g === last) return;
  last = g;
  if (g.q >= 1) for (const p of points) if (p.on) { p.pos.push({ t: g.t, lat: g.lat, lon: g.lon, alt: g.alt, q: g.q }); p.ell.push(APP.rx.ell); p.from = APP.sourceName(); }
}
function write() {
  const [a, b] = points;
  if (a.on || b.on) show(true);
  APP.saveCsv('twopoint_', UNITS.forCsv(() => { const at = { a: mean(a), b: mean(b) }; return STATS.twoPointCsv(STATS.twoPoint(at.a, at.b), a.from === b.from ? a.from : `${a.from}，${b.from}`, at); }), a.from, b.from);
}
/* 計算は毎秒1回まで．時間がかかるようになったら，その20倍はあける．押したときはすぐ */
function show(now = false) {
  if (now || (points.some((p) => p.on) && performance.now() - at >= Math.max(1000, cost * 20))) {
    const began = performance.now();
    for (const p of points) if (p.on || now) p.avg = mean(p);
    diff = STATS.twoPoint(points[0].avg, points[1].avg);
    at = performance.now();
    cost = at - began;
  }
  const busy = points.some((p) => p.on);
  points.forEach((p, i) => {
    for (const [id, , kind, f] of POINT) text(cells[id + i], !p.avg ? '—' : f ? f(p.avg) : show1(kind, p.avg[id]));
    for (const [b, off] of [[p.start, busy || !APP.src], [p.stop, !p.on]]) if (b.disabled !== off) b.disabled = off; // 2点を同時には測らない
    text(p.state, p.on ? '測定中' : '');
  });
  for (const [id, , kind] of DIFF) text(cells[id], show1(kind, diff && diff[id]));
  for (const [node, kind] of units) text(node, UNITS.unit(kind));
  text(high, UNITS.name('height'));
  text(mark, APP.fakeMark(...points.filter((p) => p.avg).map((p) => p.from)));
  mark.hidden = !mark.textContent;
  if (csv.disabled !== !diff) csv.disabled = !diff;
}
APP.pane({
  id: 'twopoint', title: '2点の差',
  mount(body) {
    const b = (id, label, name, run) => el('button', { class: 'btn', 'aria-label': `${name}　${label}`, 'data-help': `twopoint.${id}`, onclick: run }, label);
    const tools = points.map((p, i) => {
      const name = `点${'AB'[i]}`;
      p.start = b(`start${'AB'[i]}`, '開始', name, () => start(p));
      p.stop = b(`stop${'AB'[i]}`, '停止', name, () => stop(p));
      p.state = el('em');
      return [el('span', null, name), p.start, p.stop, p.state];
    });
    csv = el('button', { class: 'btn', 'data-help': 'twopoint.csv', onclick: write }, 'CSVで書き出す');
    mark = el('span', { class: 'x', hidden: true, 'data-help': 'status.fake' });
    const unit = (kind) => { const td = el('td'); units.push([td, kind]); return td; };
    const cell = (key) => (cells[key] = el('td', { class: 'r' }));
    body.append(el('div', { class: 'bar' }, tools, mark, el('i'), csv), el('div', { class: 'two' },
      el('table', null, el('tr', null, el('th', { style: 'width:62px', 'data-help': 'twopoint.item' }, '項目'), el('th', { class: 'r', 'data-help': 'twopoint.a' }, '点A'), el('th', { class: 'r', 'data-help': 'twopoint.b' }, '点B'), el('th', { style: 'width:36px', 'data-help': 'twopoint.unit' }, '単位')),
        POINT.map(([id, name, kind]) => { const th = el('td', null, name); if (id === 'alt') high = th; return el('tr', { 'data-help': `twopoint.${id}` }, th, cell(`${id}0`), cell(`${id}1`), unit(kind)); })),
      el('table', null, el('tr', null, el('th', { style: 'width:74px', 'data-help': 'twopoint.diffItem' }, '項目'), el('th', { class: 'r', 'data-help': 'twopoint.diff' }, 'Aから見たB'), el('th', { style: 'width:36px', 'data-help': 'twopoint.diffUnit' }, '単位')),
        DIFF.map(([id, name, kind]) => el('tr', { 'data-help': `twopoint.${id}` }, el('td', null, name), cell(id), unit(kind))))));
    APP.on('prefs', () => show(true)); // 高さの基準で，計算から変わる
    APP.on('line', take);
    APP.on('status', () => { if (APP.link.state === 'closed') finish(); }); // ログの終わりと，利用者の切断
    APP.on('reset', (at) => { last = null; finish(points.filter((p) => p.on && (at || p.pos.length))); }); // ログの位置を移しても，測り終えた点は残す．終わったログで「開始」を押してから再生したときは，そのまま測る
    APP.on('source', (late) => { for (const p of points) if (late === 'sim' || (late && (!p.pos.length || p.pos[0].t >= APP.link.since))) p.from = APP.sourceName(); else { if (p.on && p.pos.length) APP.say('2点の差　停止　基板の変化'); p.pos = []; p.ell = []; p.on = false; } show(true); }); // つないだあとに届いた点だけなら，今の基板のもの．まだ1つもなければ，測り続ける
  },
  draw() { due(); show(); },
});
})();
