/* メッセージの中身：「メッセージ」の枠で選んだものを，項目の名前つきで出す */
(function () {
'use strict';
const { el, text } = APP;
const MOST = 300; // 出す行の上限．観測値の行は数千の欄がある
let table, title, age, shown = '', rows = [];

/* 「仰角 °（1）」を，名前と単位に分ける */
const split = (s) => { const m = /^(.*?) (m|s|°|kt|dB-Hz)(（\d+）)?$/.exec(s); return m ? [m[1] + (m[3] || ''), m[2]] : [s, '']; };
/* RTCM．中身は読まないので，数えた値を出す．1005と1006は基準局の座標も */
function rtcm(num) {
  const r = APP.mon.list(APP.tc).find((x) => String(x.num) === num), s = APP.mon.station, out = [];
  if (!r) return null;
  out.push(['内容', r.title || '—', ''], ['回数', String(r.n), '回'], ['周期', r.rate ? APP.num(r.period, 1) : '—', 's'], ['最後に届いた時刻', APP.clock(r.last), ''], ['CRCエラー', String(r.bad), '回']);
  if (s && /^100[56]$/.test(num)) out.push(['基準局ID', String(s.id), ''], ['緯度', APP.num(s.lat, 8), '°'], ['経度', APP.num(s.lon, 8), '°'], ['楕円体高', APP.num(s.h, 3), 'm'], ['X', APP.num(s.x, 4), 'm'], ['Y', APP.num(s.y, 4), 'm'], ['Z', APP.num(s.z, 4), 'm']);
  return { rows: out, age: (APP.tc - r.last) / 1000 };
}
function message(rx, t, name) {
  const m = rx.msgs[name];
  if (!m) return null;
  // 止まったものの値は残さない．版だけは，1回しか届かないので残す
  const old = t - m.last >= UM.STALE && !rx.rate(name, t) && !/^VERSIONA?$/.test(name), names = UM.fieldNames(name, m.f);
  return { rows: m.f.slice(0, MOST).map((v, i) => { const [n, unit] = split(names[i]); return [n, old || v === '' ? '—' : v, unit]; }), age: (t - m.last) / 1000 };
}
APP.pane({
  id: 'fields', title: 'メッセージの中身',
  mount(body, head) {
    title = el('span', { class: 'mono', 'data-help': 'fields.name' });
    age = el('span', { 'data-help': 'fields.age' });
    head.append(title, age);
    table = el('table', { id: 'fields', class: 'list' }, el('tr', null, el('th', { class: 'r', style: 'width:44px', 'data-help': 'fields.number' }, '番号'), el('th', { style: 'width:160px', 'data-help': 'fields.item' }, '項目'), el('th', { class: 'r', style: 'width:240px', 'data-help': 'fields.value' }, '値'), el('th', { 'data-help': 'fields.unit' }, '単位')));
    body.append(table);
  },
  draw(rx, t) {
    const name = APP.pick, got = (/^\d+$/.test(name) ? rtcm(name) : message(rx, t, name)) || { rows: [], age: null };
    text(title, name);
    text(age, `最終受信 ${got.age == null ? '—' : `${Math.max(0, got.age).toFixed(1)} s`}`);
    if (shown !== name) { shown = name; for (const r of rows) r.tr.remove(); rows = []; table.parentNode.scrollTop = 0; }
    while (rows.length > got.rows.length) rows.pop().tr.remove();
    got.rows.forEach((v, i) => {
      if (!rows[i]) {
        const cells = [el('td', { class: 'r' }, String(i + 1)), el('td'), el('td', { class: 'r' }), el('td')];
        rows.push({ cells, tr: el('tr', null, cells) });
        table.append(rows[i].tr);
      }
      v.forEach((s, k) => text(rows[i].cells[k + 1], s));
    });
  },
});
})();
