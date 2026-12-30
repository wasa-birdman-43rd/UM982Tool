// 環境設定の窓：9つの型の部品，検索，戻す，書き出しと読み込み，キー，大きさ，保存とPythonへの渡し方．試験用の行（test/prefs/_types.js）を差し込んで見る
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');
const { swap } = require('../prefs/_types.js');

const BOOT = `
const ok = { ok: true, error: '' };
window.calls = [];
window.answers = { load: () => window.stored, info: () => ({ version: '1.2.3' }), ports: () => [{ device: 'COM3', name: 'CH340', id: 'A' }], save: () => ok, record: () => ({ ...ok, path: '' }), save_file: () => ({ ...ok, path: 'C:\\\\x.txt', text: '' }), open_file: (kind) => ({ ...ok, path: 'C:\\\\' + kind, text: window.file || '' }) };
window.api = new Proxy({}, { get: (_, name) => async (...args) => { calls.push([name, ...structuredClone(args)]); return (answers[name] || (() => ok))(...args); } });
SRC.poller = () => ({ start() { calls.push(['poller']); }, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api: window.stored ? api : undefined, source: src }).then(() => { src.feed('ok', 5); src.lines(src.machine.command('VERSIONA')); window.done = true; });`;
async function start({ prefs = {}, app = true, size = [1440, 860] } = {}) {
  const ui = await open({ size, boot: BOOT, swap, init: (s) => { window.stored = s; }, arg: app ? { version: 1, prefs } : null });
  await ui.page.waitForFunction(() => window.done);
  return ui;
}
let ui, p;
before(async () => { ui = await start(); p = ui.page; });
after(() => ui.close());
const ev = (f, a) => p.evaluate(f, a);
const get = (id) => ev((x) => PREFS.get(x), id);
const say = async () => { await sleep(120); return p.locator('#s-say').textContent(); };
const row = (id) => p.locator(`#prefs tr[data-id="${id}"]`);
const why = async (id) => (await row(id).locator('.why').isVisible() ? row(id).locator('.why').textContent() : '');
const shown = () => p.locator('#prefs tr[data-id]').evaluateAll((a) => a.map((n) => n.dataset.id));
const group = (name) => p.locator('#prefs nav button', { hasText: name }).click();
const focus = () => ev(() => { const n = document.activeElement; return n.id || n.getAttribute('aria-label') || n.textContent; });
beforeEach(async () => {
  await ev(() => { while (APP.prefs.close()); PREFS.resetAll(); APP.say(''); document.activeElement.blur(); });
  await p.keyboard.press('Control+Comma');
  await group('試験');
});

test('開く，閉じる：Ctrl+，メニュー，Esc，2つの「閉じる」．フォーカスが戻る．後ろの画面は動き続ける', async () => {
  const there = () => p.locator('#prefs').count();
  await p.keyboard.press('Escape');
  A.equal(await there(), 0);
  await p.locator('#base').focus();
  await p.keyboard.press('Control+Comma');
  A.deepEqual([await there(), await focus()], [1, 'prefs-find']);
  await p.keyboard.press('Control+Comma'); // 2つは開かない
  A.equal(await there(), 1);
  A.deepEqual(await p.locator('#prefs').evaluate((n) => [n.getAttribute('role'), n.getAttribute('aria-label'), n.hasAttribute('aria-modal'), n.parentNode === document.body]), ['dialog', '環境設定', false, true]);
  await p.keyboard.press('Escape');
  A.deepEqual([await there(), await focus()], [0, 'base']);
  for (const i of [0, 1]) {
    await p.locator('#menu span').first().click();
    await p.locator('.pop [data-help="menu.prefs"]').click();
    A.equal(await there(), 1);
    await p.locator('#prefs button', { hasText: /^閉じる$/ }).nth(i).click();
    A.equal(await there(), 0);
  }
  await p.keyboard.press('Control+Comma');
  const lines = await p.locator('#s-lines').textContent();
  await ev(() => src.feed('ok', 1));
  await sleep(150);
  A.notEqual(await p.locator('#s-lines').textContent(), lines);
  await p.keyboard.press('Control+2');
  A.equal(await ev(() => APP.set.layout), 'head');
  await p.keyboard.press('Control+1');
  A.equal(await there(), 1);
});

test('入と切，一つ選ぶ', async () => {
  await row('zz.onoff').locator('input').check();
  A.equal(await get('zz.onoff'), true);
  await row('zz.onoff').locator('input').press(' '); // Spaceは，一時停止ではなく，押す働き
  A.deepEqual([await get('zz.onoff'), await ev(() => APP.frozen)], [false, false]);
  await row('zz.choice').locator('.pick').click();
  A.deepEqual(await p.locator('.pop [role^=menuitem]').evaluateAll((a) => a.map((n) => [n.children[1].textContent, n.getAttribute('aria-checked')])), [['甲', 'true'], ['乙', 'false'], ['丙', 'false']]);
  await p.locator('.pop span', { hasText: '乙' }).click();
  A.deepEqual([await get('zz.choice'), await row('zz.choice').locator('.pick').textContent()], ['b', '乙']);
  await row('zz.choice').locator('.pick').press(' '); // ボタンもSpaceで押せる
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Escape'); // 一覧だけが閉じる
  A.deepEqual([await p.locator('.pop').count(), await p.locator('#prefs').count(), await get('zz.choice'), await ev(() => APP.frozen)], [0, 1, 'b', false]);
});

