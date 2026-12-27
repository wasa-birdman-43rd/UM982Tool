/* 静止試験：動かさずに置いた間の，平均，σ，最大の偏り，欠落．枠を閉じていても続く */
(function () {
'use strict';
const { el, text, num } = APP;
const COLS = [['item', '項目', '', 52], ['mean', '平均', 'r', null], ['sd', 'σ', 'r', 56], ['max', '最大の|偏り', 'r', 72], ['unit', '単位', '', 36], ['count', '点数', 'r', 46], ['miss', '欠落', 'r', 40]];
let test, from = '', begun = false, early = false, seen = 0, at = -Infinity, result = null, table, dur, buttons, rows = [], place = [];

const time = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
/* 計算は毎秒1回まで．押したときはすぐ */
function show(now = false) {
  if (now || (test.on && performance.now() - at >= 1000)) { at = performance.now(); result = test.result(test.on && !early ? APP.t : seen); }
  const items = (result || test.result(0)).items;
  text(dur, begun ? time(result.dur) : '—');
  items.forEach((x, i) => {
    const d = x.unit === '°' ? 3 : 4;
    if (!rows[i]) {
      const cells = COLS.map(([, , cls]) => el('td', { class: cls || null }));
      rows.push(cells);
      table.append(el('tr', { 'data-help': `static.${x.key}` }, cells));
    }
    const v = begun ? [num(x.mean, d), num(x.sd, d), num(x.max, d), String(x.n), String(x.miss)] : ['—', '—', '—', '—', '—'];
    [x.label, ...v.slice(0, 3), x.unit, ...v.slice(3)].forEach((s, k) => text(rows[i][k], s));
  });
  text(place[0], num(begun ? result.lat : null, 8));
  text(place[1], num(begun ? result.lon : null, 8));
  for (const [b, off] of [[buttons[0], test.on || !APP.src], [buttons[1], !test.on], [buttons[2], !begun]]) if (b.disabled !== off) b.disabled = off;
}
/* つないだ直後，まだ1行も届いていないうちは，APP.t が前の受信元の時計のことがある．そのときは，最初の行から測る */
function start() { early = APP.rx.last === null; seen = APP.t; test.start(APP.t); from = APP.sourceName(); begun = true; show(true); }
function stop() { if (!test.on) return; if (!early) seen = APP.t; test.stop(seen); show(true); }
function wipe() { test = new STATS.Static(); begun = false; result = null; }
APP.pane({
  id: 'static', title: '静止試験',
  mount(body) {
    const b = (id, label, run) => el('button', { class: 'btn', 'data-help': `static.${id}`, onclick: run }, label);
    buttons = [b('start', '開始', start), b('stop', '停止', stop), b('csv', 'CSVで書き出す', () => APP.saveCsv('static_', STATS.staticCsv(result, from)))];
    dur = el('b');
    table = el('table', { id: 'static', class: 'fix' }, el('tr', null, COLS.map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `static.${id}` }, APP.folds(title)))));
    place = ['緯度', '経度'].map(() => el('td', { class: 'r' }));
    body.append(el('div', { class: 'bar' }, buttons[0], buttons[1], el('span', { 'data-help': 'static.dur' }, '経過時間', dur), el('i'), buttons[2]), table,
      el('table', { class: 'fix' }, ['緯度', '経度'].map((name, i) => el('tr', { 'data-help': `static.${['lat', 'lon'][i]}` }, el('th', { style: 'width:84px' }, `平均${name}`), place[i], el('td', { style: 'width:122px' }, '°')))));
    wipe();
    APP.on('line', () => { if (test.on) { if (early) { early = false; test.start(APP.t); } test.add(APP.rx); from = APP.sourceName(); } }); // 名前は測ったときのもの．書き出すのは，切ったあとのことがある
    APP.on('reset', () => { if (test.on) { if (!early) seen = APP.t; test.stop(seen); at = -Infinity; result = test.result(seen); } }); // 時計が変わる前に終える．結果は残す
    APP.on('source', wipe);
  },
  draw() { show(); },
});
})();
