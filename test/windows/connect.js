// exeが起動し，擬似UM982につながり，診断の6行，方位，測位の値が出るまで．場面の中身と期待は，Linuxの通し試験と同じもの（test/e2e/_connect.js）
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep, Exe, WINDOWS } = require('./_exe.js');

suite(() => {
  for (const [name, work] of Object.entries(require('../e2e/_connect.js'))) scene(name, work);

  // 別のexeの画面につないだときに，それと分かるか．分からなければ，ほかの合格は当てにならない
  scene('台：つながった先を見分ける', async (exe) => {
    const other = await Exe.open(), mine = [exe.page, exe.port];
    try {
      exe.port = other.port;
      await A.rejects(exe.owned(), /起動したexeの子孫ではない/);
      if (WINDOWS) {
        exe.page = other.page;
        await A.rejects(exe.placed(), /ページの場所が違う/);
        await A.rejects(exe.painted(2), /画面に塗った色が，exeの窓に出る/);
      }
    } finally {
      [exe.page, exe.port] = mine;
      await other.close();
    }
    await exe.prove();
  });

  scene('台：起動，プロセス，閉じる，もう一度', { settings: { base: 0.5 } }, async (exe) => {
    const size = await exe.page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, navigator.userAgent.match(/(?:Edg|Chrome)\/[\d.]+/g).pop()]);
    exe.note('台', { ...exe.proof, 窓の中: size });
    A.equal(await exe.page.locator('#base').inputValue(), '50.0'); // 用意した設定を読んでいる
    const all = await exe.win('processes');
    A.ok(all.length > 1 && all.some((p) => p.pid === exe.pid), JSON.stringify(all));
    exe.note('プロセス', all.map((p) => `${p.name} ${Math.round(p.private / 1e6)}`).join('，'));
    if (WINDOWS) { // 読めないと，WebView2をたまに見失う（docs/DECISIONS.md の 2027-01-02）．命令の形が変わっていたら，_win.py の _host を直す
      const hosts = await exe.win('hosts');
      A.ok(hosts.length && hosts.every(([, host]) => all.some((p) => p.pid === host)), `WebView2の起動の命令から，頼んだexeの番号を読めない ${JSON.stringify(hosts)}`);
    }
    A.ok(await exe.memory() > 50e6);

    const board = await exe.board({ first: exe.BASIC });
    await exe.connect(board);
    await exe.until('つないだあとの保存', async () => ((exe.settings() || {}).port || {}).device, await board.device());
    const ms = await exe.quit();
    await sleep(500);
    exe.note('閉じてから終わるまでのms', ms);
    exe.note('閉じたあとに残ったプロセス', await exe.win('processes'));

    const boot = await exe.start(); // 前回のポートが選ばれている
    exe.note('2回目の起動から画面が出るまでのms', boot);
    await exe.until('前回のポートが選ばれる', () => exe.page.locator('#port').textContent(), `${await board.device()}　USB-SERIAL CH340`);
    await exe.connect();
    await exe.until('2回目の診断', exe.states, ['正常', '正常', '正常', '正常', '正常', '—']);
    await exe.kill();
    A.deepEqual(await exe.pids(), []);
  });
}, 2);
