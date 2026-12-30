// 補正データ：ファイル，2台目のシリアル，命令との混在，基板なし，壊れた流れ
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep } = require('./_kit.js');
const { OK, line, fill, to, stages, flow, reason, reasons, diag, rest, frames, arrived } = require('./_corr.js');

const FLOWING = ['受信中', '正常', '送信中'];
const opened = (ui) => ui.page.evaluate(() => [APP.link.state, APP.link.opens]);

suite(() => {
  scene('ファイルから流す：繰り返しなしは終わりまで，ありは続く', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 4 }), data = await ui.rig('rtcm', 20), file = ui.file('base.rtcm3', Buffer.from(data, 'latin1')); // 20回の周期ぶん．約11.8 kB
    await ui.connect(board);
    await fill(ui, { kind: 'file', path: file, rate: 3000, loop: false });
    await ui.menu('補正データ', '接続');
    await ui.until('流れ始め', async () => (await flow(ui)()).slice(0, 3), FLOWING);
    await ui.until('流し終わり', flow(ui), ['未接続', '正常', '—', 'RTK Fix']); // 3000 B/sで約3.9秒．基板の時計では約16秒なので，Fixになっている
    A.equal(await reason(ui)(), '');
    const s = await stages(ui);
    A.deepEqual([s.PC[1], s.UM982[1]], [String(frames(data).length), String(data.length)]);
    await ui.until('基板に全部届く', arrived(board, { data: () => data }), { commands: ['VERSIONA'], frames: frames(data).length }); // ファイルそのまま
    await ui.until('単独測位に戻る', async () => (await stages(ui)).解[0], '単独測位');
    await ui.until('終わったあとの診断', ui.states, [...OK, '—']);

    await fill(ui, { loop: true, kind: 'file' });
    await line(ui, 'open').click();
    await ui.until('Fix', flow(ui), [...FLOWING, 'RTK Fix'], 15);
    await ui.until('2周目', async () => +(await stages(ui)).UM982[1] > data.length * 1.5, true);
    A.deepEqual(await diag(ui)().then((d) => d[0]), '正常');
    await line(ui, 'open').click();
    await ui.until('やめる', async () => (await stages(ui)).配信局[0], '未接続');
    await ui.until('枠の終わりまで', arrived(board, { data: () => data.repeat(5) }), (got) => got.frames > 2 * frames(data).length); // 終わりから始めへ戻るところも，枠は切れない

    // ないファイル，空のファイル
    await fill(ui, { kind: 'file', path: `${ui.folder}/none.rtcm3` });
    await line(ui, 'open').click();
    await ui.until('ないファイル', reason(ui), 'none.rtcm3がありません');
    await fill(ui, { kind: 'file', path: ui.file('empty.rtcm3', '') });
    await line(ui, 'open').click();
    await ui.until('空のファイル', reason(ui), 'empty.rtcm3が空');
  });

  scene('2台目のシリアルから受ける．抜き差し', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 4 }), f = await ui.feeder({ baud: 57600, period: 0.25 }), { page } = ui;
    await ui.connect(board);
    await fill(ui, { kind: 'serial', baud: 57600 });
    await line(ui, 'device').locator('button').click(); // 基板につないでいるポートは，選べない
    await ui.until('ポートの一覧', () => page.locator('.pop [role^=menuitem] span').allTextContents(), [`${f.device}　2台目`]);
    await ui.press('Escape');
    await fill(ui, { kind: 'serial', device: f.device });
    await line(ui, 'open').click();
    await ui.until('流れ始め', flow(ui), [...FLOWING, '単独測位']);
    await ui.until('Fix', flow(ui), [...FLOWING, 'RTK Fix']);
    await ui.until('診断', ui.states, [...OK, '正常']);
    A.equal((await stages(ui)).基準局まで[0], '4.13');
    const still = async (what, read, want) => { // 比べる間は流さない．終わったら，また流れ始めるまで待つ
      await f.hold(true);
      await ui.until(what, read, want);
      const n = (await f.data()).length;
      await f.hold(false);
      await ui.until('続き', async () => (await f.data()).length > n, true);
    };
    await still('全部届く', rest(ui, f), [0, 0]);

    const why = await reasons(ui);
    await f.unplug();
    await ui.until('抜く', flow(ui), ['切断', '正常', '—', 'RTK Fix']);
    A.deepEqual(await opened(ui), ['open', 1]); // 基板の方は，つながったまま
    await ui.until('つなぎ直しの失敗', reason(ui), `${f.device}がありません`);
    await f.plug();
    await ui.until('挿す', async () => (await flow(ui)()).slice(0, 3), FLOWING);
    A.deepEqual(await why(), ['', `${f.device}が切れました．再接続待ち`, `${f.device}がありません`, '']);
    await still('また全部届く', async () => +(await stages(ui)).UM982[1] - (await f.data()).length, 0);
    await line(ui, 'open').click();
    await ui.until('やめる', async () => (await stages(ui)).配信局[0], '未接続');
    A.deepEqual((await ui.until('枠の終わりまで', arrived(board, f), (got) => got.frames)).commands, ['VERSIONA']);
  });

  // 遅い速度では，1つの枠を96バイトずつに分けて送る．その間に命令が割り込まないこと
  for (const [version, baud] of [[1, '自動'], [2, '9600']]) scene(`NTRIP ${version}，速度 ${baud}：流しながら命令を送っても，どちらも壊れない`, async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), c = await ui.caster({ version, period: 0.04 }), { page } = ui; // 毎秒約15 kB．ふつうの約25倍
    await ui.baud(baud);
    await ui.connect(board);
    await fill(ui, to(c));
    await line(ui, 'open').click();
    await ui.until('流れ始め', flow(ui), [...FLOWING, '単独測位']);
    const many = (n) => page.evaluate(async (n) => { // 返事を待たずに，5行ずつ続けて送る
      const all = [];
      for (let i = 0; i < n; i++) { all.push(APP.send(`CONFIG HEADING LENGTH ${50 + i} 2`)); if (i % 5 === 4) await new Promise((done) => setTimeout(done, 100)); }
      return Promise.all(all).then((r) => r.filter((x) => !x.ok).length);
    }, n);
    const mark = await ui.until('つないだときの返事', () => page.evaluate(() => APP.rx.replies.length), 1); // 遅れて来ると，下の数に混ざる
    A.equal(await many(150), 0);
    await ui.until('返事', () => page.evaluate((k) => APP.rx.replies.slice(k).filter((r) => r.ok).length, mark), 150);
    // 返事を待ちながら送る方
    await ui.press('F5');
    await ui.until('基本の出力', async () => (await ui.status()).say, '基本の出力　OK');
    await ui.until('Fix', flow(ui), [...FLOWING, 'RTK Fix'], 12);
    // 1つも違わずに届く．流したまま数えると，切る直前の周期を，基板へ書く前に捨てた分だけ合わない
    await c.hold(true);
    await ui.until('全部届く', rest(ui, c), [0, 0]);
    const sent = await c.data(), count = frames(sent).length, got = await ui.until('基板に全部届く', arrived(board, c), (got) => got.frames === count);
    A.deepEqual(got.commands.slice(0, 151), ['VERSIONA', ...Array.from({ length: 150 }, (_, i) => `CONFIG HEADING LENGTH ${50 + i} 2`)]); // 送った順
    A.ok(count > 1200, `届いた枠 ${count}`);
    // 流れている途中でやめる．接続が残らず，基板に届くものが枠の途中で終わらない
    await c.hold(false);
    await ui.until('続き', async () => +(await stages(ui)).UM982[1] > sent.length, true);
    await line(ui, 'open').click();
    await ui.until('やめる', async () => (await stages(ui)).配信局[0], '未接続');
    await ui.until('配信局との接続', c.linked, false);
    await ui.until('枠の終わりまで', arrived(board, c), (got) => got.frames > count);
    A.equal((await stages(ui)).PC[0], '正常');
    A.deepEqual((await ui.states()).slice(0, 5), OK);
  });

  scene('基板につながず，補正データだけを見る．あとから基板をつなぎ，また切る', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 4 }), c = await ui.caster({ mode: 'garbled', period: 0.25 }), { page } = ui;
    await fill(ui, to(c));
    await ui.menu('補正データ', '配信局の一覧');
    await ui.until('一覧', () => page.locator('.pane-corr .roll tbody tr').count(), 6);
    A.deepEqual(await page.locator('.pane-corr .roll tbody td:nth-child(2)').allTextContents(), ['—', '—', '—', '—', '—', '—']); // 今の位置が分からない
    await ui.menu('補正データ', '接続');
    await ui.until('流れ始め', flow(ui), ['受信中', '正常', '送れない', '—']);
    A.equal(await reason(ui)(), '基板：未接続');
    A.equal((await ui.status()).port, '未接続');
    A.deepEqual(await ui.states(), ['—', '—', '—', '—', '—', '—']);
    await ui.until('周期', async () => (await ui.table('#rtcm'))[1074]?.[1], (s) => s === '0.3' || s === '0.2'); // 0.25秒
    await c.hold(true);
    await ui.until('枠の数', async () => +(await stages(ui)).PC[1] - frames(await c.data()).length, 0);
    const alone = await stages(ui);
    A.deepEqual([alone.UM982.slice(1), alone.解, alone.基準局まで[0]], [['—', 'B', '—'], ['—', '—', '機', '—'], '—']);
    await c.hold(false);

    await ui.connect(board);
    await ui.until('基板につなぐ', flow(ui), [...FLOWING, '単独測位']);
    A.equal(await reason(ui)(), '');
    await ui.until('Fix', flow(ui), [...FLOWING, 'RTK Fix']);
    await ui.until('診断', ui.states, [...OK, '正常']);
    A.equal((await stages(ui)).基準局まで[0], '4.13'); // 先に届いていた座標を使う
    // つなぐ前の補正データは，ためずに捨てる．届くのは，つないだときの続きから
    const late = (await board.heard()).replace('VERSIONA\r\n', ''), whole = await c.data(), first = whole.indexOf(late.slice(0, 400));
    A.ok(first > 0 && whole.startsWith(late, first), `途中から，そのまま届いているはず ${first}`);

    await ui.press('F2');
    await ui.until('基板を切る', flow(ui), ['受信中', '正常', '送れない', '—']);
    A.equal(await reason(ui)(), '基板：未接続');
    const n = +(await stages(ui)).PC[1];
    await ui.until('PCには届き続ける', async () => +(await stages(ui)).PC[1] > n, true);
    A.equal((await c.requests()).filter((r) => r.path === '/TEST').length, 1);
  });

  scene('途中で切れたRTCMが混ざる：CRCエラーを数え，Fixにはなる', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 4 }), c = await ui.caster({ mode: 'broken', period: 0.25 });
    await ui.connect(board);
    await fill(ui, to(c));
    await line(ui, 'open').click();
    await ui.until('Fix', async () => (await stages(ui)).解[0], 'RTK Fix');
    await ui.until('エラーの数', async () => /^CRCエラー (\d+)$/.exec((await stages(ui)).PC[0])?.[1] >= 3, true);
    A.equal(await ui.page.locator('#stages [data-help="corr.pc"]').getAttribute('class'), 'W');
    const head = await ui.page.locator('#p-rtcm h2').textContent();
    A.match(head, /CRCエラー [1-9]/);
    A.deepEqual((await ui.states()).slice(5), ['正常']);
    await ui.type('MODE');
    await ui.until('返事', () => ui.page.evaluate(() => APP.rx.replies.at(-1)), (r) => r.cmd === 'MODE' && r.ok);
  });
});
