// 静止試験，2点の差，位置の散らばり：擬似UM982の真値と雑音の大きさに合うか，基板が出した行から別に計算した値と同じか，書き出し，受信元の切り替え
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const { suite, scene, UM } = require('./_kit.js');
const { fill, to, stages, line } = require('./_corr.js');

/* 擬似UM982の真値（firmware/fake_um982/fake_um982.h の先頭と，そのσの表）．uはその日のUTCの秒 */
const TRUE = { lat: 35.2952, lon: 136.2461, alt: 86.4, len: 0.5, hdg: (u) => 20 + 40 * Math.sin(2 * Math.PI * u / 90), pitch: (u) => 3 + 5 * Math.sin(2 * Math.PI * u / 60) };
const SIGMA = { hdg: 0.2, pitch: 0.4, len: 0.0015, n: 0.008, e: 0.007, u: 0.015 }; // 位置はFixのとき
const TAU = 10; // 秒．位置の雑音は，この時定数でゆっくり動く
const RAD = Math.PI / 180, W = Math.sqrt(1 - 0.0066943799901413165 * Math.sin(TRUE.lat * RAD) ** 2);
const NORTH = RAD * 6378137 * (1 - 0.0066943799901413165) / W ** 3, EAST = RAD * 6378137 / W * Math.cos(TRUE.lat * RAD); // 1°の長さ[m]．曲率半径から

/* ---- 答え合わせの計算．stats.js を使わない ---- */
const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
const sd = (v) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); };
const most = (v) => { const m = mean(v); return Math.max(...v.map((x) => Math.abs(x - m))); };
const percentile = (v, p) => { const a = [...v].sort((x, y) => x - y), i = p * (a.length - 1), k = Math.floor(i); return a[k] + (i > k ? (a[k + 1] - a[k]) * (i - k) : 0); };
const near = (got, want, within, what) => A.ok(Math.abs(got - want) <= within, `${what}　${got}．期待 ${want}±${within}`);
/* 基板が出した行を，ここで別に読む．方位は，真北をまたいでも平均できるように −180〜180 にする */
function read(said) {
  const gga = [], hdg = [];
  for (const row of said.split('\r\n')) {
    if (/^\$GNGGA.*\*..$/.test(row)) {
      const f = row.split('*')[0].split(','), deg = (s, k) => +s.slice(0, k) + s.slice(k) / 60;
      gga.push({ u: +f[1].slice(0, 2) * 3600 + +f[1].slice(2, 4) * 60 + +f[1].slice(4), lat: deg(f[2], 2), lon: deg(f[4], 3), alt: +f[9], q: +f[6] });
    } else if (/^#UNIHEADINGA.*\*[0-9a-f]{8}$/.test(row)) {
      const [head, body] = row.split(';').map((x) => x.split(','));
      hdg.push({ u: (head[5] / 1000 - 18) % 86400, ok: body[0] === 'SOL_COMPUTED', len: +body[2], hdg: body[3] > 180 ? body[3] - 360 : +body[3], pitch: +body[4] });
    }
  }
  return { gga, hdg };
}
/* 画面の n 点が，どこから始まる n 点か．始めた時刻（from〜to）の前後1秒だけを試す．全部の値が合うところを返す．丸めて同じになる隣も含む */
function match(rows, [from, to], n, fits) {
  const all = rows.map((r, i) => i).filter((i) => rows[i].u > from - 1 && rows[i].u < to + 1 && i + n <= rows.length).map((i) => rows.slice(i, i + n)).filter(fits);
  A.ok(all.length, `基板の行から計算した値と合うところがない（${n}点，${from}〜${to}秒から）`);
  return all;
}
const metres = (v) => { const lat = mean(v.map((p) => p.lat)), lon = mean(v.map((p) => p.lon)); return { e: v.map((p) => (p.lon - lon) * EAST), n: v.map((p) => (p.lat - lat) * NORTH), u: v.map((p) => p.alt) }; };
/* 時定数TAUの雑音を長さspan秒だけ測ったときの，平均とσのばらつき（σを1として） */
const drift = (span) => ({ mean: Math.sqrt(2 * TAU / span), sd: Math.sqrt(TAU / span) });