test('数：打つ間は変えない．Enterか離れたときに決める．範囲の外は赤くし，今の値に戻す', async () => {
  const n = row('zz.number').locator('input');
  await n.fill('5');
  A.equal(await get('zz.number'), 3);
  await n.press('Enter');
  A.equal(await get('zz.number'), 5);
  await n.fill('１２．５'); // 全角
  await n.press('Tab');
  A.deepEqual([await get('zz.number'), await n.inputValue()], [12.5, '12.5']);
  for (const [s, want] of [['3.3', '0.5きざみ'], ...['99', 'x', '', '1e1', '0x10', 'Infinity'].map((s) => [s, '範囲外　1〜30 s'])]) {
    await n.fill(s);
    A.ok(await n.evaluate((x) => x.classList.contains('bad')), s);
    A.equal(await say(), `数　${want}`, s);
    await n.press('Enter');
    A.equal(await get('zz.number'), 12.5, s);
    await n.press('Tab');
    A.deepEqual([await n.inputValue(), await n.evaluate((x) => x.classList.contains('bad'))], ['12.5', false], s);
  }
  const e = row('zz.empty').locator('input');
  A.equal(await e.getAttribute('placeholder'), '自動');
  await e.fill('−１２.5');
  await e.press('Enter');
  A.equal(await get('zz.empty'), -12.5);
  await e.fill('');
  await e.press('Tab');
  A.equal(await get('zz.empty'), null);
  const lo = row('zz.lo').locator('input'); // 組の検査も，打つ間に見る
  await lo.fill('20');
  A.equal(await say(), '下端　下端が上端以上');
  await lo.fill('19');
  A.equal(await say(), ''); // 直したら，知らせも消える
  await lo.fill('20');
  await lo.press('Tab');
  A.deepEqual([await lo.inputValue(), await get('zz.lo')], ['10', 10]);
  await n.fill('7'); // 「閉じる」でも決める
  await p.locator('#prefs h2 button', { hasText: '閉じる' }).click();
  A.deepEqual([await get('zz.number'), await p.locator('#prefs').count()], [7, 0]);
});

test('Esc：打ちかけの欄では，前の値に戻すだけ．もう一度で閉じる．打ちかけの値は入らない', async () => {
  const there = () => p.locator('#prefs').count(), n = row('zz.number').locator('input'), color = row('zz.color').locator('input');
  await n.fill('1'); // 15と打つ途中．範囲の中の値
  await p.keyboard.press('Escape');
  A.deepEqual([await n.inputValue(), await get('zz.number'), await there(), await focus()], ['3', 3, 1, '数']);
  await n.fill('99');
  A.equal(await say(), '数　範囲外　1〜30 s');
  await p.keyboard.press('Escape');
  A.deepEqual([await say(), await n.evaluate((x) => x.classList.contains('bad')), await n.inputValue()], ['', false, '3']);
  await color.fill('#ff8800');
  await p.keyboard.press('Escape');
  A.deepEqual([await color.inputValue(), await get('zz.color'), await there()], ['', null, 1]);
  await row('zz.list').locator('.pick').click();
  const box = p.locator('#prefs .more:not([hidden]) table input');
  await ev(() => PREFS.set('zz.list', [{ name: '版', cmd: 'VERSIONA' }]));
  await box.nth(1).fill('FRES');
  await p.keyboard.press('Escape');
  A.deepEqual([await box.nth(1).inputValue(), await there()], ['VERSIONA', 1]);
  await p.keyboard.press('Escape');
  A.deepEqual([await there(), await get('zz.list'), await get('zz.number')], [0, [{ name: '版', cmd: 'VERSIONA' }], 3]);
});

test('文字，色，場所', async () => {
  const t = row('zz.text').locator('input');
  await t.fill('board_{date}');
  await t.press('Enter');
  A.equal(await get('zz.text'), 'board_{date}');
  await t.fill('board');
  A.equal(await say(), '文字　{date} が必要');
  await t.press('Tab');
  A.equal(await t.inputValue(), 'board_{date}');
  const c = row('zz.color'), auto = c.locator('button', { hasText: '配色に合わせる' }), chip = () => c.locator('.chip').evaluate((n) => getComputedStyle(n).backgroundColor);
  A.equal(await auto.isDisabled(), true);
  await c.locator('input').fill('#FF8800');
  await c.locator('input').press('Enter');
  A.deepEqual([await get('zz.color'), await chip()], ['#ff8800', 'rgb(255, 136, 0)']);
  await c.locator('input').fill('red');
  A.equal(await say(), '色　#と16進の6桁');
  await auto.click();
  A.equal(await get('zz.color'), null);
  await c.locator('input').fill('#ffffff');
  await c.locator('input').press('Enter');
  A.equal(await why('zz.color'), 'この配色では標準の色');
  await row('zz.path').locator('button', { hasText: '参照' }).click();
  await sleep(50);
  A.deepEqual([await get('zz.path'), await row('zz.path').locator('input').inputValue()], ['C:\\folder', 'C:\\folder']);
  A.deepEqual(await ev(() => calls.filter(([n]) => n === 'open_file').at(-1)), ['open_file', 'folder']);
});

