/* 静止試験：動かさずに置いた間の，平均，σ，最大の偏り，欠落．枠を閉じていても続く */
(function () {
'use strict';
const { el, text } = APP;
const COLS = [['item', '項目', '', 52], ['mean', '平均', 'r', null], ['sd', 'σ', 'r', 56], ['max', '最大の|偏り', 'r', 72], ['unit', '単位', '', 36], ['count', '点数', 'r', 46], ['miss', '欠落', 'r', 40]];
/* earlyは，最初の行から測る．waitingは，押してから1行も届いていない．costは，前の計算にかかった時間．t0とt1は，最初と最後の行を測った時刻（APP.t） */
let test, t0 = 0, t1 = 0, from = '', begun = false, early = false, waiting = false, seen = 0, at = -Infinity, cost = 0, result = null, table, heads, fitted = '', dur, mark, buttons, rows = [], place = [], units = [];

const KIND = { hdg: 'heading', pitch: 'pitch', u: 'height' }; // 値の種類（units.js）．ほかは長さ
const calc = () => test.result(test.on && !early ? APP.t : seen, UNITS.heightKey());
const time = (s) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
/* 項目の名前と平均の値が入らないときだけ，「最大の偏り」（見出しは2行になる）と「欠落」の空きを回す．足りなければ，横に送る */
function fit() {
  const key = `${table.parentNode.clientWidth}|${rows.map((r) => r.map((c) => c.textContent))}`;
  if (key === fitted || !table.parentNode.clientWidth) return;
  fitted = key;
  const both = [table, table.nextSibling], line = document.createRange();
  COLS.forEach(([, , , w], i) => { heads[i].style.width = w ? `${w}px` : ''; });
  for (const n of both) n.style.minWidth = '';
  const need = (i, least) => Math.max(least, ...rows.map((r) => { line.selectNodeContents(r[i]); return Math.ceil(APP.rect(line).width) + 11; })); // 11は，左右の空きと線
  const now = heads.map((th) => th.offsetWidth), name = Math.max(now[0], need(0, 35));
  let lack = name - now[0] + need(1, 35) - now[1];
  if (lack <= 0 && name === now[0]) return;
  const set = (i, w) => heads[i].style.setProperty('width', `${w}px`, 'important'); // 狭い枠の幅（style.css）より強く
  set(0, name);
  for (const [i, least] of [[3, 47], [6, 35]]) { const give = Math.max(0, Math.min(lack, now[i] - need(i, least))); set(i, now[i] - give); lack -= give; }
  if (lack > 0) for (const n of both) n.style.minWidth = `${table.offsetWidth + lack}px`;
}
/* 計算は毎秒1回まで．長い試験で時間がかかるようになったら，その20倍はあける．押したときはすぐ */
function show(now = false) {
  if (now || (test.on && performance.now() - at >= Math.max(1000, cost * 20))) {
    const began = performance.now();
    result = calc();
    at = performance.now();
    cost = at - began;
  }
  const items = (result || test.result(0)).items, ell = UNITS.heightKey() === 'ell';
  text(dur, begun ? time(result.dur) : '—');
  items.forEach((x, i) => {
    const kind = KIND[x.key] || 'length', d = PREFS.get(/^(heading|pitch)$/.test(kind) ? 'fmt.testAngleDigits' : 'fmt.testLengthDigits'), put = (v) => UNITS[kind === 'heading' ? 'pitch' : kind](v, d); // 方位も，σと偏りは角度の差
    if (!rows[i]) {
      const cells = COLS.map(([, , cls]) => el('td', { class: cls || null }));
      rows.push(cells);
      table.append(el('tr', { 'data-help': `static.${x.key}` }, cells));
    }
    const v = begun ? [UNITS[kind](x.mean, d), put(x.sd), put(x.max), String(x.n), String(x.miss)] : ['—', '—', '—', '—', '—'];
    [kind === 'height' && ell ? UNITS.name(kind) : x.label, ...v.slice(0, 3), kind === 'length' ? UNITS.unit(kind) : x.unit, ...v.slice(3)].forEach((s, k) => text(rows[i][k], s));
  });
  fit();
  text(place[0], UNITS.lat(begun ? result.lat : null));
  text(place[1], UNITS.lon(begun ? result.lon : null));
  for (const n of units) text(n, UNITS.unit('lat'));
  text(place[2], begun && result.items[3].n ? (result.q == null ? '混在' : UM.QUAL[result.q]) : '—');
  text(mark, begun ? APP.fakeMark(from) : '');
  mark.hidden = !mark.textContent;
  for (const [b, off] of [[buttons[0], test.on || !APP.src], [buttons[1], !test.on], [buttons[2], !begun]]) if (b.disabled !== off) b.disabled = off;
}
/* つないだ直後，まだ1行も届いていないうちは，APP.t が前の受信元の時計のことがある．終わったログの時計も，再生とは別に進む．そのときは，最初の行から測る */
function start() { early = APP.rx.last === null || APP.link.state === 'closed'; waiting = true; seen = t0 = APP.t; test.start(APP.t); from = APP.sourceName(); begun = true; show(true); }
function stop(t = APP.t) { if (!test.on) return; if (!early) seen = t; test.stop(seen); show(true); }
/* 決めた時間がたったら止める．見るのは最初の行からの時間で，受信元の時計で測る（ログの再生の倍率によらない）．
   測っている間に時間を短くしたときは，もう測った行の所まで */
function due() {
  const end = t0 + PREFS.get('test.staticStop') * 60000;
  if (!test.on || waiting || end === t0 || APP.t < end) return;
  stop(Math.max(end, t1));
  APP.say('静止試験　自動で停止');
}
/* 受信が終わった．つなぎ直しを待つ間（途切れ）は続ける */
function finish(t) { if (test.on) { stop(t); APP.say('静止試験　停止'); } }
function wipe() { test = new STATS.Static(); begun = false; result = null; }
APP.pane({
  id: 'static', title: '静止試験',
  mount(body) {
    const b = (id, label, run) => el('button', { class: 'btn', 'data-help': `static.${id}`, onclick: run }, label);
    buttons = [b('start', '開始', start), b('stop', '停止', () => stop()), b('csv', 'CSVで書き出す', () => { if (test.on) show(true); APP.saveCsv('static_', UNITS.forCsv(() => STATS.staticCsv(calc(), from)), from); })];
    dur = el('b');
    mark = el('span', { class: 'x', hidden: true, 'data-help': 'status.fake' });
    table = el('table', { id: 'static', class: 'fix' }, el('tr', null, COLS.map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `static.${id}` }, APP.folds(title)))));
    heads = [...table.rows[0].cells];
    place = ['平均緯度', '平均経度', '解'].map(() => el('td', { class: 'r' }));
    body.append(el('div', { class: 'bar' }, buttons[0], buttons[1], el('span', { 'data-help': 'static.dur' }, '経過時間', dur), mark, el('i'), buttons[2]), table,
      el('table', { class: 'fix' }, ['平均緯度', '平均経度', '解'].map((name, i) => el('tr', { 'data-help': `static.${['lat', 'lon', 'quality'][i]}` }, el('th', { style: 'width:84px' }, name), place[i], i < 2 ? units[units.push(el('td', { style: 'width:122px' })) - 1] : el('td', { style: 'width:122px' }))))); // 解の種類が途中で変わると，ばらつきはその分も含む
    wipe();
    APP.on('prefs', () => show(true)); // 高さの基準で，計算から変わる
    APP.on('line', () => { due(); if (test.on) { if (waiting) t0 = APP.t; if (early) { early = false; test.start(APP.t); } waiting = false; t1 = APP.t; test.add(APP.rx); from = APP.sourceName(); } }); // 名前は測ったときのもの．書き出すのは，切ったあとのことがある
    APP.on('status', () => { if (APP.link.state === 'closed') finish(APP.link.ended ? APP.rx.last : APP.t); }); // ログの終わりと，利用者の切断．結果は残す
    APP.on('reset', (at) => { if (test.on && waiting && !at) early = true; else finish(APP.t); }); // 時計が変わる前に終える．まだ何も測っていなければ，移した先の最初の行から．途中へ移したときは，画面のために前の行も流れるので，始めない
    APP.on('source', (late) => { if (begun && (late === 'sim' || (late && t0 >= APP.link.since))) from = APP.sourceName(); else { if (test.on && !waiting) APP.say('静止試験　停止　基板の変化'); wipe(); } }); // つないだあとに届いた行だけなら，今の基板のもの．押したのは，「接続中」や「切断中」でもよい
  },
  draw() { due(); show(); },
});
})();
