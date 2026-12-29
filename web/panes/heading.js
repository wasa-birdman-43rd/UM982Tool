/* 方位：主が丸，副が矢．右に値．一番下は，押したときからの差 */
(function () {
'use strict';
const { el, svg, text } = APP, { COLOR } = PLOT;
const ROWS = [ // 番号，項目，単位（nullは，環境設定の長さの単位），大きい字か，前の空き
  ['hdg', '方位', '°', true], ['sigma', 'σ', '°'], ['pitch', 'ピッチ', '°', true, true], ['pitchSigma', 'σ', '°'],
  ['len', '基線長', null, false, true], ['base', '設定', null], ['diff', '差', null], ['rel', '相対', '°'],
];
const cells = {}, rows = {}, units = [];
let body, dial, face, needle, side, zero, from = null, size = '', big = 22, now = null;

/* 目盛り．大きさ，方位の範囲，配色が変わったときだけ描き直す */
function layout() {
  // clientHeight は四捨五入．150%では中身が端数だけ枠より大きくなり，要らないスクロールバーが出る
  const r0 = APP.rect(body), more = UNITS.unit('length') === 'm' ? 0 : 8, w = Math.min(body.clientWidth, Math.floor(r0.width)), h = Math.min(body.clientHeight, Math.floor(r0.height)), key = `${w}x${h} ${UNITS.heading(270, 0)} ${more} ${PLOT.painted}`; // moreは，cmとmmで，単位の欄に要る幅
  if (!w || key === size) return;
  size = key;
  let R = Math.min(140, h / 2 - 10, (w - 150 - more) / 2);
  const small = R < 70; // 小さい図では，方位の字を円の外に書く．中では針と重なる
  R = small ? Math.max(more ? 38 : 40, Math.min(R, h / 2 - 16, (w - 154 - more) / 2)) : R;
  const cx = R + 16, cy = Math.min(h / 2, R + 28), room = Math.max(0, w - 124 - more); // 負の幅はSVGの例外になる
  Object.entries({ width: room, height: h, viewBox: `0 0 ${room} ${h}` }).forEach(([k, v]) => dial.setAttribute(k, v));
  const at = (r, a) => { const q = (a * Math.PI) / 180; return `${(cx + r * Math.sin(q)).toFixed(2)} ${(cy - r * Math.cos(q)).toFixed(2)}`; };
  face.replaceChildren(svg('circle', { cx, cy, r: R, fill: 'none', stroke: COLOR.dial }));
  for (let a = 0; a < 360; a += 5) {
    const long = a % 30 === 0;
    face.append(svg('path', { d: `M${at(R, a)}L${at(R - (long ? 12 : a % 10 ? 4 : 7), a)}`, stroke: long ? COLOR.ink : COLOR.tick }));
    if (!long || (small && a % 90)) continue;
    const [x, y] = at(small ? R + 9 : R - 23, a).split(' ');
    face.append(svg('text', { x, y: +y + 4, fill: a % 90 ? COLOR.gray : COLOR.ink }, a % 90 ? UNITS.heading(a, 0) : 'NESW'[a / 90]));
  }
  const r = small ? R * 0.61 : Math.min(R * 0.61, R - 35.8), wide = { stroke: 'transparent', 'stroke-width': 8 }; // 図が小さくなっても，針の先が角度の数字に届かない長さ．小さい印にもカーソルを乗せやすいように，見えない縁を付ける
  needle.replaceChildren(
    svg('path', { d: `M${cx} ${cy + r}V${cy - r + 4}`, stroke: COLOR.ink }),
    svg('path', { d: `M${cx} ${cy - r - 2}l5 14h-10z`, fill: COLOR.sub, 'data-help': 'heading.sub', ...wide }),
    svg('circle', { cx, cy: cy + r, r: 4, fill: COLOR.main, 'data-help': 'heading.main', ...wide }));
  needle.center = `${cx} ${cy}`;
  // 高さが足りなければ，間の空きから詰める．行は全部残す
  const rest = h - 194, gap = Math.max(0, Math.min(8, rest / 4)), top = Math.max(0, Math.min(13, rest - 2 * gap));
  side.style.width = `${116 + more}px`;
  side.style.setProperty('--unit', `${14 + more}px`);
  side.style.top = `${top}px`;
  side.style.left = `${Math.max(0, Math.min(w - 122 - more, cx + R + 40))}px`; // 枠を広げても，図の隣に置く
  side.querySelectorAll('.gap').forEach((n) => { n.style.marginTop = `${gap}px`; });
}
APP.pane({
  id: 'heading', title: '方位',
  mount(node) {
    body = node;
    face = svg('g');
    needle = svg('g');
    dial = svg('svg', { id: 'dial', 'data-help': 'heading.dial' }, face, needle);
    side = el('div', { id: 'hv' }, ROWS.map(([key, name, unit, big, gap]) => (rows[key] = el('div', { class: [big && 'big', gap && 'gap'].filter(Boolean).join(' ') || null, 'data-help': `heading.${key}` },
      el('span', null, name), (cells[key] = el('b')), unit === null ? units[units.push(el('i')) - 1] : el('i', null, unit)))));
    zero = el('button', { class: 'btn', id: 'zero', 'data-help': 'heading.zero', onclick: () => { if (now) { from = now.hdg; relative(); } } }, '0にする');
    side.append(zero);
    body.append(dial, side);
    APP.on('reset', () => { from = null; });
  },
  draw(rx, t) {
    layout();
    const h = rx.fresh(rx.hdg, t);
    now = h && h.ok ? h : null;
    const gap = UM.baseDiff(now, APP.base), large = [22, 22, 18, 16][PREFS.get('fmt.angleDigits')]; // 桁が多いと，22 pxでは単位が欄の外へ出る
    for (const n of units) text(n, UNITS.unit('length'));
    if (big !== large) { big = large; for (const key of ['hdg', 'pitch']) cells[key].style.fontSize = large === 22 ? '' : `${large}px`; }
    text(cells.hdg, UNITS.heading(now && now.hdg));
    text(cells.sigma, UNITS.sigma(now && now.hs));
    text(cells.pitch, UNITS.pitch(now && now.pitch));
    text(cells.pitchSigma, UNITS.sigma(now && now.ps));
    text(cells.len, UNITS.length(now && now.len));
    text(cells.base, UNITS.length(APP.base));
    text(cells.diff, UNITS.signed(UNITS.length(gap && gap.diff)));
    rows.diff.classList.toggle('W', !!gap && gap.over);
    relative();
    if (zero.disabled !== !now) zero.disabled = !now;
    needle.setAttribute('visibility', now ? 'visible' : 'hidden');
    if (now && needle.center) needle.setAttribute('transform', `rotate(${now.hdg.toFixed(2)} ${needle.center})`);
  },
});
function relative() { text(cells.rel, UNITS.signed(UNITS.pitch(now && from != null ? STATS.diffDeg(now.hdg, from) : null))); }
})();
