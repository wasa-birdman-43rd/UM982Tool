// 環境設定「キー」の周り：メニューとヒントと使い方の字，重なり，外したキー，入力中，ブラウザの読み直し．画面は test/ui/_page.js で開く
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../../web/prefs.js');
const { load } = require('./_types.js');
const { open, sleep } = require('../ui/_page.js');

const KEYS = PREFS.ITEMS.filter((x) => x.group === 'key');
let ui, p;
const ev = (f, a) => p.evaluate(f, a);
const set = (id, v) => ev(([k, x]) => PREFS.set(`key.${k}`, x), [id, v]);
before(async () => {
  ui = await open({ boot: "window.loaded = Math.random(); window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 5); window.done = true; });" });
  p = ui.page;
  await p.waitForFunction(() => window.done);
});
after(() => ui.close());
beforeEach(() => ev(() => { while (APP.prefs.close()); PREFS.resetAll(); APP.act('play'); APP.act('layout', 'std'); APP.say(''); document.activeElement.blur(); }));

/* メニューの行の，名前と右の字 */
const menu = async (i) => { await p.locator('#menu span').nth(i).click(); const got = await p.locator('.pop [role^=menuitem]').evaluateAll((a) => Object.fromEntries(a.map((n) => [n.children[1].textContent, n.querySelector('em')?.textContent ?? '']))); await p.keyboard.press('Escape'); return got; };

test('メニューの右の字：はじめは前と同じ．変えると替わり，「なし」なら出ない', async () => {
  const pick = (all, ...names) => names.map((n) => all[n]);
  const all = async () => [pick(await menu(0), 'ログを開く', '記録開始', 'CSVで書き出す', '設定ファイルを開く', '設定ファイルを保存', '環境設定', '終了'), pick(await menu(1), '標準', '方位', '補正', '設定', '配置を初期状態に戻す', '最大化'),
    pick(await menu(2), '切断', '基本の出力を始める', '今の設定を読む', '基板に保存', '再起動', '初期化'), pick(await menu(3), '接続', '配信局の一覧'), pick(await menu(4), '静止試験', '統計を消去'), pick(await menu(6), '使い方', 'ヒントを出す', '版の情報')];
  A.deepEqual(await all(), [['', 'F3', '', '', '', 'Ctrl+,', ''], ['Ctrl+1', 'Ctrl+2', 'Ctrl+3', 'Ctrl+4', '', ''], ['F2', 'F5', '', '', '', ''], ['', ''], ['', ''], ['F1', '', '']]);
  const now = { logOpen: 'Ctrl+KeyO', record: 'F9', csv: 'Ctrl+KeyE', configOpen: 'Ctrl+Shift+KeyO', configSave: 'Ctrl+KeyS', prefs: 'F8', layout1: null, layout2: 'Alt+Digit2', layoutReset: 'Ctrl+Digit0', maximize: 'F11', connect: 'F4', basic: null, read: 'F6', corr: 'F7', clear: 'Ctrl+KeyK', manual: 'Ctrl+Slash' };
  for (const [k, v] of Object.entries(now)) A.deepEqual(await set(k, v), { ok: true, why: '' }, k);
  A.deepEqual(await all(), [['Ctrl+O', 'F9', 'Ctrl+E', 'Ctrl+Shift+O', 'Ctrl+S', 'F8', ''], ['', 'Alt+2', 'Ctrl+3', 'Ctrl+4', 'Ctrl+0', 'F11'], ['F4', '', 'F6', '', '', ''], ['F7', ''], ['', 'Ctrl+K'], ['Ctrl+/', '', '']]);
});

