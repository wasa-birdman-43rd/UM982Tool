// 環境設定「単位と書式」の組み合わせ．画面は test/ui/_page.js で開く．時刻，緯度経度，高さ，方位，速度，長さ，CSVの全部の組（432通り）で，
// 画面とCSVの字が手で書いた値と同じことと，単位の書き残し，生のログが変わらないことを見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open } = require('../ui/_page.js');
const PREFS = require('../../web/prefs.js');

/* 2026-12-27 15:30 UTC．北緯35度23.71分，東経136度14.77分，標高86.4 m，ジオイド高37.1 m，10ノット，進む向き200°，方位270.1234°，基線長0.5018 m，σは0.3 mと0.4 m（水平は0.5 m） */
const gga = (utc, lat, alt) => ['nmea', `GNGGA,${utc},${lat},N,13614.7700,E,1,20,0.6,${alt},M,37.1,M,,`];
const SET = [gga('153000.00', '3523.7100', '86.4'), ['nmea', 'GNRMC,153000.00,A,3523.7100,N,13614.7700,E,10.0,200.0,271226,,,A,V'], ['nmea', 'GNGST,153000.00,1.0,,,,0.3,0.4,0.9'],
  ['uni', 'UNIHEADINGA,89,GPS,FINE,2451,55818000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5018,270.1234,1.2345,0.0000,0.1234,0.8000,"999",29,25,25,21,3,01,3,f3']];
const BOOT = `
const ok = { ok: true, error: '' };
window.files = [];
window.api = new Proxy({}, { get: (_, name) => async (...a) => { if (name === 'save_file') files.push(a[1]); return { ports: [], info: { version: '1' }, load: {}, poll: { ...ok, state: 'closed' }, save_file: { ...ok, path: 'x', text: '' } }[name] || ok; } });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api, source: src }).then(() => { src.lines(src.machine.command('VERSIONA')); window.done = true; /* 版の返事がないと，画面が3秒ごとに聞き直す */ });`;
let ui, p, ev;
before(async () => {
  // 描画（100 msごと）を，待たずに呼べるように取っておく
  ui = await open({ boot: BOOT, init: () => { const real = window.setInterval; window.setInterval = (f, ms, ...a) => { if (ms === 100) window.frame = f; return real(f, ms, ...a); }; } });
  p = ui.page;
  ev = (f, a) => p.evaluate(f, a);
  await p.waitForFunction(() => window.done);
  await ev((set) => {
    window.put = (list) => src.lines(list.map(([kind, s]) => UM[kind](s)), 0);
    APP.act('base', 0.5);
    for (const id of ['static', 'twopoint', 'scatter']) APP.act('show', id);
    const press = (id) => document.querySelector(`[data-help="${id}"]`).click();
    window.press = press;
    src.lines([UM.nmea('GNZDA,1')], 1000);
    press('static.start'); put(set); press('static.stop');
    press('twopoint.startA'); put(set.slice(0, 1)); press('twopoint.stopA');
  }, SET);
  // 点Bは，点Aの北に0.001分（約1.85 m），高さは1 m上
  await ev((g) => { press('twopoint.startB'); put([g]); press('twopoint.stopB'); }, gga('153000.00', '3523.7110', '87.4'));
  await ev((set) => put(set), SET);
});
after(() => ui.close());