/* 欠落の数．基板が1つも抜かずに出しているときに，数えられるのは，始めと終わりの無音だけ．届いた時刻で測り，途中であいたことのある長さの1.5倍までは数えない（docs/CONTRACT.md 第4節）．
   ふだんは0．混んだPCで，押したときにちょうど届くのが遅れていると，その分だけ増えるのが正しい．timesは届いた時刻，periodは出力の周期．どれもms */
function silence(times, from, to, period) {
  const inside = times.filter((t) => t > from && t <= to), usual = 1.5 * Math.max(period, ...inside.slice(1).map((t, i) => t - inside[i]));
  return [inside[0] - from, to - inside.at(-1)].reduce((sum, x) => sum + (x > usual ? Math.round(x / period) - 1 : 0), 0);
}

/* ---- 画面 ---- */
/* 押せるまで待って押す．戻り値は，押したときの，受信機の時刻utc[秒]，ツールの時計t[ms]，画面の時計at[ms]．画面の中で一度に読む．試験の側で時計を見ると，押してから見るまでの遅れが入る．
   ツールの時計は，poll() の返事が来たときに進む．trace() のあとは，聞いてから0.2秒たっていない間に押すので，画面の時計との差は，0.2秒を超えない */
async function push(ui, id) {
  await ui.until(`${id}が押せる`, () => ui.page.locator(`[data-help="${id}"]`).isEnabled(), true);
  const got = await ui.page.waitForFunction((id) => {
    const at = performance.now();
    if (at - (window.asked ?? at) > 200) return null;
    document.querySelector(`[data-help="${id}"]`).click();
    return { utc: APP.rx.utc(APP.t) / 1000, t: APP.t, at };
  }, id, { polling: 10 });
  return got.jsonValue();
}
const press = async (ui, id) => (await push(ui, id)).utc;
/* poll() を聞いた時刻と，行が届いた時刻を残す．戻り値を呼ぶと，届いた時刻[ms]の {GNGGA:[…], UNIHEADINGA:[…]} */
async function trace(ui) {
  await ui.page.evaluate(() => {
    const { api } = pywebview, { poll } = api, came = window.came = { GNGGA: [], UNIHEADINGA: [] };
    api.poll = async () => { const at = performance.now(), got = await poll(); window.asked = at; return got; };
    APP.on('line', (name, t) => { if (came[name]) came[name].push(t); });
  });
  return () => ui.page.evaluate(() => came);
}
const utc = (ui) => () => ui.page.evaluate(() => APP.rx.utc(APP.t) / 1000);
const two = async (ui) => ui.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#p-twopoint .two tr[data-help]')].map((r) => [r.dataset.help.split('.')[1], [...r.cells].slice(1, -1).map((c) => c.textContent)])));
async function csv(ui, id) {
  const n = (await ui.saved()).length;
  await ui.page.locator(`[data-help="${id}"]`).click();
  const [file] = await ui.until('書き出し', async () => (await ui.saved()).slice(n), (s) => s.length === 1 && fs.existsSync(s[0]) && fs.statSync(s[0]).size > 0);
  const text = fs.readFileSync(file, 'utf8');
  A.ok(text.startsWith('\ufeff') && text.endsWith('\r\n') && !/[^\r]\n/.test(text), 'BOMと改行');
  return { name: file.split('/').pop(), rows: text.slice(1, -2).split('\r\n').map((x) => x.split(',')) };
}
/* 補正データを流して，Fixになるまで */
async function fixed(ui, speed) {
  const c = await ui.caster({ period: 1 / speed });
  await fill(ui, to(c));
  await line(ui, 'open').click();
  await ui.until('Fix', async () => (await stages(ui)).解[0], 'RTK Fix', 15);
  return c;
}

