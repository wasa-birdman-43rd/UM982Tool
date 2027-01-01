// 環境設定「見た目」の配色と，主と副の色：字と地，線と地の明るさの比．「偽データ」がいつも読めること．画面は test/ui/_page.js で開く．効き目は look.test.js
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open, sleep } = require('../ui/_page.js');

const WEB = path.join(__dirname, '../../web'), css = fs.readFileSync(path.join(WEB, 'style.css'), 'utf8');
/* style.css の，その配色の変数 */
const vars = (head) => Object.fromEntries([...css.slice(css.indexOf(`${head}{`)).split('}')[0].matchAll(/--(\w+):(#[0-9a-f]+)/g)].map((m) => [m[1], m[2]]));
const THEMES = { std: vars(':root'), high: vars(':root[data-theme=high]'), dark: vars(':root[data-theme=dark]') };
/* WCAG 2 の明るさの比．web/plot.js の PLOT.contrast とは別に書く */
const bright = (c) => { const s = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join('') : c.slice(1); return [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => { const v = parseInt(s.slice(2 * i, 2 * i + 2), 16) / 255; return sum + w * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0); };
const ratio = (a, b) => { const [x, y] = [bright(a), bright(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/* 画面で重なる組の全部．名前は style.css の変数．[上の色, その下に来る地] */
const LETTERS = [
  ['ink', 'face pane cap act pick on th tip warn bad ok'], ['both', 'pane'], ['sub', 'face pane cap act pick th tip warn'], ['off', 'pane face pick warn'], ['old', 'pane pick'], ['dis', 'pane face pick'],
  ['main', 'pane cap act pick warn bad'], ['slave', 'pane cap act'], ['pane', 'ink'], ['marked', 'mark'],
];
const SHAPES = [
  ['line', 'pane face cap act'], ['grid', 'pane th'], ['ring', 'pane'], ['cross', 'pane'], ['tick', 'pane'], ['dial', 'pane'], ['rim', 'pane face'], ['rimoff', 'pane face'], ['rimdis', 'pane face'],
  ['edge', 'pane face tip'], ['tipline', 'tip'], ['onedge', 'pane face on'], ['rule', 'face'], ['hi', 'face'], ['tri', 'pane face'], ['icon', 'face on'], ['icondis', 'face'], ['rec', 'face on'], ['disrec', 'face'],
  ['thumb', 'face'], ['thumbon', 'face'], ['cur', 'pane face'], ['main', 'pane face'], ['slave', 'pane'], ['both', 'pane'], ['ink', 'pane'],
];
const pairs = (table) => table.flatMap(([a, grounds]) => grounds.split(' ').map((b) => [a, b]));
const under = (theme, table, least) => Object.fromEntries(pairs(table).map(([a, b]) => [`${a}/${b}`, ratio(THEMES[theme][a], THEMES[theme][b])]).filter(([, r]) => r < least).map(([k, r]) => [k, r.toFixed(2)]));

test('配色は，標準にある色の名前を全部持ち，どの色も組の表に出てくる', () => {
  const names = Object.keys(THEMES.std);
  A.equal(names.length, 41);
  for (const theme of ['high', 'dark']) A.deepEqual(Object.keys(THEMES[theme]).sort(), [...names, 'mark', 'marked'].sort(), theme);
  A.deepEqual([...new Set([...pairs(LETTERS), ...pairs(SHAPES)].flat())].sort(), [...names, 'mark', 'marked'].sort());
});
test('高コントラスト：字は7以上，線と図は3以上．暗い：字は4.5以上，線と図は3以上', () => {
  A.deepEqual([under('high', LETTERS, 7), under('high', SHAPES, 3)], [{}, {}]);
  A.deepEqual([under('dark', LETTERS, 4.5), under('dark', SHAPES, 3)], [{}, {}]);
});
/* 青みを足したときも，比は前より下げていない（ツールバーの上の白い線と地の1組だけ，0.01下がった）．使えない部品の字，薄い線などが届かない */
const STD_LETTERS = { 'off/pane': '3.54', 'off/face': '3.13', 'off/pick': '2.63', 'off/warn': '3.11', 'old/pane': '2.85', 'old/pick': '2.12', 'dis/pane': '2.61', 'dis/face': '2.31', 'dis/pick': '1.94', 'slave/cap': '3.70', 'slave/act': '3.26' };
const STD_SHAPES = {
  'line/pane': '2.40', 'line/face': '2.11', 'line/cap': '1.86', 'line/act': '1.64', 'grid/pane': '1.41', 'grid/th': '1.31', 'ring/pane': '1.92', 'cross/pane': '1.61', 'tick/pane': '2.85',
  'rimoff/pane': '2.05', 'rimoff/face': '1.81', 'rimdis/pane': '1.74', 'rimdis/face': '1.54', 'tipline/tip': '1.44', 'onedge/pane': '2.85', 'onedge/face': '2.51', 'onedge/on': '2.11', 'rule/face': '1.66', 'hi/face': '1.13',
  'icondis/face': '1.91', 'disrec/face': '1.85', 'thumb/face': '1.54', 'thumbon/face': '2.31',
};
test('標準：4.5（線と図は3）に届かない組は，下の表のものだけ．色を変えて増やさない', () => {
  A.deepEqual(under('std', LETTERS.filter(([a]) => a !== 'marked'), 4.5), STD_LETTERS);
  A.deepEqual(under('std', SHAPES, 3), STD_SHAPES);
});
test('色は，style.css の配色の所だけに書いてある', () => {
  const rest = css.replace(/\/\*[^]*?\*\//g, '').replace(/^:root[^}]*\}/gm, '');
  A.ok(rest.length > 9000);
  A.deepEqual(rest.match(/[:,\s]#[0-9a-f]{3,8}(?=\s*[;}),])/gi) || [], []);
  for (const f of [...fs.readdirSync(WEB), ...fs.readdirSync(path.join(WEB, 'panes')).map((x) => `panes/${x}`)].filter((x) => x.endsWith('.js'))) A.doesNotMatch(fs.readFileSync(path.join(WEB, f), 'utf8'), /['"`:]#([0-9a-f]{3}|[0-9a-f]{6})\b/i, f);
});

/* ---- 開いた画面で ---- */
let ui, p;
before(async () => {
  ui = await open({ boot: "window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 41); src.feed('weak', 23); APP.act('base', 0.5); window.done = true; });" });
  p = ui.page;
  await p.waitForFunction(() => window.done);
});
after(() => ui.close());

/* 見えている字の全部の，実際の色と，その下の地の比．使えない部品の字も見る．図（canvas）の字は，上の表で見る */
const scan = () => p.evaluate(() => {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), out = new Map();
  const hex = (c) => { const v = c.match(/[\d.]+/g).map(Number); return v.length > 3 && v[3] === 0 ? null : `#${v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`; };
  let n = 0;
  while (walk.nextNode()) {
    const at = walk.currentNode.parentElement;
    if (!walk.currentNode.data.trim() || !at.getClientRects().length || at.closest('script')) continue;
    const css = getComputedStyle(at), text = hex(at.closest('svg') ? css.fill : css.color);
    let up = at, ground = null;
    while (up && !(ground = hex(getComputedStyle(up).backgroundColor))) up = up.parentElement;
    n++;
    const key = `${text} ${ground || '#ffffff'}`, r = PLOT.contrast(text, ground || '#ffffff');
    if (!out.has(key)) out.set(key, [r, `${walk.currentNode.data.trim().slice(0, 12)}（${at.closest('[id]')?.id}）`]);
  }
  return { n, list: [...out] };
});
test('4つの配置，環境設定の窓，使い方，メニュー，確認，ヒントの，見えている字の全部', async () => {
  for (const [theme, least] of [['high', 7], ['dark', 4.5]]) {
    const see = async (what) => { await sleep(150); const { n, list } = await scan(); A.ok(n > 60, what); A.deepEqual(list.filter(([, [r]]) => r < least), [], `${theme} ${what}`); };
    await p.evaluate((t) => PREFS.set('look.theme', t), theme);
    for (const id of ['std', 'head', 'corr', 'conf']) { await p.evaluate((l) => APP.act('layout', l), id); await see(id); }
    await p.locator('#menu span').first().click();
    await p.locator('.pop [data-help="menu.csv"]').hover();
    await p.locator('#tip').waitFor();
    await see('メニューとヒント');
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
    await p.evaluate(() => { APP.act('prefs', 'look.theme'); });
    for (const group of await p.locator('#prefs nav button').all()) { await group.click(); await see('環境設定'); }
    await p.locator('#prefs footer button').first().click();
    await p.locator('#ask').waitFor();
    await see('確認');
    await p.keyboard.press('Escape');
    await p.evaluate(() => { APP.prefs.close(); APP.act('manual', 'manual.start'); });
    await see('使い方');
    await p.keyboard.press('Escape');
  }
  await p.evaluate(() => PREFS.resetAll());
  A.deepEqual(ui.errors, []);
});
test('PLOT.contrast：試験の計算と同じ．PLOT.apart：同じ色は0，白と黒は100', async () => {
  const list = [['#000', '#fff'], ['#0050b4', '#ffffff'], ['#d04000', '#e2e2e2'], ['#7ab0ff', '#4e3f00']];
  const got = await p.evaluate((l) => [l.map(([a, b]) => PLOT.contrast(a, b)), PLOT.apart('#123456', '#123456'), PLOT.apart('#000', '#fff')], list);
  list.forEach(([a, b], i) => A.ok(Math.abs(got[0][i] - ratio(a, b)) < 0.01, `${a} ${b} ${got[0][i]}`));
  A.ok(got[1] === 0 && Math.abs(got[2] - 100) < 0.1, String(got));
});
test('主と副の色：配色か相手の色と見分けにくい色は使わず，配色の色で出して，行に注意を出す', async () => {
  await p.evaluate(() => { APP.act('layout', 'std'); APP.act('prefs', 'look.theme'); });
  const see = async (set) => {
    await p.evaluate((s) => { PREFS.resetAll(); for (const [k, v] of Object.entries(s)) if (!PREFS.set(k, v).ok) throw new Error(k); }, set);
    await sleep(150);
    return p.evaluate(() => [document.querySelector('#dial circle:not([fill=none])').getAttribute('fill'), document.querySelector('#dial path[fill]:not([fill=none])').getAttribute('fill'), ...['look.main', 'look.sub'].map((id) => { const n = document.querySelector(`tr[data-id="${id}"] .why`); return !!n && n.getClientRects().length > 0 && /使えない色/.test(n.textContent); })]);
  };
  A.deepEqual(await see({}), ['#0050b4', '#d04000', false, false]);
  A.deepEqual(await see({ 'look.main': '#004d40' }), ['#004d40', '#d04000', false, false]);
  A.deepEqual(await see({ 'look.main': '#ffff00' }), ['#0050b4', '#d04000', true, false], '白い地に黄色');
  A.deepEqual(await see({ 'look.sub': '#0050b5' }), ['#0050b4', '#d04000', false, true], '主とほとんど同じ');
  A.deepEqual(await see({ 'look.main': '#7a2000', 'look.sub': '#7a2100' }), ['#0050b4', '#d04000', true, true], '2つがほとんど同じ');
  A.deepEqual(await see({ 'look.theme': 'dark', 'look.main': '#0050b4' }), ['#7ab0ff', '#ffb48a', true, false], '暗い地に濃い青');
  A.deepEqual(await see({ 'look.theme': 'dark', 'look.main': '#80e0a0' }), ['#80e0a0', '#ffb48a', false, false]);
  await p.evaluate(() => { PREFS.resetAll(); APP.prefs.close(); });
  A.deepEqual(ui.errors, []);
});
const FIELDS = ['model', 'lines', 'last', 'diag', 'fix', 'age', 'hdg', 'clock'];
test('「偽データ」は，どの配色，欄，字の大きさ，窓の大きさでも，窓の中にあり，読める', async () => {
  let n = 0;
  for (const [w, h] of [[1440, 860], [911, 512]]) for (const theme of ['std', 'high', 'dark']) for (const status of [FIELDS, [], ['diag', 'clock', 'age']]) for (const px of [12, 18]) {
    await p.setViewportSize({ width: w, height: h });
    await p.evaluate((s) => { for (const [k, v] of Object.entries(s)) { const r = PREFS.set(k, v); if (!r.ok) throw new Error(k + r.why); } }, { 'look.theme': theme, 'look.status': status, 'look.text': px, 'look.toolbar': [], 'fmt.time': 'jst' });
    await p.evaluate(() => { APP.act('record'); APP.say('ファイルに書けません．場所と空きを確かめる'.repeat(3)); });
    await sleep(120);
    const got = await p.evaluate(() => {
      const n = document.querySelector('#fake'), r = n.getBoundingClientRect(), t = document.createRange(), c = getComputedStyle(n), hex = (s) => `#${s.match(/\d+/g).slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
      t.selectNodeContents(n);
      const b = t.getBoundingClientRect(), top = [b.left + 1, (b.left + b.right) / 2, b.right - 1].every((x) => document.elementFromPoint(x, (b.top + b.bottom) / 2) === n);
      return { text: n.textContent, inside: b.left >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && b.width > 40, top, ratio: PLOT.contrast(hex(c.color), hex(c.backgroundColor)) };
    });
    A.deepEqual([got.text, got.inside, got.top], ['偽データ', true, true], `${w}×${h} ${theme} ${status} ${px}`);
    A.ok(got.ratio >= 7, `${theme} ${got.ratio}`);
    n++;
  }
  A.equal(n, 36);
  await p.evaluate(() => APP.say(''));
  await p.evaluate(() => PREFS.resetAll());
  await p.setViewportSize({ width: 1440, height: 860 });
  A.deepEqual(ui.errors, []);
});
