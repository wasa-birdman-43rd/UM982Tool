// 環境設定のうち，本物の窓とキーとファイルで見るもの：Ctrl+,，起動し直しても残ること，記録の保存先を選ぶ窓，窓の大きさと位置の復元，最大化で起動，終了の確認．計算と文は test/test_main.py で見ている
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, ROOT, WINDOWS } = require('./_exe.js');
const { main, opened, ways } = require('./_dialog.js');

const prefs = (values, more = {}) => ({ settings: { version: 1, prefs: values, ...more } });
const place = async (exe) => { const one = await main(exe); return [one.rect, one.maximized]; };
const box = async (exe) => (await exe.win('windows')).find((one) => one.class === '#32770' && one.title === 'UM-center');
const words = async (exe) => (await exe.win('children', (await box(exe)).hwnd)).filter((p) => p.class === 'Static').map((p) => p.title).join('').replaceAll('\r', '');

/* 本物のキー．WebView2が先に取らないかを見るので，一番前の窓に送る */
async function key(exe, name, plain) {
  if (!WINDOWS) return exe.page.keyboard.press(plain);
  await exe.win('activate');
  await exe.until('一番前に出る', async () => ((await exe.win('front')) || {}).title, 'UM-center');
  return exe.win('press', name);
}
const saved = (exe) => () => exe.settings()?.prefs ?? {};
const shown = (exe) => () => exe.page.locator('#prefs').isVisible();

