// 環境設定の，分類をまたぐ組．1つずつでは出ない崩れと食い違いを見る．画面は test/ui/_page.js で開く．±180°と縦軸の固定の組は chart.test.js にある
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../../web/prefs.js');
const UM = require('../../web/core.js');
const { open, sleep } = require('../ui/_page.js');

let ui, p;
before(async () => {
  ui = await open({ size: [1024, 600], boot: `window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 41); src.feed('weak', 23); src.feed('rtk', 10); window.done = 1; });` });
  p = ui.page;
  await p.waitForFunction(() => window.done);
});
after(() => ui.close());
const set = (values) => p.evaluate((v) => { PREFS.resetAll(); for (const [k, x] of Object.entries(v)) { const r = PREFS.set(k, x); if (!r.ok) throw new Error(k + r.why); } }, values);

test('暗い配色，18 px，ステータスバーの欄の全部，1024×600：どの配置でも，枠と「偽データ」が窓の中にあり，重ならない', async () => {
  await set({ 'look.theme': 'dark', 'look.text': 18, 'look.status': ['model', 'lines', 'last', 'diag', 'fix', 'age', 'hdg', 'clock'], 'graph.width': 2, 'level.guide': true });
  for (const layout of ['std', 'head', 'corr', 'conf']) {
    await p.evaluate((l) => APP.act('layout', l), layout);
    await sleep(300);
    const got = await p.evaluate(() => {
      const box = (n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
      const out = ([l, t, r, b]) => l < -0.5 || t < -0.5 || r > innerWidth + 0.5 || b > innerHeight + 0.5;
      const panes = [...document.querySelectorAll('#w .p:not([hidden])')].map((n) => [n.id, box(n)]), cells = [...document.querySelectorAll('#sb > *')].filter((n) => n.offsetWidth).map((n) => [n.id, box(n)]);
      const over = (list) => list.flatMap(([a, x], i) => list.slice(i + 1).filter(([, y]) => x[0] < y[2] - 1 && y[0] < x[2] - 1 && x[1] < y[3] - 1 && y[1] < x[3] - 1).map(([b]) => `${a} ${b}`));
      return { panes: panes.length, cells: cells.length, out: [...panes, ...cells].filter(([, b]) => out(b)).map(([n]) => n), over: [...over(panes), ...over(cells)], fake: document.querySelector('#fake').textContent, wide: document.documentElement.scrollWidth - innerWidth,
        ink: getComputedStyle(document.querySelector('#sb')).backgroundColor };
    });
    A.ok(got.panes >= 5 && got.cells >= 9, `${layout} ${got.panes} ${got.cells}`);
    A.deepEqual([got.out, got.over, got.fake, got.wide <= 0], [[], [], '偽データ', true], layout);
    A.notEqual(got.ink, 'rgb(240, 240, 240)');
  }
});

test('日本時間と，CSVの列と区切りの全部の組：どの組でも，時刻と日付は同じ瞬間で，列の数と順は選んだとおり', () => {
  const rx = new UM.Rx();
  [UM.nmea('GNRMC,143000.00,A,3523.7100,N,13614.7700,E,10.0,200.0,271226,,,A,V'), UM.nmea('GNGGA,143000.00,3523.7100,N,13614.7700,E,1,20,0.6,86.4,M,37.1,M,,')].forEach((s, i) => rx.feed(s, 1000 + i));
  const TIME = { utc: ['UTC', '14:30:00.000', '日付（UTC）', '2026-12-27'], jst: ['日本時間', '23:30:00.000', '日付（日本時間）', '2026-12-27'] };
  let n = 0;
  for (const time of ['utc', 'jst']) for (const fixed of ['same', 'fixed']) for (const cols of [['utc', 'date', 'n'], ['n', 'date', 'utc'], ['utc'], ['n', 'utc']]) for (const [sep, char] of [['comma', ','], ['tab', '\t'], ['semi', ';']]) {
    PREFS.resetAll();
    for (const [k, v] of Object.entries({ 'fmt.time': time, 'csv.cols': cols, 'csv.sep': sep, 'fmt.csv': fixed })) A.deepEqual(PREFS.set(k, v), { ok: true, why: '' }, `${k} ${v}`);
    const [t, at, d, day] = TIME[fixed === 'fixed' ? 'utc' : time], want = { utc: [t, at], date: [d, day], n: ['使用衛星 [機]', '20'] };
    A.deepEqual(UM.csv(rx.rows).slice(1).split('\r\n').filter(Boolean), [0, 1].map((i) => cols.map((c) => want[c][i]).join(char)), JSON.stringify([time, fixed, cols, sep]));
    n++;
  }
  A.equal(n, 48);
  PREFS.resetAll();
});

test('出力0.5 Hzと，受信なしとみなす時間1秒：先に注意の色で知らせる．使うと，行の合間に「受信なし」になる．3秒に戻すと直る', async () => {
  const OUT = ['gga', 'rmc', 'gst', 'heading', 'gsv', 'gsvh', 'agc', 'jam'], slow = Object.fromEntries(OUT.map((k) => [`out.${k}`, k === 'gga' ? 0.5 : 0]));
  await set({ ...slow, 'diag.silent': 1 });
  await p.evaluate(() => APP.act('prefs', 'out.gga'));
  await sleep(150);
  A.deepEqual(await p.evaluate(() => { const n = document.querySelector('#prefs .foot'); return [n.textContent, n.classList.contains('W')]; }), ['量の目安　43 B/s　115200 bpsの0%　出力の間隔 2 s　受信なしとみなす時間 1 s', true]);
  A.deepEqual(await p.evaluate(() => UM.basic()), ['GPGGA 2']);
  await p.evaluate(() => APP.prefs.close());
  const seen = (silent) => { // 2秒ごとに1行だけ届く受信機を，0.5秒ごとに10秒見る
    PREFS.resetAll();
    PREFS.set('diag.silent', silent);
    const rx = new UM.Rx(), got = [];
    for (let ms = 0; ms < 10000; ms += 500) {
      if (ms % 2000 === 0) rx.feed(UM.nmea(`GNGGA,1430${String(ms / 1000).padStart(2, '0')}.00,3523.7100,N,13614.7700,E,1,20,0.6,86.4,M,37.1,M,,`), ms);
      got.push(UM.diagnose(rx, { now: ms, state: 'open', since: 0, base: 0.5 })[0].text);
    }
    return got.filter((x) => x === '受信なし').length;
  };
  A.deepEqual([seen(1), seen(3)], [10, 0]);
  PREFS.resetAll();
});

test('画面の中で例外が出ていない．値を変えても，基板へは何も送っていない', async () => A.deepEqual([ui.errors, await p.evaluate(() => src.sent)], [[], ['VERSIONA']])); // デモを開いたときの，版の問い合わせだけ
