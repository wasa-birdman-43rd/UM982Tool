// 環境設定「グラフ」と「試験」の，組み合わせと端の動き．画面は test/ui/_page.js で開く．期待値は手計算
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../../web/prefs.js');
const { start } = require('./_run.js');
const { heading, gga, gst, gsv, put, run, drawing, scale, color } = require('./_graph.js');

let ui;
before(async () => { ui = await start(); });
beforeEach(() => ui.ev(() => { for (const id of ['std', 'head', 'corr', 'conf']) { APP.act('layout', id); APP.act('layoutReset'); } APP.act('layout', 'std'); PREFS.resetAll(); }));
after(async () => { const { errors } = ui; await ui.close(); A.deepEqual(errors, []); });
const set = async (all) => { for (const [id, v] of Object.entries(all)) await ui.set(id, v); };
const refuse = (id, v) => ui.ev(([k, x]) => PREFS.set(k, x), [id, v]);
/* 塗った三角の先．[上か下か，色] ごとの数 */
const marks = (d) => Object.entries(d.fills.reduce((n, { y, color }) => { const k = `${y < d.h / 2 ? '上' : '下'} ${color}`; n[k] = (n[k] || 0) + 1; return n; }, {})).map(([k, n]) => [k, n > 1]);

test('方位：北をまたぐ範囲に，両側の値が1本の線で入る．±180°の書き方では，目盛りも負の数', async () => {
  await set({ 'graph.bands.std': ['hdg'], 'graph.y.hdg.lo': -10, 'graph.y.hdg.hi': 10 });
  await run(ui, [355, 358, 2, 5].map((hdg) => [heading({ hdg })]));
  const d = await drawing(ui, 'series'), both = await color(ui, 'both'), ys = d.lines.filter((l) => l.color === both).map((l) => l.y);
  A.equal(ys.length, 4); // 切れずに4点
  A.ok(ys.every((y, i) => !i || y < ys[i - 1]), `だんだん上がる ${ys}`);
  A.deepEqual(d.fills, []);
  A.deepEqual(await scale(ui), ['350', '0', '10']);
  await ui.set('fmt.heading', '180');
  A.deepEqual(await scale(ui), ['-10', '0', '10']);
});
test('方位：±180°で書いても，170〜190の範囲は切れない．外の値は，近い方の端に印', async () => {
  await set({ 'graph.bands.std': ['hdg'], 'graph.y.hdg.lo': 170, 'graph.y.hdg.hi': 190, 'fmt.heading': '180' });
  await run(ui, [172, 178, 182, 188].map((hdg) => [heading({ hdg })]));
  A.deepEqual(await scale(ui), ['170', '180', '-170']); // units.js の書き方で，180は180
  const both = await color(ui, 'both'), many = (deg) => Array.from({ length: 40 }, () => [heading({ hdg: deg })]);
  await run(ui, many(200));
  A.deepEqual(marks(await drawing(ui, 'series')), [[`上 ${both}`, true]]);
  await run(ui, many(160));
  A.deepEqual(marks(await drawing(ui, 'series')), [[`下 ${both}`, true]]);
});
test('方位：片方の端だけを決めても，出ている値はまとまったまま．外は▼か▲', async () => {
  await ui.set('graph.bands.std', ['hdg']);
  const swing = Array.from({ length: 50 }, (_, i) => [heading({ hdg: 126 + 24 * Math.sin(i / 4) })]), both = await color(ui, 'both'); // 102〜150°
  const see = async (all) => { await ui.ev(() => { for (const k of ['lo', 'hi']) PREFS.set(`graph.y.hdg.${k}`, null); }); await set(all); await run(ui, swing); const d = await drawing(ui, 'series'); return [d.texts.filter((t) => t.align === 'right').map((t) => +t.s), marks(d)]; };
  let [ticks, out] = await see({ 'graph.y.hdg.lo': 104 });
  A.ok(ticks.length > 1 && ticks.every((v, i) => v >= 104 && v <= 160 && (!i || v > ticks[i - 1])), `目盛り ${ticks}`);
  A.deepEqual(out, [[`下 ${both}`, true]]);
  [ticks, out] = await see({ 'graph.y.hdg.hi': 140 });
  A.ok(ticks.length > 1 && ticks.every((v, i) => v >= 90 && v <= 140 && (!i || v > ticks[i - 1])), String(ticks));
  A.deepEqual(out, [[`上 ${both}`, true]]);
  // 離れた端：全部が上に入る．北をまたぐ値も切れない
  A.deepEqual((await see({ 'graph.y.hdg.lo': 0 }))[1], []);
  await ui.ev(() => PREFS.set('graph.y.hdg.lo', -20));
  await run(ui, [355, 358, 2, 5].map((hdg) => [heading({ hdg })]));
  const ys = (await drawing(ui, 'series')).lines.filter((l) => l.color === both).map((l) => l.y);
  A.ok(ys.length === 4 && ys.every((y, i) => !i || y < ys[i - 1]), String(ys));
  await ui.ev(() => { PREFS.set('graph.y.hdg.lo', null); PREFS.set('graph.y.hdg.hi', 350); }); // 350〜360と0〜10は，上端の上に出す
  A.deepEqual(marks(await drawing(ui, 'series')).map(([k]) => k), [`上 ${both}`]);
});
test('方位：片方の端だけを決めたとき，その端が読みで内側の値は，端の近くでも消えない．0°，360°，±180°は，どの値も内側', async () => {
  await ui.set('graph.bands.std', ['hdg']);
  const both = await color(ui, 'both'), wave = (at) => Array.from({ length: 40 }, (_, i) => [heading({ hdg: (at + 2 * Math.sin(i / 4) + 360) % 360 })]);
  /* [書き方, 端, 決めた値, 方位, 全部見えるか]．方位は±2°で揺れる */
  for (const [form, side, edge, at, inside] of [
    ['360', 'lo', 0, 355, true], ['360', 'lo', 0, 5, true], ['360', 'hi', 360, 5, true], ['360', 'hi', 360, 355, true], ['180', 'lo', -180, 175, true], ['180', 'hi', 180, 185, true],
    ['360', 'lo', 0, 0, true], ['360', 'hi', 360, 0, true], ['180', 'lo', -180, 180, true], // 端をまたぐ
    ['360', 'lo', 5, 355, true], ['360', 'hi', 355, 5, true], ['360', 'lo', 350, 5, true], ['360', 'hi', 10, 355, true], ['360', 'lo', -10, 355, true],
    ['360', 'lo', 5, 358.5, true], ['360', 'hi', 350, 1.5, true], ['360', 'hi', 355, 1.5, true], ['180', 'lo', -175, 178.5, true], ['180', 'hi', 175, 181.5, true], // 端が0°，360°，±180°のすぐ内側で，値が0°，±180°をまたぐ
    ['180', 'hi', 360, 5, true], ['360', 'lo', -180, 175, true], ['360', 'lo', -10, 348, true], // 端が，目盛りの読みの範囲の外
    ['360', 'lo', 5, 2, false], ['360', 'hi', 355, 358, false],
    ['360', 'lo', 104, 100, false], ['360', 'hi', 140, 145, false], ['360', 'lo', 350, 345, false], ['180', 'lo', -170, -174, false], // 端の少し外は，▼か▲
  ]) {
    await ui.ev(() => { for (const k of ['lo', 'hi']) PREFS.set(`graph.y.hdg.${k}`, null); });
    await set({ 'fmt.heading': form, [`graph.y.hdg.${side}`]: edge });
    await run(ui, wave(at));
    const d = await drawing(ui, 'series'), ys = d.lines.filter((l) => l.color === both).map((l) => l.y), jump = Math.max(...ys.slice(1).map((y, i) => Math.abs(y - ys[i])));
    const seen = d.fills.length === 0 && ys.length > 10 && jump < d.h / 4;
    A.equal(seen, inside, JSON.stringify([form, side, edge, at, d.fills.length, ys.length, jump, d.h]));
  }
});
test('縦軸の外：主と副は，それぞれの色の印．入っている線には付かない．決めなければ出ない', async () => {
  const sat = (cn) => [[1, 10, 40, cn], [2, 40, 160, cn]], sets = Array.from({ length: 40 }, () => [gsv('GSV', sat(45)), gsv('GSVH', sat(25))]), [main, sub] = [await color(ui, 'main'), await color(ui, 'sub')];
  await ui.set('graph.bands.std', ['cn']);
  await run(ui, sets);
  A.deepEqual((await drawing(ui, 'series')).fills, []);
  await set({ 'graph.y.cn.lo': 30, 'graph.y.cn.hi': 40 });
  A.deepEqual(marks(await drawing(ui, 'series')), [[`上 ${main}`, true], [`下 ${sub}`, true]]);
  await ui.set('graph.y.cn.hi', 50);
  A.deepEqual(marks(await drawing(ui, 'series')), [[`下 ${sub}`, true]]);
});
test('縦軸の端はmのまま．目盛りの字だけが，選んだ長さの単位', async () => {
  await set({ 'graph.bands.std': ['len'], 'graph.y.len.lo': 0.4, 'graph.y.len.hi': 0.6 });
  await run(ui, [[heading({ len: 0.5 })]]);
  const spots = async () => (await drawing(ui, 'series')).texts.filter((t) => t.align === 'right').map((t) => [t.s, Math.round(t.y)]);
  const m = await spots();
  A.deepEqual(m.map(([s]) => s), ['0.4', '0.5', '0.6']);
  await ui.set('fmt.length', 'cm');
  A.deepEqual(await spots(), m.map(([, y], i) => [['40', '50', '60'][i], y]));
  await ui.set('fmt.length', 'mm');
  A.deepEqual((await spots()).map(([s]) => s), ['400', '500', '600']);
  A.equal(await ui.ev(() => PREFS.get('graph.y.len.lo')), 0.4);
});
test('縦軸の組：下端が上端以上と，方位の1周を超える幅は，入らない', async () => {
  for (const { id } of PREFS.ITEMS.filter((x) => /^graph\.y\..*\.lo$/.test(x.id))) {
    const hi = id.replace(/lo$/, 'hi'), { min, step } = PREFS.item(id), v = min + step * 50;
    await ui.set(hi, +v.toFixed(3));
    A.deepEqual(await refuse(id, +v.toFixed(3)), { ok: false, why: '下端が上端以上' }, id);
    A.equal(await ui.ev((k) => PREFS.get(k), id), null);
    A.equal((await refuse(id, +(v - step).toFixed(3))).ok, true, id);
  }
  await ui.ev(() => PREFS.resetAll());
  await ui.set('graph.y.hdg.lo', -10);
  A.deepEqual(await refuse('graph.y.hdg.hi', 350.1), { ok: false, why: '下端から上端まで360°まで' });
  A.equal((await refuse('graph.y.hdg.hi', 350)).ok, true);
});

