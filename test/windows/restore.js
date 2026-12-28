// 閉じて起動し直すと，配置，ポート，速度，基線長，補正データの設定が戻る．壊れた設定，古い形の設定でも開く．場面の中身と期待は，Linuxの通し試験と同じもの（test/e2e/_restore.js）
'use strict';
const A = require('node:assert/strict');
const { suite, scene, WINDOWS } = require('./_exe.js');

suite(() => {
  for (const [name, work] of Object.entries(require('../e2e/_restore.js'))) scene(name, { size: [1440, 860] }, work); // 枠の数と段を比べるので，Linuxと同じ大きさで見る

  // 窓の大きさと場所は，引き継がないと決めてある（docs/DECISIONS.md）．前回がどうでも，同じ大きさで，画面の中に開く
  scene('窓の大きさは引き継がず，いつも同じ', async (exe) => {
    const look = async () => { const one = WINDOWS && (await exe.win('windows')).find((x) => x.title === 'UM-center'); return one && [one.rect, one.maximized, one.minimized]; };
    const first = await look();
    exe.note('起動したときの窓［場所と大きさ，最大化，最小化］', first);
    if (WINDOWS) {
      await exe.win(first[1] ? 'restore' : 'maximize');
      await exe.until('窓の形が変わる', async () => (await look())[1], !first[1]);
    }
    await exe.page.locator('#base').fill('61');
    await exe.until('保存', () => (exe.settings() || {}).base, 0.61);
    await exe.restart();
    A.deepEqual(await look(), first);
    A.equal(await exe.page.locator('#base').inputValue(), '61.0');
    if (WINDOWS) { // 最小化したまま閉じても，次は出る
      await exe.win('minimize');
      await exe.until('最小化', async () => (await look())[2], true);
      await exe.restart();
      A.deepEqual(await look(), first);
    }
  });
}, 2);