/* 選んだ値ごとの，字と単位．手で計算した値 */
const WANT = {
  time: { utc: ['UTC', '15:30:00.00', '15:30:00.000', '2026-12-27'], jst: ['日本時間', '00:30:00.00', '00:30:00.000', '2026-12-28'] },
  latlon: { deg: ['35.39516667', '136.24616667', '°'], dm: ['35°23.710000′', '136°14.770000′', ''], dms: ['35°23′42.6000″', '136°14′46.2000″', ''] },
  height: { msl: ['標高', '86.40', '86.4000', '87.4000', '高さ'], ell: ['楕円体高', '123.50', '123.5000', '124.5000', '楕円体高'] },
  heading: { 360: ['270.1', '270.123', '270.1234', '200.00', ''], 180: ['-89.9', '-89.877', '-89.8766', '-160.00', '，±180'] },
  speed: { ms: ['5.14', '5.144', 'm/s'], kmh: ['18.52', '18.520', 'km/h'], kt: ['10.00', '10.000', 'kt'] },
  // 0.5 m，0.5018 m（3桁と4桁），差，静止試験の0 m，σ 0.3 m
  length: { m: ['0.500', '0.502', '0.5018', '+0.002', '0.5000', '0.3000', 'm'], cm: ['50.0', '50.2', '50.18', '+0.2', '50.00', '30.00', 'cm'], mm: ['500', '502', '501.8', '+2', '500.0', '300.0', 'mm'] },
};
/* 1つの組の，画面とCSVの期待値 */
function want(set) {
  const [time, latlon, height, heading, speed, length] = ['time', 'latlon', 'height', 'heading', 'speed', 'length'].map((k) => WANT[k][set[k]]);
  const at = (k) => WANT[k][set.csv === 'fixed' ? { time: 'utc', height: 'msl', heading: '360', speed: 'ms', length: 'm' }[k] : set[k]];
  const c = { time: at('time'), height: at('height'), heading: at('heading'), speed: at('speed'), length: at('length') }, u = c.length[6];
  return {
    nav: [[time[0], time[1], ''], ['緯度', latlon[0], latlon[2]], ['経度', latlon[1], latlon[2]], [height[0], height[1], 'm'], ['水平 σ', length[0], length[6]], ['対地速度', speed[0], speed[2]]],
    hv: [['方位', heading[0], '°'], ['基線長', length[1], length[6]], ['設定', length[0], length[6]], ['差', length[3], length[6]]],
    still: [['方位', heading[1], '°'], ['基線長', length[2], length[6]], [height[4], height[2], 'm']],
    two: [['緯度', latlon[2]], [height[0], 'm'], ['東西 σ', length[6]], ['高さ', 'm'], ['水平距離', length[6]], ['方位', '°']],
    twoHeight: [height[2], height[3], '1.0000'],
    spread: [['50%', length[6]], ['平均緯度', latlon[2]], [`平均${height[0]}`, 'm']],
    head: [c.time[0], '緯度 [°]', `${c.height[0]} [m]`, `緯度σ [${u}]`, `${c.height[0]}σ [m]`, `対地速度 [${c.speed[2]}]`, `進路 [°${c.heading[4]}]`, `方位 [°${c.heading[4]}]`, `基線長 [${u}]`, `日付（${c.time[0]}）`],
    row: [c.time[2], '35.395166667', c.height[2], c.length[5], '0.9000', c.speed[1], c.heading[3], c.heading[2], c.length[2], c.time[3]],
    stillCsv: [`方位,°${c.heading[4]},1,${c.heading[2]}`, `基線長,${u},1,${c.length[2]}`, `${c.height[4]},m,1,${c.height[2]}`],
    twoCsv: [`東西 [${u}],南北 [${u}],高さ [m],水平距離 [${u}],距離 [${u}],方位 [°${c.heading[4]}],水平σ [${u}]`, `点,点数,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],${c.height[0]} [m],東西σ [${u}],南北σ [${u}],高さσ [m]`, `A,1,1,35.395166667,136.246166667,${c.height[2]},,,`],
  };
}
/* 画面の中で，組を1つずつ選び，字を集める */
const collect = (sets) => ev(async (all) => {
  const cells = (sel) => { const n = document.querySelector(sel); return [...n.children].map((x) => x.textContent); }, out = [];
  const nav = (k) => cells(`tr[data-help="nav.${k}"]`), hv = (k) => cells(`#hv [data-help="heading.${k}"]`), row = (k, ...i) => { const r = cells(`tr[data-help="${k}"]`); return i.map((x) => r.at(x)); };
  const save = async (act) => { files.length = 0; act(); for (let i = 0; i < 50 && !files.length; i++) await null; return files[0].slice(1).split('\r\n'); };
  for (const set of all) {
    for (const [k, v] of Object.entries(set)) { const r = PREFS.set(`fmt.${k}`, v); if (!r.ok) throw new Error(k + r.why); }
    put(window.last); // 3秒で「—」になる前の値にする
    frame();
    const csv = (await save(() => APP.act('csv'))).map((l) => l.split(',')), last = csv.findLast((l) => /:30:00\.000$/.test(l[0])), still = await save(() => press('static.csv')), two = await save(() => press('twopoint.csv')), pick = [0, 2, 4, 7, 9, 10, 11, 13, 17, 21];
    out.push({
      nav: ['utc', 'lat', 'lon', 'alt', 'sigma', 'speed'].map(nav), hv: ['hdg', 'len', 'base', 'diff'].map(hv),
      still: ['hdg', 'len', 'u'].map((k) => row(`static.${k}`, 0, 1, 4)), two: ['lat', 'alt', 'se', 'u', 'h', 'az'].map((k) => row(`twopoint.${k}`, 0, -1)), twoHeight: [...row('twopoint.alt', 1, 2), ...row('twopoint.u', 1)],
      spread: ['r50', 'lat', 'alt'].map((k) => row(`scatter.${k}`, 0, -1)),
      head: pick.map((i) => csv[0][i]), row: pick.map((i) => last[i]),
      stillCsv: ['方位', '基線長'].map((n) => still.find((l) => l.startsWith(`${n},`))).concat(still.find((l) => /^(高さ|楕円体高),/.test(l))).map((l) => l.split(',').slice(0, 4).join()), twoCsv: [two[1], two[4], two[5]],
    });
  }
  return out;
}, sets);