test('並び：行の下に開く．外す，足す，動かす．外せないもの', async () => {
  const more = p.locator('#prefs .more:not([hidden])'), names = () => more.locator('label span').allTextContents(), at = (name) => more.locator('.items > div', { has: p.getByText(name, { exact: true }) });
  A.equal(await more.count(), 0);
  await row('zz.order').locator('.pick').click();
  A.deepEqual(await names(), ['時刻', '緯度', '経度', '高さ']);
  await at('緯度').getByText('下へ').press('Enter');
  A.deepEqual([await get('zz.order'), await names(), await focus()], [['utc', 'lon', 'lat'], ['時刻', '経度', '緯度', '高さ'], '緯度　上へ']); // 端に来たら，もう片方へ
  await at('高さ').locator('input').check();
  await at('経度').locator('input').uncheck();
  A.deepEqual([await get('zz.order'), await names()], [['utc', 'lat', 'alt'], ['時刻', '緯度', '高さ', '経度']]);
  A.deepEqual([await at('時刻').locator('input').isDisabled(), await at('時刻').getByText('上へ').isDisabled(), await at('経度').getByText('上へ').isDisabled()], [true, true, true]);
  await row('zz.order').locator('.pick').click();
  A.equal(await more.count(), 0);
});

test('小さな表：全部の欄がそろうまで，値にしない', async () => {
  await row('zz.list').locator('.pick').click();
  const more = p.locator('#prefs .more:not([hidden])'), box = (i, k) => more.locator('table tr').nth(i + 1).locator('input').nth(k), add = more.getByText('追加');
  await add.click();
  A.deepEqual([await focus(), await get('zz.list'), await why('zz.list')], ['1行目　名前', [], '名前　空']);
  await p.keyboard.type('x');
  await p.keyboard.press('Tab'); // 次の欄へ移っても，フォーカスが残る
  A.equal(await focus(), '1行目　命令');
  await p.keyboard.type('versiona');
  await box(0, 0).fill('版');
  await box(0, 1).focus();
  A.deepEqual(await get('zz.list'), [{ name: '版', cmd: 'versiona' }]);
  await add.click();
  await box(1, 1).fill('日本語');
  await box(1, 1).press('Tab');
  A.deepEqual([(await get('zz.list')).length, await why('zz.list'), await box(1, 0).evaluate((n) => n.classList.contains('bad'))], [1, '名前　空', true]);
  await box(1, 0).fill('二');
  await box(1, 0).press('Tab');
  A.equal(await why('zz.list'), '命令　使えない文字');
  await more.getByText('削除').nth(1).click();
  A.deepEqual([(await get('zz.list')).length, await why('zz.list')], [1, '']);
  await more.getByText('削除').first().click();
  A.deepEqual(await get('zz.list'), []);
  for (let i = 0; i < 3; i++) await add.click();
  A.equal(await add.isDisabled(), true); // 3行まで
  A.equal(await ev(() => calls.filter(([n]) => n === 'write').length), 0);
});

test('小さな表：書きかけのまま閉じたら，そろった行は残し，書きかけは捨てて知らせる', async () => {
  const more = p.locator('#prefs .more:not([hidden])'), box = (i, k) => more.locator('table tr').nth(i + 1).locator('input').nth(k), add = more.getByText('追加'), close = () => p.locator('#prefs h2 button', { hasText: '閉じる' }).click();
  const reopen = async () => { await p.keyboard.press('Control+Comma'); await group('試験'); await row('zz.list').locator('.pick').click(); };
  await ev(() => PREFS.set('zz.list', [{ name: '版', cmd: 'VERSIONA' }]));
  await row('zz.list').locator('.pick').click();
  await add.click(); // 1行目：名前だけ．2行目：そろっている
  await box(1, 0).fill('途中');
  await add.click();
  await box(2, 0).fill('二');
  await box(2, 1).fill('MODE');
  await close();
  A.deepEqual([await get('zz.list'), await say()], [[{ name: '版', cmd: 'VERSIONA' }, { name: '二', cmd: 'MODE' }], '小さな表　書きかけの破棄 1行']);
  await ev(() => APP.say(''));
  await reopen(); // 前からある行を，だめな値に直して閉じる．前の値に戻る
  await box(0, 1).fill('');
  await close();
  A.deepEqual([await get('zz.list'), await say()], [[{ name: '版', cmd: 'VERSIONA' }, { name: '二', cmd: 'MODE' }], '小さな表　書きかけの破棄 1行']);
  await ev(() => APP.say(''));
  await reopen(); // 空の行だけなら，何も言わない
  await add.click();
  await close();
  A.deepEqual([(await get('zz.list')).length, await say()], [2, '']);
});

test('選んで決めるものは，だめな理由が，次に入ったときに消える', async () => {
  const c = row('zz.color'), b = row('zz.key').locator('.pick');
  await c.locator('input').fill('red');
  A.equal(await say(), '色　#と16進の6桁');
  await ev(() => PREFS.set('zz.color', '#123456'));
  await c.locator('button', { hasText: '配色に合わせる' }).click();
  A.equal(await say(), '');
  await b.click();
  await p.keyboard.press('F7');
  A.equal(await say(), 'キー甲　キー乙と重なり');
  await p.keyboard.press('F8');
  A.deepEqual([await get('zz.key'), await say()], ['F8', '']);
});

