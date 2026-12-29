// 環境設定「単位と書式」で字が長くなったときの，小さい画面．画面は test/ui/_page.js で開く．字の切れ，横の送り，単位の抜けを見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('../ui/_page.js');

const SIZES = [[911, 512], [1024, 600]], pages = new Map();
before(() => Promise.all(SIZES.map(async (size) => {
  const ui = await open({ size, boot: 'window.src = hand(); APP.boot({ source: src }).then(() => { APP.act("base", 0.5); window.done = true; });' });
  await ui.page.waitForFunction(() => window.done);
  pages.set(size, ui);
})));
after(() => Promise.all([...pages.values()].map((ui) => ui.close())));

/* 1組の行．はじめの値は，v1でも切れない大きさ */
const lines = ({ lat = '3523.7100', lon = '13614.7700,E', alt = '86.4567', heading = '200.1230', pitch = '1.2345', len = '0.5018' } = {}) => [
  ['nmea', `GNGGA,153000.00,${lat},N,${lon},1,20,0.6,${alt},M,37.1,M,,`], ['nmea', `GNRMC,153000.00,A,${lat},N,${lon},10.0,200.0,271226,,,A,V`], ['nmea', 'GNGST,153000.00,1.0,,,,0.3,0.4,0.9'],
  ['uni', `UNIHEADINGA,89,GPS,FINE,2451,55818000,0,0,18,11;SOL_COMPUTED,NARROW_INT,${len},${heading},${pitch},0.0000,0.1234,0.8000,"999",29,25,25,21,3,01,3,f3`]];
const put = (p, set) => p.evaluate((s) => src.lines(s.map(([kind, t]) => UM[kind](t)), 0), set);
const prefs = (p, set) => p.evaluate((s) => { PREFS.resetAll('fmt'); for (const [k, v] of Object.entries(s)) { const r = PREFS.set(`fmt.${k}`, v); if (!r.ok) throw new Error(k + r.why); } }, set);
/* 字が欄に入らない所と，横に送る枠 */
const cut = (p, sel) => p.evaluate((s) => {
  const body = document.querySelector(s), out = body.scrollWidth > body.clientWidth ? [`横に送る ${body.scrollWidth}/${body.clientWidth}`] : [];
  for (const n of body.querySelectorAll('td,th')) {
    const at = document.createRange(), css = getComputedStyle(n);
    at.selectNodeContents(n);
    const need = at.getBoundingClientRect().width, room = n.getBoundingClientRect().width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - parseFloat(css.borderRightWidth);
    if (n.textContent && need > room + 0.05) out.push(`${n.textContent} ${need.toFixed(1)}/${room.toFixed(1)}`);
  }
  return out;
}, sel);

