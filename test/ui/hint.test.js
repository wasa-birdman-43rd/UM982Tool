// 項目のヘルプ：出し方，消し方，置き場所，番号の付け忘れ
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const HINTS = {
  'tool.base': { title: '基線長 [cm]', what: '巻尺で測った値．', guide: '±3 cmまで（仮）', change: 'すぐ効く', src: '`UNIHEADINGA`' },
  'status.fake': { title: '偽データ', what: '擬似の受信機の値．' }, 'nav.jam': { title: '妨害電波', what: '判定．' }, 'menu.basic': { title: '基本の出力', what: '命令を送る．' }, 'console.pane': { title: 'コンソール', what: '受信文字列．' },
};
let ui, p;
before(async () => { ui = await open({ size: [1366, 768], boot: 'window.src = hand(); APP.boot({ source: src }).then(() => src.feed("ok", 5));', hints: HINTS }); p = ui.page; });
after(() => ui.close());
const steady = async () => { await p.keyboard.press('Escape'); await p.evaluate(() => document.activeElement.blur()); };

test('項目のヘルプ：0.5秒，離れる，押す，Esc，Tab，文がない番号，端', async () => {
  const tip = p.locator('#tip'), over = async (sel) => p.hover(sel);
  await steady();
  await p.mouse.move(700, 5);
  await over('#base');
  await sleep(300);
  A.equal(await tip.count(), 0);
  await tip.waitFor();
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
  await p.focus('[data-help="tool.layout"]');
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
    const out = [], need = '#menu span, #tb button, #tb input, .p > h2, #p-nav tr, #diag tr:not(:first-child), #diag th, .band, #hv > div, #zero, #dial circle[fill="#0050b4"], #dial path[fill="#d04000"], #tree > div, #sb > span, #cmd input, #cmd button, .p > h2 button';
    for (const n of document.querySelectorAll(need)) if (!/^[a-z]+\.\w+$/i.test(n.dataset.help || '')) out.push(n.outerHTML.slice(0, 80));
    return out;
  });
  A.deepEqual(lack, []);
  // 違う項目に同じ番号を付けていない．木の行は，知らないメッセージが message.other を共有する
  const nums = await p.evaluate(() => [...document.querySelectorAll('[data-help]')].filter((n) => !n.closest('#tree') && !n.closest('[hidden]')).map((n) => n.dataset.help));
  await p.locator('#menu span').nth(3).click();
  nums.push(...(await p.locator('.pop [data-help]').evaluateAll((a) => a.map((n) => n.dataset.help))));
  await p.keyboard.press('Escape');
  A.deepEqual(nums.filter((x, i) => nums.indexOf(x) !== i), []);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
