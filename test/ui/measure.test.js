// 静止試験，2点の差，位置の散らばり，CSV．統計（STATS）は偽物に差し替え，渡したものと，表に出たものを見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const { open, sleep } = require('./_page.js');

const FAKE = `
window.calls = [];
const ITEMS = [['hdg', '方位', '°', 144.25, 0.2134, 0.61], ['pitch', 'ピッチ', '°', -0.0001, 0.4, 1.2], ['len', '基線長', 'm', 0.50012, 0.00118, 0.0036], ['e', '東西', 'm', null, 0.31, 0.9], ['n', '南北', 'm', null, 0.42, 1.1], ['u', '高さ', 'm', 86.4321, 0.8, 2.5]];
STATS.Static = class { constructor() { this.n = 0; } start(t) { this.on = true; this.n = 0; this.from = t; calls.push(['start', t]); } stop(t) { this.on = false; this.to = t; calls.push(['stop', t]); } add(rx) { this.n++; this.rx = rx; }
  result(t) { calls.push(['result', t]); const to = this.on ? t : this.to; return { on: this.on, dur: (to - this.from) / 1000, lat: 35.29519651, lon: 136.2461007, q: window.kind === undefined ? 1 : window.kind, items: ITEMS.map(([key, label, unit, mean, sd, max]) => ({ key, label, unit, n: this.n, mean, sd, max, miss: 2 })) }; } };
window.args = []; // CSVに渡したもの
STATS.staticCsv = (r, ...more) => { args.push(more); return '\\ufeff静止' + r.dur; };
window.given = []; // avgPos に渡した点
STATS.avgPos = (pos) => { given.push(pos.map((p) => ({ ...p }))); const m = (k) => pos.reduce((s, p) => s + p[k], 0) / pos.length; return pos.length ? { lat: m('lat'), lon: m('lon'), alt: m('alt'), n: pos.length, se: 0.01, sn: 0.02, su: 0.03, q: pos.every((p) => p.q === pos[0].q) ? pos[0].q : null } : null; };
STATS.twoPoint = (a, b) => (a && b ? { e: 1.5, n: -2, u: b.alt - a.alt, h: 2.5, d: 2.6926, az: 143.1301, sh: 0.0316 } : null);
STATS.twoPointCsv = (r, ...more) => { args.push(more); return '\\ufeff差' + r.h; };
window.spreads = 0;
STATS.scatter = (pos) => { spreads++; return pos.length ? { n: pos.length, lat: pos[0].lat, lon: pos[0].lon, alt: pos[0].alt, pts: pos.map((p, i) => ({ t: p.t, q: p.q, e: i, n: 0, u: 0 })), r50: 0.385, r95: 1.258 } : null; };
window.gga = (min, alt, q = 1) => UM.nmea('GNGGA,030001.00,35' + min + ',N,13614.76596200,E,' + q + ',27,0.6,' + alt + ',M,37.1,M,,');
window.pos = (min, alt, q) => src.lines([gga(min, alt, q)], 200);`;
const API = `${FAKE}
window.saved = []; window.src = hand();
window.api = { load: async () => ({}), save: async () => ({ ok: true, error: '' }), ports: async () => [], info: async () => ({}), save_file: async (name, text) => { saved.push([name, text]); return { ok: true, path: 'C:/' + name, text: '', error: '' }; }, open_file: async () => ({ ok: true, path: 'C:/log/a.log', text: 'x', error: '' }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
SRC.log = (text, name) => (window.log = Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 100, playing: true, ended: false }, pause() {}, seek() { log.t += 5000; } }));
APP.boot({ source: src, api });`;
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: API }); p = ui.page; await p.locator('#p-nav').waitFor(); });
after(() => ui.close());
const ev = (fn, arg) => p.evaluate(fn, arg);
const table = (sel) => p.locator(`${sel} tr`).evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)));
const until = async (what, fn) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await sleep(50); } A.fail(what); };
const cell = (id, i = 1) => p.locator(`#p-twopoint [data-help="twopoint.${id}"] td`).nth(i).textContent();
const menu = async (i, name) => { await p.locator('#menu span').nth(i).click(); await p.locator('.pop').getByText(name, { exact: true }).click(); };
const press = (id) => p.click(`[data-help="${id}"]`);