test('静止試験：±180°，楕円体高，長さの単位，桁の最大，100 m以上の標高でも，平均の値が切れない', async () => {
  const cases = [
    [{}, {}, ['200.123', '86.4567']], [{}, { alt: '186.4567' }, ['200.123', '186.4567']],
    [{ heading: '180' }, {}, ['-159.877', '86.4567']], [{ height: 'ell' }, {}, ['200.123', '123.5567']],
    [{ testAngleDigits: 4, testLengthDigits: 5 }, { pitch: '-12.3456', alt: '186.45670' }, ['200.1230', '186.45670']],
    [{ testAngleDigits: 4, testLengthDigits: 5, heading: '180', height: 'ell', length: 'mm' }, { pitch: '-12.3456', alt: '186.45670', len: '12.3456' }, ['-159.8770', '223.55670']]];
  for (const [size, ui] of pages) for (const [set, values, want] of cases) {
    const p = ui.page, say = `${size} ${JSON.stringify(set)} ${JSON.stringify(values)}`;
    await prefs(p, set);
    await p.evaluate(() => { APP.act('layout', 'head'); src.lines([], 0); document.querySelector('[data-help="static.start"]').click(); });
    await put(p, lines(values));
    await p.evaluate(() => document.querySelector('[data-help="static.stop"]').click());
    await sleep(150);
    A.deepEqual(await p.evaluate(() => ['hdg', 'u'].map((k) => document.querySelector(`tr[data-help="static.${k}"]`).cells[1].textContent)), want, say);
    A.deepEqual(await cut(p, '.pane-static'), [], say);
  }
});
test('測位：緯度経度の形，速度の単位，細かさを変えても，横に送らず，名前も切れない', async () => {
  for (const [size, ui] of pages) for (const layout of ['std', 'head', 'corr', 'conf']) for (const set of [{}, { latlonDigits: 9 }, { latlon: 'dm', latlonDigits: 9, speed: 'kmh' }, { latlon: 'dms', speed: 'kmh', length: 'mm' }, { latlon: 'dms', latlonDigits: 9, speed: 'kmh', length: 'mm', height: 'ell', time: 'jst' }]) {
    const p = ui.page;
    await prefs(p, set);
    await p.evaluate((l) => APP.act('layout', l), layout);
    if (!(await p.locator('.pane-nav').count()) || !(await p.locator('.pane-nav').isVisible())) continue;
    await put(p, lines({ lon: '17959.98765,W' }));
    await sleep(150);
    A.deepEqual(await cut(p, '.pane-nav'), [], `${size} ${layout} ${JSON.stringify(set)}`);
  }
});
test('方位計：長さの単位を変えても，方位の字が図の外へ出ない', async () => {
  let n = 0;
  for (const [size, ui] of pages) for (const layout of ['std', 'head']) for (const length of ['m', 'cm', 'mm']) {
    const p = ui.page;
    await prefs(p, { length });
    await p.evaluate((l) => APP.act('layout', l), layout);
    await put(p, lines());
    await sleep(150);
    const out = await p.evaluate(() => {
      const r = document.querySelector('#dial').getBoundingClientRect(), side = document.querySelector('#hv').getBoundingClientRect();
      return [...document.querySelectorAll('#dial text, #dial circle')].map((x) => [x.textContent || '円', x.getBoundingClientRect()]).filter(([, b]) => b.left < r.left || b.right > r.right || b.right > side.left || b.top < r.top || b.bottom > r.bottom).map(([s]) => s);
    });
    A.deepEqual(out, [], `${size} ${layout} ${length}`);
    n++;
  }
  A.equal(n, 12);
});
test('時系列：値が—でも，cmとmmの単位は残る．mと，単位の変わらない段は，前と同じ「—」', async () => {
  const p = pages.get(SIZES[0]).page, side = () => p.evaluate(() => [...document.querySelectorAll('#p-series .band')].map((n) => [n.querySelector('div').textContent, n.querySelector('p').textContent]));
  await p.evaluate(() => { APP.act('layout', 'std'); APP.view.bands = ['hdg', 'len', 'sh']; });
  for (const [length, want] of [['mm', '— mm'], ['cm', '— cm'], ['m', '—']]) {
    await prefs(p, { length });
    await put(p, lines());
    await p.evaluate(() => { for (let i = 0; i < 8; i++) src.lines([UM.nmea('GNZDA,1')], 500); }); // 方位と測位だけが4秒止まる
    await sleep(150);
    A.deepEqual(await side(), [['方位', '—'], ['基線長', want], ['水平 σ', want]], length);
    A.deepEqual(await p.locator('#p-series .band').evaluateAll((a) => a.filter((n) => n.scrollWidth > n.clientWidth).length), 0);
  }
  await prefs(p, {});
});
test('メッセージの中身：受信文字列の時刻と日付は，日本時間を選んでもUTCのままで，単位の欄に「UTC」と出る', async () => {
  for (const time of ['utc', 'jst']) for (const ui of pages.values()) {
    const p = ui.page;
    await prefs(p, { time });
    await p.evaluate(() => APP.act('layout', 'conf'));
    for (const [name, want] of [['GNGGA', [['時刻', '153000.00', 'UTC']]], ['GNRMC', [['時刻', '153000.00', 'UTC'], ['日付', '271226', 'UTC']]], ['GNGST', [['時刻', '153000.00', 'UTC']]]]) {
      await p.evaluate((n) => { APP.pick = n; }, name);
      await put(p, lines());
      await sleep(150);
      A.deepEqual(await p.evaluate(() => [...document.querySelectorAll('#fields tr')].map((r) => [...r.cells].map((c) => c.textContent)).filter((r) => /^(時刻|日付)$/.test(r[1])).map((r) => r.slice(1))), want, `${name} ${time}`);
      A.equal(await p.locator('.pane-fields').evaluate((n) => n.scrollWidth <= n.clientWidth), true, name);
    }
  }
});
test('診断の「測位」のヘルプ：要る解の種類を変えると，目安が出る．戻すと消える', async () => {
  const p = pages.get(SIZES[0]).page, guide = (v) => p.evaluate((x) => { PREFS.set('diag.fixLevel', x); return HELP['diag.fix'].guide; }, v);
  A.equal(await guide('fix'), 'RTK Fix（環境設定）');
  await p.evaluate(() => { APP.act('layout', 'std'); });
  await p.locator('#diag tr[data-help="diag.fix"]').hover();
  await p.locator('#tip').waitFor();
  A.match(await p.locator('#tip').textContent(), /目安RTK Fix（環境設定）/);
  A.deepEqual([await guide('dgnss'), await guide('any')], ['DGNSS以上（環境設定）', undefined]);
});
test('画面の中で例外が出ていない', () => { for (const ui of pages.values()) A.deepEqual(ui.errors, []); });
