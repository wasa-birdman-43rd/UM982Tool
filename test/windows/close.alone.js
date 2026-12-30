// 閉じたあと（保存と開く窓が要るもの）：ログの再生中と，保存の窓が出ているとき．ほかは close.js
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep } = require('./_exe.js');
const { main, opened } = require('./_dialog.js');
const { places, leave } = require('./_after.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];

suite(() => {
  scene('ログの再生中に閉じる', async (exe) => {
    const board = await exe.board({ first: exe.BASIC, speed: 20 }), log = path.join(exe.root, '再生 1.log');
    await exe.connect(board);
    await sleep(3000);
    fs.writeFileSync(log, await board.said(), 'latin1');
    await exe.menu('ファイル', 'ログを開く');
    const box = await opened(exe);
    await box.fill(log);
    await box.ok();
    await exe.until('再生の診断', async () => [(await exe.status()).fake, (await exe.states()).join()], ['再生　擬似UM982', OK.join()]);
    A.equal((await exe.status()).paused, '');
    exe.note('再生中に閉じて，なくなるまでのms', await leave(exe));
  });

  // 保存の窓が出ている間，ツールの窓は操作を受けないので，×は効かないのがWindowsの決まり．届いたのに半分だけ閉じた形になっていないかを見る．
  // そのあと，タスクの終了と同じ合図で閉じる
  scene('保存の窓が出ているときに閉じる', async (exe) => {
    const board = await exe.board({ first: exe.BASIC });
    await exe.connect(board);
    await exe.until('診断', exe.states, OK);
    await exe.menu('ファイル', 'CSVで書き出す');
    await opened(exe);
    const mine = await places(exe), files = fs.readdirSync(exe.root);
    let ms = null;
    await exe.win('close');
    await sleep(1500);
    if (await main(exe)) {
      await exe.keep('×のあとも，受信は続く', async () => [(await exe.states())[0], await board.linked()], ['正常', true], 1);
      exe.note('保存の窓が出ているときの×', '効かない');
    } else exe.note('保存の窓が出ているときの×', '閉じる');
    ms = await leave(exe, { 基板: board }, async () => { if (await main(exe)) await exe.win('end_task'); await exe.ended(); }, mine);
    exe.note('保存の窓が出ているときに，タスクの終了で閉じて，なくなるまでのms', ms);
    A.deepEqual(fs.readdirSync(exe.root), files);
  });
}, 1);