suite(() => {
  scene('静止試験と散らばり：真値と雑音の大きさに合う', async (ui) => {
    const { page } = ui, board = await ui.board({ speed: 10, first: ['GPGGA 0.2', 'UNIHEADINGA 0.1'] });
    await ui.connect(board);
    const steady = await ui.watchFake(), came = await trace(ui);
    await fixed(ui, 10);
    await ui.menu('解析', '静止試験');
    const before = await utc(ui)();
    await ui.menu('解析', '統計を消去'); // 散らばりは，ここから
    const cleared = [before, await utc(ui)()], start = await push(ui, 'static.start'), begin = start.utc;
    await ui.until('180秒ぶん', utc(ui), (u) => u >= begin + 180, 25); // 方位90秒とピッチ60秒の，どちらもちょうど何周かになる長さ
    const stop = await push(ui, 'static.stop'), took = (stop.at - start.at) / 1000, all = read(await board.said());

    const shown = await ui.table('#static'), place = Object.fromEntries(await page.locator('#static + table tr').evaluateAll((a) => a.map((r) => [r.cells[0].textContent, +r.cells[1].textContent])));
    const n = +shown.方位[4], span = stop.utc - begin, times = await came(), lost = { hdg: silence(times.UNIHEADINGA, start.t, stop.t, 100), gga: silence(times.GNGGA, start.t, stop.t, 200) };
    near(n + lost.hdg, span * 10, 3, '方位の点数');
    near(+shown.東西[4] + lost.gga, span * 5, 3, 'GGAの点数');
    for (const [name, r] of Object.entries(shown).slice(1)) A.deepEqual([r[4], r[5]], /方位|ピッチ|基線長/.test(name) ? [String(n), String(lost.hdg)] : [shown.東西[4], String(lost.gga)], `${name}の点数と欠落`);
    const dur = (await ui.text('[data-help="static.dur"] b')).split(':').reduce((s, x) => s * 60 + +x, 0);
    near(dur, took, 1.2, '経過時間');

    // 真値：動く向きは，測った間の時刻から計算する．平均の誤差は，雑音が σ/√n，始めと終わりの1点ぶんが 60/n
    const when = Array.from({ length: n }, (_, i) => begin + i / 10), wave = { hdg: when.map(TRUE.hdg), pitch: when.map(TRUE.pitch) };
    for (const [name, key] of [['方位', 'hdg'], ['ピッチ', 'pitch']]) {
      const [m, s] = shown[name].map(Number), noise = SIGMA[key];
      near(m, mean(wave[key]), 4 * noise / Math.sqrt(n) + 60 / n, `${name}の平均`);
      near(s, Math.hypot(sd(wave[key]), noise), 0.05, `${name}のσ`);
    }
    near(mean(wave.hdg), 20, 40 * Math.abs(span - 180) / span + 60 / n, 'ほぼ2周の平均'); // 止めるのが2秒遅れると，40°×2/180．遅れは，PCの混み方で変わる
    near(+shown.基線長[0], TRUE.len, 4 * SIGMA.len / Math.sqrt(n) + 5e-5, '基線長の平均');
    near(+shown.基線長[1], SIGMA.len, 4 * SIGMA.len / Math.sqrt(2 * n) + 5e-5, '基線長のσ');
    // 位置の雑音はゆっくり動くので，独立な点は少ない．4σまで許す
    const loose = drift(span);
    near((place.平均緯度 - TRUE.lat) * NORTH, 0, 4 * SIGMA.n * loose.mean + 1e-3, '南北の平均');
    near((place.平均経度 - TRUE.lon) * EAST, 0, 4 * SIGMA.e * loose.mean + 1e-3, '東西の平均');
    near(+shown.高さ[0], TRUE.alt, 4 * SIGMA.u * loose.mean, '標高の平均');
    for (const [name, key] of [['東西', 'e'], ['南北', 'n'], ['高さ', 'u']]) near(+shown[name][1], SIGMA[key], 4 * SIGMA[key] * loose.sd, `${name}のσ`);

    // 書き出したCSV
    const { name, rows } = await csv(ui, 'static.csv');
    A.match(name, /^um982_static_\d{8}_\d{6}_sim\.csv$/);
    A.deepEqual(rows.slice(0, 2), [['受信元', '擬似UM982'], ['項目', '単位', '点数', '平均', 'σ', '最大の偏り', '欠落 [回]', '経過時間 [s]']]);
    A.deepEqual(rows.slice(2).map((r) => r.slice(0, 2)), [['方位', '°'], ['ピッチ', '°'], ['基線長', 'm'], ['東西', 'm'], ['南北', 'm'], ['高さ', 'm'], ['緯度', '°'], ['経度', '°'], ['解（0なし 1単独 2DGNSS 4Fix 5Float）', '']]);
    A.deepEqual([rows.at(-1)[3], await page.locator('#p-static [data-help="static.quality"] td').first().textContent()], ['4', 'RTK Fix']); // 始める前に，Fixになるのを待っている
    // 画面もCSVも，基板が出した行から別に計算した値と，表示の桁まで同じ
    const same = (v, row, title, digits, whole = true) => [mean, sd, most].every((f, i) => (whole || i ? f(v).toFixed(digits) === shown[title][i] && f(v).toFixed(4) === row[3 + i] : row[3] === ''))
      && row[2] === String(v.length) && row[6] === shown[title][5];
    match(all.hdg, [begin, begin], n, (v) => same(v.map((h) => h.hdg), rows[2], '方位', 3) && same(v.map((h) => h.pitch), rows[3], 'ピッチ', 3) && same(v.map((h) => h.len), rows[4], '基線長', 4));
    match(all.gga, [begin, begin], +shown.東西[4], (v) => {
      const m = metres(v), lat = mean(v.map((p) => p.lat)), lon = mean(v.map((p) => p.lon));
      return same(m.e, rows[5], '東西', 4, false) && same(m.n, rows[6], '南北', 4, false) && same(m.u, rows[7], '高さ', 4)
        && lat.toFixed(9) === rows[8][3] && lon.toFixed(9) === rows[9][3] && lat.toFixed(8) === place.平均緯度.toFixed(8) && lon.toFixed(8) === place.平均経度.toFixed(8);
    });
    near(+rows[2][7], took, 0.3, 'CSVの経過時間');

    // 位置の散らばり：平均からの距離の50%と95%
    await page.evaluate(() => { // 図に描いた円と，目盛りの文字を残す
      const { arc, fillText } = CanvasRenderingContext2D.prototype, mine = (g) => g.canvas.closest('#spread');
      window.drawn = { arcs: [], texts: [] };
      CanvasRenderingContext2D.prototype.arc = function (x, y, r, ...rest) { if (mine(this)) drawn.arcs.push([r, this.getLineDash().length > 0]); return arc.call(this, x, y, r, ...rest); };
      CanvasRenderingContext2D.prototype.fillText = function (s, ...rest) { if (mine(this)) drawn.texts.push(s); return fillText.call(this, s, ...rest); };
    });
    const spread = await ui.until('散らばり', () => page.evaluate(() => (drawn.arcs.length ? { table: Object.fromEntries([...document.querySelectorAll('#spread + table tr')].map((r) => [r.cells[0].textContent, r.cells[1].textContent])), ...drawn } : null)), (x) => x);
    const [spots] = match(read(await board.said()).gga, cleared, +spread.table.点数, (v) => { // 消す前の，Floatの点が1つ混ざっただけでは，丸めて同じになることがある．Fixだけの並びの中から探す
      const m = metres(v), far = m.e.map((e, i) => Math.hypot(e, m.n[i]));
      return v.every((p) => p.q === 4) && percentile(far, 0.5).toFixed(3) === spread.table['50%'] && percentile(far, 0.95).toFixed(3) === spread.table['95%'] && mean(m.u).toFixed(2) === spread.table.平均標高 && mean(v.map((p) => p.lat)).toFixed(8) === spread.table.平均緯度;
    });
    A.ok(spots.length > 900, String(spots.length));
    // 東西と南北のσが s のとき，50%は 1.1774 s，95%は 2.4477 s（レイリー分布）
    const s = Math.sqrt((SIGMA.e ** 2 + SIGMA.n ** 2) / 2);
    near(+spread.table['50%'], 1.1774 * s, 4 * 1.1774 * s * loose.sd, '50%');
    near(+spread.table['95%'], 2.4477 * s, 4 * 2.4477 * s * loose.sd, '95%');
    const outer = +/^([\d.]+) m$/.exec(spread.texts.find((x) => / m$/.test(x)))[1], [r50, r95] = spread.arcs.slice(-2), ring = Math.max(...spread.arcs.slice(0, -2).map((x) => x[0]));
    A.deepEqual([r50[1], r95[1]], [false, true]); // 50%は実線，95%は破線
    near(r50[0] / ring * outer, +spread.table['50%'], 6e-4, '描いた50%の円');
    near(r95[0] / ring * outer, +spread.table['95%'], 6e-4, '描いた95%の円');
    A.ok(outer >= Math.max(...(({ e, n }) => e.map((x, i) => Math.hypot(x, n[i])))(metres(spots))), '点が，一番外の円の中にない');
    await steady();
  });

  scene('静止試験の欠落：解なし，無音，抜き差し', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), wait = (seconds) => utc(ui)().then((from) => ui.until('時間', utc(ui), (u) => u >= from + seconds));
    await ui.connect(board);
    await ui.until('受信', async () => (await ui.states())[4], '正常');
    await ui.menu('解析', '静止試験');
    const begin = await press(ui, 'static.start');
    await wait(1);
    await ui.type('SIM NOSLAVE'); // 方位の解だけがない
    await wait(1.5);
    await ui.type('SIM CUT'); // 5秒の無音
    await ui.until('無音', async () => (await ui.states())[0], '異常');
    await ui.until('無音のあと', async () => (await ui.states())[4], '正常');
    await board.drop(1.5);
    await ui.until('挿す', () => ui.page.evaluate(() => [APP.link.state, APP.link.opens]), ['open', 2]);
    await ui.until('挿したあと', async () => (await ui.heading()).方位, (x) => x !== '—');
    await wait(1);
    const end = await press(ui, 'static.stop'), shown = await ui.table('#static'), total = (rate) => (end - begin) * rate;
    // 届いた点と欠落を足すと，出るはずだった数．5 Hzと10 Hz．始めと終わりと，抜き差しの切れ目で，1つずつずれうる
    near(+shown.方位[4] + +shown.方位[5], total(10), 4, '方位の点数と欠落');
    near(+shown.東西[4] + +shown.東西[5], total(5), 4, 'GGAの点数と欠落');
    A.deepEqual([shown.ピッチ.slice(4), shown.基線長.slice(4), shown.高さ.slice(4)], [shown.方位.slice(4), shown.方位.slice(4), shown.東西.slice(4)]);
    // 欠落の内訳．基板が出した行（切れている間は出していないのと同じ）から数える
    const all = read(await board.said()), inside = (r) => r.u > begin && r.u <= end;
    near(+shown.方位[4], all.hdg.filter((h) => inside(h) && h.ok).length, 3, '方位の点数');
    near(+shown.東西[4], all.gga.filter(inside).length, 3, 'GGAの点数');
    const silent = 5 + 1.5; // 無音と抜き差しの秒数．つなぎ直しは1秒おきなので，1.1秒まで延びる
    A.ok(+shown.東西[5] >= silent * 5 - 3 && +shown.東西[5] <= (silent + 1.1) * 5 + 3, `GGAの欠落 ${shown.東西[5]}`);
    A.ok(+shown.方位[5] - 2 * shown.東西[5] >= 12, `解のない方位の欠落 ${shown.方位[5]}，GGA ${shown.東西[5]}`); // NOSLAVEの1.5秒ぶん．約15
    const { rows } = await csv(ui, 'static.csv');
    A.deepEqual([rows[2][6], rows[5][6]], [shown.方位[5], shown.東西[5]]);
  });

  scene('2点の差：同じ場所を2回測ると0．別の基板，デモ，ログの値と混ざらない', async (ui) => {
    const { page } = ui, board = await ui.board({ speed: 10, first: ui.BASIC }), other = await ui.board({ speed: 10, scn: 'WEAK', name: '別の基板', first: ui.BASIC });
    await ui.connect(board);
    await fixed(ui, 10);
    await ui.menu('解析', '2点の差');
    await ui.menu('解析', '静止試験');
    const button = (id) => page.locator(`[data-help="${id}"]`), rows = [], from = [];
    A.equal(await button('twopoint.csv').isDisabled(), true);
    for (const name of ['A', 'B']) {
      from.push(await press(ui, `twopoint.start${name}`));
      A.equal(await button(`twopoint.start${name === 'A' ? 'B' : 'A'}`).isDisabled(), true);
      await ui.until('60秒ぶん', utc(ui), (u) => u >= from.at(-1) + 60);
      await press(ui, `twopoint.stop${name}`);
    }
    const shown = await two(ui), gga = read(await board.said()).gga;
    // 点ごとに，基板が出した行から別に計算した値と，表示の桁まで同じ
    for (const k of [0, 1]) rows.push(match(gga, [from[k], from[k]], +shown.count[k], (v) => {
      const m = metres(v);
      return mean(v.map((p) => p.lat)).toFixed(8) === shown.lat[k] && mean(v.map((p) => p.lon)).toFixed(8) === shown.lon[k] && mean(m.u).toFixed(4) === shown.alt[k]
        && sd(m.e).toFixed(4) === shown.se[k] && sd(m.n).toFixed(4) === shown.sn[k] && sd(m.u).toFixed(4) === shown.su[k];
    }));
    A.deepEqual(shown.quality, ['RTK Fix', 'RTK Fix']);
    // 差も同じ．丸めて同じになる隣があるので，2点の組で確かめる
    const differ = ([a, b]) => {
      const gap = (key) => mean(b.map((p) => p[key])) - mean(a.map((p) => p[key])), e = gap('lon') * EAST, n = gap('lat') * NORTH, u = gap('alt');
      return Math.max(...Object.entries({ e, n, u, h: Math.hypot(e, n), d: Math.hypot(e, n, u) }).map(([key, v]) => Math.abs(v - shown[key][0])));
    };
    near(Math.min(...rows[0].flatMap((a) => rows[1].map((b) => differ([a, b])))), 0, 5.1e-5, '差の計算');
    near(+shown.sh[0], Math.hypot(...[...shown.se, ...shown.sn].map(Number)), 2e-4, '水平σ');
    // 動いていないので，真の差は0．60秒ずつの平均の誤差は，σの√(2×10/60)倍．4σまで
    for (const key of ['e', 'n', 'u']) near(+shown[key][0], 0, 4 * SIGMA[key] * drift(60).mean * Math.SQRT2, `真の差 ${key}`);
    const out = await csv(ui, 'twopoint.csv');
    A.match(out.name, /^um982_twopoint_\d{8}_\d{6}_sim\.csv$/);
    A.deepEqual(out.rows[0], ['受信元', '擬似UM982']);

    // 測っている途中で別の基板につなぎ直すと，静止試験はそこで終わり，次の基板の値は入らない
    await press(ui, 'static.start');
    await ui.until('点数', async () => +(await ui.table('#static')).方位[4] > 50, true);
    await ui.press('F2');
    await ui.until('切断', async () => (await ui.status()).port, '未接続');
    const kept = (await ui.table('#static')).方位;
    await ui.connect(other);
    await ui.until('別の基板', async () => (await ui.states())[4], '注意');
    A.equal(await button('static.start').isEnabled(), true);
    await ui.until('最後の計算', async () => +(await ui.table('#static')).方位[4] >= +kept[4], true);
    const done = await ui.table('#static');
    await ui.keep('静止試験', () => ui.table('#static'), done, 1.5);
    near(+done.基線長[0], TRUE.len, 0.002, 'WEAKの基線長（0.455 m）が混ざっていない');

    // デモにすると，どちらの結果も消える
    await ui.press('F2');
    await ui.until('切断', async () => (await ui.status()).port, '未接続');
    await ui.choose('デモ');
    await ui.press('F2');
    await ui.until('デモ', async () => (await ui.status()).fake, '偽データ');
    const empty = async () => { const t = await two(ui), s = await ui.table('#static'); return [...t.count, ...t.lat, ...t.h, ...s.方位.filter((x) => x !== '°'), ...s.高さ.filter((x) => x !== 'm')].every((x) => x === '—'); };
    await ui.until('消える', empty, true);
    for (const id of ['twopoint.csv', 'static.csv']) A.equal(await button(id).isDisabled(), true, id);
    await press(ui, 'static.start');
    await ui.until('デモの点数', async () => +(await ui.table('#static')).方位[4] >= 20, true);
    await press(ui, 'static.stop');
    A.deepEqual((await csv(ui, 'static.csv')).rows[0], ['受信元', '偽データ']);

    // ログ．真の差が分かっている2つの場所を，前半と後半に置く．動かないので σ は0
    const at = (k, lat, lon, alt) => UM.nmea(`GNGGA,0${1 + Math.floor(k / 3600)}${String(Math.floor(k / 60) % 60).padStart(2, '0')}${String(k % 60).padStart(2, '0')}.00,35${lat},N,136${lon},E,4,27,0.6,${alt},M,37.1,M,1.0,0043`);
    // A 35.2952°，136.2461°，86.4 m．B 35.2962°，136.2481°，88.9 m
    const text = Array.from({ length: 120 }, (_, k) => (k < 60 ? at(k, '17.71200000', '14.76600000', '86.4000') : at(k, '17.77200000', '14.88600000', '88.9000'))).join('\r\n') + '\r\n';
    await ui.pick(ui.file('niten.log', text));
    await ui.menu('ファイル', 'ログを開く');
    await ui.until('再生', async () => (await ui.status()).fake, '再生');
    await ui.until('消える', empty, true);
    for (const [k, name] of ['A', 'B'].entries()) {
      await page.evaluate((x) => APP.act('seek', x), 0.05 + k * 0.5); // 位置を移しても，測り終えた点は残る
      await press(ui, `twopoint.start${name}`);
      await ui.until('2点', async () => +(await two(ui)).count[k] >= 2, true);
      await press(ui, `twopoint.stop${name}`);
    }
    // Aから見たB．Vincentyの逆解法で別に計算した値：213.0794 m，58.6216°
    const t = await two(ui), want = { e: 181.916, n: 110.9478, u: 2.5, h: 213.0794, d: 213.0941 };
    for (const [key, v] of Object.entries(want)) near(+t[key][0], v, 2e-4, key);
    A.deepEqual([t.az, t.sh, t.quality, t.lat, t.lon], [['58.622'], ['0.0000'], ['RTK Fix', 'RTK Fix'], ['35.29520000', '35.29620000'], ['136.24610000', '136.24810000']]);
    const last = await csv(ui, 'twopoint.csv');
    A.match(last.name, /^um982_twopoint_\d{8}_\d{6}\.csv$/); // 偽物と分かっていないログなので，_simは付かない
    A.deepEqual(last.rows, [['受信元', 'niten.log'], ['東西 [m]', '南北 [m]', '高さ [m]', '水平距離 [m]', '距離 [m]', '方位 [°]', '水平σ [m]'],
      [t.e[0], t.n[0], '2.5000', t.h[0], t.d[0], '58.6216', '0.0000'], [''],
      ['点', '点数', '解（0なし 1単独 2DGNSS 4Fix 5Float）', '緯度 [°]', '経度 [°]', '標高 [m]', '東西σ [m]', '南北σ [m]', '高さσ [m]'],
      ['A', t.count[0], '4', '35.295200000', '136.246100000', '86.4000', '0.0000', '0.0000', '0.0000'], ['B', t.count[1], '4', '35.296200000', '136.248100000', '88.9000', '0.0000', '0.0000', '0.0000']]);
  });
});
