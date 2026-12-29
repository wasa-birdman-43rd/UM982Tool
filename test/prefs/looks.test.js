// 環境設定「見た目」の組み合わせ：拡大，行の高さ，並べ替え，描画の回数．画面は test/ui/_page.js で開く．1つずつの効き目は look.test.js，「偽データ」の表示は theme.test.js
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('../ui/_page.js');

let ui, p;
const BOOT = "window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 41); src.feed('weak', 23); APP.act('base', 0.5); window.done = true; });";
const sets = (set) => p.evaluate((s) => { PREFS.resetAll(); for (const [k, v] of Object.entries(s)) { const r = PREFS.set(k, v); if (!r.ok) throw new Error(k + r.why); } }, set);
/* 窓の大きさの知らせ（resize）は，次に描くときに届く．混んだPCでは，待つ時間だけでは足りない */
const size = async (width, height) => {
  await p.setViewportSize({ width, height });
  await p.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await sleep(250);
};
before(async () => { ui = await open({ boot: BOOT }); p = ui.page; await p.waitForFunction(() => window.done); });
after(() => ui.close());

test('文字の大きさ：配置は，その倍率の小さい窓と同じ．はみ出さない', async () => {
  const boxes = (cells) => p.evaluate((cells) => [...document.querySelectorAll('#menu, #menu span, #tb, #tb > *, .p:not([hidden]), .p:not([hidden]) h2, .p:not([hidden]) :is(td,th,canvas,button), .gut, #sb, #sb > span')].filter((n) => n.getClientRects().length && (cells || !n.closest('table'))).map((n) => { const r = n.getBoundingClientRect(); return [n.closest('#menu,#tb,#sb,button') ? '帯' : n.id || n.className || n.tagName, ...[r.left, r.top, r.right, r.bottom].map((v) => v / PLOT.scale)]; }), cells);
  for (const [px, big, small] of [[18, [1440, 864], [960, 576]], [15, [1200, 720], [960, 576]], [10, [1000, 600], [1200, 720]]]) for (const id of ['std', 'head', 'corr', 'conf']) {
    await p.evaluate((l) => APP.act('layout', l), id);
    await sets({}); await size(...small);
    const want = await boxes(px > 10); // 10 pxでは，ちょうど入る表に，端数でスクロールバーが付くことがあり，列がその幅だけ動く
    await sets({ 'look.text': px }); await size(...big);
    const got = await boxes(px > 10), far = got.filter((b, i) => b.slice(1).some((v, k) => Math.abs(v - want[i]?.[k + 1]) > (b[0] === '帯' && k % 2 === 0 ? 6 : 1.6 * Math.max(1, 12 / px)))) // 帯とボタンの左右は，字の幅で決まる．字の幅は，倍率で少し違う
     .map((b) => [b, want[got.indexOf(b)]]);
    A.equal(await p.evaluate(() => PLOT.scale), px / 12);
    A.deepEqual([got.length > 40, got.length - want.length, far.slice(0, 3)], [true, 0, []], `${px} px ${id}`);
    A.deepEqual(await p.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollHeight <= innerHeight]), [true, true]);
  }
  await sets({}); await size(1440, 860);
});
test('文字の大きさ：窓に入らなければ，入る大きさで止まり，行に注意を出す．窓を広げると，選んだ大きさになる', async () => {
  await sets({ 'look.text': 18 });
  await p.evaluate(() => APP.act('prefs', 'look.text'));
  const see = async (w, h) => { await size(w, h); return p.evaluate(() => { const n = document.querySelector('tr[data-id="look.text"] .why'), b = document.querySelector('#prefs').getBoundingClientRect(); return [Math.round(PLOT.scale * 12), n.textContent, document.querySelector('tr[data-id="look.text"] input').value, b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight]; }); };
  A.deepEqual(await see(1024, 600), [13, '今の窓では 13 pxまで', '18', true]);
  A.deepEqual(await see(911, 512), [12, '今の窓では 12 pxまで', '18', true]);
  A.deepEqual(await see(1366, 768), [18, '', '18', true]);
  await p.evaluate(() => APP.prefs.close());
  await sets({}); await size(1440, 860);
});
test('文字の大きさを変えても，一覧，ヒント，グラフの線，境界のドラッグは，マウスの場所に合う', async () => {
  await p.evaluate(() => APP.act('layout', 'std'));
  for (const px of [12, 18, 10]) {
    await sets({ 'look.text': px }); await sleep(250);
    const box = (sel, i = 0) => p.locator(sel).nth(i).boundingBox(), near = (a, b, d, what) => A.ok(Math.abs(a - b) <= d, `${px} px ${what} ${a} ${b}`), k = px / 12;
    // メニューの一覧は，押した見出しの真下
    const head = await box('#menu span', 1);
    await p.mouse.click(head.x + 5, head.y + 5);
    const pop = await box('.pop');
    near(pop.x, head.x, 2, '一覧の左'); near(pop.y, head.y + head.height, 2 * k, '一覧の上');
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
    // ツールバーの選び方の一覧
    const pick = await box('#tb [data-help="tool.layout"]', 1);
    await p.mouse.click(pick.x + 5, pick.y + 5);
    const list = await box('.pop');
    near(list.x, pick.x, 2, '選び方の左'); near(list.y, pick.y + pick.height, 2 * k, '選び方の上');
    await p.keyboard.press('Escape');
    // ヒントは，乗せた項目のそばで，項目に重ならない
    const row = await box('#diag tr[data-help="diag.fix"]');
    await p.mouse.move(row.x + 20, row.y + 5, { steps: 2 });
    await p.locator('#tip').waitFor();
    const tip = await box('#tip'), gap = Math.max(tip.x - (row.x + row.width), row.x - (tip.x + tip.width), tip.y - (row.y + row.height), row.y - (tip.y + tip.height));
    A.ok(gap >= -0.5 && gap < 30 * k, `${px} px ヒント ${gap}`);
    // 時系列の縦の線は，マウスの下
    const plot = await box('#p-series canvas');
    await p.mouse.move(plot.x + plot.width * 0.4, plot.y + 30 * k, { steps: 2 });
    await sleep(250);
    const cur = await p.evaluate(() => [...document.querySelectorAll('.cur')].map((n) => n.getBoundingClientRect()).filter((r) => r.height).map((r) => r.left)[0]);
    near(cur, plot.x + plot.width * 0.4, 2 * k, '縦の線');
    // 境界は，引いた分だけ動く
    const gut = await box('.gut.v', 0);
    await p.mouse.move(gut.x + gut.width / 2, gut.y + 100); await p.mouse.down(); await p.mouse.move(gut.x + gut.width / 2 + 40, gut.y + 100, { steps: 4 }); await p.mouse.up();
    near((await box('.gut.v', 0)).x - gut.x, 40, 2, '境界');
    await p.evaluate(() => APP.act('layoutReset'));
  }
  await sets({});
  A.deepEqual(ui.errors, []);
});
test('表の行の高さ：どの配置と窓でも，診断の全部の行が見え，字が切れない', async () => {
  const { ruler, resize, drawn } = require('../ui/_look.js'), cdp = await p.context().newCDPSession(p);
  await p.evaluate(ruler);
  for (const row of [17, 24, 30]) for (const at of [[911, 512], [1024, 600]]) {
    await sets({ 'look.row': row });
    await resize(p, cdp, at);
    for (const id of ['std', 'head', 'corr', 'conf']) {
      await p.evaluate((l) => APP.act('layout', l), id);
      await drawn(p);
      const got = await p.evaluate(() => { const b = document.querySelector('.pane-diag'); return [document.querySelectorAll('#diag tr').length, document.querySelector('#diag tr:last-child').getBoundingClientRect().height, document.querySelector('#diag tr:last-child').getBoundingClientRect().bottom <= document.querySelector('#fix').getBoundingClientRect().top, b.scrollHeight <= b.clientHeight, ruler.look(), [...new Set([...document.querySelectorAll('#diag td, .pane-nav td, #static td, #stages td, #fields td, #config td')].filter((n) => n.getClientRects().length).map((n) => n.getBoundingClientRect().height))]]; });
      A.deepEqual(got, [7, row, true, true, [], [row]], `${row} px ${at} ${id}`);
    }
  }
  await cdp.detach();
  await sets({}); await size(1440, 860);
});
test('ツールバー：「ログの操作」を外しても，ログを開いている間は出る．並べ直しても，一時停止は1つ', async () => {
  await sets({ 'look.toolbar': ['layout'] });
  await sleep(150);
  const names = () => p.evaluate(() => [...document.querySelectorAll('#tb > *')].map((n) => (n.tagName === 'I' ? '｜' : n.dataset.help?.replace('tool.', ''))));
  A.deepEqual(await names(), ['connect', 'port', 'baud', '｜', 'layout', 'layout']);
  await p.evaluate(() => { APP.link.kind = 'log'; src.state = { playing: true, ended: false, pos: 0, len: 10, speed: 1 }; });
  await sleep(150);
  A.deepEqual((await names()).slice(3), ['｜', 'play', 'step', 'speed', 'seek', '｜', 'layout', 'layout']);
  await p.evaluate(() => { APP.link.kind = 'demo'; delete src.state; });
  for (const [list, want] of [[['log', 'pause'], ['｜', 'play', 'pause', 'step', 'speed', 'seek']], [['pause', 'log'], ['｜', 'pause', 'play', 'step', 'speed', 'seek']], [[], []]]) {
    await sets({ 'look.toolbar': list }); await sleep(150);
    A.deepEqual((await names()).slice(3), want);
  }
  await sets({}); await sleep(150);
});
test('ツールバーの基線長を外しても，入れた値は残り，入力の途中で並べ直しても，字は入り，焦点が残る', async () => {
  await p.evaluate(() => { APP.act('base', 0.5); APP.act('layout', 'std'); document.querySelector('#base').focus(); });
  await p.keyboard.press('Control+A'); await p.keyboard.type('61');
  await p.evaluate(() => PREFS.set('look.toolbar', ['base', 'layout']));
  await sleep(150);
  A.deepEqual(await p.evaluate(() => [document.activeElement === document.querySelector('#base'), document.activeElement.value]), [true, '61.0']);
  await p.keyboard.press('Escape');
  await sets({ 'look.toolbar': ['record'] }); await sleep(150);
  A.match(await p.evaluate(() => document.querySelector("#hv").textContent), /設定0.610 ?m/);
  await p.evaluate(() => APP.act('base', 0.5));
  await sets({});
});
test('ステータスバーの足した欄：届かなくなると「—」．型番などを外しても，一時停止と記録の印は出る', async () => {
  await sets({ 'look.status': ['fix', 'age', 'hdg', 'clock'] });
  await p.evaluate(() => src.feed('rtk', 1)); await sleep(150);
  const see = () => p.evaluate(() => ['fix', 'age', 'hdg', 'clock'].map((id) => document.getElementById(`s-${id}`).textContent));
  const [fix, age, hdg, clock] = await see();
  A.match(fix, /^解 RTK (Fix|Float)$/); A.match(age, /^補正の古さ \d+\.\d s$/); A.match(hdg, /^方位 \d+\.\d°$/); A.match(clock, /^UTC \d\d:\d\d:\d\d$/);
  await p.evaluate(() => { for (let i = 0; i < 8; i++) src.lines([UM.nmea('GNZDA,1')], 500); }); await sleep(150);
  A.deepEqual(await see(), ['解 —', '補正の古さ —', '方位 —', 'UTC —']);
  await p.evaluate(() => { src.feed('ok', 1); APP.act('pause'); }); await sleep(150);
  A.notEqual(await p.evaluate(() => document.querySelector('#s-paused').textContent), '');
  await p.evaluate(() => APP.act('pause'));
  await sets({});
});
test('ヒントを出す：メニューと環境設定は，同じもの．保存は前と同じ所', async () => {
  const see = () => p.evaluate(() => [PREFS.get('look.hints'), PREFS.changed('look.hints'), 'look.hints' in PREFS.saved()]);
  A.deepEqual(await see(), [true, false, false]);
  await p.evaluate(() => APP.act('hints')); A.deepEqual(await see(), [false, true, false]);
  await p.evaluate(() => APP.act('hints')); A.deepEqual(await see(), [true, false, false]);
});
test('書体：PCにないものを選ぶと，行に注意を出す', async () => {
  await sets({ 'look.font': 'Meiryo UI', 'look.mono': 'Cascadia Mono' }); // どちらも，このLinuxにはない
  await p.evaluate(() => APP.act('prefs', 'look.font')); await sleep(150);
  const see = () => p.evaluate(() => ['look.font', 'look.mono'].map((id) => document.querySelector(`tr[data-id="${id}"] .why`).textContent));
  A.deepEqual(await see(), ['PCにない書体．標準の書体で表示', 'PCにない書体．標準の書体で表示']);
  await sets({}); await sleep(150);
  A.deepEqual(await see(), ['', '']);
  await p.evaluate(() => APP.prefs.close());
});
test('ヘルプの文：色を変えると，色の名前で書かない．戻すと元の文', async () => {
  const see = () => p.evaluate(() => ['level.bars', 'series.cn', 'heading.dial', 'sky.plot', 'status.say'].map((id) => HELP[id].what).join('') + HELP['manual.sub'].text.join('')), was = await see();
  A.match(was, /青が主，朱が副.*青い丸.*朱の枠.*数秒で消える.*青（主）/s);
  await sets({ 'look.theme': 'dark', 'look.say': 20 });
  const now = await see();
  A.doesNotMatch(now, /青|朱/); A.match(now, /20秒で消える/);
  await sets({});
  A.equal(await see(), was);
  A.deepEqual(ui.errors, []);
});
test('描画の回数：時計を止めて数える．回数を減らしても，操作の結果はすぐ出る', async () => {
  const at = await open({ boot: BOOT, init: () => { let t = 1000; performance.now = () => t; window.pass = (d) => { t += d; }; const real = window.setInterval, wait = window.setTimeout; window.half = []; window.setInterval = (f, ms, ...a) => { if (ms === 100) { window.tick = f; return 0; } return real(f, ms, ...a); }; window.setTimeout = (f, ms, ...a) => { if (ms === 50) { half.push(f); return 0; } return wait(f, ms, ...a); }; } });
  await at.page.waitForFunction(() => window.done);
  const got = await at.page.evaluate(() => {
    const g = document.querySelector('#p-level canvas').getContext('2d'), real = g.clearRect, out = {};
    let n = 0;
    g.clearRect = function (...a) { n++; return real.apply(this, a); };
    for (const rate of [2, 5, 10, 20]) {
      PREFS.set('look.rate', rate);
      pass(1000); tick(); n = 0;
      for (let i = 0; i < 20; i++) { pass(50); if (half.length) half.shift()(); pass(50); src.feed('ok', 0.1); tick(); }
      out[rate] = n;
    }
    PREFS.set('look.rate', 2); pass(1000); tick(); n = 0; pass(100); APP.act('sat', 'G05'); APP.act('layout', 'std'); tick(); out.now = n;
    return out;
  });
  await at.close();
  A.deepEqual([got[2], got[5], got[10], got[20], got.now], [4, 10, 20, 40, 1]);
  A.deepEqual(at.errors, []);
});

