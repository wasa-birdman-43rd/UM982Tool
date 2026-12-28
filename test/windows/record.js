// 記録：「ドキュメント」の下にでき，擬似UM982が出したバイト列と同じ．記録中もほかのプログラムが読める．強制終了しても，画面に届いていた行まで残る
'use strict';
const A = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, WINDOWS } = require('./_exe.js');
const { main } = require('./_dialog.js');
const { record } = require('../e2e/_record.js');

const FAST = { speed: 10 }; // 10倍の時計で，短い間に多く出させる（1秒に約35 KB）
/* 記録を始めたあとに，画面に届いた行．始めたときに送る VERSIONA への返事から後ろ */
const seen = (exe) => exe.page.evaluate(() => { const all = APP.rx.raw.map((r) => r.text); return all.slice(all.findLastIndex((s) => s.startsWith('$command,VERSIONA'))); });
/* PowerShellから見た「ドキュメント」と，読めた行数．.NETのReadAllBytesは，書き込み中のファイルを断る開き方 */
function shell(place) {
  const code = "[Environment]::GetFolderPath('MyDocuments'); @(Get-Content -LiteralPath $env:PLACE).Count; try { [IO.File]::ReadAllBytes($env:PLACE).Length } catch { 'NG' }";
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { env: { ...process.env, PLACE: place }, encoding: 'utf8', timeout: 60000 }).trim().split(/\r?\n/);
}

suite(() => {
  scene('1バイトも違わない．記録中も，ほかのプログラムが読める', async (exe) => {
    const board = await exe.board({ first: exe.BASIC, ...FAST });
    await exe.connect(board);
    const place = await record(exe, async () => {
      await sleep(1000);
      const now = await exe.page.evaluate(() => APP.rec.path), copy = path.join(exe.root, '記録の写し.log');
      A.equal(path.dirname(now), path.join(exe.documents, 'UM982Tool'));
      const first = fs.readFileSync(now);
      fs.copyFileSync(now, copy); // エクスプローラーでの写しと同じ
      await sleep(500);
      const second = fs.readFileSync(now), copied = fs.readFileSync(copy);
      A.ok(first.length > 5000 && second.length > first.length + 5000, `記録中に読めた長さ ${first.length}，${second.length}`);
      A.ok(second.subarray(0, first.length).equals(first) && second.subarray(0, copied.length).equals(copied) && copied.length >= first.length);
      if (WINDOWS) {
        const [documents, rows, bytes] = shell(now);
        A.equal(documents.toLowerCase(), exe.documents.toLowerCase());
        A.ok(+rows > 50, `PowerShellで読めた行 ${rows}`);
        exe.note('記録中にPowerShellで読む', { 'Get-Contentの行': +rows, '書き込み中を断る開き方': bytes });
      }
      await sleep(2000);
      await exe.type('UNLOG'); // 出力を止める
      await exe.until('止まった', board.said, (s) => s.includes('$command,UNLOG,response: OK'));
      await sleep(500);
    });
    const file = fs.readFileSync(place, 'latin1'), said = await board.said();
    A.ok(file.length > 100000 && said.endsWith(file), `記録 ${file.length}文字が，基板の出した文字列の終わりと違う`);
    exe.note('記録の大きさ[バイト]', file.length);
  });

  scene('強制終了しても，画面に届いていた行まで残る', async (exe) => {
    const board = await exe.board({ first: exe.BASIC, ...FAST });
    /* 窓のプロセスだけ（タスクマネージャーの「タスクの終了」）と，全部を一度に */
    const ways = { 窓のプロセスだけ: async () => exe.win('stop', (await main(exe)).pid), 全部を一度に: () => exe.win('kill') };
    for (const [name, stop] of Object.entries(ways)) {
      if (name !== '窓のプロセスだけ') await exe.start();
      await exe.connect(board);
      await exe.press('F3');
      await exe.until('記録', async () => (await exe.status()).rec, (s) => /^記録 \d/.test(s));
      const place = await exe.page.evaluate(() => APP.rec.path);
      await sleep(2500);
      const lines = await seen(exe);
      await stop();
      await exe.ended();
      const file = fs.readFileSync(place, 'latin1'), said = await board.said(), text = `${lines.join('\r\n')}\r\n`, at = file.indexOf(text);
      A.ok(lines.length > 300 && at >= 0, `${name}：画面に届いていた${lines.length}行（終わりは ${lines.at(-1)}）が，記録（${file.length}文字，終わりは ${file.slice(-80)}）にそろっていない`);
      A.ok(said.includes(file), `${name}：記録が，基板の出した文字列の一部ではない`);
      exe.note(`強制終了（${name}）`, { 画面に届いていた行: lines.length, その後に残っていたバイト: file.length - at - text.length });
    }
  });
}, 1);
