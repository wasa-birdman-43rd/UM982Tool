// 環境設定のうち，本物の窓にだけ出るもの：窓の大きさと位置の復元，最大化で起動，終了の確認．計算と文は test/test_main.py で見ている
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep } = require('./_exe.js');
const { main } = require('./_dialog.js');

const prefs = (values, more = {}) => ({ settings: { version: 1, prefs: values, ...more } });
const place = async (exe) => { const one = await main(exe); return [one.rect, one.maximized]; };
const box = async (exe) => (await exe.win('windows')).find((one) => one.class === '#32770' && one.title === 'UM-center');
const words = async (exe) => (await exe.win('children', (await box(exe)).hwnd)).filter((p) => p.class === 'Static').map((p) => p.title).join('').replaceAll('\r', '');

suite(() => {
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