test('静止試験：メニューから出し，開始から停止までを表にする', async () => {
  await menu(4, '静止試験');
  await ev(() => src.feed('ok', 1));
  await sleep(150);
  A.equal((await table('#static'))[1].join(), '方位,—,—,—,°,—,—');
  A.equal(await p.locator('[data-help="static.stop"]').isDisabled(), true);
  A.equal(await p.locator('[data-help="static.csv"]').isDisabled(), true);
  await press('static.start');
  A.deepEqual(await ev(() => calls.filter((c) => c[0] === 'start')[0]), ['start', await ev(() => APP.t)]);
  await ev(() => src.feed('ok', 61));
  // 1秒に1回まで計算する
  await until('経過時間', async () => (await p.locator('[data-help="static.dur"] b').textContent()) === '0:01:01');
  const lines = await ev(() => APP.rx.lines);
  const n = await ev(() => calls.filter((c) => c[0] === 'result').length);
  await sleep(2050);
  const more = (await ev(() => calls.filter((c) => c[0] === 'result').length)) - n;
  A.ok(more >= 1 && more <= 3, String(more));
  await press('static.stop');
  A.deepEqual((await ev(() => calls.filter((c) => c[0] === 'stop')))[0], ['stop', await ev(() => APP.t)]);
  const got = await table('#static'), count = got[1][5];
  A.ok(+count > 61 * 15 && +count <= lines, count); // 届いた行のたびに渡す
  A.deepEqual(got, [['項目', '平均', 'σ', '最大の偏り', '単位', '点数', '欠落'], ['方位', '144.250', '0.213', '0.610', '°', count, '2'], ['ピッチ', '0.000', '0.400', '1.200', '°', count, '2'], ['基線長', '0.5001', '0.0012', '0.0036', 'm', count, '2'],
    ['東西', '—', '0.3100', '0.9000', 'm', count, '2'], ['南北', '—', '0.4200', '1.1000', 'm', count, '2'], ['高さ', '86.4321', '0.8000', '2.5000', 'm', count, '2']]);
  A.deepEqual(await table('#static + table'), [['平均緯度', '35.29519651', '°'], ['平均経度', '136.24610070', '°'], ['解', '単独測位', '']]);
  const quality = () => p.locator('#p-static [data-help="static.quality"] td').first().textContent();
  await ev(() => { window.kind = null; });
  await press('static.start');
  await ev(() => src.feed('ok', 1));
  await until('混在', async () => (await quality()) === '混在'); // 測っている間に，解の種類が変わった
  await ev(() => { window.kind = 4; });
  await until('Fixだけ', async () => (await quality()) === 'RTK Fix');
  await press('static.stop');
  await ev(() => { delete window.kind; calls.length = 0; });
  await press('static.start');
  await ev(() => src.feed('ok', 61));
  await press('static.stop');
  await press('static.csv');
  const [name, text] = await ev(() => saved.pop());
  A.match(name, /^um982_static_\d{8}_\d{6}_sim\.csv$/); // 偽の値は，名前でも分かる
  A.equal(text, '\ufeff静止61');
  A.deepEqual(await ev(() => args.pop()), ['偽データ']);
});
test('静止試験：枠を閉じていても続く', async () => {
  await press('static.start');
  await ev(() => src.feed('ok', 1));
  await menu(5, '静止試験');
  A.equal(await p.locator('#p-static').isVisible(), false);
  await ev(() => src.feed('ok', 4));
  await menu(5, '静止試験');
  await until('続き', async () => (await p.locator('[data-help="static.dur"] b').textContent()) === '0:00:05');
  A.ok(+(await table('#static'))[1][5] > 5 * 14);
  await menu(5, '静止試験');
});
test('2点の差：押してから届いた，測位できた点だけを渡す', async () => {
  await menu(4, '2点の差');
  await ev(() => { given.length = 0; pos('17.70', '86.0'); });
  await sleep(150);
  A.equal(await cell('lat'), '—');
  await press('twopoint.startA');
  A.equal(await p.locator('[data-help="twopoint.startB"]').isDisabled(), true); // 2点を同時には測らない
  // 測位なし，GGAではない行，同じ周期の別の行は数えない
  await ev(() => { pos('17.71', '87.0'); src.lines([UM.nmea('GNRMC,030001.00,A,,,,,2.0,,271226,,,A')]); src.lines([UM.nmea('GNGGA,030001.00,,,,,0,00,9999.0,,,,,,')]); pos('17.73', '88.0'); });
  await press('twopoint.stopA');
  await ev(() => pos('17.90', '99.0')); // 止めたあと
  const deg = (min) => 35 + min / 60;
  let got = await ev(() => given.filter((g) => g.length).at(-1));
  A.deepEqual(got.map((g) => [+g.lat.toFixed(9), g.alt, g.q]), [[+deg(17.71).toFixed(9), 87, 1], [+deg(17.73).toFixed(9), 88, 1]]);
  A.deepEqual([await cell('count'), await cell('quality'), await cell('lat'), await cell('alt'), await cell('su'), await cell('h')], ['2', '単独測位', deg(17.72).toFixed(8), '87.5000', '0.0300', '—']);
  A.equal(await p.locator('[data-help="twopoint.csv"]').isDisabled(), true);
  await press('twopoint.startB');
  await ev(() => { pos('17.80', '90.0', 4); pos('17.80', '91.0', 5); });
  await until('測っている間も出る', async () => (await cell('count', 2)) === '2');
  await press('twopoint.stopB');
  A.equal(await cell('quality', 2), '混在');
  const want = { e: '1.5000', n: '-2.0000', u: '3.0000', h: '2.5000', d: '2.6926', az: '143.130', sh: '0.0316' };
  for (const [k, v] of Object.entries(want)) A.equal(await cell(k), v, k);
  await press('twopoint.csv');
  const [name, text] = await ev(() => saved.pop());
  A.match(name, /^um982_twopoint_\d{8}_\d{6}_sim\.csv$/);
  A.equal(text, '\ufeff差2.5');
  const [from, { a, b }] = await ev(() => args.pop());
  A.deepEqual([from, a.n, a.alt, a.q, b.n, b.alt, b.q], ['偽データ', 2, 87.5, 1, 2, 90.5, null]);
});
test('ログの位置を移しても，測り終えた点は残る．別の受信元の値とは混ぜない', async () => {
  await menu(0, 'ログを開く');
  await until('再生', () => ev(() => APP.link.kind === 'log' && APP.link.state === 'open'));
  A.deepEqual([await cell('count'), await cell('h')], ['—', '—']); // デモで測った点は捨てる
  await ev(() => { window.src = log; pos('17.70', '86.0'); });
  await press('twopoint.startA');
  await ev(() => pos('17.71', '87.0'));
  await press('twopoint.stopA');
  await press('twopoint.startB');
  await ev(() => { pos('17.72', '87.0'); APP.act('seek', 0.5); pos('17.75', '90.0'); }); // 測っている途中で移したら，そこで終わり
  await sleep(150);
  A.deepEqual([await cell('count'), await cell('count', 2)], ['1', '1']);
  A.equal(await p.locator('[data-help="twopoint.startB"]').isDisabled(), false);
});
test('位置の散らばり：計算は毎秒1回まで．表，点のヒント，統計の消去', async () => {
  await ev(() => { APP.act('layout', 'corr'); pos('17.71', '87.25', 4); pos('17.72', '87.25', 1); });
  await until('点数', async () => (await table('#spread + table'))[2][1] === '3'); // 移したあとの1点を含む
  A.deepEqual((await table('#spread + table')).map((r) => r.slice(1)), [['0.385', 'm'], ['1.258', 'm'], ['3', ''], ['35.29583333', '°'], ['136.24609937', '°'], ['90.00', 'm']]);
  const n = await ev(() => spreads);
  await ev(async () => { for (let i = 0; i < 20; i++) { pos('17.7' + (i % 9), '87.0', 1); await new Promise((r) => setTimeout(r, 50)); } });
  A.ok((await ev(() => spreads)) - n <= 2, '毎秒1回まで');
  // 中心（平均位置）から東へ1つずつ．2つ目の点の上に乗せる
  await ev(() => { APP.act('clear'); });
  await until('消えた', async () => (await table('#spread + table'))[2][1] === '0');
  await ev(() => { pos('17.71', '87.0', 5); pos('17.71', '87.0', 5); });
  await until('2点', async () => (await table('#spread + table'))[2][1] === '2');
  const b = await p.locator('#p-scatter canvas').boundingBox(), R = Math.min(b.width, b.height) / 2 - 16;
  await p.mouse.move(b.x + b.width / 2 + R, b.y + b.height / 2); // 一番外の点は，一番外の円の上
  await p.locator('#tip').waitFor();
  const tip = await p.locator('#tip tr').evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)));
  A.deepEqual(tip, [['東西', '1.000 m'], ['南北', '0.000 m'], ['解', 'RTK Float']]);
  A.equal(await p.locator('#tip b').textContent(), await ev(() => `${UM.hms(APP.rx.utc(APP.rx.pos[1].t))} UTC`));
});
test('位置の散らばり：目盛りの数字は，円とも点とも重ならない．1点だけなら50%と95%は—', async () => {
  const words = () => ev(async () => { // 散らばりの図に書いた文字の場所．{文字:[左,上,右,下]}
    const real = CanvasRenderingContext2D.prototype.fillText, out = {};
    CanvasRenderingContext2D.prototype.fillText = function (s, x, y) {
      if (this.canvas.closest('#p-scatter')) { const m = this.measureText(s); out[s] = [x - m.actualBoundingBoxLeft, y - m.actualBoundingBoxAscent, x + m.actualBoundingBoxRight, y + m.actualBoundingBoxDescent]; }
      return real.call(this, s, x, y);
    };
    pos('17.71', '87.0', 5);
    await new Promise((r) => setTimeout(r, 1300));
    CanvasRenderingContext2D.prototype.fillText = real;
    return out;
  });
  await ev(() => APP.act('clear'));
  await until('消えた', async () => (await table('#spread + table'))[2][1] === '0');
  await words();
  A.deepEqual((await table('#spread + table')).map((r) => r[1]).slice(0, 3), ['—', '—', '1']);
  await ev(() => { for (let i = 0; i < 30; i++) pos('17.71', '87.0', [4, 5, 2, 1, 6][i % 5]); });
  for (const [width, height] of [[1440, 860], [1366, 768], [1280, 720], [911, 512]]) {
    // 毎秒の計算の直後に大きさを変える．次の計算を待たずに，図が枠に合う（合わないと，下の表に重なる）
    const last = await ev(() => spreads);
    await until('計算した', () => ev((n) => spreads > n, last));
    await p.setViewportSize({ width, height });
    await sleep(400);
    const off = await ev(() => { const [a, b] = ['#spread canvas', '#spread'].map((q) => document.querySelector(q).getBoundingClientRect()); return Math.max(...['left', 'top', 'right', 'bottom'].map((k) => Math.abs(a[k] - b[k]))); });
    A.ok(off < 1, `${width}×${height}　図が枠から${off} pxずれる`);
    const got = await words(), box = await p.locator('#p-scatter canvas').boundingBox(), n = await ev(() => APP.rx.pos.length);
    // 偽の点は，中心から東へ1 mずつ．一番外の円は，n−1 m以上で，間隔の3〜5倍
    const beside = (name) => { const [, t, r] = got[name], [s] = Object.entries(got).filter(([s, q]) => / m$/.test(s) && q[0] >= r && q[0] <= r + 8 && Math.abs(q[1] - t) < 4).map(([s]) => s); return parseFloat(s); }; // すぐ右に書いた値
    const step = beside('円の間隔'), most = beside('外側の円');
    A.ok(most >= n - 1 && most < n - 1 + step && [3, 4, 5].includes(most / step), `${n}点　間隔${step}　外側${most}`);
    const R = Math.min(box.width / 2 - 20, box.height / 2 - 16), cx = box.width / 2, cy = box.height / 2;
    for (const [s, [l, t, r, b]] of Object.entries(got)) {
      A.ok(l >= 4 && t >= 1 && r <= box.width - 4 && b <= box.height - 1, `${width}×${height}　${s}が端に近い ${[l, t, r, b].map(Math.round)}`);
      const near = Math.hypot(Math.max(l - cx, 0, cx - r), Math.max(t - cy, 0, cy - b));
      A.ok(near >= R + 1, `${width}×${height}　${s}が一番外の円に重なる ${near.toFixed(1)} < ${R}`);
    }
    const all = Object.entries(got);
    all.forEach(([s, a], i) => { for (const [q, b] of all.slice(i + 1)) A.ok(a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3], `${width}×${height}　${s}と${q}が重なる`); });
  }
  await p.setViewportSize({ width: 1440, height: 860 });
});
test('2点の差：初めの大きさで，送らずに全部の行が見える', async () => {
  await ev(() => APP.act('show', 'twopoint'));
  await sleep(200);
  const b = await p.locator('#p-twopoint > div').evaluate((n) => [n.scrollHeight, n.clientHeight, n.scrollWidth, n.clientWidth]);
  A.ok(b[0] <= b[1] && b[2] <= b[3], String(b));
});
test('CSVで書き出す：再生中は，ログの全部の行', async () => {
  await ev(() => { log.rows = async () => [{ utc: 0, q: 4, lat: 35.5 }]; });
  await menu(0, 'CSVで書き出す');
  await until('保存', () => ev(() => saved.length));
  const [name, text] = await ev(() => saved.pop());
  A.equal(name, 'a.csv'); // ログの名前（a.log）から作る．いつのデータか分かるように
  const lines = text.split('\r\n');
  A.equal(lines.length, 3);
  A.match(lines[0], /^\ufeffUTC,/);
  A.match(lines[1], /^00:00:00\.000,4,35\.500000000,/);
});
test('2点の差：別のログを開いても，結果は消える', async () => {
  const load = async (path) => { await ev((x) => { const real = api.open_file; api.open_file = async (k) => { api.open_file = real; return { ...(await real(k)), path: `C:/log/${x}` }; }; }, path); await menu(0, 'ログを開く'); await until(path, () => ev((x) => APP.link.name === x && APP.link.state === 'open', path)); };
  await load('b.log');
  await ev(() => { window.src = log; APP.act('show', 'twopoint'); pos('17.70', '86.0'); });
  await press('twopoint.startA');
  await ev(() => pos('17.71', '87.0'));
  await press('twopoint.stopA');
  await press('twopoint.startB');
  await ev(() => pos('17.72', '87.0'));
  await press('twopoint.stopB');
  await sleep(150);
  A.deepEqual([await cell('count'), await cell('count', 2)], ['1', '1']);
  await load('c.log');
  await sleep(150);
  A.deepEqual([await cell('count'), await cell('count', 2), await cell('h')], ['—', '—', '—']);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
