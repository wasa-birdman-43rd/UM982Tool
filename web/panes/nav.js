/* 測位：項目，値，単位の表 */
(function () {
'use strict';
const { el, text } = APP;
const fix = (v, n) => (v == null ? null : v.toFixed(n)), three = (a) => (a && a.some((v) => v != null) ? a.map((v) => v ?? '—').join(' / ') : null);
const clock = (s) => (/^\d{6}/.test(s || '') ? s.replace(/^(..)(..)(.*)$/, '$1:$2:$3') : null);
const ROWS = [ // 番号，項目，単位，元の値，表示
  ['utc', 'UTC', '', 'gga', (g) => clock(g.utc)],
  ['fix', '解', '', 'gga', (g) => UM.QUAL[g.q]],
  ['lat', '緯度', '°', 'gga', (g) => fix(g.lat, 8)],
  ['lon', '経度', '°', 'gga', (g) => fix(g.lon, 8)],
  ['alt', '標高', 'm', 'gga', (g) => fix(g.alt, 2)],
  ['sigma', '水平 σ', 'm', 'gst', (g) => fix(g.h, 3)],
  ['used', '使用衛星', '機', 'gga', (g) => String(g.n)],
  ['hdop', 'HDOP', '', 'gga', (g) => fix(g.hdop, 1)],
  ['speed', '対地速度', 'm/s', 'rmc', (r) => fix(r.ms, 2)],
  ['age', '補正の古さ', 's', 'gga', (g) => fix(g.age, 1)],
  ['agcMain', '増幅度 主', '', 'agc', (a) => three(a.m)],
  ['agcSub', '増幅度 副', '', 'agc', (a) => three(a.s)],
  ['jam', '妨害電波', '', 'jam', (j) => (j.f.every((v) => v == null) ? null : j.f.some(Boolean) ? 'あり' : 'なし')],
];
const cells = {};
APP.pane({
  id: 'nav', title: '測位',
  mount(body) {
    body.append(el('table', { id: 'nav' }, ROWS.map(([key, name, unit]) => el('tr', { 'data-help': `nav.${key}` }, el('th', { style: 'width:84px' }, name), (cells[key] = el('td', { class: 'r' })), el('td', { style: 'width:34px' }, unit)))));
  },
  draw(rx, t) {
    for (const [key, , , from, show] of ROWS) { const x = rx.fresh(rx[from], t); text(cells[key], (x && show(x)) || '—'); }
  },
});
})();