test('全部の組で，画面とCSVの字と単位が，手で書いた値と同じ．生のログと，基板へ送ったものは変わらない', async () => {
  let sets = [{}];
  for (const k of ['time', 'latlon', 'height', 'heading', 'speed', 'length', 'csv']) sets = sets.flatMap((s) => PREFS.item(`fmt.${k}`).choices.map(([v]) => ({ ...s, [k]: v })));
  A.equal(sets.length, 432);
  await ev((set) => { window.last = set; }, SET);
  const text = await ev(() => APP.rx.raw.map((x) => x.text)), n = await ev(() => APP.rx.lines), sent = await ev(() => src.sent.length);
  const got = await collect(sets);
  sets.forEach((s, i) => A.deepEqual(got[i], want(s), JSON.stringify(s)));
  const now = await ev(() => APP.rx.raw.map((x) => x.text)), lines = await ev((set) => set.map(([kind, s]) => UM[kind](s)), SET);
  A.equal(await ev(() => APP.rx.lines), n + 432 * SET.length);
  const all = [...text, ...Array(432).fill(lines).flat()].slice(-2000); // コンソールに残るのは，新しい2000行
  A.deepEqual(now, all);
  A.deepEqual([await ev(() => src.sent.length), ui.errors], [sent, []]);
});

