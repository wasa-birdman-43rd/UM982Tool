/* 時系列：段ごとに縦の目盛りを持ち，時間軸を共有する．縦線のところの値はヒントに出す */
(function () {
'use strict';
const { el, text } = APP;
/* 点は，mと°のまま描く．字にするところだけ，環境設定の単位と桁に従う（kind，units.js）．
   least は，縦の目盛りの最小の幅．細かいゆらぎを大きく見せないため．floor は，負にならない値の下の端．digits は，目盛りの字の桁の上限．
   some は，値とσの桁の，環境設定の番号．縦軸の端と最小の幅は，環境設定の graph.y.* と graph.least */
const angle = { kind: 'heading', unit: '°', digits: 1, least: 1, some: 'fmt.angleDigits' }, sigma = { kind: 'sigma', unit: '°', digits: 2, least: 0.1, floor: 0 };
const length = { kind: 'length', digits: 3, least: 0.01, floor: 0, some: 'fmt.lengthDigits' };
const BANDS = {
  hdg: { title: '方位', ...angle, wrap: 360, spread: (v) => STATS.circSd(v) },
  pitch: { title: 'ピッチ', ...angle, kind: 'pitch', spread: (v) => STATS.sd(v) },
  hs: { title: '方位のσ', ...sigma },
  ps: { title: 'ピッチのσ', ...sigma },
  len: { title: '基線長', ...length, spread: (v) => STATS.sd(v) },
  alt: { get title() { return UNITS.name('height'); }, kind: 'height', digits: 2, least: 0.05, some: 'fmt.heightDigits', spread: (v) => STATS.sd(v) },
  sh: { title: '水平 σ', ...length },
  q: { title: '解の種類', unit: '', digits: 0, names: [[0, 'なし'], [6, '推測'], [8, '模擬'], [7, '手入力'], [1, '単独'], [3, 'PPS'], [2, 'DGNSS'], [5, 'Float'], [4, 'Fix']], show: (v) => UM.QUAL[v] },
  age: { title: '補正の古さ', unit: 's', digits: 1, least: 1, floor: 0 },
  cn: { title: '受信強度', kind: 'cn', unit: 'dB-Hz', digits: 0, least: 5, floor: 0, keys: [['cm', 'main', '主'], ['cs', 'sub', '副']] },
};
const keysOf = (id) => BANDS[id].keys || [[id === 'alt' ? UNITS.heightKey() : id, ['hdg', 'pitch', 'hs', 'ps', 'len'].includes(id) ? 'both' : 'main', '']];
/* 値がなくても，前からのσと目盛りは残る．長さの単位を変えているときは，単位も残す */
const show = (id, v) => { const b = BANDS[id]; return v == null ? (b.kind === 'length' && PREFS.changed('fmt.length') ? `— ${UNITS.unit(b.kind)}` : '—') : b.show ? b.show(v) : `${b.kind ? UNITS[b.kind](v) : APP.num(v, b.digits)} ${b.unit || UNITS.unit(b.kind)}`; };
/* 目盛りの字．角度は0〜360に直してから．σは，値より1桁細かく．方位のσは角度の差なので，±180にしない */
const label = (b) => (v, d) => (b.kind ? UNITS[b.kind](b.wrap ? ((v % b.wrap) + b.wrap) % b.wrap : v, d) : null);
const spreadOf = (b, v) => { const s = b.spread(v), d = PREFS.get(b.some) + 1; return b.kind === 'length' ? UNITS.length(s, d) : APP.num(s, d); };
let body, canvas, cursor, span, labels = [], shape = '', plot = null, seen = null, sigmaAt = -Infinity;

/* 出す段と，図の幅[s]．置き場所は，配置の保存（shell.jsのbind） */
const chosen = () => PREFS.get(`graph.bands.${APP.set.layout}`), wide = () => PREFS.get(`graph.span.${APP.set.layout}`);
/* 選ぶ一覧．10と20 sは，環境設定で選んだときだけ並ぶ */
const spans = () => PREFS.item('graph.span.std').choices.filter(([s]) => s >= 30 || s === wide());
/* 縦軸の，決めた端と最小の幅 */
function scale(id) {
  const b = BANDS[id], fix = b.names ? [null, null] : ['lo', 'hi'].map((k) => PREFS.get(`graph.y.${id}.${k}`)), times = PREFS.get('graph.least');
  return { fix, least: b.least * times, flat: b.least, digits: times < 1 || fix.some((v) => v !== null) ? 4 : b.digits }; // 狭い範囲では，目盛りの桁を増やす
}
/* 方位の点．0°と360°をまたいでも線が続くように，段差のない列にして描く．端を決めたときは，その範囲に入る数に直す（10°は，350〜370なら370）．
   両方を決めたときは，近い方の端の外へ出す．片方だけのときは，まとまりを切らずに，全部を同じだけずらす．
   端が読み（0〜360°か±180°）の端か，その外なら，どの値も内側なので，全部を内側に置く．そのほかは，平均の読みが端の内側なら，そこに置く（0°や±180°をまたいだ分も，続けて内側に出る）．
   平均の読みが外なら，端のすぐ外（10°まで）から内側の1周に置く．端の少し外は，1周先の内側ではなく，外として▲か▼で出す．1周近く回っているときは，まとまりがないので，1点ずつ */
function round(raw, [lo, hi]) {
  const flat = STATS.unwrap(raw.map((p) => p[1])), real = flat.filter((v) => v !== null), turned = (by) => raw.map((p, i) => [p[0], flat[i] === null ? null : flat[i] + by]);
  if ((lo === null && hi === null) || !real.length) return turned(0);
  const low = real.reduce((a, v) => Math.min(a, v), Infinity), high = real.reduce((a, v) => Math.max(a, v), -Infinity);
  if ((lo === null || hi === null) && high - low < 350) {
    const first = PREFS.get('fmt.heading') === '180' ? -180 : 0, last = first + 360, mean = real.reduce((a, v) => a + v, 0) / real.length;
    const above = (edge, v) => 360 * Math.ceil((edge - v) / 360), below = (edge, v) => 360 * Math.floor((edge - v) / 360); // vを，edgeから上の1周，下の1周に入れるためにずらす分
    if (hi === null) return turned(lo <= first ? above(lo, low) : mean + above(first, mean) >= lo ? above(first, mean) : above(lo - 10, mean));
    return turned(hi >= last ? below(hi, high) : mean + below(last, mean) <= hi ? below(last, mean) : below(hi + 10, mean));
  }
  const mod = (v) => ((v % 360) + 360) % 360, from = lo === null ? null : hi === null ? lo : (lo + hi) / 2 - 180;
  return raw.map(([t, v]) => [t, v === null ? null : from === null ? hi - mod(hi - v) : from + mod(v - from)]);
}
/* σを計算する時間[s]．図の幅と同じなら null */
const over = () => { const s = PREFS.get('graph.sigma'); return s === 'span' || s === wide() ? null : s; };
function toggle(id) {
  const now = chosen();
  APP.view.bands = !now.includes(id) ? [...now, id] : now.length > 1 ? now.filter((x) => x !== id) : now;
  APP.keep();
}
function menu(e) {
  e.preventDefault();
  const r = APP.rect(canvas), at = e.type === 'contextmenu' ? APP.at(e) : { x: r.left + PLOT.LEFT, y: r.top }; // キーで開いたときは，図の左上
  APP.popup(Object.entries(BANDS).map(([id, b]) => ({ label: b.title, check: chosen().includes(id), help: `series.${id}`, run: () => toggle(id) })), at);
}
/* 段の高さで決まる，右の欄の形．題，値，σの3行．低ければ題と値の2行，もっと低ければ1行 */
const TALL = 57, SHORT = 35;
/* 右の欄の幅．低い段では，主と副の受信強度が1行に並ぶので，小数を付けたときは広げる */
const side = (ids, height) => (height < SHORT ? 152 : 92) + (height < TALL && ids.includes('cn') && PREFS.get('fmt.cnDigits') ? 28 : 0);
/* 右の欄．段の数か大きさが変わったときだけ作り直す */
function build(ids, top, height) {
  const key = `${ids}|${top}|${height}`;
  if (key === shape) return;
  shape = key;
  sigmaAt = -Infinity;
  labels.forEach((l) => l.node.remove());
  labels = ids.map((id, i) => {
    const values = keysOf(id).map(([k, color]) => el('p', { class: color === 'sub' ? 'slave' : color })), sigma = BANDS[id].spread && height >= TALL ? el('small') : null;
    const node = el('div', { class: `band${height < SHORT ? ' flat' : height < TALL ? ' low' : ''}`, 'data-help': `series.${id}` }, el('div', null, BANDS[id].title), values, sigma);
    node.style.top = `${top[i] + 1}px`;
    node.style.height = `${Math.floor(height) - 1}px`;
    node.style.width = `${side(ids, height) - 1}px`;
    body.append(node);
    return { id, node, values, sigma };
  });
}
function look(x, y) {
  if (!plot || !seen || y >= plot.bottom) return { help: 'series.pane' };
  if (x < plot.x0 || x > plot.x1) return { help: `series.${seen.bands[Math.max(0, plot.top.findLastIndex((v) => y >= v))].id}` }; // 縦の目盛りの数字のところは，その段の説明
  const at = plot.at(x), rows = [];
  for (const { id, lines } of seen.bands) lines.forEach((l, i) => rows.push([`${BANDS[id].title}${keysOf(id)[i][2] && `　${keysOf(id)[i][2]}`}`, show(id, PLOT.near(l.raw, at, { hole: UM.STALE, now: seen.t }))]));
  return { title: `${UNITS.time(seen.rx.utc(at))} ${UNITS.name('time')}　${((at - seen.t) / 1000).toFixed(1)} s`, rows };
}
APP.pane({
  id: 'series', title: '時系列',
  mount(node, head) {
    body = node;
    canvas = el('canvas', { tabindex: 0, role: 'img', 'aria-label': '時系列', onkeydown: (e) => { if (e.key === 'Enter') menu(e); } });
    cursor = el('div', { class: 'cur', hidden: true });
    span = el('button', { class: 'lk', 'aria-haspopup': 'menu', 'data-help': 'series.span', onclick: () => APP.popup(spans().map(([s, n]) => ({ label: n, check: wide() === s, run: () => { APP.view.span = s; APP.keep(); } })), span) });
    head.append(span);
    body.append(canvas, cursor);
    body.addEventListener('contextmenu', menu);
    canvas.addEventListener('pointermove', (e) => {
      const x = PLOT.scale === 1 ? e.offsetX : APP.at(e).x - APP.rect(canvas).left, on = !!plot && x >= plot.x0 && x <= plot.x1;
      cursor.hidden = !on;
      if (on) { cursor.style.left = `${x}px`; cursor.style.height = `${plot.bottom}px`; }
    });
    canvas.addEventListener('pointerleave', () => { cursor.hidden = true; });
    APP.tip(canvas, look);
    APP.on('prefs', () => { shape = ''; }); // 右の欄の題とσを作り直す
  },
  draw(rx, t) {
    const ids = chosen(), ms = wide() * 1000, height = (body.clientHeight - PLOT.AXIS) / ids.length;
    text(span, PREFS.text(`graph.span.${APP.set.layout}`));
    const bands = ids.map((id) => ({ ...BANDS[id], ...scale(id), id, label: BANDS[id].kind && label(BANDS[id]), lines: keysOf(id).map(([key, color]) => {
      const raw = PLOT.window(rx.series(key), t - ms, t);
      return { raw, color: PLOT.COLOR[color], points: BANDS[id].wrap ? round(raw, scale(id).fix) : raw };
    }) }));
    plot = PLOT.bands(canvas, bands, { t, span: ms, right: side(ids, height), width: PREFS.get('graph.width') });
    if (!plot) return;
    seen = { rx, t, bands };
    build(ids, plot.top, plot.height);
    const far = over(), from = t - (far ? far * 1000 : ms), now = performance.now(), slow = now - sigmaAt >= 1000; // σは毎秒1回
    if (slow) sigmaAt = now;
    labels.forEach(({ id, values, sigma }, i) => {
      bands[i].lines.forEach((l, k) => { const p = l.raw[l.raw.length - 1]; const s = show(id, p && t - p[0] < UM.STALE ? p[1] : null); text(values[k], k + 1 < values.length && plot.height < TALL ? s.split(' ')[0] : s); }); // 2つを1行に並べるときは，単位は後ろの1つだけ
      if (!sigma || !slow) return;
      const all = far ? PLOT.window(rx.series(keysOf(id)[0][0]), from, t) : bands[i].lines[0].raw;
      text(sigma, `σ${far ? `${far}s` : ''} ${spreadOf(BANDS[id], all.filter((p) => p[0] >= from).map((p) => p[1]))}`);
    });
  },
});
})();
