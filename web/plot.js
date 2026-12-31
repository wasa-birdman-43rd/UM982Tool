/* canvasに描く部品．枠だけが使う．

   PLOT.paint()                         色と書体を style.css の変数から読む．起動のときと，配色か書体を替えたとき
   PLOT.COLOR                           今の色．描くときに読む
   PLOT.scale                           画面の拡大の比．等倍は1
   PLOT.painted                         paint() を呼んだ回数．図を描き直さずに使い回す枠が，色と書体が替わったことを知るため
   PLOT.contrast(a, b)，PLOT.apart(a, b)  2色の明るさの比（1〜21．WCAG 2）と，色の離れ具合（CIE76のΔE）．色は '#rgb' か '#rrggbb'
   PLOT.fit(canvas)                     大きさと表示倍率を合わせて消す．{g,w,h} を返す．見えていなければ null．g.dpr は表示倍率，g.px は一番細い線の太さ
   PLOT.text(g, s, x, y, {align,color,size})
   PLOT.rule(g, x1, y1, x2, y2, color)  にじまない縦横の線
   PLOT.ticks(lo, hi, {least,flat,most,wrap,digits,floor,fix,label})  目盛り．{lo,hi,step,list:[[値,文字],…]}．floor は，それより下へは広げない値．label(値, 桁) は，字の作り方を替えるとき
                                        fix は，決めた下端と上端 [値か null, 値か null]．そこにぴったり合わせる．flat は，値が1つだけのときの幅
   PLOT.window(points, from, to)        [[t,値],…] のうち，その間のもの（線がつながるように，前の1点を含む）
   PLOT.trace(g, points, X, Y, {width,jump,steps})  線．nullで切る．jumpを超える段差もつながない
   PLOT.near(points, t, {within,hole,edge,now})  tに一番近い点の値．within[ms]より離れていれば null．
                                        点の間が hole[ms] 以上あいたところ，最後の点から now までが hole[ms] 以上のときの線の終わり，線の始まりの前では，edge[ms] より離れていれば null
   PLOT.AXIS，PLOT.LEFT                 時系列の時間軸の高さと，縦の目盛りの数字の幅
   PLOT.bands(canvas, bands, {t,span,right,width})  段に分けた時系列．width は線の太さ．位置の計算に使う {x0,x1,top,height,at(x)} を返す */
