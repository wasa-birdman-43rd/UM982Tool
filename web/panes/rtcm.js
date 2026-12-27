/* RTCM：届いた番号ごとの周期，最後に届いた時刻，CRCエラー */
(function () {
'use strict';
const { el, text } = APP;
const COLS = [['num', '番号', 'r', 52], ['title', '内容', '', null], ['period', '周期 [s]', 'r', 64], ['last', '最後に届いた時刻', 'r', 116], ['bad', 'CRCエラー [回]', 'r', 96]];
const ONCE = 30000; // ms．1回だけ届いた番号を，止まったとみなすまで．基準局の座標などは，10〜30秒おきが多い
const rows = new Map();
let table, totals;

APP.pane({
  id: 'rtcm', title: 'RTCM',
  mount(body, head) {
    totals = ['frames', 'rate', 'errors'].map((id) => el('span', { 'data-help': `rtcm.${id}` }));
    head.append(...totals);
    table = el('table', { id: 'rtcm', class: 'list' }, el('tr', null, COLS.map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `rtcm.${id}` }, title))));
    body.append(table);
  },
  draw() {
    const { mon, tc } = APP, list = mon.list(tc);
    text(totals[0], `${mon.frames} 枠`);
    text(totals[1], `${mon.rate(tc).toFixed(0)} B/s`);
    text(totals[2], `CRCエラー ${mon.bad}`);
    const on = new Set(list.map((r) => r.num));
    for (const [num, r] of rows) if (!on.has(num)) { r.tr.remove(); rows.delete(num); }
    for (const r of list) {
      let row = rows.get(r.num);
      if (!row) {
        const cells = COLS.map(([, , cls]) => el('td', { class: cls || null }));
        rows.set(r.num, row = { cells, tr: el('tr', null, cells) });
        const after = [...rows.keys()].filter((n) => n > r.num).sort((a, b) => a - b)[0]; // 番号の小さい順
        if (after != null) rows.get(after).tr.before(row.tr); else table.append(row.tr);
      }
      [String(r.num), r.title || '—', r.rate ? APP.num(r.period, 1) : '—', APP.clock(r.last), String(r.bad)].forEach((s, i) => text(row.cells[i], s));
      row.tr.classList.toggle('O', !r.rate && (r.period != null || tc - r.last >= ONCE)); // 届いたばかりのものは，まだ止まっていない
      row.tr.classList.toggle('W', r.bad > 0);
    }
  },
});
})();
