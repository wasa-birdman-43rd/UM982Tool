// 項目のヘルプ：出し方，消し方，置き場所，番号の付け忘れ
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const HINTS = {
  'tool.base': { title: '基線長 [cm]', what: '巻尺で測った値．', guide: '±3 cmまで（仮）', change: 'すぐ効く', src: '`UNIHEADINGA`' },
  'status.fake': { title: '偽データ', what: '擬似の受信機の値．' }, 'nav.jam': { title: '妨害電波', what: '判定．' }, 'menu.basic': { title: '基本の出力', what: '命令を送る．' }, 'console.pane': { title: 'コンソール', what: '受信文字列．' },
};
let ui, p;
/* 画面の中で動く．カーソルが動いた時刻と，ヒントが出た時刻を残す */
function clock() {
  let x, y;
  window.moved = window.shown = 0;
  addEventListener('pointermove', (e) => { if (e.clientX !== x || e.clientY !== y) { [x, y] = [e.clientX, e.clientY]; moved = performance.now(); } }, true);
  new MutationObserver((list) => { if (list.some((m) => [...m.addedNodes].some((n) => n.id === 'tip'))) shown = performance.now(); }).observe(document, { childList: true, subtree: true });
}
before(async () => { ui = await open({ size: [1366, 768], boot: 'window.src = hand(); APP.boot({ source: src }).then(() => src.feed("ok", 5));', hints: HINTS, init: clock }); p = ui.page; });
after(() => ui.close());
/* 動かしてから0.5秒待って出る．試験の側で「0.2秒では，まだ出ていない」と見ると，混んだPCで見るのが遅れて，正しく出たあとを見る */
const waited = async (what) => { await p.locator('#tip').waitFor(); const ms = await p.evaluate(() => shown - moved); A.ok(ms >= 490, `${what}：0.5秒待つ ${ms}`); };
const steady = async () => { await p.keyboard.press('Escape'); await p.evaluate(() => document.activeElement.blur()); };