test('初期値の列：並びは，はじめの2つと「…」．長い字は折り返し，全部が見える', async () => {
  A.equal(await row('zz.order').locator('.i').textContent(), '時刻，緯度，…');
  for (const name of await p.locator('#prefs nav button span').allTextContents()) {
    await group(name);
    A.deepEqual(await p.locator('#prefs .list .i').evaluateAll((a) => a.filter((n) => n.scrollWidth > n.clientWidth || n.scrollHeight > n.clientHeight + 1).map((n) => n.textContent)), [], name);
    A.deepEqual(await p.locator('#prefs tr[data-id] .i').evaluateAll((a) => a.filter((n) => !n.textContent && !['console.macros', 'console.hide', 'zz.list'].includes(n.parentNode.dataset.id)).map((n) => n.parentNode.dataset.id)), [], name);
  }
});

test('畳む：見出しだけにして，後ろの画面を見る．もう一度で戻り，項目から開くと広がる', async () => {
  await p.setViewportSize({ width: 1024, height: 600 });
  await sleep(100);
  try {
    const fold = p.locator('#prefs h2 button').first(), high = () => p.locator('#prefs').evaluate((n) => Math.round(n.getBoundingClientRect().height)), was = await high();
    A.equal(await fold.textContent(), '畳む');
    await fold.click();
    A.deepEqual([await high() < 30, await fold.textContent(), await fold.getAttribute('aria-expanded'), await row('zz.number').isVisible()], [true, '広げる', 'false', false]);
    await fold.click();
    A.deepEqual([await high(), await row('zz.number').isVisible()], [was, true]);
    await p.locator('#prefs h2 span').first().dblclick();
    A.ok(await high() < 30);
    await ev(() => APP.act('prefs', 'zz.number'));
    A.deepEqual([await high(), await focus()], [was, '数']);
    await fold.click();
    await p.keyboard.press('Control+Comma'); // キーで開き直しても広がる
    A.equal(await high(), was);
  } finally { await p.setViewportSize({ width: 1440, height: 860 }); await sleep(100); }
});

test('キー：押したキーを受け，その働きはしない．使えないキーと重なりは理由を出す', async () => {
  const b = row('zz.key').locator('.pick'), state = () => ev(() => APP.link.state);
  await b.click();
  A.equal(await b.textContent(), 'キー入力待ち');
  await p.keyboard.press('Control');
  A.equal(await b.textContent(), 'キー入力待ち');
  await p.keyboard.press('F2');
  A.deepEqual([await get('zz.key'), await b.textContent(), await state()], ['F2', 'F2', 'open']); // 切断しない
  await b.click();
  for (const [k, want] of [['a', 'CtrlかAltが必要'], ['F12', 'Windowsが使うキー'], ['Control+c', '文字の編集に使うキー'], ['F7', 'キー乙と重なり'], ['Tab', '使えないキー']]) {
    await p.keyboard.press(k);
    A.deepEqual([await say(), await get('zz.key'), await b.textContent()], [`キー甲　${want}`, 'F2', 'キー入力待ち'], k);
  }
  await p.keyboard.press('Escape'); // やめるだけ．窓は閉じない
  A.deepEqual([await b.textContent(), await p.locator('#prefs').count()], ['F2', 1]);
  await b.click();
  await p.keyboard.press('Control+Shift+Digit5');
  A.deepEqual([await get('zz.key'), await b.textContent()], ['Ctrl+Shift+Digit5', 'Ctrl+Shift+5']);
  await b.click();
  await p.locator('#prefs-find').click(); // ほかを押したら，やめる
  await p.keyboard.press('x');
  A.deepEqual([await b.count() ? await get('zz.key') : '', await p.locator('#prefs-find').inputValue()], ['', 'x']);
  await group('試験');
  await row('zz.key').getByText('なし').click();
  A.deepEqual([await get('zz.key'), await b.textContent()], [null, 'なし']);
});

test('効かない項目は灰色と理由．効く時の注意', async () => {
  A.deepEqual([await why('zz.child'), await row('zz.child').locator('input').isDisabled()], ['一つ選ぶ：甲', true]);
  await ev(() => PREFS.set('zz.choice', 'c')); // ほかの入口から変わっても，表が替わる
  A.deepEqual([await why('zz.child'), await row('zz.child').locator('input').isDisabled(), await row('zz.choice').locator('.pick').textContent()], ['', false, '丙']);
  await row('zz.boot').locator('input').check();
  A.equal(await why('zz.boot'), '再起動後に有効');
  await row('zz.boot').locator('input').uncheck();
  A.equal(await why('zz.boot'), '');
  const web = await start({ app: false });
  try {
    await web.page.keyboard.press('Control+Comma');
    await web.page.locator('#prefs nav button', { hasText: '試験' }).click();
    const at = web.page.locator('#prefs tr[data-id="zz.path"]');
    A.deepEqual([await at.locator('.why').textContent(), await at.locator('button').first().isDisabled()], ['exeでだけ有効', true]);
    A.deepEqual(web.errors, []);
  } finally { await web.close(); }
});

