/* 測位：項目，値，単位の表 */
(function () {
'use strict';
const { el, text } = APP;
const fix = (v, n) => (v == null ? null : v.toFixed(n)), three = (a) => (a && a.some((v) => v != null) ? a.map((v) => v ?? '—').join(' / ') : null);
const of = (kind) => [() => UNITS.name(kind), () => UNITS.unit(kind)];
const ROWS = [ // 番号，項目，単位，元の値，表示．項目と単位が関数のものは，環境設定で変わる
  ['utc', of('time')[0], '', 'gga', (g) => UNITS.shift(g.utc)],
  ['fix', '解', '', 'gga', (g) => UM.QUAL[g.q]],
  ['lat', '緯度', of('lat')[1], 'gga', (g) => UNITS.lat(g.lat)],
  ['lon', '経度', of('lon')[1], 'gga', (g) => UNITS.lon(g.lon)],
  ['alt', ...of('height'), 'gga', (g, rx) => UNITS.height(UNITS.heightKey() === 'ell' ? rx.ell : g.alt)],
  ['sigma', '水平 σ', of('length')[1], 'gst', (g) => UNITS.length(g.h)],
  ['used', '使用衛星', '機', 'gga', (g) => fix(g.n, 0)],
  ['hdop', 'HDOP', '', 'gga', (g) => fix(g.hdop, 1)],
  ['speed', '対地速度', of('speed')[1], 'rmc', (r) => UNITS.speed(r.ms)],
  ['age', '補正の古さ', 's', 'gga', (g) => fix(g.age, 1)],
  ['agcMain', '増幅度 主', '', 'agc', (a) => three(a.m)],
  ['agcSub', '増幅度 副', '', 'agc', (a) => three(a.s)],
  ['jam', '妨害電波', '', 'jam', (j) => (j.f.every((v) => v == null) ? null : j.f.some(Boolean) ? 'あり' : 'なし')],
];
let table;
const cells = {}, says = []; // saysは，環境設定で変わる字
const word = (node, s) => { if (typeof s === 'function') says.push([node, s]); else node.textContent = s; return node; };
APP.pane({
  id: 'nav', title: '測位',
  mount(body) {
    table = el('table', { id: 'nav' }, ROWS.map(([key, name, unit]) => el('tr', { 'data-help': `nav.${key}` }, word(el('th', { style: 'width:84px' }), name), (cells[key] = el('td', { class: 'r' })), word(el('td', { style: 'width:34px' }), unit))));
    body.append(table);
  },
  draw(rx, t) {
    table.classList.toggle('long', ['fmt.latlon', 'fmt.latlonDigits', 'fmt.speed'].some(PREFS.changed)); // 狭い枠では，左右の空きを詰める
    for (const [node, s] of says) text(node, s());
    for (const [key, , , from, show] of ROWS) { const x = rx.fresh(rx[from], t); text(cells[key], (x && show(x, rx)) || '—'); }
  },
});
})();