test('段と幅の置き場所は，配置の保存の1つだけ．枠，メニュー，環境設定のどこで変えても同じ値', async () => {
  const at = () => ui.ev(() => [PREFS.get('graph.span.std'), PREFS.get('graph.bands.std').join(), document.querySelector('#p-series .lk').textContent]);
  await ui.ev(() => { window.told = []; PREFS.on((ids) => told.push(...ids)); });
  await ui.page.click('#p-series .lk');
  await ui.page.locator('.pop').getByText('5 min', { exact: true }).click();
  await ui.draw();
  A.deepEqual(await at(), [300, 'hdg,pitch,len,cn', '5 min']);
  A.ok((await ui.ev(() => told)).includes('graph.span.std')); // 開いている環境設定の窓に届く
  await ui.set('graph.span.std', 20);
  await ui.set('graph.bands.std', ['q', 'len']);
  await ui.draw();
  A.deepEqual(await at(), [20, 'q,len', '20 s']);
  A.deepEqual(await ui.ev(() => [PREFS.saved(), APP.set.layouts.std.span, APP.set.layouts.std.bands, APP.view.span]), [{}, 20, ['q', 'len'], 20]);
  // 選んでいる20 sは，枠の一覧にも出る．60 sに戻せば，元の5つ
  const list = async () => { await ui.page.click('#p-series .lk'); const s = await ui.page.locator('.pop span').allTextContents(); await ui.page.keyboard.press('Escape'); return s; };
  A.deepEqual(await list(), ['20 s', '30 s', '60 s', '2 min', '5 min', '10 min']);
  await ui.ev(() => { told.length = 0; APP.act('layoutReset'); });
  await ui.draw();
  A.deepEqual(await at(), [60, 'hdg,pitch,len,cn', '60 s']);
  A.deepEqual((await ui.ev(() => told)).filter((x) => x.startsWith('graph.')).sort(), ['graph.bands.std', 'graph.span.std']);
  A.deepEqual(await list(), ['30 s', '60 s', '2 min', '5 min', '10 min']);
});
test('開いていない配置を変えても，今の画面は動かない．枠の並びは，初めの配置のまま', async () => {
  await ui.set('graph.span.head', 120);
  await ui.draw();
  A.equal(await ui.text('#p-series .lk'), '60 s');
  const same = await ui.ev(() => { const { cols, panes, bands } = APP.set.layouts.head; APP.act('layout', 'head'); APP.act('layoutReset'); return [cols, panes, bands].map((x) => JSON.stringify(x)).join() === [APP.view.cols, APP.view.panes, APP.view.bands].map((x) => JSON.stringify(x)).join(); });
  A.equal(same, true);
  await ui.set('graph.span.corr', 30);
  await ui.ev(() => APP.act('layout', 'corr'));
  await ui.draw();
  A.equal(await ui.text('#p-series .lk'), '30 s');
});
test('配置の保存に，知らない段や，使えない幅があっても，残りで描く', async () => {
  const see = (view) => ui.ev(async (v) => { Object.assign(APP.view, v); await new Promise((r) => { setTimeout(r, 250); }); return [[...document.querySelectorAll('#p-series .band')].map((n) => n.firstChild.textContent).join(), document.querySelector('#p-series .lk').textContent]; }, view);
  A.deepEqual(await see({ bands: ['zz', 'pitch', 'pitch', 'cn'], span: 60 }), ['ピッチ,受信強度', '60 s']);
  A.deepEqual(await see({ bands: ['zz'], span: 7 }), ['方位,ピッチ,基線長,受信強度', '60 s']);
});