/* ---- 単位の書き残し．全部を，はじめと違う値にする ---- */
const OTHER = { time: 'jst', latlon: 'dms', latlonDigits: 6, height: 'ell', heightDigits: 1, heading: '180', angleDigits: 2, sigmaDigits: 3, testAngleDigits: 2, speed: 'kt', speedDigits: 1, length: 'cm', lengthDigits: 4, testLengthDigits: 5, cnDigits: 1, csv: 'fixed' };
const change = (set) => ev((s) => { for (const [k, v] of Object.entries(s)) PREFS.set(`fmt.${k}`, v); put(window.last); frame(); }, set);
test('単位を全部変えると，どの配置のどの枠にも，はじめの単位と名前が残らない', async () => {
  A.deepEqual(Object.keys(OTHER).map((k) => `fmt.${k}`).sort(), PREFS.ITEMS.filter((x) => x.group === 'fmt').map((x) => x.id).sort());
  for (const [k, v] of Object.entries(OTHER)) A.notEqual(PREFS.item(`fmt.${k}`).init, v, k);
  await change(OTHER);
  const FIXED = ['楕円体高', '高さ', '高さ σ', '平均楕円体高']; // 高さの単位は，いつもm
  let units = 0;
  for (const layout of ['std', 'head', 'corr', 'conf', null]) {
    const got = await ev((id) => {
      if (id) APP.act('layout', id); else for (const x of ['nav', 'static', 'twopoint', 'scatter', 'rtcm']) APP.act('show', x);
      frame(); frame();
      const texts = [...document.querySelectorAll('#w .p:not(#p-console):not(#p-message):not(#p-fields)')].flatMap((pane) => [...pane.querySelectorAll('td,th,i,b,small,p,span,div')].filter((n) => !n.children.length || n.tagName === 'TH').map((n) => [n.closest('tr,[data-help]')?.firstElementChild?.textContent || '', n.textContent]));
      return texts;
    }, layout);
    for (const [name, s] of got) {
      A.doesNotMatch(s, /UTC|標高|m\/s|\d m$/, `${layout} ${name}`);
      if (s === 'm') { units++; A.ok(FIXED.includes(name), `${layout} ${name}：mのまま`); }
    }
  }
  A.ok(units >= 5, String(units));
});
test('図の中の字も替わる：方位の目盛り，時系列の目盛りと値，散らばりの円', async () => {
  const words = (set) => ev((set) => { // 描き直しは，値を変えたときのもの
    const real = CanvasRenderingContext2D.prototype.fillText, got = { series: [], spread: [] };
    CanvasRenderingContext2D.prototype.fillText = function (s, ...a) { (this.canvas.closest('#p-series') ? got.series : got.spread).push(s); return real.call(this, s, ...a); };
    APP.act('layout', 'std');
    APP.view.bands = ['hdg', 'len', 'alt', 'sh'];
    APP.act('show', 'scatter');
    put(window.last);
    PREFS.resetAll('fmt');
    for (const [k, v] of Object.entries(set)) PREFS.set(`fmt.${k}`, v);
    frame();
    frame();
    CanvasRenderingContext2D.prototype.fillText = real;
    return { ...got, side: [...document.querySelectorAll('#p-series .band')].map((n) => [...n.querySelectorAll('div,p')].map((x) => x.textContent)), dial: [...document.querySelectorAll('#dial text')].map((n) => n.textContent) };
  }, set);
  const a = await words(OTHER);
  A.deepEqual(a.dial, ['N', '30', '60', 'E', '120', '150', 'S', '-150', '-120', 'W', '-60', '-30']);
  A.deepEqual(a.side, [['方位', '-89.88 °'], ['基線長', '50.18 cm'], ['楕円体高', '123.5 m'], ['水平 σ', '50.00 cm']]);
  A.ok(a.series.includes('-90.5') && a.series.includes('50.5') && !a.series.includes('0.505') && !a.series.includes('269.5'), a.series.join());
  A.ok(a.spread.some((s) => /^[\d.]+ cm$/.test(s)) && !a.spread.some((s) => / m$/.test(s)), a.spread.join());
  const b = await words({});
  A.deepEqual(b.dial, ['N', '30', '60', 'E', '120', '150', 'S', '210', '240', 'W', '300', '330']);
  A.deepEqual(b.side, [['方位', '270.1 °'], ['基線長', '0.502 m'], ['標高', '86.40 m'], ['水平 σ', '0.500 m']]);
  A.ok(b.series.includes('269.5') && b.series.includes('0.505') && !b.series.includes('-90.5') && !b.series.includes('50.5'), b.series.join());
  A.ok(b.spread.some((s) => /^[\d.]+ m$/.test(s)) && !b.spread.some((s) => / cm$/.test(s)), b.spread.join());
});
test('ヘルプと使い方の文も，今の単位と名前になる．戻すと，元の文に戻る', async () => {
  const texts = () => ev(() => Object.fromEntries(Object.entries(HELP).filter(([id]) => !id.startsWith('prefs.')).map(([id, h]) => [id, JSON.stringify(h)])));
  await ev(() => PREFS.resetAll());
  const was = await texts();
  await change(OTHER);
  const now = await texts(), ids = (re) => Object.keys(now).filter((id) => re.test(now[id])).sort();
  for (const s of Object.values(now)) A.doesNotMatch(s, /\{\w+[:.]|undefined|NaN/);
  // 変わらないもの：高さと，RTCMの座標，コンソールの行の時刻
  A.deepEqual(ids(/ \[m\]/), ['nav.alt', 'scatter.alt', 'series.alt', 'static.u', 'twopoint.alt', 'twopoint.su', 'twopoint.u']);
  A.deepEqual(ids(/m\/s/), []);
  A.deepEqual(ids(/標高/), ['message.GGA']); // 届いた文の中身の説明
  A.deepEqual(ids(/UTC/), ['fields.unit', 'manual.record', 'menu.csv', 'nav.utc']); // fields.unit は，届いた字の時刻がいつもUTCなこと．CSVは「UTCとm」にしてある．nav.utc は，UTCとの差の説明
  A.deepEqual(ids(/[緯経]度 \[/), []); // 度分秒は，値の中に記号が入る
  await ev(() => PREFS.resetAll());
  A.deepEqual(await texts(), was);
  A.deepEqual(ui.errors, []);
});
test('知らせ：最小化していて，表示を一時停止していても，今の値で鳴る．なしに戻すと鳴らない．基板へは何も送らない', async () => {
  const n = await ev(() => src.sent.length);
  const rung = (set) => ev(async (prefs) => {
    window.tones = 0;
    window.AudioContext = class { constructor() { this.state = 'running'; this.currentTime = 0; } createGain() { return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {} } }; } createOscillator() { return { frequency: {}, connect() {}, start() { tones++; }, stop() {} }; } };
    PREFS.resetAll();
    src.feed('ok', 6);
    frame();
    for (const [k, v] of Object.entries(prefs)) PREFS.set(`diag.${k}`, v);
    if (!APP.frozen) APP.act('pause');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try { frame(); src.feed('noslave', 6); frame(); await null; await null; } finally { delete document.hidden; }
    const out = [tones, APP.frozen, APP.diag.find((r) => r.key === 'sub').st];
    APP.act('play');
    return out;
  }, set);
  A.deepEqual(await rung({ sound: 'bad', hold: 0 }), [2, true, 'ok']); // 画面は，止めた時点のまま
  A.deepEqual(await rung({ hold: 2 }), [0, true, 'ok']);
  A.deepEqual([await ev(() => src.sent.length), ui.errors], [n, []]);
});
