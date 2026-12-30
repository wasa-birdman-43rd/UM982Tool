/* 抜き差し，存在しないポート，切断，つなぎ直し．
   Linuxの通し試験（reconnect.js）と，Windowsのexeの試験（test/windows/ports.js）が，同じ場面を動かす．{題:働き} */
'use strict';
const A = require('node:assert/strict');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'], NONE = ['—', '—', '—', '—', '—'];
const ABSENT = process.platform === 'win32' ? 'COM99' : '/dev/ttyUM982NONE'; // このPCにないポート
const port = (ui) => async () => (await ui.status()).port;
const number = (s) => +/^\d+/.exec(s)[0];

module.exports = {
  '抜くと切断と理由，挿すと自動で戻る': async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    const device = await board.device(), steady = await ui.watchFake();
    await ui.until('はじめの診断', ui.states, OK);
    const before = { lines: number((await ui.status()).lines), utc: (await ui.table('#nav')).UTC[0] };

    await board.drop(5);
    const began = Date.now();
    await ui.until('理由', port(ui), `${device}が切れました．再接続待ち`);
    A.deepEqual(await ui.states(), ['異常', ...NONE]);
    A.equal((await ui.values())[0], '切断');
    A.equal((await ui.status()).diag, '通信：切断');
    await ui.type('GPGGA 1'); // 切れている間の命令は送らない．戻ったあとに出ていくこともない
    await ui.until('送れない理由', async () => (await ui.status()).say, '切断中');
    await ui.until('古い値', async () => [(await ui.heading()).方位, (await ui.table('#nav')).緯度[0]], ['—', '—']);
    A.ok(Date.now() - began < 4900, '戻る前に消えていない');
    A.equal(await port(ui)(), `${device}が切れました．再接続待ち`);

    await ui.until('戻ったあとの表示', port(ui), `${device} 115200`);
    await ui.until('戻ったあとの診断', ui.states, OK);
    A.match((await ui.heading()).方位, /^\d+\.\d$/);
    A.ok(number((await ui.status()).lines) > before.lines, '行数が続きから数えられていない');
    A.ok((await ui.table('#nav')).UTC[0] > before.utc);
    A.deepEqual(await board.commands(), ['VERSIONA', 'VERSIONA']);

    await board.drop(0); // すぐ戻るときも
    await ui.until('2度目', () => ui.page.evaluate(() => APP.link.opens), 3);
    await ui.until('2度目の診断', ui.states, OK);
    await steady();
  },

  '存在しないポート，切断，つなぎ直し': async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), dead = `socket://127.0.0.1:${await ui.rig('dead_port')}`;
    await ui.rig('ports', [dead, ABSENT].map((device) => ({ device, name: '', id: '' })));
    for (const [device, error] of [[dead, '開けません．相手の応答なし'], [ABSENT, 'がありません']]) {
      await ui.choose(device);
      await ui.press('F2');
      await ui.until(device, port(ui), `${device}${error[0] === 'が' ? '' : 'を'}${error}`);
      await ui.keep(device, port(ui), (s) => s.endsWith(error), 1); // 次につなぐまで残る
      A.deepEqual(await ui.states(), ['—', ...NONE]);
      A.equal((await ui.values())[0], '未接続');
      A.equal(await ui.page.locator('#port').isEnabled(), true);
    }
    await ui.connect(board);
    await ui.until('診断', ui.states, OK);
    A.equal(await port(ui)(), `${await board.device()} 115200`);

    await ui.press('F2');
    await ui.until('切断', port(ui), '未接続');
    A.deepEqual(await ui.states(), ['—', ...NONE]);
    await ui.until('切ったあとの値', async () => (await ui.heading()).方位, '—');
    A.deepEqual(await ui.page.evaluate(() => [APP.link.error, APP.rec.on]), ['', false]);

    await ui.press('F2'); // 選んだままのポートへ
    await ui.until('つなぎ直しの診断', ui.states, OK);
    A.deepEqual(await board.commands(), ['VERSIONA', 'VERSIONA']);
  },
};