test('ヒントと使い方の文：変えたキーに替わり，前のキーは残らない．「なし」なら操作の場所．戻すと元の文', async () => {
  const texts = () => ev(() => Object.fromEntries(Object.entries(HELP).filter(([id]) => !id.startsWith('prefs.')).map(([id, h]) => [id, [h.title, h.what, h.change, ...(h.text || [])].filter(Boolean).join('\n')])));
  const was = await texts(), has = (all, re) => Object.keys(all).filter((id) => re.test(all[id]));
  const OLD = [['F1', 2], ['F2', 4], ['F3', 6], ['F5', 9], ['Space', 5], ['Ctrl\\+1', 4], ['Ctrl\\+2', 2], ['Ctrl\\+3', 2], ['Ctrl\\+4', 7], ['Ctrl\\+L', 1], ['Ctrl\\+,', 1]];
  for (const [k, n] of OLD) A.ok(has(was, new RegExp(`\`${k}\``)).length >= n, `${k}：${has(was, new RegExp(`\`${k}\``))}`);
  const free = 'QWERTBUIOPDGJ'.split('');
  for (const x of KEYS.filter((k) => k.init)) A.equal((await set(x.id.slice(4), `Ctrl+Shift+Key${free.shift()}`)).ok, true, x.id);
  const now = await texts();
  for (const [k] of OLD) A.deepEqual(has(now, new RegExp(`\`${k}\``)), [], k);
  A.match(now['tool.connect'], /^接続，切断（`Ctrl\+Shift\+W`）/);
  A.match(now['tool.layout'], /^配置（`Ctrl\+Shift\+B`，`Ctrl\+Shift\+U`，`Ctrl\+Shift\+I`，`Ctrl\+Shift\+O`）/);
  A.match(now['manual.screen'], /ほかのキー：`Ctrl\+Shift\+E`は記録の開始と停止，`Ctrl\+Shift\+R`は基本の出力，`Ctrl\+Shift\+P`はコンソールの入力欄．/);
  await set('csv', 'Ctrl+KeyE');
  A.match(await ev(() => HELP['menu.csv'].title), /^CSVで書き出す（`Ctrl\+E`）$/);
  A.match(await ev(() => HELP['manual.screen'].text.at(-1)), /，`Ctrl\+E`はCSVで書き出す．使えないときは/);
  // ヒントと，使い方の枠
  await p.hover('[data-help="tool.connect"]');
  await p.locator('#tip').waitFor();
  A.match(await p.locator('#tip b').textContent(), /^接続，切断（Ctrl\+Shift\+W）$/);
  await p.keyboard.press('Control+Shift+KeyQ');
  await p.locator('#p-manual').waitFor();
  A.match(await p.locator('#pages').textContent(), /4\. Ctrl\+Shift\+Wを押す/);
  A.doesNotMatch(await p.locator('#pages section').first().textContent(), /F2|F5/);
  await p.keyboard.press('Escape');
  // 全部を「なし」に
  await ev(() => { for (const x of PREFS.ITEMS.filter((k) => k.group === 'key')) PREFS.set(x.id, null); });
  const none = await texts();
  for (const [id, s] of Object.entries(none)) A.doesNotMatch(s, /`(F\d+|Space|Ctrl\+.+?)`|なし`|（）|undefined|\{/, id);
  A.match(none['manual.start'], /4\. ツールバーの接続のボタンを押す．/);
  A.match(none['manual.trouble'], /「受信機」メニューの「基本の出力を始める」を押す/);
  await ev(() => PREFS.resetAll());
  A.deepEqual(await texts(), was);
});

test('重なり：窓で，もう使っているキーは選べず，相手の名前が出る．先に外せば，選べる', async () => {
  await p.keyboard.press('Control+Comma');
  await p.locator('#prefs nav button', { hasText: /^キー/ }).click();
  const row = (id) => p.locator(`#prefs tr[data-id="key.${id}"]`), say = async () => { await sleep(120); return p.locator('#s-say').textContent(); }, pick = (id) => row(id).locator('.pick');
  await pick('record').click();
  for (const [k, name] of [['F2', '接続，切断'], ['Control+Digit1', '配置，標準'], ['Control+Numpad1', '配置，標準'], ['Space', '表示の一時停止'], ['Control+Comma', '環境設定']]) {
    await p.keyboard.press(k);
    A.equal(await say(), `記録開始，停止　${name}と重なり`, k);
  }
  A.deepEqual([await ev(() => [APP.link.state, APP.set.layout, APP.frozen, PREFS.get('key.record')])], [['open', 'std', false, 'F3']]); // 押したキーの働きは，出ない
  await p.keyboard.press('Escape');
  await row('connect').getByText('なし').click();
  A.equal(await pick('connect').textContent(), 'なし');
  await pick('record').click();
  await p.keyboard.press('F2');
  A.equal(await pick('record').textContent(), 'F2');
  await row('connect').getByText('戻す').click(); // 初期値が使われている
  A.deepEqual([await say(), await pick('connect').textContent()], ['接続，切断　記録開始，停止と重なり', 'なし']);
  for (const k of ['Alt+KeyF', 'Escape']) await p.keyboard.press(k);
  await p.keyboard.press('Escape');
});

