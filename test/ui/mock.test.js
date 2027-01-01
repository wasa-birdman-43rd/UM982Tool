// 見本との照合：docs/ui/mock.html が作る受信文字列を，今の画面にもそのまま流し，並べて比べる．期待値は見本
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { open, sleep, pixels } = require('./_page.js');

const HTML = path.join(__dirname, '../../docs/ui/mock.html'), BLUE = [0, 80, 180], WHITE = [255, 255, 255];
const KEEP = path.join(__dirname, '../../artifacts/mock'); // 違ったときに，見本と今の画面を残す所
let ui, p, mock, want, got, marks, shots;
before(async () => {
  ui = await open({ size: [1440, 860], boot: "window.src = hand('serial', 'COM3'); APP.boot({ source: src });" });
  p = ui.page;
  mock = await ui.browser.newPage({ viewport: { width: 1440, height: 860 } });
  // 見本の乱数を決まった並びにし，流した行を控える
  await mock.route('**/mock.html', (r) => r.fulfill({ contentType: 'text/html', body: fs.readFileSync(HTML, 'utf8')
    .replace('rx.feed(l,t)', '(rec.push([t,l]),rx.feed(l,t))').replace('let t=1e4;', 'let s=7;Math.random=()=>(s=(s*16807)%2147483647)/2147483647;window.rec=[];let t=1e4;') }));
  await mock.goto(pathToFileURL(HTML).href);
  const lines = await mock.evaluate(() => window.rec);
  A.ok(lines.length > 2000, '見本の行を控えられない');
  await p.evaluate((rec) => {
    window.stroked = [];
    const real = CanvasRenderingContext2D.prototype.strokeRect;
    CanvasRenderingContext2D.prototype.strokeRect = function (x, y, w, h) { if (this.canvas.closest('#p-sky')) stroked.push([x + w / 2, y + h / 2]); return real.call(this, x, y, w, h); };
    let i = 0;
    for (let t = 10050; t <= 74000; t += 50) { const now = []; while (i < rec.length && rec[i][0] === t) now.push(rec[i++][1]); src.onLines(now, t); }
    APP.act('base', 0.5);
  }, lines);
  await sleep(300);
  shots = { want: await mock.screenshot(), got: await p.screenshot() };
  want = await pixels(p, shots.want);
  got = await pixels(p, shots.got);
  marks = await p.evaluate(() => stroked.slice(-APP.rx.live('m', APP.t).length));
});
after(() => ui.close());

