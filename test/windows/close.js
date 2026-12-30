// 閉じたあと：10秒以内に，プロセス，展開先，WebView2の一時フォルダが残らず，基板と配信局の接続が切れる．強制終了で残るものと，次の起動
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep } = require('./_exe.js');
const { main } = require('./_dialog.js');
const { leave, size, folders, seen, whole } = require('./_after.js');
const { line, fill, to, stages } = require('../e2e/_corr.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
async function begin(exe) {
  const board = await exe.board({ first: exe.BASIC });
  await exe.connect(board);
  await exe.until('診断', exe.states, OK);
  return board;
}
async function record(exe) {
  await exe.press('F3');
  await exe.until('記録', async () => (await exe.status()).rec, (s) => /^記録 \d/.test(s));
  return exe.page.evaluate(() => APP.rec.path);
}
async function correct(exe) {
  const caster = await exe.caster({ version: 2 });
  await fill(exe, to(caster));
  await line(exe, 'open').click();
  await exe.until('補正データ', async () => (await stages(exe)).UM982[0], '送信中');
  return caster;
}

suite(() => {
  scene('接続中に閉じる', async (exe) => {
    const board = await begin(exe);
    exe.note('接続中に閉じて，なくなるまでのms', await leave(exe, { 基板: board }));
  });

  scene('記録中に閉じる', async (exe) => {
    const board = await begin(exe), place = await record(exe);
    await sleep(1500);
    const lines = await seen(exe);
    A.ok(lines.length > 20, `${lines.length}行`);
    exe.note('記録中に閉じて，なくなるまでのms', await leave(exe, { 基板: board }));
    exe.note('記録中に閉じたときの記録', { 画面に届いていた行: lines.length, その後に残っていたバイト: await whole(place, lines, board) });
  });

  scene('補正データをつないだまま閉じる', async (exe) => {
    const board = await begin(exe), caster = await correct(exe);
    exe.note('補正データをつないだまま閉じて，なくなるまでのms', await leave(exe, { 基板: board, 配信局: caster }));
  });

  scene('強制終了：残るものと，次の起動', async (exe) => {
    const board = await begin(exe), caster = await correct(exe);
    await exe.layout('標準');
    await exe.until('設定の保存', exe.settings, (s) => s?.layout === 'std' && s.port.device && s.corr.mount === 'TEST');
    /* 窓のプロセスだけ（タスクマネージャーの「タスクの終了」）と，全部を一度に */
    const ways = { 窓のプロセスだけ: async () => exe.win('stop', (await main(exe)).pid), 全部を一度に: () => exe.win('kill') };
    let left = [];
    for (const [name, stop] of Object.entries(ways)) {
      await record(exe);
      const settings = exe.settings();
      const ms = await leave(exe, { 基板: board }, async () => { await stop(); await exe.ended(); }, {}); // フォルダは，ここでは待たない
      await sleep(1000);
      const now = folders(exe).filter((f) => !left.includes(f));
      exe.note(`強制終了（${name}）`, { 'なくなるまでのms': ms, 残ったフォルダ: now.map((f) => `${f} ${size(path.join(exe.temp, f))} MB`) });
      await exe.until('配信局も切れる', caster.linked, false);
      A.deepEqual(exe.settings(), settings);
      left = folders(exe);

      exe.note(`強制終了（${name}）のあとの起動から，画面が出るまでのms`, await exe.start());
      await exe.until('前回のポートが選ばれる', () => exe.page.locator('#port').textContent(), `${await board.device()}　USB-SERIAL CH340`);
      await exe.connect();
      await exe.until('起動し直したあとの診断', exe.states, OK);
    }
    const mine = folders(exe).filter((f) => !left.includes(f));
    exe.note('強制終了のあと，ふつうに閉じて，なくなるまでのms', await leave(exe, { 基板: board }, undefined, Object.fromEntries(mine.map((f, i) => [`フォルダ${i + 1}`, f]))));
  });
}, 1);