test('環境設定の窓：開いたまま文字の大きさを変えても，画面と「偽データ」の上の位置に収まる', async () => {
  for (const [w, h] of [[1440, 860], [1366, 768], [1920, 1040]]) for (const px of [16, 18]) {
    await sets({}); await size(w, h);
    await p.evaluate(() => APP.act('prefs', 'look.text'));
    const box = p.locator('#prefs tr[data-id="look.text"] input');
    await box.fill(String(px));
    await box.press('Enter');
    await sleep(150);
    const got = await p.evaluate(() => {
      const top = (n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); };
      const r = document.querySelector('#prefs').getBoundingClientRect();
      return [Math.round(PLOT.scale * 12), document.querySelector('#fake').textContent, top(document.querySelector('#fake')), [...document.querySelectorAll('#prefs :is(h2, footer) button')].every(top), r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= document.querySelector('#sb').getBoundingClientRect().top + 1];
    });
    A.deepEqual(got, [px, '偽データ', true, true, true], `${w}×${h} ${px} px`);
    await p.evaluate(() => APP.prefs.close());
  }
  await sets({}); await size(1440, 860);
});
test('主と副の色の見本：空のときも，使えない色のときも，今出ている色', async () => {
  await sets({});
  await p.evaluate(() => APP.act('prefs', 'look.main'));
  const see = (id) => p.locator(`#prefs tr[data-id="look.${id}"]`).evaluate((n) => [getComputedStyle(n.querySelector('.chip')).backgroundColor, n.querySelector('input').value, n.querySelector('input').placeholder]);
  A.deepEqual([await see('main'), await see('sub')], [['rgb(0, 80, 180)', '', '#0050b4'], ['rgb(208, 64, 0)', '', '#d04000']]);
  await p.evaluate(() => PREFS.set('look.main', '#006400'));
  A.deepEqual(await see('main'), ['rgb(0, 100, 0)', '#006400', '#006400']);
  await p.evaluate(() => PREFS.set('look.main', '#ffff00')); // 白い地で読めない
  A.deepEqual(await see('main'), ['rgb(0, 80, 180)', '#ffff00', '#0050b4']);
  await sets({ 'look.theme': 'dark' });
  const [chip, , hex] = await see('sub'), real = await p.evaluate(() => PLOT.COLOR.sub);
  A.equal(hex, real);
  A.notEqual(chip, 'rgb(208, 64, 0)');
  await p.evaluate(() => APP.prefs.close());
  await sets({});
});