/* 見本と同じはずの場所．[x, y, 幅, 高さ]．字の端のぼけの差だけ（0.5%まで）を許す */
const AREAS = {
  メニュー: [0, 0, 1440, 22], 'メッセージの木（見本にしかない行の前まで）': [4, 58, 264, 344], '診断の見出しと項目の列': [4, 644, 88, 162], '診断の処置': [4, 806, 264, 28],
  衛星レベル: [272, 58, 760, 222], '時系列の図（受信強度は，見本が同じ値を繰り返して段にするので除く）': [273, 305, 730, 250], '時系列の目盛りの数字': [272, 305, 53, 353],
  コンソールの行: [272, 683, 824, 127], '衛星配置の左下の「□ 主のみ」': [1101, 536, 60, 22], 方位の図: [1100, 58, 211, 262], 方位の値: [1311, 79, 124, 182], 測位: [1100, 564, 336, 270],
};
for (const [name, [x0, y0, w, h]] of Object.entries(AREAS)) {
  test(`${name}：見本と同じ`, () => {
    let n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const a = want.at(x, y), b = got.at(x, y); if (a.some((v, i) => Math.abs(v - b[i]) > 64)) n++; }
    if (n > w * h * 0.005) { fs.mkdirSync(KEEP, { recursive: true }); for (const k in shots) fs.writeFileSync(path.join(KEEP, `${k}.png`), shots[k]); }
    A.ok(n <= w * h * 0.005, `${n}画素（${((100 * n) / w / h).toFixed(2)}%）違う`);
  });
}
/* その列にある，色がちょうどcの行 */
const rows = (img, x, y0, y1, c) => { const out = []; for (let y = y0; y < y1; y++) if (img.at(x, y).every((v, i) => v === c[i])) out.push(y); return out; };
test('目盛りと区切りの線：位置と色が見本と同じ', () => {
  for (const [name, x, y0, y1, c, n] of [['衛星レベルの横線', 305, 80, 279, [0xd9, 0xd9, 0xd9], 6], ['時系列の横線', 326, 305, 640, [0xd9, 0xd9, 0xd9], 17], ['段の区切り', 300, 305, 640, [0xa0, 0xa8, 0xb5], 3]]) {
    const a = rows(want, x, y0, y1, c);
    A.ok(a.length >= n - 3 && a.length <= n, `${name} 見本 ${a.length}本`); // グラフの線に隠れるものがある
    A.deepEqual(rows(got, x, y0, y1, c), a, name);
  }
});
test('衛星配置：印の位置は見本から半画素以内．枠は青，中は，主副ともが青，主のみが白', async () => {
  const list = await mock.evaluate(() => [...document.querySelectorAll('#sk rect')].map((r) => [+r.getAttribute('x') + 4, +r.getAttribute('y') + 4, r.getAttribute('fill') === '#fff']));
  A.equal(marks.length, list.length);
  marks.forEach(([x, y], i) => A.ok(Math.abs(x - list[i][0]) <= 0.51 && Math.abs(y - list[i][1]) <= 0.51, `${i}：${x},${y} 見本 ${list[i]}`));
  // ほかの印に隠れないものの色
  const alone = list.map((a, i) => [marks[i], a[2], list.every((b, j) => i === j || Math.hypot(a[0] - b[0], a[1] - b[1]) > 14)]).filter((a) => a[2]);
  A.ok(alone.some((a) => a[1]) && alone.some((a) => !a[1]));
  for (const [[x, y], hollow] of alone) {
    const cx = 1101 + Math.floor(x), cy = 345 + Math.floor(y);
    for (const [dx, dy] of [[-4, 0], [4, 0], [0, -4], [0, 4]]) A.deepEqual(got.at(cx + dx, cy + dy), BLUE);
    A.deepEqual(got.at(cx - 2, cy - 2), hollow ? WHITE : BLUE);
  }
});
test('衛星配置の左下の「□ 主のみ」：図の印と同じ，主アンテナの青．見本も，撮ってある画像も', async () => {
  const png = await pixels(p, fs.readFileSync(path.join(__dirname, '../../docs/ui/mock.png')));
  for (const [name, img] of [['今の画面', got], ['見本', want], ['mock.png', png]]) {
    const ink = []; // 地の白より濃い画素．字の端のぼけは，青と白の間の色になる
    for (let y = 538; y < 556; y++) for (let x = 1104; x < 1160; x++) { const c = img.at(x, y); if (Math.min(...c) < 200) ink.push(c); }
    A.ok(ink.length > 60, `${name} ${ink.length}画素`);
    for (const [r, g, b] of ink) A.ok(Math.abs((255 - g) / (255 - r) - 175 / 255) < 0.05 && Math.abs((255 - b) / (255 - r) - 75 / 255) < 0.05, `${name} ${[r, g, b]}`); // 青 #0050b4 を白に重ねた色
  }
});
test('枠，見出し，表，ステータスバー：寸法と色の値が見本と同じ', async () => {
  const look = ([sel, props]) => { const c = getComputedStyle(document.querySelector(sel)); return props.map((k) => c[k]); };
  const LINE = ['borderTopWidth', 'borderTopColor'], FONT = ['fontSize', 'lineHeight', 'color'];
  const SAME = [ // 見本の部品，今の部品，比べるもの
    ['body', 'body', ['backgroundColor', 'fontSize', 'lineHeight', 'color', 'fontFamily']], ['.p', '#p-nav', [...LINE, 'backgroundColor']],
    ['.p > h2', '#p-nav > h2', ['height', 'backgroundColor', 'borderBottomColor', 'paddingLeft', ...FONT]], ['.p.a > h2', '#p-series > h2', ['backgroundColor']], ['.p > h2 em', '.p > h2 em', FONT],
    ['#nav th', '#nav th', ['height', 'backgroundColor', 'paddingLeft', 'borderRightColor', ...FONT]], ['#nav td', '#nav td', ['height', 'textAlign', ...FONT]], ['.W td', '#diag .W td', ['backgroundColor']],
    ['#tree div', '#tree > div', ['height', ...FONT]], ['#tree .sel', '#tree .sel', ['backgroundColor', 'paddingLeft']], ['#tree .old', '#tree .g + i + .g, #tree .g', ['height']],
    ['.cb', '#layout', ['height', 'borderTopColor', 'backgroundColor', 'paddingLeft', 'paddingRight', ...FONT]], ['#tb b', '.ib', ['width', 'height']], ['#tb b.on', '.ib.on', ['backgroundColor', 'borderTopColor']],
    ['#sb span', '#sb > span', ['paddingLeft', 'borderRightColor', ...FONT]], ['#sb .x', '#sb .x', ['backgroundColor']], ['#con pre', '#raw', FONT], ['#con pre u', '#raw u', ['color', 'textDecorationLine']], ['#con p', '#cmd', [...LINE, 'height']],
  ];
  for (const [a, b, props] of SAME) A.deepEqual(await p.evaluate(look, [b, props]), await mock.evaluate(look, [a, props]), b);
});
/* 部品の中の濃い灰色（#333）の三角の，上から下までの真ん中 */
async function arrow(sel) {
  const b = await p.locator(sel).first().boundingBox(), img = await pixels(p, await p.screenshot()), at = [], x = Math.round(b.x + b.width) - 10;
  for (let y = Math.round(b.y); y < b.y + b.height; y++) for (let k = -1; k <= 1; k++) if (img.at(x + k, y).every((v) => v < 0x60)) { at.push(y); break; }
  A.ok(at.length >= 3 && at.length <= 5, `${sel} ${at}`);
  return (at[0] + at.at(-1) + 1) / 2 - (b.y + b.height / 2);
}
test('選択欄の▾：どの選択欄でも，縦の中央', async () => {
  A.ok(Math.abs(await arrow('#layout')) <= 1);
  for (const [id, sel] of [['corr', '#p-corr .pick:enabled'], ['conf', '#p-config .pick:enabled']]) {
    await p.evaluate((x) => APP.act('layout', x), id);
    await sleep(250);
    const off = await arrow(sel);
    A.ok(Math.abs(off) <= 0.75, `${id} ${off}`);
  }
  await p.evaluate(() => APP.act('layout', 'std'));
});
test('診断の列の区切り：見本から1 px以内', async () => {
  const lefts = () => [...document.querySelectorAll('#diag tr:first-child th')].map((n) => n.getBoundingClientRect().left);
  const a = await mock.evaluate(lefts), b = await p.evaluate(lefts);
  a.forEach((v, i) => A.ok(Math.abs(v - b[i]) < 1, `${b} 見本 ${a}`));
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