test('検索と「変えた項目だけ」：全部の分類から，名前，説明，単位，分類の名前で', async () => {
  const find = p.locator('#prefs-find'), only = p.locator('#prefs .top input[type=checkbox]'), count = () => p.locator('#prefs .count').textContent(), all = await ev(() => PREFS.ITEMS.length);
  await find.fill('基線長の差の上限');
  A.deepEqual([await shown(), await count()], [['diag.len'], `1 / ${all}`]);
  A.equal(await p.locator('#prefs tr.g').textContent(), '診断，しきい値');
  await find.fill('ＣＭ'); // 全角と大文字
  A.deepEqual((await shown()).filter((id) => /^(fmt|diag|zz)\./.test(id)), ['fmt.length', 'fmt.lengthDigits', 'fmt.testLengthDigits', 'diag.len']); // ほかの分類の項目が増えても，この試験は変えない
  for (const [s, id] of [['試験 キー甲', 'zz.key'], ['キー乙　試験', 'zz.key2']]) { // 分類の名前と項目の名前．両方が当たるものだけ
    await find.fill(s);
    A.deepEqual(await shown(), [id]);
  }
  await find.fill('大きいと遅い');
  A.deepEqual(await shown(), ['zz.number']);
  for (const [s, ...ids] of [['フォント', 'look.font', 'look.mono'], ['文字サイズ', 'look.text'], ['ダーク', 'look.theme'], ['背景', 'look.theme'], ['ショートカット', 'key.connect', 'key.csv'], ['JST', 'fmt.time'], ['閾値', 'level.guide', 'diag.cnMain'],
    ['115200', 'link.bauds'], ['衛星番号', 'level.numbers', 'sky.numbers'], ['定型', 'console.macros'], ['アラーム', 'diag.sound']]) { // 画面の字のほかの，よく使う呼び方
    await find.fill(s);
    const got = await shown();
    for (const id of ids) A.ok(got.includes(id), `${s}：${id} がない．${got}`);
    A.ok(got.length < 40, `${s}：${got.length}`);
  }
  await find.fill('ありえない語');
  A.deepEqual([await shown(), await count()], [[], `0 / ${all}`]);
  await find.fill('');
  await ev(() => { PREFS.set('diag.len', 4); PREFS.set('zz.number', 5); });
  await only.check();
  A.deepEqual(await shown(), ['diag.len', 'zz.number']);
  A.deepEqual(await p.locator('#prefs nav button').evaluateAll((a) => a.map((n) => [n.dataset.group, n.lastChild.textContent]).filter(([, s]) => s)), [['diag', '1'], ['test', '1']]);
  await row('zz.number').getByText('戻す').click();
  A.deepEqual(await shown(), ['diag.len']);
  await group('診断'); // 分類を押すと，2つとも解ける
  A.deepEqual([await only.isChecked(), (await shown()).includes('diag.bad')], [false, true]);
});

test('「変えた項目だけ」：初期値へ書き直した行が消えても，次に押したものと，Tabで移った先が効く', async () => {
  const only = p.locator('#prefs .top input[type=checkbox]'), box = (id) => row(id).locator('input'), set = (v) => ev((all) => { PREFS.resetAll(); for (const [k, x] of Object.entries(all)) PREFS.set(k, x); }, v);
  /* 押し下げと，離すまでの間に0.2秒．マウスの普通の押し方 */
  const press = async (at) => { const r = await at.boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.mouse.down(); await sleep(200); await p.mouse.up(); await sleep(50); };
  await set({ 'diag.bad': 5, 'diag.useCorr': false, 'diag.len': 4 });
  await only.check();
  A.deepEqual(await shown(), ['diag.bad', 'diag.len', 'diag.useCorr']);
  await box('diag.bad').fill('2');
  await press(box('diag.useCorr'));
  A.deepEqual([await get('diag.bad'), await get('diag.useCorr'), await shown()], [2, true, ['diag.len']]);
  await set({ 'diag.bad': 5, 'diag.fixLevel': 'fix', 'diag.len': 4 }); // 一覧を開くボタンと，「戻す」
  await box('diag.bad').fill('2');
  await press(row('diag.fixLevel').locator('.pick'));
  A.equal(await p.locator('.pop [role^=menuitem]').count(), 4);
  await p.keyboard.press('Escape');
  await box('diag.len').fill('3');
  await press(row('diag.fixLevel').getByText('戻す'));
  A.deepEqual([await get('diag.len'), await get('diag.fixLevel'), await shown()], [3, 'any', []]);
  await set({ 'diag.bad': 5, 'diag.len': 4, 'diag.age': 20 });
  await row('diag.bad').locator('.b button').focus(); // 「戻す」で行が消えたら，次の行へ
  await p.keyboard.press('Enter');
  A.deepEqual([await shown(), await focus()], [['diag.len', 'diag.age'], '基線長の差の上限']);
  await box('diag.len').fill('3');
  await p.keyboard.press('Shift+Tab'); // 前の部品（検索の並び）へ．行が消えても，フォーカスは残る
  A.deepEqual([await shown(), await ev(() => document.activeElement !== document.body)], [['diag.age'], true]);
  await set({ 'diag.bad': 5, 'diag.len': 4 });
  await box('diag.bad').focus();
  await box('diag.bad').fill('2');
  await p.keyboard.press('Tab'); // 自分の行の「戻す」へ移るはずだった
  A.deepEqual([await shown(), await focus()], [['diag.len'], '基線長の差の上限']);
  await box('diag.len').fill('3');
  await p.keyboard.press('Enter'); // 最後の1行が消えても，窓の中に残る
  A.deepEqual([await shown(), await ev(() => document.querySelector('#prefs').contains(document.activeElement))], [[], true]);
});