test('σの計算範囲：図の幅より長くても短くても，その時間で計算し，秒を添える．幅と同じ値なら，添えない', async () => {
  // 1 Hzで90点．はじめの45点は90°と110°，あとは100°
  await set({ 'graph.span.std': 30, 'graph.sigma': 120 });
  await run(ui, Array.from({ length: 90 }, (_, i) => [heading({ hdg: i < 45 ? 90 + 20 * (i % 2) : 100 })]));
  const s = async () => { await ui.ev(() => PREFS.touch(['graph.sigma'])); await ui.draw(); await ui.ev(() => new Promise((r) => { setTimeout(r, 1100); })); return ui.text('#p-series .band small'); };
  // 90°が23点，110°が22点，100°が45点．平均は99.889°．100°からのずれの二乗の和は45×10²＝4500で，平均からは 4500−90×0.111²＝4498.9．÷89の平方根は7.11
  A.equal(await s(), 'σ120s 7.11');
  await ui.set('graph.sigma', 30);
  A.equal(await s(), 'σ 0.00');
  await ui.set('graph.sigma', 'span');
  A.equal(await s(), 'σ 0.00');
});

const keys = async () => (await drawing(ui, 'level')).texts.filter((t) => t.align === 'center').map((t) => t.s).filter((x) => /^\d\d$/.test(x));
test('衛星レベルの並び：仰角と差の順．片方だけの衛星は差の先頭，仰角のない衛星は最後', async () => {
  await set({ 'level.under': 'off' });
  const feed = () => run(ui, [[gsv('GSV', [[1, 20, 40, 30], [2, 50, 160, 45], [3, 70, 280, 40], [4, '', 0, 41]]), gsv('GSVH', [[1, 20, 40, 28], [2, 50, 160, 39], [4, '', 0, 40], [5, 30, 10, 33]])]]);
  await feed();
  A.deepEqual(await keys(), ['01', '02', '03', '04', '05']);
  await ui.set('level.sort', 'el');
  A.deepEqual(await keys(), ['03', '02', '05', '01', '04']);
  await ui.set('level.sort', 'diff');
  A.deepEqual(new Set((await keys()).slice(0, 2)), new Set(['03', '05']));
  A.deepEqual((await keys()).slice(2), ['02', '01', '04']); // 差は6，2，1
  await ui.set('level.sort', 'cn');
  A.deepEqual(await keys(), ['02', '04', '03', '01', '05']); // 副だけの衛星は最後
});
test('衛星レベルの並び：同じ強さになっただけでは，入れ替わらない', async () => {
  await set({ 'level.under': 'off', 'level.sort': 'cn' });
  const feed = (a, b) => put(ui, [gsv('GSV', [[1, 20, 40, a], [2, 50, 160, b]]), gsv('GSVH', [[1, 20, 40, 30], [2, 50, 160, 30]])], 1000);
  await run(ui, []);
  await feed(30, 40);
  A.deepEqual(await keys(), ['02', '01']);
  await feed(40, 40);
  A.deepEqual(await keys(), ['02', '01']);
  await feed(41, 40);
  A.deepEqual(await keys(), ['01', '02']);
  await feed(40, 40);
  A.deepEqual(await keys(), ['01', '02']);
});
test('衛星レベル：上限を超えた棒は端で止まる．しきい値の線は，主と副で違えば2本，0と上限超えは引かない', async () => {
  const [main, sub] = [await color(ui, 'main'), await color(ui, 'sub')];
  await set({ 'level.max': 40, 'level.guide': true, 'diag.cnMain': 38, 'diag.cnSub': 30 });
  await run(ui, [[gsv('GSV', [[1, 20, 40, 48], [2, 50, 160, 20]])]]);
  const dashed = async () => (await drawing(ui, 'level')).lines.filter((l) => l.dash).filter((_, i) => i % 2).map((l) => l.color);
  const d = await drawing(ui, 'level'), top = Math.min(...d.rects.filter((r) => r.color === main).map((r) => r.y));
  A.equal(Math.round(top), 20); // 目盛りの上の端
  A.deepEqual(await dashed(), [main, sub]);
  await ui.set('diag.cnSub', 0);
  A.deepEqual(await dashed(), [main]);
  await ui.set('diag.cnMain', 45);
  A.deepEqual(await dashed(), []);
});

