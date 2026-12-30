// 抜き差し，存在しないポート（中身は _reconnect.js），擬似端末での速度の自動判定
'use strict';
const A = require('node:assert/strict');
const { suite, scene } = require('./_kit.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'], NONE = ['—', '—', '—', '—', '—'];
const port = (ui) => async () => (await ui.status()).port;

suite(() => {
  for (const [name, work] of Object.entries(require('./_reconnect.js'))) scene(name, work);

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
