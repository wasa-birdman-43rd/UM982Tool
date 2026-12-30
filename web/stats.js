/* 平均，σ，位置の散らばり，静止試験，2点の差．画面には触らない（Nodeでも動く）．
   外から使うものの形は docs/CONTRACT.md の第4節 */
(function (root) {
'use strict';

const UNITS = typeof module !== 'undefined' ? require('./units.js') : root.UNITS;
const A = 6378137, E2 = 0.0066943799901413165; // WGS84の長半径[m]と離心率の2乗
const RAD = Math.PI / 180;

const exist = (v) => v.filter((x) => x != null);

/* ---- 数の列 ---- */
/* 最初の値との差を平均する．数が多くても桁が落ちず，全部同じ値ならその値になる */
function mean(v) {
  let n = 0, s = 0, first = 0;
  for (const x of v) if (x != null) { if (!n++) first = x; s += x - first; }
  return n ? first + s / n : null;
}
function sd(v) {
  const m = mean(v);
  let n = 0, s = 0;
  for (const x of v) if (x != null) { n++; s += (x - m) * (x - m); }
  return n < 2 ? null : Math.sqrt(s / (n - 1));
}
function percentile(v, p) {
  const a = new Float64Array(exist(v)).sort(), i = (p * (a.length - 1)) / 100, k = Math.floor(i);
  if (!a.length) return null;
  return k + 1 < a.length ? a[k] + (a[k + 1] - a[k]) * (i - k) : a[k];
}

/* ---- 角度 ---- */
const wrap = (d) => { const x = d < 0 ? d + 360 : d; return x >= 360 ? x - 360 : x; }; // 0以上360未満
function diffDeg(a, b) {
  if (a == null || b == null) return null;
  const d = (a - b) % 360;
  return (d > 180 ? d - 360 : d <= -180 ? d + 360 : d) + 0; // +0 は，−0を0にする
}
/* 向きの平均で中心を決め，そこからの差の平均を足す．0°をまたがない列では mean と同じになる．
   0°と180°のように打ち消し合って，向きが決まらないときは null */
function circMean(deg) {
  let n = 0, s = 0, c = 0, d = 0;
  for (const x of deg) if (x != null) { n++; s += Math.sin(x * RAD); c += Math.cos(x * RAD); }
  if (Math.hypot(s, c) <= 1e-9 * n) return null;
  const m = Math.atan2(s, c) / RAD;
  for (const x of deg) if (x != null) d += diffDeg(x, m);
  return wrap(m + d / n);
}
function circSd(deg) {
  const m = circMean(deg);
  return m == null ? null : sd(deg.map((x) => diffDeg(x, m)));
}
function unwrap(deg) {
  let last = null, turns = 0;
  return deg.map((x) => {
    if (x == null) return null;
    if (last != null) turns += Math.round((diffDeg(x, last) - (x - last)) / 360);
    last = x;
    return x + turns * 360;
  });
}

/* ---- 位置 ---- */
/* refから見た東と北[m]．どちらも楕円体の上（高さ0）に置き，向きは接平面で，長さは直線距離を弧に直して決める．
   接平面に写しただけの長さは，10 kmで4 mm，50 kmで0.5 m短い．直したあとの誤差は，50 kmで約2 mm */
function level(ref) {
  const sin = Math.sin(ref.lat * RAD), cos = Math.cos(ref.lat * RAD);
  const N = A / Math.sqrt(1 - E2 * sin * sin); // 卯酉線の曲率半径
  return (lat, lon) => {
    const s = Math.sin(lat * RAD), c = Math.cos(lat * RAD), l = (lon - ref.lon) * RAD, r = A / Math.sqrt(1 - E2 * s * s);
    const x = r * c * Math.cos(l) - N * cos, y = r * c * Math.sin(l), z = (1 - E2) * (r * s - N * sin);
    const north = cos * z - sin * x, h = Math.sqrt(y * y + north * north), chord = Math.sqrt(x * x + y * y + z * z);
    if (!h) return { e: 0, n: 0 };
    const k = (2 * N * Math.asin(Math.min(1, chord / (2 * N)))) / h; // 弧の長さ÷接平面の長さ
    return { e: y * k, n: north * k };
  };
}
const up = (ref, p) => (p.alt == null || ref.alt == null ? null : p.alt - ref.alt);
const enu = (ref, p) => ({ ...level(ref)(p.lat, p.lon), u: up(ref, p) });

/* 平均位置と，そこからのずれ．refがあれば，refからのずれ．経度180°をまたいでもよい．lonとlatは同じ長さで，nullを含まない */
function around(lat, lon, ref) {
  const at = { lat: mean(lat), lon: diffDeg(circMean(lon), 0) };
  if (at.lon == null) return null;
  const f = level(ref || at), e = new Float64Array(lat.length), n = new Float64Array(lat.length);
  for (let i = 0; i < lat.length; i++) { const d = f(lat[i], lon[i]); e[i] = d.e; n[i] = d.n; }
  return { at, e, n };
}
const placed = (pos) => pos.filter((p) => p.lat != null && p.lon != null);
const column = (pos, key) => pos.map((p) => p[key]);

/* refは，図の中心にする位置 {lat, lon}．なければ平均の位置 */
function scatter(pos, ref = null) {
  const p = placed(pos), a = around(column(p, 'lat'), column(p, 'lon'), ref);
  if (!a) return null;
  const c = { ...a.at, alt: mean(column(p, 'alt')) }, pts = p.map((x, i) => ({ t: x.t, e: a.e[i], n: a.n[i], u: up(c, x), q: x.q }));
  const h = pts.map(({ e, n }) => Math.hypot(e, n));
  return { n: p.length, ...c, pts, r50: percentile(h, 50), r95: percentile(h, 95) };
}
function avgPos(pos) {
  const p = placed(pos), a = around(column(p, 'lat'), column(p, 'lon'));
  if (!a) return null;
  const alt = column(p, 'alt'), { q } = p[0];
  return { ...a.at, alt: mean(alt), n: p.length, se: sd(a.e), sn: sd(a.n), su: sd(alt), q: p.every((x) => x.q === q) ? q : null };
}
function twoPoint(a, b) {
  if (!a || !b) return null;
  const { e, n, u } = enu(a, b), h = Math.hypot(e, n), s = [a.se, a.sn, b.se, b.sn];
  return { e, n, u, h, d: u == null ? null : Math.hypot(h, u), az: h ? wrap(Math.atan2(e, n) / RAD) : null, sh: s.includes(null) ? null : Math.hypot(...s) };
}

/* ---- 静止試験 ---- */
const ITEMS = [['hdg', '方位', '°'], ['pitch', 'ピッチ', '°'], ['len', '基線長', 'm'], ['e', '東西', 'm'], ['n', '南北', 'm'], ['u', '高さ', 'm']];

const DAY = 86400e3;
const LONG = 3000; // ms．これ以上届かなければ，途切れている．ログの再生は，ここまで縮める（source.jsのPlan）
/* 前の回からの間隔．何行かまとまって届いても数え違えないように，受信機の時刻で測る．
   受信機の時刻がない回，時刻が戻った回，途切れていないのに3秒を超えて進んだ回（時刻の飛び）は，届いた時刻で測る */
function step(t0, u0, t, u) {
  const came = t - t0, by = (((u - u0) % DAY) + DAY) % DAY;
  return u0 !== null && u !== null && by <= (came < LONG ? came + LONG : DAY / 2) ? by : came;
}
/* ログの再生が縮めた長さ[ms]．0.5秒までの差は，届くまでの遅れの違い */
function shrunk(times, clocks) {
  let sum = 0;
  for (let i = 1; i < times.length; i++) {
    const came = times[i] - times[i - 1], more = step(times[i - 1], clocks[i - 1], times[i], clocks[i]) - came;
    if (came >= LONG && more > 500) sum += more;
  }
  return sum;
}
/* 抜けた回数．timesは届いた時刻，clocksは受信機の時刻 */
function gaps(times, clocks, from, to) {
  const n = times.length, ms = new Float64Array(Math.max(0, n - 1));
  for (let i = 1; i < n; i++) ms[i - 1] = step(times[i - 1], clocks[i - 1], times[i], clocks[i]);
  const period = percentile(ms, 50), lost = (x, usual = period) => (x > 1.5 * usual ? Math.round(x / period) - 1 : 0);
  if (!period) return 0;
  // 始めと終わりの無音は，届いた時刻で測る．欠落がなくても，これだけあいたことがある長さまでは，抜けたとみない．
  // 115200 bpsでは，衛星の行が続く間，次の行が0.2〜0.3秒遅れて届く
  let s = 0, pause = period;
  ms.forEach((x, i) => { const k = lost(x); if (k) s += k; else pause = Math.max(pause, times[i + 1] - times[i]); });
  return s + lost(times[0] - from, pause) + lost(to - times[n - 1], pause);
}
/* 平均，σ，最大の偏り */
function spread(v, circle) {
  const m = circle ? circMean(v) : mean(v), off = new Float64Array(m == null ? 0 : v.length);
  let max = 0;
  for (let i = 0; i < off.length; i++) {
    off[i] = circle ? diffDeg(v[i], m) : v[i] - m;
    max = Math.max(max, Math.abs(off[i]));
  }
  return { mean: m, sd: sd(off), max: off.length ? max : null };
}
class Static {
  constructor() { this._clear(null); }
  /* 値は項目ごとの数の列でためる（1時間20 Hzで約6 MB） */
  _clear(t) {
    Object.assign(this, { on: false, _from: t, _to: t, _gga: null, _hdg: null, _tg: [], _ug: [], _th: [], _uh: [], _q: new Set(), _v: { hdg: [], pitch: [], len: [], lat: [], lon: [], alt: [], ell: [] } }); // 高さは，途中で基準を替えても混ざらないように，両方をためる
  }
  start(t) { this._clear(t); this.on = true; }
  stop(t) { if (this.on) { this.on = false; this._to = t; } }
  /* 行が届くたびに呼ぶ．届いた直後の rx.utc(t) は，その行に書かれた受信機の時刻になる */
  add(rx) {
    if (!this.on) return;
    const v = this._v, { gga, hdg } = rx, clock = (t) => (rx.utc ? rx.utc(t) : null);
    if (gga && gga !== this._gga && gga.t >= this._from) {
      this._tg.push(gga.t);
      this._ug.push(clock(gga.t));
      if (gga.lat != null && gga.lon != null) {
        v.lat.push(gga.lat);
        v.lon.push(gga.lon);
        this._q.add(gga.q);
        if (gga.alt != null) v.alt.push(gga.alt);
        if (rx.ell != null) v.ell.push(rx.ell);
      }
    }
    if (hdg && hdg !== this._hdg && hdg.t >= this._from) {
      this._th.push(hdg.t);
      this._uh.push(clock(hdg.t));
      if (hdg.ok) for (const key of ['hdg', 'pitch', 'len']) if (hdg[key] != null) v[key].push(hdg[key]);
    }
    this._gga = gga;
    this._hdg = hdg;
  }
  result(t, height = 'alt') {
    const to = this.on ? t : this._to, { hdg, pitch, len, lat, lon } = this._v, a = around(lat, lon);
    const v = { hdg, pitch, len, e: a ? a.e : [], n: a ? a.n : [], u: this._v[height] };
    const lost = [[this._th, this._uh], [this._tg, this._ug]].map(([times, clocks]) => times.length + gaps(times, clocks, this._from, to)); // 届くはずだった回数
    const items = ITEMS.map(([key, label, unit], i) => {
      const s = spread(v[key], key === 'hdg'), n = v[key].length;
      return { key, label, unit, n, ...s, mean: key === 'e' || key === 'n' ? null : s.mean, miss: lost[i < 3 ? 0 : 1] - n };
    });
    const cut = Math.max(shrunk(this._th, this._uh), shrunk(this._tg, this._ug));
    return { on: this.on, dur: (Math.max(0, to - this._from) + cut) / 1000, lat: a && a.at.lat, lon: a && a.at.lon, q: this._q.size === 1 ? [...this._q][0] : null, items };
  }
}

/* ---- CSV ---- */
const fix = (v, digits) => (v == null ? '' : v.toFixed(digits));
const angle = (v) => (v == null ? '' : UNITS.value('heading', Math.round(v * 1e4) / 1e4, 4)); // 小数4桁へは四捨五入．359.99996°を360.0000と書かない
const length = (v) => UNITS.value('length', v, 4);
const KIND = '解（0なし 1単独 2DGNSS 4Fix 5Float）';
/* 先頭のBOMは，Excelで日本語が化けないようにするため．区切りや引用符が入りうるのは，受信元の名前（ログの名前）だけ */
const csv = (rows) => '\ufeff' + rows.map((r) => r.join(UNITS.separator()) + '\r\n').join('');
const from = (source) => (source ? [['受信元', UNITS.cell(source, null, UNITS.separator())]] : []);
/* どちらのCSVも，単位と高さの基準は，UNITS.forCsv の中のもの．高さは，結果を作るときに同じ基準（UNITS.heightKey）を渡しておく */
const KINDS = { hdg: ['heading', '°'], pitch: ['pitch', '°'], u: ['height', 'm'] }; // 項目の種類と，はじめの単位．ほかは長さ
/* 項目ごとに1行．緯度と経度は平均位置．解は，位置を出したGGAのもので，途中で変わったら「混在」 */
const staticCsv = (r, source) => UNITS.forCsv(() => {
  const row = (label, unit, x, digits) => [label, unit, x.n, fix(x.mean, digits), fix(x.sd, digits), fix(x.max, digits), fix(x.miss, 0), fix(r.dur, 1)];
  const item = (x) => {
    const [kind, unit] = KINDS[x.key] || ['length', 'm'], put = kind === 'length' ? length : (v) => fix(v, 4);
    return [kind === 'height' && UNITS.heightKey() === 'ell' ? UNITS.name('height') : x.label, UNITS.column(kind, `[${unit}]`).slice(1, -1), x.n, kind === 'heading' ? angle(x.mean) : put(x.mean), put(x.sd), put(x.max), fix(x.miss, 0), fix(r.dur, 1)];
  };
  const { n } = r.items.find((x) => x.key === 'e');
  return csv([...from(source), ['項目', '単位', '点数', '平均', 'σ', '最大の偏り', '欠落 [回]', '経過時間 [s]'],
    ...r.items.map(item), row('緯度', '°', { n, mean: r.lat }, 9), row('経度', '°', { n, mean: r.lon }, 9), [KIND, '', n, r.q ?? (n ? '混在' : ''), '', '', '', fix(r.dur, 1)]]);
});
const TWO = [['e', '東西 [m]', 'length'], ['n', '南北 [m]', 'length'], ['u', '高さ [m]'], ['h', '水平距離 [m]', 'length'], ['d', '距離 [m]', 'length'], ['az', '方位 [°]', 'heading'], ['sh', '水平σ [m]', 'length']];
const POINT = [['点'], ['点数'], [KIND], ['緯度 [°]'], ['経度 [°]'], ['標高 [m]', 'height'], ['東西σ [m]', 'length'], ['南北σ [m]', 'length'], ['高さσ [m]']];
/* pointsは，2点の平均位置 {a, b} */
const twoPointCsv = (r, source, points) => UNITS.forCsv(() => {
  const row = (name, p) => [name, p.n, p.q ?? '混在', fix(p.lat, 9), fix(p.lon, 9), fix(p.alt, 4), length(p.se), length(p.sn), fix(p.su, 4)];
  return csv([...from(source), TWO.map(([, label, kind]) => UNITS.column(kind, label)), TWO.map(([key, , kind]) => (kind === 'heading' ? angle(r[key]) : kind ? length(r[key]) : fix(r[key], 4))),
    ...(points ? [[], POINT.map(([label, kind]) => UNITS.column(kind, label)), row('A', points.a), row('B', points.b)] : [])]);
});

const api = { mean, sd, circMean, circSd, unwrap, diffDeg, percentile, enu, scatter, avgPos, twoPoint, Static, staticCsv, twoPointCsv };
if (typeof module !== 'undefined') module.exports = api; else root.STATS = api;
})(this);