const spread = () => ui.ev(() => ['r50', 'count', 'lat'].map((k) => document.querySelector(`tr[data-help="scatter.${k}"] td`).textContent));
test('散らばり：はじめの点は，古い点を捨てても動かない．使う解を絞れば，その解のはじめの点', async () => {
  await ui.ev(() => APP.act('layout', 'corr'));
  await set({ 'scatter.points': 100, 'scatter.center': 'first' });
  await run(ui, [[gga(1)], [gga(4, 1)], ...Array.from({ length: 1500 }, () => [gga(4, 3)])], 100); // はじめの2点は捨てられる
  await ui.ev(() => PREFS.touch(['scatter.points']));
  await ui.draw();
  A.deepEqual((await spread()).slice(0, 2), ['3.000', '100']);
  await ui.set('scatter.use', 'fix');
  await ui.draw();
  A.deepEqual((await spread()).slice(0, 2), ['2.000', '100']);
  await ui.set('scatter.center', 'mean');
  await ui.draw();
  A.equal((await spread())[0], '0.000');
});
test('散らばり：決めた点は，緯度と経度がそろうまで平均のまま．決めた半径の外は，数を出す．偽の点は作らない', async () => {
  await ui.ev(() => APP.act('layout', 'corr'));
  await set({ 'scatter.center': 'point', 'scatter.lat': 35.395166667 });
  await run(ui, Array.from({ length: 20 }, (_, i) => [gga(1, i < 5 ? 100 : 0)]), 100);
  await ui.ev(() => PREFS.touch(['scatter.points']));
  await ui.draw();
  const r = await spread(), head = () => ui.text('#p-scatter h2 em');
  A.equal(r[0], '25.000'); // 平均は25 m北．15点が25 m，5点が75 m
  A.equal(await head(), '');
  A.equal(await ui.ev(() => PREFS.item('scatter.center').note(PREFS.get)), '緯度と経度の両方が必要');
  await set({ 'scatter.lon': 136.246166667, 'scatter.radius': 2 });
  const d = await drawing(ui, 'scatter');
  A.equal(await head(), '基準　決めた点');
  A.ok(d.texts.some((t) => t.s === '範囲外 5点'), JSON.stringify(d.texts.map((t) => t.s)));
  A.equal((await spread())[2], r[2]); // 平均緯度は，平均のまま
  await ui.set('scatter.use', 'fix'); // 合う点がない
  await ui.draw();
  A.deepEqual(await spread(), ['—', '0', '—']);
});