test('「変えた項目だけ」：前に離した分の後始末が，次に押したあとに来ても，離すまで表は動かない', async () => {
  await p.locator('#prefs .top input[type=checkbox]').check();
  const got = await ev(async () => {
    PREFS.resetAll();
    for (const [k, v] of [['diag.bad', 5], ['diag.useCorr', false], ['diag.len', 4]]) PREFS.set(k, v);
    const box = (id) => document.querySelector(`#prefs tr[data-id="${id}"] input`), rows = () => [...document.querySelectorAll('#prefs tr[data-id]')].map((n) => n.dataset.id), send = (n, type) => n.dispatchEvent(new PointerEvent(type, { bubbles: true })), wait = () => new Promise((r) => setTimeout(r, 50));
    const next = box('diag.useCorr'), out = [];
    box('diag.bad').focus();
    box('diag.bad').value = '2';
    send(document.querySelector('#prefs-find'), 'pointerup'); // 混んでいると，この後始末は，下の押し下げのあとになる
    send(next, 'pointerdown');
    box('diag.bad').blur();
    await wait();
    out.push(PREFS.get('diag.bad'), rows());
    send(next, 'pointerup');
    await wait();
    return [...out, rows()];
  });
  A.deepEqual(got, [2, ['diag.bad', 'diag.len', 'diag.useCorr'], ['diag.len', 'diag.useCorr']]);
});

test('戻す：1つは確認なし．全部は確認し，はじめに選んでいるのは「やめる」', async () => {
  await ev(() => { PREFS.set('zz.number', 5); PREFS.set('diag.len', 4); });
  A.ok(await row('zz.number').evaluate((n) => n.classList.contains('W')));
  await row('zz.number').getByText('戻す').click();
  A.deepEqual([await get('zz.number'), await row('zz.number').evaluate((n) => n.classList.contains('W')), await row('zz.number').locator('.b button').isVisible()], [3, false, false]);
  await ev(() => PREFS.set('zz.number', 5));
  await p.locator('#prefs footer button', { hasText: '全部を初期値に戻す' }).click();
  A.match(await p.locator('#ask').textContent(), /変えた項目 2/);
  await p.keyboard.press('Enter');
  A.deepEqual([await get('zz.number'), await p.locator('#ask').count()], [5, 0]);
  await p.locator('#prefs footer button', { hasText: '全部を初期値に戻す' }).click();
  await p.locator('#ask button', { hasText: '初期値に戻す' }).click();
  await sleep(50);
  A.deepEqual(await ev(() => PREFS.saved()), {});
  await ev(() => { PREFS.set('zz.hi', 50); PREFS.set('zz.lo', 40); }); // 1つだけでは戻せない組
  await row('zz.hi').getByText('戻す').click();
  A.deepEqual([await say(), await get('zz.hi')], ['上端　下端が上端以上', 50]);
});

test('F1：使い方のその項目を出し，閉じたら元の所へ戻る．ヒントを先に消す', async () => {
  await p.mouse.move(1, 1); // F1は，カーソルを乗せている項目が先
  await row('zz.number').locator('input').focus();
  await p.keyboard.press('F1');
  await p.locator('#p-manual').waitFor();
  A.deepEqual([await p.locator('#prefs').isVisible(), await ev(() => APP.manualAt)], [false, 'prefs.zz.number']);
  A.ok(await p.locator('#pages [data-id="prefs.zz.number"], #pages tr', { hasText: '数' }).first().isVisible());
  await p.keyboard.press('Escape');
  await sleep(50);
  A.deepEqual([await p.locator('#prefs').isVisible(), await p.locator('#p-manual').isVisible(), await focus()], [true, false, '数']);
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab'); // キーで移ったので，ヒントが出る
  await p.locator('#tip').waitFor();
  A.match(await p.locator('#tip').textContent(), /^数 \[s\]試験．/);
  await p.keyboard.press('Escape');
  A.deepEqual([await p.locator('#tip').count(), await p.locator('#prefs').count()], [0, 1]);
  await p.keyboard.press('Escape');
  A.equal(await p.locator('#prefs').count(), 0);
});

test('使い方と環境設定は，あとから開いた方が出る．どちらの順でも，窓が隠れたままにも，勝手に消えもしない', async () => {
  const state = () => ev(() => [!!document.querySelector('#prefs:not([hidden])'), !!document.querySelector('#p-manual:not([hidden])')]), wide = async (w) => { await p.setViewportSize({ width: w, height: 860 }); await sleep(100); };
  const byMenu = async () => { await p.locator('#menu span').first().click(); await p.locator('.pop [data-help="menu.prefs"]').click(); };
  await p.mouse.move(1, 1);
  for (const again of [() => p.keyboard.press('Control+Comma'), byMenu]) {
    await p.keyboard.press('F1'); // 環境設定から使い方へ，また環境設定へ
    A.deepEqual(await state(), [false, true]);
    await again();
    A.deepEqual([await state(), await focus()], [[true, false], 'prefs-find']);
    await wide(1430);
    A.deepEqual(await state(), [true, false]);
    await wide(1440);
  }
  await p.keyboard.press('Escape');
  for (const again of [() => p.keyboard.press('Control+Comma'), byMenu]) {
    await p.keyboard.press('F1'); // 使い方を先に
    A.deepEqual(await state(), [false, true]);
    await again();
    A.deepEqual([await state(), await focus()], [[true, false], 'prefs-find']);
    await wide(1430);
    A.deepEqual(await state(), [true, false]);
    await wide(1440);
    await p.keyboard.press('Escape');
    A.deepEqual(await state(), [false, false]);
  }
});

