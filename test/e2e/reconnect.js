// 抜き差し，存在しないポート，擬似端末での速度の自動判定
'use strict';
const A = require('node:assert/strict');
const { suite, scene } = require('./_kit.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'], NONE = ['—', '—', '—', '—', '—'];
const port = (ui) => async () => (await ui.status()).port;
const number = (s) => +/^\d+/.exec(s)[0];

suite(() => {
  scene('抜くと切断と理由，挿すと自動で戻る', async (ui) => {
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
  });

  scene('存在しないポート，切断，つなぎ直し', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), dead = `socket://127.0.0.1:${await ui.rig('dead_port')}`;
    await ui.rig('ports', [dead, '/dev/ttyUM982NONE'].map((device) => ({ device, name: '', id: '' })));
    for (const [device, error] of [[dead, '開けません．相手の応答なし'], ['/dev/ttyUM982NONE', 'がありません']]) {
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
  });

  scene('擬似端末：速度の自動判定と，名前の変わる抜き差し', async (ui) => {
    const board = await ui.board({ pty: true, first: [...ui.BASIC, 'CONFIG COM1 230400'] });
    A.equal(await ui.page.locator('#baud').textContent(), '自動');
    const first = await board.device();
    await ui.choose(board);
    await ui.press('F2');
    await ui.until('判定中', port(ui), `${first} 115200　接続中`);
    await ui.until('判定', port(ui), `${first} 230400`);
    const steady = await ui.watchFake();
    await ui.until('診断', ui.states, OK);
    A.match((await ui.status()).lines, /エラー 0$/);

    await board.drop(1.5);
    const next = await board.device();
    A.notEqual(next, first);
    await ui.until('戻る', port(ui), `${next} 230400`);
    await ui.until('戻ったあとの診断', ui.states, OK);
    await steady();
  });

  scene('擬似端末：判定をF2でやめる，応答なし', async (ui) => {
    const mute = await ui.board({ pty: true, scn: 'MUTE', name: '無言' }), board = await ui.board({ pty: true, first: ui.BASIC });
    const device = await mute.device();
    await ui.choose(mute);
    await ui.press('F2');
    await ui.until('2つ目の速度', port(ui), `${device} 460800　接続中`);
    const began = Date.now();
    await ui.press('F2');
    await ui.until('やめる', port(ui), '未接続');
    A.ok(Date.now() - began < 1500, `やめるまで ${Date.now() - began} ms`);
    await ui.keep('やめたあと', port(ui), '未接続', 1.5); // 遅れて届いた判定の結果で，表示が変わらない
    A.equal((await ui.status()).fake, '');

    await ui.connect(board); // すぐ別のポートへつなげる
    await ui.until('別のポート', ui.states, OK);
    await ui.press('F2');
    await ui.until('切断', port(ui), '未接続');

    await ui.choose(mute);
    await ui.press('F2');
    await ui.until('判定中', port(ui), `${device} 115200　接続中`);
    await ui.press('F2'); // やめて，すぐもう一度．前の判定の終わりが，新しい判定を消さない
    await ui.press('F2');
    await ui.until('応答なし', port(ui), `${device}から応答なし．通信速度，ケーブル，電源`, 15);
    A.deepEqual(await ui.states(), ['—', ...NONE]);
  });
});
