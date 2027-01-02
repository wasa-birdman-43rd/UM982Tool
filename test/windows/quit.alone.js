/* ×で閉じるのを，くり返す．前に，約50回に3回，窓が残ったまま15秒で終わらないことがあった（docs/DECISIONS.md）．1回でも終わらなければ失敗．
   どちらの場面も，起動，つなぐ，閉じるは，ほかの場面と同じもの．待つ長さも同じ（quit の15秒）．
   ほかと同時に動かすと，exeが4つ重なり，どの場面も遅くなるので，1つずつ動かす */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene } = require('./_exe.js');

const LIMIT = 240000;
/* 消し切れずに残った，WebView2の一時フォルダ．遅いPCでは残ることがあるので，落とさずに数だけを残す．いつも消えることは close.js が見る */
const left = (exe) => exe.note('消し切れずに残ったWebView2のフォルダ', String(fs.readdirSync(exe.temp).filter((name) => fs.existsSync(path.join(exe.temp, name, 'EBWebView'))).length));

suite(() => {
  /* 2回に1回は，「終了の確認」と場所を残す設定を入にする．つないでいないので，聞かれずに閉じる */
  scene('起動してすぐ閉じる　10回', { limit: LIMIT }, async (exe) => {
    const took = [];
    for (let i = 0; i < 10; i++) {
      if (i) {
        const more = i % 2 ? { 'quit.ask': 'open', 'window.restore': true } : {};
        exe.keepSettings({ version: 1, prefs: more });
        await exe.start();
        A.deepEqual(await exe.page.evaluate(() => ['quit.ask', 'window.restore'].map((id) => PREFS.get(id))), i % 2 ? ['open', true] : ['off', false]);
      }
      took.push(await exe.quit());
    }
    exe.note('起動してすぐ閉じて，終わるまでのms', took.join('，'));
    left(exe);
  });

  scene('つないで閉じる　8回', { limit: LIMIT }, async (exe) => {
    const board = await exe.board({ first: exe.BASIC }), took = [];
    for (let i = 0; i < 8; i++) {
      if (i) await exe.start();
      await exe.connect(board);
      took.push(await exe.quit());
    }
    exe.note('つないで閉じて，終わるまでのms', took.join('，'));
    left(exe);
  });
}, 1);
