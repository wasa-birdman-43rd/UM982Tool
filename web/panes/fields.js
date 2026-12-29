/* メッセージの中身：「メッセージ」の枠で選んだものを，項目の名前つきで出す */
(function () {
'use strict';
const { el, text } = APP;
const MOST = 300; // 出す行の上限．観測値の行は数千の欄がある
let body, table, title, age, shown = '', rows = [];

/* 「仰角 °（1）」を，名前と単位に分ける．名前の分からない欄（core.jsの「14番目」）は，番号の列と同じ数字になるので— */
const split = (s) => { if (/^\d+番目$/.test(s)) return ['—', '']; const m = /^(.*?) (m|s|°|kt|dB-Hz)(（\d+）)?$/.exec(s); return m ? [m[1] + (m[3] || ''), m[2]] : [s, '']; };
/* RTCM．中身は読まないので，数えた値を出す．1005と1006は基準局の座標も */
function rtcm(num) {
  const r = APP.mon.list(APP.tc).find((x) => String(x.num) === num), s = APP.mon.station, out = [];
  if (!r) return null;
  out.push(['内容', r.title || '—', ''], ['回数', String(r.n), '回'], ['周期', r.rate ? APP.num(r.period, 1) : '—', 's'], ['最後に届いた時刻', APP.clock(r.last), UNITS.name('time')], ['CRCエラー', String(r.bad), '回']);
  if (s && /^100[56]$/.test(num)) out.push(['基準局ID', String(s.id), ''], ['緯度', UNITS.lat(s.lat), UNITS.unit('lat')], ['経度', UNITS.lon(s.lon), UNITS.unit('lon')], ['楕円体高', APP.num(s.h, 3), 'm'], ['X', APP.num(s.x, 4), 'm'], ['Y', APP.num(s.y, 4), 'm'], ['Z', APP.num(s.z, 4), 'm']);
  return { rows: out, age: (APP.tc - r.last) / 1000 };
}
function message(rx, t, name) {
  const m = rx.msgs[name];
  if (!m) return null;
  // 止まったものの値は残さない．版だけは，1回しか届かないので残す．つなぎ直したら，次に届くまでは分からない
  const old = t - m.last >= UM.STALE && !rx.rate(name, t) && !(rx.ver && /^VERSIONA?$/.test(name)), names = UM.fieldNames(name, m.f);
  // 時刻と日付は，届いた字のまま．環境設定で日本時間を選んでも，いつもUTC
  const out = m.f.slice(0, MOST).map((v, i) => { const [n, unit] = split(names[i]); return [n, old || v === '' ? '—' : v, unit || (/^(時刻|日付)$/.test(n) ? 'UTC' : '')]; });
  if (m.f.length > MOST) out.push([`ほか ${m.f.length - MOST}欄`, '', '', '']); // 4つ目は番号の代わり
  return { rows: out, age: (t - m.last) / 1000 };
}
APP.pane({
  id: 'fields', title: 'メッセージの中身',
  mount(node, head) {
    body = node;
    title = el('span', { class: 'mono', 'data-help': 'fields.name' });
    age = el('span', { 'data-help': 'fields.age' });
    head.append(title, age);
    table = el('table', { id: 'fields', class: 'list' }, el('tr', null, el('th', { class: 'r', 'data-help': 'fields.number' }, '番号'), el('th', { 'data-help': 'fields.item' }, '項目'), el('th', { class: 'r', 'data-help': 'fields.value' }, '値'), el('th', { 'data-help': 'fields.unit' }, '単位')));
    body.append(table);
  },
  draw(rx, t) {
    const name = APP.pick, got = (/^\d+$/.test(name) ? rtcm(name) : message(rx, t, name)) || { rows: [], age: null };
    text(title, name);
    text(age, `${body.clientWidth < 300 ? '' : '最終受信 '}${got.age == null ? '—' : `${Math.max(0, got.age).toFixed(1)} s`}`); // 細い枠では，見出しに入りきらない
    if (shown !== name) { shown = name; for (const r of rows) r.tr.remove(); rows = []; table.parentNode.scrollTop = 0; }
    while (rows.length > got.rows.length) rows.pop().tr.remove();
    got.rows.forEach((v, i) => {
      if (!rows[i]) {
        const cells = [el('td', { class: 'r' }), el('td'), el('td', { class: 'r' }), el('td')];
        rows.push({ cells, tr: el('tr', null, cells) });
        table.append(rows[i].tr);
      }
      const [name, value, unit, number = String(i + 1)] = v;
      [number, name, value, unit].forEach((s, k) => {
        const cell = rows[i].cells[k];
        if (!s.includes('_')) text(cell, s); else if (cell.textContent !== s) cell.replaceChildren(...s.split(/(?<=_)/).flatMap((x) => [x, el('wbr')])); // SOL_COMPUTED は「_」のあとで折る
      });
    });
  },
});
})();
