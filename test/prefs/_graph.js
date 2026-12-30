/* 図の試験の道具．canvasに描いたものを，字，円，線，棒の記録で読む．graph.test.js と chart.test.js が使う */
'use strict';

/* 受信文字列 */
const heading = ({ hdg = 100, pitch = 10, len = 0.5, hs = 0.5, ps = 0.8 } = {}) => ['uni', `UNIHEADINGA,89,GPS,FINE,2451,51513000,0,0,18,11;SOL_COMPUTED,NARROW_INT,${len.toFixed(4)},${hdg.toFixed(4)},${pitch.toFixed(4)},0.0000,${hs.toFixed(4)},${ps.toFixed(4)},"999",29,25,25,21,3,01,3,f3`];
/* 北緯35度23.71分，東経136度14.77分から，北へ north [m]．子午線の曲率半径は，WGS84の a(1−e²)/(1−e²sin²φ)^1.5 */
const LAT = 35 + 23.71 / 60, LON = 136 + 14.77 / 60, E2 = 0.0066943799901413165;
const PER = 6378137 * (1 - E2) / (1 - E2 * Math.sin((LAT * Math.PI) / 180) ** 2) ** 1.5 * Math.PI / 180 / 60; // 緯度1分の長さ[m]
const gga = (q = 1, north = 0, { alt = 86.4, age = '' } = {}) => ['nmea', `GNGGA,030000.00,35${(23.71 + north / PER).toFixed(8)},N,13614.7700,E,${q},20,0.6,${alt},M,37.1,M,${age},`];
const gst = ['nmea', 'GNGST,030000.00,1.0,,,,0.3,0.4,0.9']; // 水平は0.5 m
/* 衛星．[番号, 仰角, 方位角, 強さ] の並び．GPSだけ */
const gsv = (kind, list) => ['nmea', `GP${kind},1,1,${String(list.length).padStart(2, '0')},${list.map(([id, el, az, cn]) => [String(id).padStart(2, '0'), el, String(az).padStart(3, '0'), cn].join()).join()},1`];

const put = (ui, list, ms = 0) => ui.ev(([set, t]) => src.lines(set.map(([kind, s]) => UM[kind](s)), t), [list, ms]);
/* 行の組を，ms おきに流す．前のグラフと位置は消し，衛星も古くする */
const run = (ui, sets, ms = 1000) => ui.ev(([all, gap]) => { src.lines([], 5000); APP.rx.clear(); for (const set of all) src.lines(set.map(([kind, s]) => UM[kind](s)), gap); }, [sets, ms]);
/* 1回描き直させ，その枠のcanvasに描いたものを返す．texts:[{s,x,y,align,color}]，arcs:[{r,dash,color}]，lines:[{x,y,width,dash,color}]（終わりの点），fills:[{x,y,color}]（塗った三角の頂点），rects:[{x,y,w,h,color}]，w，h */
const drawing = async (ui, pane) => {
  await ui.ev((id) => {
    const P = CanvasRenderingContext2D.prototype, canvas = document.querySelector(`#p-${id} canvas`), real = {}, out = { texts: [], arcs: [], lines: [], fills: [], rects: [], w: canvas.clientWidth, h: canvas.clientHeight };
    let path = [];
    const hook = (name, note) => { real[name] = P[name]; P[name] = function (...a) { if (this.canvas === canvas) note(this, a); return real[name].apply(this, a); }; };
    hook('clearRect', () => { for (const k of ['texts', 'arcs', 'lines', 'fills', 'rects']) out[k].length = 0; }); // 最後の1回だけを残す
    hook('fillText', (g, [s, x, y]) => s && out.texts.push({ s, x, y, align: g.textAlign, color: g.fillStyle }));
    hook('fillRect', (g, [x, y, w, h]) => out.rects.push({ x, y, w, h, color: g.fillStyle }));
    hook('beginPath', () => { path = []; });
    hook('moveTo', (g, [x, y]) => path.push({ x, y }));
    hook('lineTo', (g, [x, y]) => path.push({ x, y }));
    hook('arc', (g, [x, y, r]) => path.push({ x, y, r }));
    hook('fill', (g) => out.fills.push(...path.filter((_, i) => i % 3 === 0).map((p) => ({ ...p, color: g.fillStyle }))));
    hook('stroke', (g) => { const more = { width: g.lineWidth, dash: g.getLineDash().length > 0, color: g.strokeStyle }; for (const p of path) (p.r === undefined ? out.lines : out.arcs).push({ ...p, ...more }); });
    window.drawing = () => { Object.assign(P, real); return out; };
    PREFS.touch(['scatter.points']); // 散らばりの図は，知らせがないと1秒ごとにしか描かない
  }, pane);
  return ui.ev(async () => { const from = performance.now(); while (drew < from) await new Promise((r) => { setTimeout(r, 5); }); return drawing(); }); // drew は，終わった描画の始まり（_page.js）
};
/* 時系列の，段の縦の目盛りの字（下から）と，時間軸の字 */
const scale = async (ui) => (await drawing(ui, 'series')).texts.filter((t) => t.align === 'right').map((t) => t.s);
const axis = async (ui) => { const d = await drawing(ui, 'series'); return d.texts.filter((t) => t.y > d.h - 10).map((t) => t.s); };
const color = (ui, name) => ui.ev((n) => PLOT.COLOR[n], name);

module.exports = { heading, gga, gst, gsv, put, run, drawing, scale, axis, color, LAT, LON };
