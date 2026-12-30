/* アイコン．元の packaging/UM-center.ico と，Windowsが取り出した絵を，画素で比べる．
   exeの中の絵がファイルと同じことと，作者（会社名，著作権）は，packaging/run_selftest.py が見る．
   タスクバーの絵は，ほかのプロセスが描くので，ここでは窓に付いた絵で見る．画面の全部を1枚撮り，人が見られるようにする */
'use strict';
const A = require('node:assert/strict');
const path = require('node:path');
const { suite, scene, ROOT } = require('./_exe.js');

const ICO = path.join(ROOT, 'packaging/UM-center.ico');
const SAME = 3; // 画素の差の平均（0〜255）．縮めた絵を比べるときの端数だけを許す
const OTHER = 20; // 違う絵なら，これより大きい

suite(() => {
  scene('exeと窓のアイコンが，UM-center.ico の絵', async (exe) => {
    const tool = process.env.UM_CENTER_EXE, system = path.join(process.env.SystemRoot, 'System32/shell32.dll');
    const gaps = {};
    for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) {
      gaps[size] = await exe.win('file_icon', tool, ICO, size);
      A.ok(gaps[size] !== null && gaps[size] <= SAME, `exeの${size} pxの絵の差：${gaps[size]}`);
      const other = await exe.win('file_icon', system, ICO, size);
      A.ok(other > OTHER, `違う絵を見分けられない．${size} pxの差：${other}`);
    }
    exe.note('exeの絵の差', gaps);
    for (const [name, big] of [['大きい方（タスクバー）', true], ['小さい方（題の左）', false]]) {
      const one = await exe.win('window_icon', big, ICO);
      exe.note(`窓の絵の${name}`, one);
      A.ok(one && one.gap !== null && one.gap <= SAME, `窓の絵の${name}：${JSON.stringify(one)}`);
    }
    await exe.win('activate');
    await exe.win('picture', path.join(ROOT, 'artifacts/windows/icon-画面.png'), true, await exe.win('desktop'));
  });
});