suite(() => {
  scene('Ctrl+,で開き，Escで閉じる．変えた値はすぐ効き，閉じて起動し直しても残る．戻せば消える．基板へは何も送らない', async (exe) => {
    const board = await exe.board({ first: exe.BASIC }), look = () => exe.page.evaluate(() => [document.documentElement.dataset.theme || '標準', PREFS.get('fmt.length')]);
    await exe.connect(board);
    await exe.until('版の答え', () => exe.page.evaluate(() => !!APP.rx.ver), true); // つなぐと，ツールが版を1回聞く．それが届いてから数える
    const before = (await board.commands()).length;
    await key(exe, 'Ctrl+,', 'Control+Comma');
    await exe.until('Ctrl+,で開く', shown(exe), true);
    const { page } = exe, row = (id) => page.locator(`#prefs tr[data-id="${id}"]`), pick = async (id, name) => { await page.evaluate((id) => APP.act('prefs', id), id); await row(id).locator('button.pick').click(); await page.locator('.pop').getByText(name, { exact: true }).click(); };
    await pick('look.theme', '暗い');
    await pick('fmt.length', 'cm');
    await exe.until('すぐ効く', look, ['dark', 'cm']);
    await exe.until('ファイルに残る', saved(exe), { 'look.theme': 'dark', 'fmt.length': 'cm' });
    await key(exe, 'Esc', 'Escape');
    await exe.until('Escで閉じる', shown(exe), false);
    A.deepEqual((await board.commands()).slice(before), []);
    await exe.restart();
    await exe.until('起動し直しても残る', look, ['dark', 'cm']);
    await exe.page.evaluate(() => APP.act('prefs', 'look.theme'));
    for (const id of ['look.theme', 'fmt.length']) { await exe.page.evaluate((id) => APP.act('prefs', id), id); await exe.page.locator(`#prefs tr[data-id="${id}"]`).getByText('戻す', { exact: true }).click(); }
    await exe.until('戻す', saved(exe), {});
    A.equal((await look())[0], '標準');
  });

  scene('記録の保存先：フォルダを選ぶ窓が出て，やめれば変わらず，選べばそこに記録する', async (exe) => {
    const place = path.join(exe.root, '記録 先（試験）'), { page } = exe, list = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith('.log')) : []);
    fs.mkdirSync(place);
    const usual = list(exe.logs);
    const ask = async () => { await page.evaluate(() => APP.act('prefs', 'rec.folder')); await page.locator('#prefs tr[data-id="rec.folder"]').getByText('参照', { exact: true }).click(); return opened(exe); };
    let box = await ask();
    await exe.win('picture', path.join(ROOT, 'artifacts/windows/prefs-フォルダの窓.png'), true);
    exe.note('フォルダを選ぶ窓の部品', (await box.parts()).filter((p) => ['Edit', 'Button'].includes(p.class) && p.visible).map((p) => [p.class, p.id, p.title]));
    await box.cancel();
    await sleep(500);
    A.deepEqual(saved(exe)(), {});
    box = await ask();
    await box.fill(place);
    await box.ok();
    await exe.until('保存先', saved(exe), { 'rec.folder': place });
    exe.note('フォルダの窓で効いた押し方', [...ways]);
    await page.evaluate(() => APP.prefs.close());
    await exe.connect(await exe.board({ first: exe.BASIC }));
    await exe.press('F3');
    await exe.until('記録', async () => (await exe.status()).rec, (x) => /^記録 /.test(x));
    await sleep(1500);
    await exe.press('F3');
    await exe.until('記録の終わり', async () => (await exe.status()).rec, (x) => /^記録終了 /.test(x));
    A.deepEqual([list(place).length, list(exe.logs)], [1, usual]);
    A.ok(fs.statSync(path.join(place, list(place)[0])).size > 1000);
  });

  scene('窓の大きさと位置の復元：閉じて開くのをくり返しても，1画素もずれない．最大化も戻る', prefs({ 'window.restore': true }, { window: { x: 40, y: 30, w: 900, h: 640, max: false } }), async (exe) => {
    const first = await place(exe);
    A.equal(first[1], false);
    exe.note('復元した窓の場所', first[0]);
    await exe.restart();
    A.deepEqual(await place(exe), first);
    await exe.restart();
    A.deepEqual(await place(exe), first);
    A.equal(exe.settings().window.max, false);
    await exe.win('maximize');
    await exe.until('最大化', async () => (await place(exe))[1], true);
    await exe.restart();
    await exe.until('最大化で開く', async () => (await place(exe))[1], true);
    await exe.win('restore');
    await exe.until('元の大きさ', () => place(exe), first);
  });

  scene('最大化してから最小化して閉じても，次は最大化で開く．最大化せずに最小化したら，元の大きさで開く', prefs({ 'window.restore': true }, { window: { x: 40, y: 30, w: 900, h: 640, max: false } }), async (exe) => {
    const first = await place(exe);
    /* 最小化して閉じ，開き直す．Windowsが返した印（flags）は，いつも注釈に残す．開いた形と残した値は，違えば失敗の文に出る */
    const again = async (title, max) => {
      await exe.win('minimize');
      await exe.until('最小化', async () => (await main(exe)).minimized, true);
      exe.note(`${title}のときのGetWindowPlacement（flagsの2が，元に戻すと最大化）`, await exe.win('placement'));
      await exe.restart();
      await exe.until(`${title}から開き直した形［最大化，残した値］`, async () => [(await place(exe))[1], exe.settings()?.window?.max], [max, max]);
    };
    await exe.win('maximize');
    await exe.until('最大化', async () => (await place(exe))[1], true);
    await again('最大化→最小化', true);
    await exe.win('restore');
    await exe.until('元の大きさ', () => place(exe), first);
    await again('ふつう→最小化', false);
    A.deepEqual(await place(exe), first);
  });

  scene('画面の外の場所が残っていたら，見える所に戻す', prefs({ 'window.restore': true }, { window: { x: -30000, y: 25000, w: 900, h: 640, max: false } }), async (exe) => {
    const [[x, y]] = await place(exe), size = await exe.page.evaluate(() => [screen.width * devicePixelRatio, screen.height * devicePixelRatio]);
    A.ok(x >= -8 && y >= -8 && x < size[0] - 100 && y < size[1] - 30, `${x} ${y} ${size}`);
  });

  scene('最大化で起動', prefs({ 'window.max': true }), async (exe) => {
    await exe.until('最大化', async () => (await place(exe))[1], true);
    A.equal(exe.settings()?.window, undefined); // 復元を選んでいないので，場所は残さない
  });

  scene('終了の確認：記録中だけ聞く．やめると，受信も記録も続く．OKで閉じる', prefs({ 'quit.ask': 'rec' }), async (exe) => {
    const board = await exe.board({ first: exe.BASIC });
    await exe.connect(board);
    await exe.press('F3');
    await exe.until('記録', async () => (await exe.status()).rec, (s) => /^記録 /.test(s));
    await exe.win('close');
    await exe.until('確認', async () => !!(await box(exe)), true);
    A.match(await words(exe), /^記録中　um982_\d+_\d+[^\n]*\.log\n終了すると，記録も終わる$/);
    await exe.win('command', (await box(exe)).hwnd, 2); // キャンセル
    await exe.until('消える', async () => !!(await box(exe)), false);
    const lines = async () => exe.page.evaluate(() => APP.rx.lines), before = await lines();
    await sleep(1500);
    A.ok(await main(exe));
    A.ok((await lines()) > before);
    A.match((await exe.status()).rec, /^記録 /);
    await exe.win('close');
    await exe.until('確認', async () => !!(await box(exe)), true);
    await exe.win('command', (await box(exe)).hwnd, 1); // OK
    await exe.ended();
  });

  scene('終了の確認：接続も記録もしていなければ聞かない．「終了」のメニューからも聞く', prefs({ 'quit.ask': 'open' }), async (exe) => {
    await exe.quit(); // 聞かれたら，15秒で終わらず失敗する
    await exe.start();
    const board = await exe.board({ first: exe.BASIC });
    await exe.connect(board);
    await exe.menu('ファイル', '終了');
    await exe.until('確認', async () => !!(await box(exe)), true);
    A.match(await words(exe), /^接続中　.+\n終了すると，接続も終わる$/);
    await exe.win('command', (await box(exe)).hwnd, 1);
    await exe.ended();
  });
}, 1);