test('重なった値を読んだとき：表で前にあるものを生かし，あとのものは初期値，それも使われていれば「なし」．値は残す', () => {
  const at = (saved) => { const P = load(false), r = P.load(saved); A.deepEqual(P.saved(), Object.fromEntries(Object.entries(saved).filter(([k, v]) => v !== PREFS.item(k).init))); /* 初期値と同じものは，もともと残さない */ const all = KEYS.map((x) => P.get(x.id)).filter(Boolean); A.equal(new Set(all).size, all.length); return [r.bad, (id) => P.get(`key.${id}`)]; };
  let [bad, get] = at({ 'key.connect': 'F9', 'key.csv': 'F9', 'key.basic': 'F9' });
  A.deepEqual([bad, get('connect'), get('basic'), get('csv')], [['基本の出力を始める', 'CSVで書き出す'], 'F9', 'F5', null]);
  [bad, get] = at({ 'key.connect': 'F5' }); // 基本の出力の初期値と重なる
  A.deepEqual([bad, get('connect'), get('basic')], [[], 'F5', null]);
  [bad, get] = at({ 'key.record': 'F5', 'key.basic': 'F3' }); // 入れ替えは，重ならない
  A.deepEqual([bad, get('record'), get('basic')], [[], 'F5', 'F3']);
  [bad, get] = at({ 'key.connect': 'F3', 'key.record': 'F3', 'key.csv': 'F5' });
  A.deepEqual([get('connect'), get('record'), get('basic'), get('csv')], ['F3', null, 'F5', null]);
  [bad, get] = at(Object.fromEntries(KEYS.map((x) => [x.id, 'F9']))); // 全部が同じ
  A.deepEqual(KEYS.map((x) => get(x.id.slice(4))), ['F9', ...KEYS.slice(1).map((x) => x.init)]);
});

test('外したキー：働かず，ブラウザの読み直し，検索，印刷もしない', async () => {
  const id = await ev(() => window.loaded), stopped = () => ev(() => { window.left = []; window.addEventListener('keydown', (e) => { if (!e.defaultPrevented) left.push(e.code); }); });
  await ev(() => { for (const k of ['basic', 'connect', 'record', 'manual', 'pause']) PREFS.set(`key.${k}`, null); window.prevented = []; document.addEventListener('keydown', (e) => prevented.push([e.code, e.defaultPrevented]), true); });
  await stopped();
  const list = ['F1', 'F2', 'F3', 'F5', 'F6', 'F7', 'Control+F5', 'Shift+F5', 'Control+KeyR', 'Control+Shift+KeyR', 'Control+KeyP', 'Control+KeyF', 'Space'], n = await ev(() => src.sent.length);
  for (const k of list) await p.keyboard.press(k);
  await p.focus('[data-help="tool.connect"]');
  await p.keyboard.press('Space'); // 選んでいるボタンも押さない
  await sleep(200);
  A.deepEqual(await ev(() => [window.loaded, src.sent.length, APP.link.state, APP.frozen, document.querySelectorAll('#p-manual:not([hidden])').length]), [id, n, 'open', false, 0]);
  A.deepEqual(await ev(() => prevented.filter(([c, ok]) => !/^(Control|Shift)/.test(c) && !ok)), []);
  await p.focus('#cmd input'); // 文字の入力中も
  await p.keyboard.press('F5');
  await p.keyboard.press('Control+KeyR');
  await sleep(100);
  A.equal(await ev(() => window.loaded), id);
});

