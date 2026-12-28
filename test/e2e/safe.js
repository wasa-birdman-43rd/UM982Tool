// 利用者が命令を出す操作をしない限り，基板へ届くのは VERSIONA だけ．危険な命令は，確認で「やめる」なら送らない
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const { suite, scene, sleep, UM } = require('./_kit.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];

suite(() => {
  scene('つないで放置，見る操作，記録，抜き差し，起動し直し', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), quiet = await ui.board({ name: '出力なし' }), { page } = ui;
    const only = async (n) => A.equal(await board.heard(), 'VERSIONA\r\n'.repeat(n));
    await sleep(500);
    await only(0); // 選ぶ前
    await ui.choose(board);
    await sleep(500);
    await only(0); // 選んだだけ
    await ui.connect();
    await ui.until('診断', ui.states, OK);
    await sleep(4000);
    await only(1);

    // 見るだけの操作
    for (const name of ['方位', '補正', '設定', '標準']) { await ui.layout(name); await sleep(200); }
    await page.locator('#p-diag h2').click();
    for (const key of ['Space', 'Space', 'F1', 'Escape', 'Control+2', 'Control+1']) { await ui.press(key); await sleep(150); }
    for (const name of ['位置の散らばり', '静止試験', '設定']) await ui.menu('ウィンドウ', name);
    await ui.menu('表示', '最大化');
    await ui.menu('表示', '最大化');
    await ui.menu('表示', '配置を初期状態に戻す');
    await ui.menu('解析', '統計を消去');
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('CSV', ui.saved, (s) => s.length === 1 && fs.existsSync(s[0]));
    await page.locator('#base').fill('50');
    await page.locator('#cmd input').fill('FRESET'); // 打っただけ
    await ui.type('');
    await page.locator('#p-diag h2').click();
    await only(1);

    // 記録の開始では，版をログに残すために聞く
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
    await sleep(500);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).rec, '');
    await only(2);
    // 抜き差し
    await board.drop(0.5);
    await ui.until('戻る', () => page.evaluate(() => [APP.link.opens, APP.link.state]), [2, 'open']);
    await ui.until('戻ったあとの診断', ui.states, OK);
    await only(3);

    // 起動し直しても，自動ではつながない
    await ui.until('設定の保存', ui.settings, (s) => s && s.base === 0.5 && s.port);
    await ui.restart();
    A.equal(await page.isClosed(), true);
    A.match(await ui.page.locator('#port').textContent(), new RegExp(await board.device()));
    await sleep(2000);
    A.equal((await ui.status()).port, '未接続');
    await only(3);

    // 出力のない基板では，版を聞くのは1回だけ
    await ui.connect(quiet);
    await sleep(4500);
    A.equal(await quiet.heard(), 'VERSIONA\r\n');

    await ui.menu('ファイル', '終了');
    await ui.until('終了', () => ui.rig('quit_count'), 1);
    A.equal(await quiet.heard(), 'VERSIONA\r\n');
    await only(3);
  });

  scene('確認で「やめる」なら送らない．「はい」なら1回だけ', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), { page } = ui;
    await ui.connect(board);
    await ui.until('診断', ui.states, OK);
    let want = ['VERSIONA'];
    const same = async (what) => { await sleep(300); A.deepEqual(await board.commands(), want, what); };

    const ways = { Enter: () => ui.press('Enter'), Escape: () => ui.press('Escape'), Space: () => ui.press('Space'), 'やめる': () => ui.answer('やめる') };
    for (const [name, command] of [['基板に保存', 'SAVECONFIG'], ['再起動', 'RESET'], ['初期化', 'FRESET']]) {
      for (const [way, close] of Object.entries(ways)) {
        await ui.menu('受信機', name);
        await ui.until(`${name}の確認`, ui.asking, UM.danger(command).text);
        await same(`${name}　確認が出ている間`);
        A.equal(await page.evaluate(() => document.activeElement.textContent), 'やめる'); // 既定
        await close();
        await ui.until('確認が閉じる', ui.asking, null);
        await same(`${name}　${way}`);
      }
    }

    // 設定の枠の，信号の組
    await ui.layout('設定');
    await page.locator('.pane-config .bar').getByText('読む', { exact: true }).click();
    await ui.until('読み取り', async () => (await ui.status()).say, '設定の読み取り　OK');
    want = [...want, 'VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST'];
    await same('読む');
    await page.locator('#config [data-help="config.SIGNALGROUP"] button').click();
    await page.locator('.pop [role^=menuitem]', { hasText: '4 5' }).click();
    const send = page.locator('.pane-config [data-help="config.send"]');
    await ui.until('送る命令', () => ui.text('#cmds tbody'), 'CONFIG SIGNALGROUP 4 5');
    await send.click();
    await ui.until('信号の組の確認', ui.asking, UM.danger('CONFIG SIGNALGROUP 4 5').text);
    await ui.answer('やめる');
    await same('信号の組');
    A.equal(await send.isEnabled(), true); // 変えた印は残る

    // 「基板に保存」を選ぶと，1回だけ．送っていない信号の組は入らないことを，確認に書く
    await ui.menu('受信機', '基板に保存');
    await ui.until('確認', ui.asking, `${UM.danger('SAVECONFIG').text}\n送っていない新しい値 1件は入らない`);
    await ui.answer('基板に保存');
    await ui.until('保存', async () => (await ui.status()).say, '基板に保存　OK');
    want = [...want, 'SAVECONFIG'];
    await same('はい');
    await ui.until('保存のあとの診断', ui.states, OK);
  });
});
