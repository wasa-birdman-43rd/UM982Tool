/* RTCM：届いた番号ごとの周期，最後に届いた時刻，CRCエラー */
(function () {
'use strict';
const { el, text } = APP;
const COLS = [['num', '番号', 'r', 52], ['title', '内容', '', null], ['period', '周期 [s]', 'r', 64], ['last', '', 'r', 148], ['bad', 'CRC|エラー [回]', 'r', 96]]; // | は，狭い枠で見出しを折り返すところ
const rows = new Map();
const when = () => `最後に|届いた時刻 [${UNITS.name('time')}]`;
let table, totals, last, said = '';

APP.pane({
  id: 'rtcm', title: 'RTCM',
  mount(body, head) {
    totals = ['frames', 'rate', 'errors'].map((id) => el('span', { 'data-help': `rtcm.${id}` }));
    head.append(...totals);
    table = el('table', { id: 'rtcm', class: 'list' }, el('tr', null, COLS.map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `rtcm.${id}` }, APP.folds(title)))));
    last = table.querySelector('[data-help="rtcm.last"]');
    body.append(table);
  },
  draw() {
    const { mon, tc } = APP, list = mon.list(tc);
    if (said !== when()) { said = when(); last.replaceChildren(...APP.folds(said)); }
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
      row.tr.classList.toggle('O', RTCM.stopped(r, tc));
      row.tr.classList.toggle('W', r.bad > 0);
    }
  },
});
})();
