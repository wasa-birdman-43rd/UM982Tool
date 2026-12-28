/* 2点の差：点Aと点Bを順に測り，Aから見たBを出す．枠を閉じていても続く */
(function () {
'use strict';
const { el, text, num } = APP;
const POINT = [ // 番号，項目，単位，表示
  ['count', '点数', '', (p) => String(p.n)], ['quality', '解', '', (p) => (p.q == null ? '混在' : UM.QUAL[p.q])], ['lat', '緯度', '°', (p) => num(p.lat, 8)], ['lon', '経度', '°', (p) => num(p.lon, 8)], ['alt', '標高', 'm', (p) => num(p.alt, 4)],
  ['se', '東西 σ', 'm', (p) => num(p.se, 4)], ['sn', '南北 σ', 'm', (p) => num(p.sn, 4)], ['su', '高さ σ', 'm', (p) => num(p.su, 4)],
];
const DIFF = [['e', '東西', 'm', 4], ['n', '南北', 'm', 4], ['u', '高さ', 'm', 4], ['h', '水平距離', 'm', 4], ['d', '距離', 'm', 4], ['az', '方位', '°', 3], ['sh', '水平 σ', 'm', 4]];
const points = [{ pos: [], on: false, avg: null, from: '' }, { pos: [], on: false, avg: null, from: '' }]; // 点Aと点B．fromは，測ったときの受信元の名前
const cells = {};
let last = null, diff = null, at = -Infinity, cost = 0, csv, mark;

function start(p) { p.pos = []; p.avg = null; p.on = true; last = APP.rx.gga; show(true); } // 押す前に届いた値は入れない
function stop(p) { p.on = false; show(true); }
/* 受信が終わった．つなぎ直しを待つ間（途切れ）は続ける */
function finish(list = points.filter((p) => p.on)) {
  if (!list.length) return;
  for (const p of list) p.on = false;
  show(true);
  APP.say('2点の差　停止');
}
function take() {
  const g = APP.rx.gga;
  if (!g || g === last) return;
  last = g;
  if (g.q >= 1) for (const p of points) if (p.on) { p.pos.push({ t: g.t, lat: g.lat, lon: g.lon, alt: g.alt, q: g.q }); p.from = APP.sourceName(); }
}
function write() {
  const [a, b] = points;
  if (a.on || b.on) show(true);
  APP.saveCsv('twopoint_', STATS.twoPointCsv(diff, a.from === b.from ? a.from : `${a.from}，${b.from}`, { a: a.avg, b: b.avg }), a.from, b.from);
}
/* 計算は毎秒1回まで．時間がかかるようになったら，その20倍はあける．押したときはすぐ */
function show(now = false) {
  if (now || (points.some((p) => p.on) && performance.now() - at >= Math.max(1000, cost * 20))) {
    const began = performance.now();
    for (const p of points) if (p.on || now) p.avg = STATS.avgPos(p.pos);
    diff = STATS.twoPoint(points[0].avg, points[1].avg);
    at = performance.now();
    cost = at - began;
  }
  const busy = points.some((p) => p.on);
  points.forEach((p, i) => {
    for (const [id, , , f] of POINT) text(cells[id + i], p.avg ? f(p.avg) : '—');
    for (const [b, off] of [[p.start, busy || !APP.src], [p.stop, !p.on]]) if (b.disabled !== off) b.disabled = off; // 2点を同時には測らない
    text(p.state, p.on ? '測定中' : '');
  });
  for (const [id, , , d] of DIFF) text(cells[id], (id === 'az' ? APP.deg : num)(diff && diff[id], d));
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
    const cell = (key) => (cells[key] = el('td', { class: 'r' }));
    body.append(el('div', { class: 'bar' }, tools, mark, el('i'), csv), el('div', { class: 'two' },
      el('table', null, el('tr', null, el('th', { style: 'width:62px', 'data-help': 'twopoint.item' }, '項目'), el('th', { class: 'r', 'data-help': 'twopoint.a' }, '点A'), el('th', { class: 'r', 'data-help': 'twopoint.b' }, '点B'), el('th', { style: 'width:36px', 'data-help': 'twopoint.unit' }, '単位')),
        POINT.map(([id, name, unit]) => el('tr', { 'data-help': `twopoint.${id}` }, el('td', null, name), cell(`${id}0`), cell(`${id}1`), el('td', null, unit)))),
      el('table', null, el('tr', null, el('th', { style: 'width:74px', 'data-help': 'twopoint.diffItem' }, '項目'), el('th', { class: 'r', 'data-help': 'twopoint.diff' }, 'Aから見たB'), el('th', { style: 'width:36px', 'data-help': 'twopoint.diffUnit' }, '単位')),
        DIFF.map(([id, name, unit]) => el('tr', { 'data-help': `twopoint.${id}` }, el('td', null, name), cell(id), el('td', null, unit))))));
    APP.on('line', take);
    APP.on('status', () => { if (APP.link.state === 'closed') finish(); }); // ログの終わりと，利用者の切断
    APP.on('reset', (at) => { last = null; finish(points.filter((p) => p.on && (at || p.pos.length))); }); // ログの位置を移しても，測り終えた点は残す．終わったログで「開始」を押してから再生したときは，そのまま測る
    APP.on('source', (late) => { for (const p of points) if (late === 'sim' || (late && (!p.pos.length || p.pos[0].t >= APP.link.since))) p.from = APP.sourceName(); else { if (p.on && p.pos.length) APP.say('2点の差　停止　基板の変化'); p.pos = []; p.on = false; } show(true); }); // つないだあとに届いた点だけなら，今の基板のもの．まだ1つもなければ，測り続ける
  },
  draw() { show(); },
});
})();