test('Altのキー：メニューを開くものだけを「メニューのキー」として断る．窓の下にも書く', async () => {
  const at = {};
  await p.locator('#prefs h2 button').last().focus();
  for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    await p.keyboard.press(`Alt+Key${c}`);
    at[c] = [await p.locator('.pop').count() > 0, await ev((v) => PREFS.check('zz.key', v), `Alt+Key${c}`)];
    if (at[c][0]) await p.keyboard.press('Escape');
  }
  A.equal(Object.values(at).filter(([open]) => open).length, 7);
  for (const [c, [open, got]] of Object.entries(at)) A.deepEqual(got, open ? { ok: false, why: 'メニューのキー' } : { ok: true, why: '' }, c);
  A.equal(await p.locator('#prefs .fixed').textContent(), '変えられないキー　Esc，Enter，Tab，矢印，Alt，Altとメニューの文字（F V R C A W H）');
});

test('窓：つかんで動かしても，画面の外へ出ない．小さい画面でも収まり，字が切れない', async () => {
  const rect = () => p.locator('#prefs').evaluate((n) => { const r = n.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; });
  const bottom = (await p.locator('#sb').boundingBox()).y; // ステータスバーには重ならない．「偽データ」を隠さないため
  A.deepEqual(await rect(), [270, Math.round((bottom - 560) / 2), 900, 560]);
  const drag = async (x, y) => { const r = await rect(); await p.mouse.move(r[0] + 200, r[1] + 8); await p.mouse.down(); await p.mouse.move(r[0] + 200 + x, r[1] + 8 + y, { steps: 3 }); await p.mouse.up(); };
  await drag(40, -30);
  A.deepEqual(await rect(), [310, Math.round((bottom - 560) / 2) - 30, 900, 560]);
  await drag(3000, 3000);
  A.deepEqual(await rect(), [540, Math.floor(bottom) - 560, 900, 560]);
  await drag(-3000, -3000);
  A.deepEqual(await rect(), [0, 0, 900, 560]);
  await drag(3000, 3000);
  for (const [w, h, want] of [[1024, 600, [900, 560]], [911, 512, [895, 474]]]) {
    await p.setViewportSize({ width: w, height: h });
    await sleep(100);
    const [x, y, ...size] = await rect();
    A.deepEqual(size, want);
    A.ok(x >= 0 && y >= 0 && x + size[0] <= w && y + size[1] <= (await p.locator('#sb').boundingBox()).y, `${x} ${y}`);
    A.equal(await ev(() => { const r = document.querySelector('#fake').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).id; }), 'fake');
    for (const name of ['診断', '試験']) {
      await group(name);
      if (name === '試験') await row('zz.order').locator('.pick').click();
      const cut = await ev(() => {
        const all = [...document.querySelectorAll('#prefs :is(h2, .top, .mid, nav button, th, td, .btn, .pick, .why, .fixed, footer)')].filter((n) => n.getClientRects().length);
        const page = document.querySelector('#prefs .page');
        return [...all.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent), page.scrollWidth > page.clientWidth ? '横に送る' : ''].filter(Boolean);
      });
      A.deepEqual(cut, [], `${w}×${h} ${name}`);
    }
  }
  await p.setViewportSize({ width: 1440, height: 860 });
});

test('キーだけで，全部の部品に届く', async () => {
  await p.locator('#prefs h2 button').first().focus();
  const want = await ev(() => [...document.querySelectorAll('#prefs :is(input, button):enabled')].filter((n) => n.getClientRects().length).length);
  const seen = await ev(() => { window.met = new Set([document.activeElement]); return 0; });
  for (let i = seen; i < want + 5; i++) { await p.keyboard.press('Tab'); await ev(() => { if (document.activeElement.closest('#prefs :is(input, button), #prefs input, #prefs button')) met.add(document.activeElement); }); }
  A.equal(await ev(() => met.size), want);
});

test('書き出しと読み込み', async () => {
  await ev(() => { PREFS.set('zz.number', 5); PREFS.set('zz.path', 'C:\\himitsu'); });
  await p.locator('#prefs footer button', { hasText: '書き出す' }).click();
  await sleep(50);
  const [, name, text] = await ev(() => calls.filter(([n]) => n === 'save_file').at(-1));
  A.match(name, /^um-center_prefs_\d{8}_\d{6}\.txt$/);
  A.deepEqual(JSON.parse(text), { kind: 'UM-center 環境設定', form: 1, version: '1.2.3', prefs: { 'zz.number': 5 } });
  const bring = async (s) => { await ev((x) => { window.file = x; APP.say(''); }, s); await p.locator('#prefs footer button', { hasText: '読み込む' }).click(); await sleep(150); };
  await bring('GPGGA 0.2\r\n');
  A.deepEqual([await say(), await p.locator('#ask').count()], ['環境設定のファイルではない', 0]);
  await bring(text);
  A.equal(await say(), '環境設定　変わる項目 0');
  const file = JSON.stringify({ kind: 'UM-center 環境設定', form: 1, version: '9', prefs: { 'zz.onoff': true, 'zz.color': 'red' } });
  await bring(file);
  A.match(await p.locator('#ask').textContent(), /変わる項目 2，使えない項目 1（色）/);
  await p.keyboard.press('Escape');
  A.equal(await get('zz.number'), 5);
  await bring(file);
  await p.locator('#ask button', { hasText: '読み込む' }).click();
  await sleep(50);
  A.deepEqual(await ev(() => PREFS.saved()), { 'zz.onoff': true, 'zz.path': 'C:\\himitsu' });
  A.equal(await row('zz.onoff').locator('input').isChecked(), true);
});