test('項目のヘルプ：0.5秒，離れる，押す，Esc，Tab，文がない番号，端', async () => {
  const tip = p.locator('#tip'), over = async (sel) => p.hover(sel);
  await steady();
  await p.mouse.move(700, 5);
  await over('#base');
  await waited('項目');
  A.equal(await tip.innerText().then((s) => s.replace(/\s+/g, ' ').trim()), '基線長 [cm] 巻尺で測った値． 目安 ±3 cmまで（仮） 変えると すぐ効く 元 UNIHEADINGA');
  A.equal(await tip.locator('code').textContent(), 'UNIHEADINGA');
  const css = await tip.evaluate((n) => { const c = getComputedStyle(n); return [c.backgroundColor, c.borderTopColor, c.borderTopWidth, c.fontSize, c.borderRadius, c.boxShadow, n.offsetWidth <= 300]; });
  A.deepEqual(css, ['rgb(255, 255, 225)', 'rgb(118, 118, 118)', '1px', '12px', '0px', 'none', true]);
  await p.mouse.move(700, 5);
  A.equal(await tip.count(), 0);
  await over('#base');
  await tip.waitFor();
  await p.mouse.down();
  A.equal(await tip.count(), 0);
  await p.mouse.up();
  await sleep(600);
  A.equal(await tip.count(), 0, '押したあとは，離れるまで出ない');
  // 画面の端と，項目そのものに重ならない
  for (const sel of ['#fake', '[data-help="nav.jam"]', '#p-console h2']) {
    await p.mouse.move(700, 5);
    await over(sel);
    await tip.waitFor();
    const a = await tip.boundingBox(), b = await p.locator(sel).boundingBox();
    A.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= 1366 && a.y + a.height <= 768, sel);
    A.ok(a.x + a.width <= b.x || a.x >= b.x + b.width || a.y + a.height <= b.y || a.y >= b.y + b.height, `${sel} に重なった`);
  }
  await p.keyboard.press('Escape');
  A.equal(await tip.count(), 0);
  await p.mouse.move(700, 5);
  await p.evaluate(() => { delete HELP['nav.utc']; }); // 文がない番号
  await over('[data-help="nav.utc"]');
  await sleep(650);
  A.equal(await tip.count(), 0);
  // 押せないボタンの上でも出る
  await p.evaluate(() => { HELP['tool.record'] = { title: '記録' }; });
  await over('[data-help="tool.record"]');
  await tip.waitFor();
  await p.mouse.move(700, 5);
  // Tabで移ったとき
  await p.focus('button[data-help="tool.layout"]');
  await p.keyboard.press('Tab');
  await tip.waitFor();
  A.match(await tip.innerText(), /^基線長/);
  await steady();
});
test('ヒントを出す：止められる', async () => {
  const toggle = async () => { await p.locator('#menu span').nth(6).click(); await p.click('.pop >> text=ヒントを出す'); await p.mouse.move(700, 5); };
  await toggle();
  await p.hover('#base');
  await sleep(650);
  A.equal(await p.locator('#tip').count(), 0);
  A.equal(await p.evaluate(() => APP.set.hints), false);
  await toggle();
  await p.hover('#base');
  await p.locator('#tip').waitFor();
});
test('付ける範囲：ツールバー，枠の見出し，表の見出し，段，ステータスバーに番号がある', async () => {
  const lack = await p.evaluate(() => {
    const out = [], need = '#menu span, #tb button, #tb input, #tb > span, .p > h2, #p-nav tr, #diag tr:not(:first-child), #diag th, .band, #hv > div, #zero, #dial circle[fill="#0050b4"], #dial path[fill="#d04000"], #tree > div, #sb > span, #cmd input, #cmd button, .p > h2 button';
    for (const n of document.querySelectorAll(need)) if (!/^[a-z]+\.\w+$/i.test(n.dataset.help || '')) out.push(n.outerHTML.slice(0, 80));
    return out;
  });
  A.deepEqual(lack, []);
  // 違う項目に同じ番号を付けていない．木の行は，知らないメッセージが message.other を共有する．ツールバーの字は，隣の欄と同じ番号
  A.deepEqual(await p.locator('#tb > span').evaluateAll((a) => a.map((n) => [n.textContent, n.dataset.help])), [['配置', 'tool.layout'], ['基線長', 'tool.base'], ['cm', 'tool.base']]);
  const nums = await p.evaluate(() => [...document.querySelectorAll('[data-help]')].filter((n) => !n.closest('#tree') && !n.closest('[hidden]') && !n.matches('#tb > span')).map((n) => n.dataset.help));
  await p.locator('#menu span').nth(3).click();
  nums.push(...(await p.locator('.pop [data-help]').evaluateAll((a) => a.map((n) => n.dataset.help))));
  await p.keyboard.press('Escape');
  A.deepEqual(nums.filter((x, i) => nums.indexOf(x) !== i), []);
});
/* 出ているヒントの題．なければ '' */
const title = () => p.evaluate(() => { const t = document.querySelector('#tip'); return t ? t.firstChild.textContent : ''; });
const at = async (sel, x, y) => { const b = await p.locator(sel).boundingBox(); await p.mouse.move(b.x + (x < 0 ? b.width + x : x), b.y + y); };
const REAL = require('../../web/help.js');
test('前のヒントが窓の右の端にあっても，次のヒントは縮まず，項目に重ならない', async () => {
  await p.evaluate((h) => Object.assign(HELP, h), REAL); // ここから下は，本物の文で見る
  for (const [w, h] of [[1366, 768], [911, 512]]) {
    await p.setViewportSize({ width: w, height: h });
    await sleep(200);
    await p.mouse.move(700, 5);
    // 一番右の衛星に乗せて，小さい値のヒントを出す．場所は，衛星配置の図の決まり（中心が真上，外の円が地平線）から
    const [x, y] = await p.evaluate(() => {
      const c = document.querySelector('#p-sky canvas').getBoundingClientRect(), R = Math.min(c.height, c.width) / 2 - 14;
      return [...APP.rx.live('m', APP.t)].map(([, o]) => { const r = (R * (90 - o.el)) / 90, q = (o.az * Math.PI) / 180; return [c.left + c.width / 2 + r * Math.sin(q), c.top + c.height / 2 - r * Math.cos(q)]; }).sort((m, n) => n[0] - m[0])[0];
    });
    const small = async () => { await p.mouse.move(700, 5); await p.mouse.move(x, y); await p.locator('#tip').waitFor(); const r = await p.locator('#tip').boundingBox(); A.ok(r.width < 250 && w - r.x < 300, `${w}：小さいヒントが右に出ていない ${JSON.stringify(r)}`); };
    await small();
    await p.click('#p-sky h2', { button: 'right' });
    const row = p.locator('.pop [role^=menuitem]').nth(3);
    await row.hover();
    await p.locator('#tip').waitFor();
    const a = await p.locator('#tip').boundingBox(), b = await row.boundingBox();
    A.equal(a.width, 300, `${w}`);
    A.ok(a.x + a.width <= b.x || a.x >= b.x + b.width || a.y + a.height <= b.y || a.y >= b.y + b.height, `${w}：項目に重なる ${JSON.stringify([a, b])}`);
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    await small();
    await p.mouse.move(700, 5);
    await p.hover('[data-help="nav.agcSub"]');
    await p.locator('#tip').waitFor();
    A.equal((await p.locator('#tip').boundingBox()).width, 300, `${w}`);
  }
  await p.setViewportSize({ width: 1366, height: 768 });
  await steady();
});
test('図の上では，押す，Esc，ホイールで消えたあとも，中で動けばまた出る', async () => {
  for (const [name, act] of [['押す', async () => { await p.mouse.down(); await p.mouse.up(); }], ['Esc', () => p.keyboard.press('Escape')], ['ホイール', () => p.mouse.wheel(0, 10)]]) {
    await p.mouse.move(700, 5);
    await at('#p-series canvas', 100, 20);
    await p.locator('#tip').waitFor();
    await act();
    await sleep(50);
    A.equal(await p.locator('#tip').count(), 0, `${name}：消える`);
    await sleep(600);
    A.equal(await p.locator('#tip').count(), 0, `${name}：動かさなければ出ない`);
    await at('#p-series canvas', 110, 20);
    await waited(name);
  }
  await p.mouse.move(700, 5);
});
test('乗せた項目が見えなくなったら，ヒントも消える', async () => {
  await p.hover('[data-help="nav.alt"]');
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Control+4'); // 測位の枠のない配置
  await sleep(200);
  A.equal(await title(), '');
  await p.keyboard.press('Control+1');
  await p.mouse.move(700, 5);
  await p.keyboard.press('Space');
  await sleep(200);
  await p.hover('#s-paused');
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Space');
  await sleep(300);
  A.equal(await title(), '');
  await p.mouse.move(700, 5);
  // 見出しへキーで移り，Enterで最大化
  await p.focus('#p-message h2');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Shift+Tab');
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Enter');
  await sleep(200);
  A.equal(await title(), '');
  await p.keyboard.press('Enter');
  await steady();
});
test('時系列：左の目盛りの数字に乗せると，その段の説明', async () => {
  const { height } = await p.locator('#p-series canvas').boundingBox(), got = [];
  for (let i = 0; i < 4; i++) {
    await p.mouse.move(700, 5);
    await at('#p-series canvas', 30, ((height - 18) * (i + 0.5)) / 4); // 18 px は時間軸
    await p.locator('#tip').waitFor();
    got.push(await title());
  }
  A.deepEqual(got, ['方位 [°]', 'ピッチ [°]', '基線長 [m]', '受信強度 [dB-Hz]']); // 標準の配置の4段．docs/UI.md
  await p.mouse.move(700, 5);
});
test('メッセージの木：キーで移ったときと選んだとき，選んでいる行のヘルプ．F1でその項目が開く', async () => {
  await p.evaluate(() => { APP.pick = 'UNIHEADINGA'; });
  await p.focus('#p-message h2');
  await p.keyboard.press('Tab');
  await p.locator('#tip').waitFor();
  A.equal(await title(), '方位');
  await p.keyboard.press('ArrowUp');
  A.equal(await title(), ''); // 前の行のものは，すぐ消える
  await p.locator('#tip').waitFor();
  const [name, above, a, b] = await p.evaluate(() => { const row = document.getElementById(`tree-${APP.pick}`), r = row.getBoundingClientRect(), t = document.getElementById('tip').getBoundingClientRect(); return [APP.pick, row.nextElementSibling.id, [r.top, r.bottom], [t.top, t.bottom]]; });
  A.deepEqual([name, above, await title()], ['FREQJAMSTATUSA', 'tree-UNIHEADINGA', '妨害電波']); // 見えている順の，1つ上
  A.ok(b[0] <= a[1] + 4 && b[1] >= a[0] - 4, JSON.stringify([a, b])); // 選んだ行の隣
  await p.keyboard.press('F1');
  A.equal(await p.evaluate(() => APP.manualAt), 'message.FREQJAMSTATUSA');
  await p.keyboard.press('Escape');
  await steady();
});
test('キーで移った欄のヒントは，打ち始めたときと，Enterで消える．そのあとも出ない', async () => {
  await steady();
  for (const [name, go, sel] of [['コンソール', () => p.keyboard.press('Control+KeyL'), '命令'], ['基線長', async () => { await p.focus('button[data-help="tool.layout"]'); await p.keyboard.press('Tab'); }, '基線長 [cm]']]) {
    await go();
    await p.locator('#tip').waitFor();
    A.equal(await title(), sel, name);
    await p.keyboard.type('5');
    A.equal(await title(), '', `${name}：打ち始め`);
    await sleep(650);
    A.equal(await title(), '', `${name}：打ったあと`);
    await p.keyboard.press('Backspace');
    await steady();
  }
  // 待っている途中に打っても，あとから出ない
  await p.keyboard.press('Control+KeyL');
  await sleep(200);
  await p.keyboard.type('MODE');
  await sleep(650);
  A.equal(await title(), '');
  await p.keyboard.press('Enter');
  await sleep(650);
  A.equal(await title(), '');
  await p.waitForFunction(() => document.querySelector('#raw').textContent.includes('> MODE'));
  await steady();
  // ボタンをEnterで押したとき．Spaceは一時停止で，図の値を見たまま止めるので，消さない
  await p.focus('#p-console [data-help="console.filter"]');
  await p.keyboard.press('Tab');
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Enter');
  A.equal(await title(), '');
  await sleep(650);
  A.equal(await title(), '');
  await p.keyboard.press('Enter');
  await steady();
  await at('#p-series canvas', 200, 20);
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Space');
  await sleep(150);
  A.notEqual(await title(), '');
  await p.keyboard.press('Space');
  await p.mouse.move(700, 5);
  await steady();
});
test('配置を替えた直後のF1：見えなくなった項目ではなく，フォーカスのある項目の使い方', async () => {
  await p.hover('[data-help="nav.alt"]');
  await p.locator('#tip').waitFor();
  await p.keyboard.press('Control+4'); // 測位の枠のない配置
  await p.keyboard.press('F1');
  A.notEqual(await p.evaluate(() => APP.manualAt), 'nav.alt');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+1');
  await p.hover('[data-help="nav.alt"]');
  await p.keyboard.press('F1');
  A.equal(await p.evaluate(() => APP.manualAt), 'nav.alt'); // 見えていれば，乗せている項目
  await p.keyboard.press('Escape');
  await p.mouse.move(700, 5);
  await steady();
});
test('ヒントを止めていても，使い方は1回のEscで閉じる', async () => {
  await p.evaluate(() => APP.act('hints'));
  A.equal(await p.evaluate(() => APP.set.hints), false);
  await p.keyboard.press('F1');
  await p.hover('#p-manual h2');
  await sleep(700);
  A.equal(await p.locator('#tip').count(), 0);
  await p.keyboard.press('Escape');
  A.equal(await p.locator('#p-manual:not([hidden])').count(), 0);
  await p.evaluate(() => APP.act('hints'));
  await p.mouse.move(700, 5);
  await steady();
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