const press = (id) => ui.ev((x) => { const b = document.querySelector(`[data-help="${x}"]`); if (!b.disabled) b.click(); }, id);
const stopped = (id) => ui.ev((x) => document.querySelector(`[data-help="${x}"]`).disabled, id);
test('静止試験の自動停止：最初の行から数える．無音でも止まる．0なら止まらない．測りながら短くしたら，測った所まで', async () => {
  const dur = async () => { await ui.ev(() => new Promise((r) => { setTimeout(r, 1150); })); return ui.text('[data-help="static.dur"] b'); };
  await ui.ev(() => { APP.act('show', 'static'); src.lines([], 0); });
  await ui.draw();
  await ui.set('test.staticStop', 0.5);
  await press('static.start');
  await run(ui, Array.from({ length: 40 }, () => [heading(), gga()]));
  A.deepEqual([await dur(), await stopped('static.stop')], ['0:00:36', true]); // 経過時間は「開始」からなので，最初の行を待った6秒が加わる
  A.equal(await ui.text('tr[data-help="static.hdg"] td:nth-child(6)'), '30'); // 0〜29秒の30点．30秒の行は入れない
  await ui.set('test.staticStop', 0);
  await press('static.start');
  await run(ui, Array.from({ length: 50 }, () => [heading()]));
  A.equal(await stopped('static.stop'), false);
  await ui.set('test.staticStop', 0.5); // もう30秒を過ぎている
  await ui.draw();
  A.equal(await stopped('static.stop'), true);
  A.match(await dur(), /^0:00:(49|5\d)$/);
  await press('static.start'); // 1行だけ届いて，あとは無音
  await put(ui, [heading()], 1000);
  await ui.ev(() => src.lines([], 29000));
  await ui.draw();
  A.equal(await stopped('static.stop'), false);
  await ui.ev(() => src.lines([], 1000));
  await ui.draw();
  A.equal(await stopped('static.stop'), true);
});
test('2点の差の自動停止：点Bにも効く．止まった点の値は残り，差が出る', async () => {
  await ui.ev(() => { APP.act('show', 'twopoint'); src.lines([], 0); });
  await ui.draw();
  await ui.set('test.pointStop', 5);
  for (const [k, north] of [['A', 0], ['B', 10]]) {
    await press(`twopoint.start${k}`);
    A.equal(await stopped(`twopoint.stop${k}`), false);
    await run(ui, Array.from({ length: 9 }, () => [gga(4, north)]));
    await ui.draw();
    A.equal(await stopped(`twopoint.stop${k}`), true, k);
  }
  A.deepEqual(await ui.ev(() => [2, 3].map((i) => document.querySelector(`tr[data-help="twopoint.count"] td:nth-child(${i})`).textContent)), ['5', '5']);
  A.equal(await ui.text('tr[data-help="twopoint.h"] td:nth-child(2)'), '10.0000');
});