test('読み込みの確認：自分で接続，送信，記録を始めるようになる項目は，名前を全部出す', async () => {
  const bring = async (prefs) => { await ev((x) => { window.file = x; }, JSON.stringify({ kind: 'UM-center 環境設定', form: 1, version: '9', prefs })); await p.locator('#prefs footer button', { hasText: '読み込む' }).click(); await p.locator('#ask').waitFor(); return p.locator('#ask p').textContent(); };
  const all = { 'start.connect': true, 'start.wait': true, 'start.basic': true, 'start.again': true, 'start.record': true };
  A.equal(await bring({ ...all, 'zz.onoff': true }), '変わる項目 6\n自動になる項目　前回のポートへ自動で接続，前回のポートを待って接続，接続したら基本の出力を始める，再接続でも基本の出力を始める，接続したら記録を始める');
  await p.keyboard.press('Escape');
  await ev(() => { PREFS.set('start.basic', true); PREFS.set('start.record', true); }); // 前からオンのものと，オフになるものは，出さない
  A.equal(await bring({ 'start.basic': true, 'start.connect': true }), '変わる項目 2\n自動になる項目　前回のポートへ自動で接続');
  await p.keyboard.press('Escape');
  A.equal(await bring({ 'zz.onoff': true }), '変わる項目 3');
  await p.keyboard.press('Escape');
});

test('保存と，Pythonへの渡し方：変えた番号だけ．基板へは何も送らない．起動では，受信の前に渡す', async () => {
  const at = await start({ prefs: {} }), q = at.page;
  try {
    A.deepEqual(await q.evaluate(() => calls.filter(([n]) => n === 'prefs')), []); // 全部が初期値なら，呼ばない
    await q.evaluate(() => { calls.length = 0; src.sent.length = 0; PREFS.set('zz.onoff', true); PREFS.set('zz.number', 5); PREFS.set('zz.number', 6); });
    await sleep(400);
    A.deepEqual(await q.evaluate(() => calls.map(([n, a]) => [n, n === 'save' ? a.prefs : a])), [['prefs', { 'zz.number': 6 }], ['prefs', { 'zz.number': 6 }], ['save', { 'zz.onoff': true, 'zz.number': 6 }]].sort(([a], [b]) => (a < b ? -1 : 1)));
    A.deepEqual(await q.evaluate(() => src.sent), []);
    await q.evaluate(() => { calls.length = 0; PREFS.resetAll(); });
    await sleep(400);
    A.deepEqual(await q.evaluate(() => calls.map(([n, a]) => [n, n === 'save' ? a.prefs : a])), [['prefs', {}], ['save', {}]]);
    A.deepEqual(at.errors, []);
  } finally { await at.close(); }
  const again = await start({ prefs: { 'zz.number': 5 } });
  try { A.deepEqual(await again.page.evaluate(() => calls.map(([n, a]) => (n === 'prefs' ? [n, a] : n)).filter((n) => n !== 'save')), ['load', ['prefs', { 'zz.number': 5 }], 'ports', 'poller']); } finally { await again.close(); }
});

test('壊れた設定：起動して描画が進み，ほかは生きる．知らせは1回．生の値は残る', async () => {
  for (const [prefs, want] of [
    [{ 'zz.number': '3', 'zz.color': '#f80', 'zz.list': [{ name: 'a', cmd: 'A\nB' }], 'zz.key': 'F12', 'zz.onoff': true, 'new.one': 1, constructor: 2 }, '環境設定　使えない値 4　数，色，小さな表，…　新しい版の項目 2'],
    [{ 'zz.lo': 60, 'zz.hi': 30 }, '環境設定　使えない値 2　下端，上端'], ['x', ''], [[1], ''], [null, ''], [3, '']]) {
    const at = await start({ prefs }), q = at.page;
    try {
      await sleep(150);
      const said = await q.locator('#s-say').textContent();
      A.equal(said, want);
      const lines = await q.locator('#s-lines').textContent();
      await q.evaluate(() => src.feed('ok', 1));
      await sleep(150);
      A.notEqual(await q.locator('#s-lines').textContent(), lines);
      A.equal(await q.evaluate(() => PREFS.get('zz.onoff')), prefs?.['zz.onoff'] === true);
      await q.evaluate(() => PREFS.set('diag.len', 4));
      await sleep(400);
      const saved = await q.evaluate(() => calls.filter(([n]) => n === 'save').at(-1)[1].prefs);
      A.deepEqual(saved, { ...(want && prefs), 'diag.len': 4 });
      A.deepEqual(at.errors, []);
    } finally { await at.close(); }
  }
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