(function (root) {
'use strict';

/* 色の名前と，style.css の変数．値は paint() が読む．入れ物は替えない．枠は，描くときに読む（写しておくと，配色を替えても残る） */
const COLOR = {}, NAMES = { main: 'main', sub: 'slave', both: 'both', grid: 'grid', line: 'line', ink: 'ink', gray: 'sub', off: 'off', old: 'old', ring: 'ring', cross: 'cross', tick: 'tick', dial: 'dial', pane: 'pane' };
let font = 'sans-serif';
function paint() {
  const css = root.getComputedStyle(root.document.documentElement), of = (name) => css.getPropertyValue(`--${name}`).trim();
  for (const [key, name] of Object.entries(NAMES)) COLOR[key] = of(name);
  font = of('ui');
  api.painted++;
}
/* 0〜1の，光の強さに比例した赤，緑，青（sRGB） */
const light = (color) => { const s = color.slice(1); return (s.length === 3 ? [...s].map((c) => c + c) : s.match(/../g)).map((h) => parseInt(h, 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); };
const XYZ = [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], WHITE = [0.95047, 1, 1.08883]; // sRGBの原色と，白（D65）
const xyz = (color) => { const c = light(color); return XYZ.map((r) => r[0] * c[0] + r[1] * c[1] + r[2] * c[2]); };
function contrast(a, b) { const [x, y] = [xyz(a)[1], xyz(b)[1]].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
function lab(color) { const [x, y, z] = xyz(color).map((v, i) => { const t = v / WHITE[i]; return t > 216 / 24389 ? Math.cbrt(t) : (t * 24389 / 27 + 16) / 116; }); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; }
function apart(a, b) { const p = lab(a), q = lab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }

function fit(canvas) {
  const box = canvas.parentElement.getBoundingClientRect(), z = api.scale, d = (root.devicePixelRatio || 1) * z, at = (v) => Math.floor(v * d + 0.05); // 0.05は計算の端数
  // 図の端を画面の画素に合わせる．125%や150%で端が半端になると，ブラウザが引き伸ばして，線と字がにじむ
  const left = at(box.left / z), top = at(box.top / z), W = at(box.right / z) - left, H = at(box.bottom / z) - top;
  if (W <= 0 || H <= 0) return null;
  const w = W / d, h = H / d, css = [left / d - box.left / z, top / d - box.top / z, w, h].map((v, i) => `${['left', 'top', 'width', 'height'][i]}:${v + 0.008 / d}px`).join(';'); // 0.008は，ブラウザが1/64画素で切り捨てるぶん
  if (canvas.place !== css) canvas.style.cssText = canvas.place = css;
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  g.clearRect(0, 0, w, h);
  g.dpr = d;
  g.px = Math.max(1, Math.floor(d)) / d; // 枠線（CSSの1 px）と同じ太さ
  return { g, w, h };
}
function text(g, s, x, y, { align = 'left', color = COLOR.ink, size = 12 } = {}) {
  g.font = `${size}px ${font}`;
  g.textAlign = align;
  g.fillStyle = color;
  g.fillText(s, x, y);
}
function rule(g, x1, y1, x2, y2, color = COLOR.grid) {
  const d = g.dpr, w = g.px, at = (v) => Math.round(v * d) / d;
  g.fillStyle = color;
  if (x1 === x2) g.fillRect(at(x1), Math.min(y1, y2), w, Math.abs(y2 - y1));
  else g.fillRect(Math.min(x1, x2), at(y1), Math.abs(x2 - x1), w);
}

/* 目盛り．間隔は1，2，5の並び．角度は360を割り切る数だけ（どこから始まっても同じ目盛りになるように） */
const ANGLES = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 45, 90, 180, 360];
function ticks(lo, hi, { least = 0, most = 3, flat = 1, wrap = null, digits = 2, floor = -Infinity, fix = [null, null], label = (v, d) => (wrap ? ((v % wrap) + wrap) % wrap : v).toFixed(d).replace(/^-(0\.?0*)$/, '$1') } = {}) {
  const [low, high] = fix, held = low != null || high != null;
  if (low != null) { lo = low; hi = Math.max(hi, lo); }
  if (high != null) { hi = high; lo = low ?? Math.min(lo, hi); }
  /* 幅を持たせる．決めた端は動かさない */
  const widen = (w) => { if (low == null && high == null) { const mid = (lo + hi) / 2; lo = mid - w / 2; hi = mid + w / 2; } else if (high == null) hi = lo + w; else if (low == null) lo = hi - w; };
  if (hi - lo < least) widen(least);
  if (!(hi > lo)) widen(flat);
  if (lo < floor && hi > floor) { if (high == null) hi += floor - lo; lo = floor; }
  const range = hi - lo;
  let step;
  if (wrap) step = ANGLES.find((s) => range / s <= most) || Math.ceil(range / most / 360) * 360;
  else {
    const e = 10 ** Math.floor(Math.log10(range / most));
    step = [1, 2, 5, 10].map((k) => k * e).find((s) => range / s <= most + 1e-9);
  }
  const from = low == null ? Math.floor(lo / step + 1e-9) : Math.ceil(lo / step - 1e-9), to = high == null ? Math.ceil(hi / step - 1e-9) : Math.floor(hi / step + 1e-9), list = [];
  const d = Math.min(digits, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return { lo, hi, step, list }; // 1つずつ数えられない大きさ，数でない値．目盛りなし
  for (let i = from; i <= to; i++) {
    const v = i * step;
    list.push([v, label(v, d)]);
  }
  if (held && list.length < 2) { // 間に目盛りが足りなければ，決めた端の値を書く
    const exact = (v) => { let k = d; while (k < digits && Math.abs(v - v.toFixed(k)) > 1e-9) k++; return [v, label(v, k)]; };
    if (low != null && !list.some(([v]) => Math.abs(v - low) < 1e-9)) list.unshift(exact(low));
    if (high != null && !list.some(([v]) => Math.abs(v - high) < 1e-9)) list.push(exact(high));
  }
  return { lo: low ?? from * step, hi: high ?? to * step, step, list };
}

/* t以上の最初の位置 */
function from(points, t) {
  let a = 0, b = points.length;
  while (a < b) { const m = (a + b) >> 1; if (points[m][0] < t) a = m + 1; else b = m; }
  return a;
}
const windowed = (points, t0, t1) => points.slice(Math.max(0, from(points, t0) - 1), from(points, t1 + 1e-6));
function near(points, t, { within = 1500, hole = 3000, edge = 500, now = Infinity } = {}) {
  const i = from(points, t), [a, b] = [points[i - 1], points[i]], reach = (a ? (b ? b[0] : now) - a[0] : Infinity) >= hole ? edge : within;
  let best = null;
  for (const p of [a, b]) if (p && Math.abs(p[0] - t) <= reach && (!best || Math.abs(p[0] - t) < Math.abs(best[0] - t))) best = p;
  return best ? best[1] : null;
}

/* 1画素に何点も重なるときは，その列の最初，最小，最大，最後だけを結ぶ．前後が切れて1点だけのものは，短い横線にする */
function trace(g, points, X, Y, { jump = Infinity, steps = false } = {}) {
  let open = false, col = null, prev = null, n = 0, one = null;
  const to = (x, y) => { if (open) g.lineTo(x, y); else g.moveTo(x, y); one = open ? null : [x, y]; open = true; n++; };
  const cut = () => { flush(); if (one) { g.moveTo(one[0] - 1, one[1]); g.lineTo(one[0] + 1, one[1]); } open = false; one = null; };
  const flush = () => {
    if (!col) return;
    const { x, first, min, max, last } = col;
    to(x, first);
    if (min !== max) { to(x, min); to(x, max); to(x, last); }
    col = null;
  };
  g.beginPath();
  for (const [t, v] of points) {
    if (v == null || (prev != null && Math.abs(v - prev) > jump)) { cut(); prev = null; if (v == null) continue; }
    const x = Math.round(X(t) * 2) / 2, y = Y(v);
    if (steps && prev != null && v !== prev) { flush(); to(x, Y(prev)); }
    if (col && col.x === x) { col.min = Math.min(col.min, y); col.max = Math.max(col.max, y); col.last = y; }
    else { flush(); col = { x, first: y, min: y, max: y, last: y }; }
    prev = v;
  }
  cut();
  g.stroke();
  return n;
}

/* 決めた範囲の外に線が出ている間，段の端に▲か▼を並べる．線がないのではなく，外にあることを示す．
   場所は16 pxおきに決めておく（点に合わせると，時間が進むたびに震える） */
function outside(g, points, X, { lo, hi }, top, bottom, shift) {
  const slack = (hi - lo) * 1e-9, done = [-1, -1];
  g.beginPath();
  for (const [t, v] of points) {
    if (v == null || (v <= hi + slack && v >= lo - slack)) continue;
    const up = v > hi, cell = Math.floor(X(t) / 16);
    if (done[+up] === cell) continue;
    done[+up] = cell;
    const x = cell * 16 + 4 + shift, y = up ? top + 2 : bottom - 2, h = up ? 6 : -6;
    g.moveTo(x, y); g.lineTo(x + 4, y + h); g.lineTo(x - 4, y + h); g.closePath();
  }
  g.fill();
}

const AXIS = 18, LEFT = 52; // 時間軸の高さと，縦の目盛りの数字の幅
/* bands：[{lines:[{points,color}], digits, least, flat, floor, fix, wrap, label, names}]．namesがあれば，値を名前の並びとして段にする（解の種類） */
function bands(canvas, list, { t, span, right = 92, width = 1 }) {
  const area = fit(canvas);
  if (!area) return null;
  const { g, w, h } = area, x0 = LEFT, x1 = Math.max(x0 + 40, w - right), bottom = h - AXIS;
  const X = (at) => x1 - ((t - at) / span) * (x1 - x0), height = bottom / list.length, top = [];
  const unit = span > 120e3 ? 60e3 : 1e3, every = x1 - x0 < 240 ? (x1 - x0 < 130 ? 3 : 2) : 1; // 狭いときは，数字が重ならないように間引く
  for (let i = 0; i <= 6; i += every) {
    const x = x0 + ((x1 - x0) * i) / 6, v = -(span * (6 - i)) / 6 / unit;
    rule(g, x, 0, x, bottom);
    text(g, i < 6 ? String(+v.toFixed(1)) : unit === 1e3 ? '0 s' : '0 min', x, h - 5, { align: i ? 'center' : 'left', color: COLOR.gray, size: 11 });
  }
  list.forEach((band, i) => {
    const y0 = Math.round(i * height), seen = band.names && new Set(); // 1万点を超えるので，配列を作り直さずに調べる
    let lo = Infinity, hi = -Infinity;
    for (const { points } of band.lines) for (const p of points) { const v = p[1]; if (v == null) continue; if (v < lo) lo = v; if (v > hi) hi = v; if (seen) seen.add(v); }
    top.push(y0);
    if (i) rule(g, 0, y0, w, y0, COLOR.line);
    if (lo > hi) return;
    let rank = (v) => v, axis;
    if (band.names) {
      const order = band.names.map(([v]) => v), used = order.filter((v) => seen.has(v));
      rank = (v) => used.indexOf(v);
      axis = { lo: used.length > 1 ? 0 : -1, hi: used.length > 1 ? used.length - 1 : 1, list: used.map((v, k) => [k, band.names.find(([x]) => x === v)[1]]) };
    } else axis = ticks(lo, hi, { ...band, most: height > 56 ? 3 : height > 34 ? 2 : 1 });
    const pad = Math.min(8, height / 5), Y = (v) => y0 + pad + ((axis.hi - v) / (axis.hi - axis.lo)) * (height - 2 * pad);
    let above = Infinity; // 低い段では，数字が重ならないように間引く
    for (const [v, label] of axis.list) {
      rule(g, x0, Y(v), x1, Y(v));
      if (above - Y(v) < 11) continue;
      above = Y(v);
      text(g, label, x0 - 4, Y(v) + 4, { align: 'right', color: COLOR.gray, size: 11 });
    }
    g.save();
    g.beginPath();
    g.rect(x0, y0, x1 - x0, height);
    g.clip();
    g.lineWidth = width;
    g.lineJoin = 'round';
    for (const [k, l] of band.lines.entries()) {
      g.strokeStyle = l.color;
      trace(g, l.points, X, (v) => Y(rank(v)), { jump: band.wrap ? band.wrap / 2 : Infinity, steps: !!band.names });
      if (band.fix && band.fix.some((v) => v != null)) { g.fillStyle = l.color; outside(g, l.points, X, axis, y0, y0 + height, 8 * k); }
    }
    g.restore();
  });
  return { x0, x1, top, height, bottom, at: (x) => t - ((x1 - x) / (x1 - x0)) * span };
}

const api = { COLOR, paint, painted: 0, contrast, apart, scale: 1, AXIS, LEFT, fit, text, rule, ticks, window: windowed, near, trace, bands };
if (typeof module !== 'undefined') module.exports = api; else root.PLOT = api;
})(this);
