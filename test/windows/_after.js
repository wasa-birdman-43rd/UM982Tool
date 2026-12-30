/* 閉じたあとに残るものを調べる道具

   const { places, leave, size } = require('./_after.js');
   await places(exe)        使用中の，展開先（_MEI*）とWebView2のフォルダ．それぞれ1つあることも確かめる．{ 展開先, WebView2 }
   await leave(exe, { 基板: board, 配信局: caster }, 閉じる)
                            閉じて，プロセス，2つのフォルダ，相手との接続が，10秒以内に全部なくなるのを確かめる．返すのは，それぞれがなくなるまでのms
   const lines = await seen(exe)   記録を始めたあとに，画面に届いた行．閉じる直前に読んでおく
   await whole(場所, lines, board)  閉じたあとの記録に，その行が全部あり，基板の出した文字列の一部か．返すのは，そのあとに残っていたバイト数 */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inspect } = require('node:util');
const { sleep } = require('../e2e/_kit.js');

const LIMIT = 10000; // ms．閉じてから，全部なくなるまで
const folders = (exe) => fs.readdirSync(exe.temp, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => f.name);

/* フォルダの大きさ[MB] */
function size(place) {
  let sum = 0;
  for (const f of fs.readdirSync(place, { withFileTypes: true, recursive: true })) if (f.isFile()) try { sum += fs.statSync(path.join(f.parentPath, f.name)).size; } catch { /* 数えている間に消えた */ }
  return Math.round(sum / 1e5) / 10;
}
async function places(exe) {
  const all = folders(exe), found = { 展開先: all.filter((f) => f.startsWith('_MEI')), WebView2: all.filter((f) => fs.existsSync(path.join(exe.temp, f, 'EBWebView'))) };
  if (process.platform === 'win32') A.deepEqual([found.展開先.length, found.WebView2.length], [1, 1], `一時フォルダの中：${all}`);
  return { 展開先: found.展開先[0], WebView2: found.WebView2[0] };
}
async function leave(exe, partners = {}, close = () => exe.quit(), mine = null) {
  mine ||= await places(exe);
  for (const [name, one] of Object.entries(partners)) A.equal(await one.linked(), true, `閉じる前に，${name}につながっていない`);
  const began = Date.now(), closing = Promise.resolve(close()).then(() => null, (e) => e), gone = {};
  const look = async () => ({
    プロセス: (await exe.win('processes')).map((p) => p.name),
    ...Object.fromEntries(Object.entries(mine).filter(([, name]) => name).map(([what, name]) => [what, fs.existsSync(path.join(exe.temp, name)) ? [name] : []])),
    ...Object.fromEntries(await Promise.all(Object.entries(partners).map(async ([name, one]) => [name, await one.linked() ? ['つながったまま'] : []]))),
  });
  for (;;) {
    const left = await look(), ms = Date.now() - began;
    for (const [what, all] of Object.entries(left)) if (all.length) delete gone[what]; else gone[what] ??= ms;
    if (Object.values(left).every((all) => !all.length)) break;
    if (ms > LIMIT) {
      for (const [what, name] of Object.entries(mine)) if (left[what]?.length) left[what] = [name, `${size(path.join(exe.temp, name))} MB`, ...fs.readdirSync(path.join(exe.temp, name), { recursive: true }).slice(0, 12)];
      A.fail(`閉じて${LIMIT / 1000}秒たっても残っている：${inspect(left, { depth: 4, breakLength: Infinity })}\n  なくなったもの：${inspect(gone)}`);
    }
    await sleep(50);
  }
  const error = await closing;
  if (error) throw error;
  return gone;
}

/* 記録を始めたときに送る VERSIONA への返事から後ろ */
const seen = (exe) => exe.page.evaluate(() => { const all = APP.rx.raw.map((r) => r.text); return all.slice(all.findLastIndex((s) => s.startsWith('$command,VERSIONA'))); });
async function whole(place, lines, board) {
  const file = fs.readFileSync(place, 'latin1'), text = `${lines.join('\r\n')}\r\n`, at = file.indexOf(text);
  A.ok(at >= 0, `画面に届いていた${lines.length}行（終わりは ${lines.at(-1)}）が，記録（${file.length}文字，終わりは ${file.slice(-80)}）にそろっていない`);
  A.ok((await board.said()).includes(file), '記録が，基板の出した文字列の一部ではない');
  return file.length - at - text.length;
}

module.exports = { places, leave, size, folders, seen, whole };