test('ヘルプの文は，今の設定に合う．埋まらない印も残さない', async () => {
  const say = (id) => ui.ev((x) => HELP[x].what, id);
  A.match(await say('scatter.plot'), /^中心が平均の位置，/);
  await set({ 'graph.sigma': 30, 'level.under': 'diff', 'level.guide': true, 'sky.step': 45, 'sky.mask': 15, 'scatter.center': 'first', 'scatter.radius': 2, 'test.staticStop': 1.5, 'test.pointStop': 60 });
  A.match(await say('series.pane'), /σは，新しい30 sのばらつき．/);
  A.match(await say('level.bars'), /番号の下の数字は主から副を引いた差．破線は，診断の下限．/);
  A.match(await say('sky.plot'), /仰角（見上げる角度）が45°の所．破線は，環境設定で決めた仰角15°．/);
  A.match(await say('scatter.plot'), /^中心がはじめの点，.*「範囲外」は，図に入らない点の数．$/);
  A.match(await say('scatter.r50'), /はじめの点からのずれで，本当の位置からの誤差ではない．$/);
  A.equal(await say('scatter.lat'), '点を平均した緯度．');
  A.match(await say('static.start'), /1\.5分で，自動で止まる．$/);
  A.match(await say('twopoint.startA'), /60 sで，自動で止まる．$/);
  // 「ファイル名の形」の {date} {time} {port} だけは，利用者が書く字
  A.deepEqual(await ui.ev(() => Object.entries(HELP).filter(([k, h]) => /[{}]|undefined|null|．．/.test([h.what, h.guide, h.change].filter((x) => x !== undefined).join('\n').replace(k === 'prefs.rec.name' ? /\{(?:date|time|port)\}/g : '', ''))).map(([k]) => k)), []);
});