test('修飾キーを付けたSpace：Shift，Ctrl+Shift，Ctrl+Altも，一時停止．選んでいるボタンは押さない', async () => {
  await p.focus('[data-help="tool.connect"]');
  for (const k of ['Shift+Space', 'Control+Shift+Space', 'Control+Alt+Space']) {
    const was = await ev(() => APP.frozen);
    await p.keyboard.press(k);
    await sleep(120);
    A.deepEqual(await ev(() => [APP.frozen, APP.link.state]), [!was, 'open'], k);
  }
  await p.keyboard.press('Space');
  A.equal(await ev(() => APP.frozen), false);
});

test('文字の入力中：Spaceは字になる．ほかのキーは，入力中でも働く．Spaceを別の操作に付けても同じ', async () => {
  const value = () => p.inputValue('#cmd input');
  await p.fill('#cmd input', '');
  await p.focus('#cmd input');
  await p.keyboard.type('A B');
  A.deepEqual([await value(), await ev(() => APP.frozen)], ['A B', false]);
  await ev(() => { PREFS.set('key.pause', 'F7'); PREFS.set('key.layout2', 'Space'); PREFS.set('key.layout3', 'Ctrl+KeyB'); });
  await p.keyboard.type(' C');
  A.deepEqual([await value(), await ev(() => [APP.frozen, APP.set.layout])], ['A B C', [false, 'std']]);
  await p.keyboard.press('F7');
  A.equal(await ev(() => APP.frozen), true);
  await p.keyboard.press('F7');
  await p.keyboard.press('Control+KeyB');
  A.equal(await ev(() => APP.set.layout), 'corr');
  await ev(() => document.activeElement.blur());
  await p.keyboard.press('Space');
  A.equal(await ev(() => APP.set.layout), 'head');
  await p.keyboard.press('Control+Comma'); // 窓の中では，押す働き
  const box = p.locator('#prefs .top input[type=checkbox]');
  await box.focus();
  await p.keyboard.press('Space');
  A.deepEqual([await box.isChecked(), await ev(() => APP.set.layout)], [true, 'head']);
  await p.fill('#cmd input', '');
});

test('使えないときは，理由を左下に出す．押し続けても1回．確認と一覧とメニューが先', async () => {
  const say = async () => { await sleep(120); return p.locator('#s-say').textContent(); };
  await ev(() => { PREFS.set('key.step', 'F6'); PREFS.set('key.corr', 'F7'); PREFS.set('key.configSave', 'F8'); PREFS.set('key.maximize', 'F9'); });
  for (const [k, want] of [['F3', 'デモは記録できません'], ['F6', 'ログなし'], ['F7', 'ブラウザでは使えない操作'], ['F8', '今の値　未読']]) { await p.keyboard.press(k); A.equal(await say(), want, k); }
  await p.keyboard.down('F9');
  await p.keyboard.down('F9'); // 2つ目からは，押し続け
  A.equal(await p.locator('#w > .p:not([hidden])').count(), 1);
  await p.keyboard.up('F9');
  await p.keyboard.press('F9');
  A.equal(await p.locator('#w > .p:not([hidden])').count(), 8);
  await ev(() => { APP.act('factory'); });
  await p.locator('#ask').waitFor();
  await p.keyboard.press('F9');
  A.deepEqual([await p.locator('#w > .p:not([hidden])').count(), await p.locator('#ask').count()], [8, 1]);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Alt+KeyV');
  A.equal(await p.locator('.pop').count(), 1);
  await p.keyboard.press('Control+Digit2'); // 一覧を閉じて働く
  A.deepEqual([await p.locator('.pop').count(), await ev(() => APP.set.layout)], [0, 'head']);
});

test('危険な操作には，キーを割り当てる項目がない．何も送っていない．例外もない', async () => {
  const ids = KEYS.map((x) => x.id.slice(4));
  A.equal(ids.length, 21);
  for (const x of ['store', 'reset', 'factory', 'quit']) A.ok(!ids.includes(x), x);
  A.deepEqual(await ev(() => src.sent.filter((s) => UM.danger(s))), []);
  A.deepEqual(ui.errors, []);
});