test('ログの再生：×10でも，記録の中の時間で止まる', async () => {
  // 1 Hzで90秒．×10なら，30秒の所は約3秒で来る
  const { nmea } = require('../../web/core.js'), two = (n) => String(n).padStart(2, '0');
  const log = Array.from({ length: 90 }, (_, i) => nmea(`GNGGA,03${two(Math.floor(i / 60))}${two(i % 60)}.00,3523.7100,N,13614.7700,E,4,20,0.6,86.4,M,37.1,M,1.0,`)).join('\r\n');
  await ui.ev((text) => { answers.open_file = () => ({ ok: true, path: 'C:\\a.log', name: 'a.log', text, error: '' }); APP.act('show', 'static'); APP.act('logOpen'); }, log);
  await ui.page.waitForFunction(() => APP.link.kind === 'log' || (APP.src && APP.src.kind === 'log'));
  await ui.set('test.staticStop', 0.5);
  await ui.ev(() => { APP.src.pause(); APP.src.seek(0); APP.act('speed', 10); });
  await ui.draw();
  await press('static.start');
  const from = Date.now();
  await ui.ev(() => APP.src.resume());
  await ui.page.waitForFunction(() => document.querySelector('[data-help="static.stop"]').disabled, null, { timeout: 20000 });
  A.ok(Date.now() - from < 20000);
  await ui.ev(() => new Promise((r) => { setTimeout(r, 1150); }));
  A.equal(await ui.text('tr[data-help="static.e"] td:nth-child(6)'), '30');
});
