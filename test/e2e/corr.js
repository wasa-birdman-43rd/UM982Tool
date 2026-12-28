// NTRIP：つなぐ，FloatからFix，切断と復帰，やめたあと，認証とマウントポイントの間違い，一覧，位置を待つ配信局
'use strict';
const A = require('node:assert/strict');
const { suite, scene } = require('./_kit.js');
const { OK, line, fill, to, stages, flow, reason, reasons, diag, watch, fixes, fed, turned, rest, frames, arrived, cycles, periods } = require('./_corr.js');

/* test/caster.py が流す番号．名前はRTCM 10403の番号の一覧から */
const NUMBERS = { 1005: '基準局の座標', 1033: '受信機とアンテナの型', 1074: 'GPS MSM4', 1084: 'GLONASS MSM4', 1094: 'Galileo MSM4', 1114: 'QZSS MSM4', 1124: 'BeiDou MSM4', 1230: 'GLONASS コードと位相の偏差' };
const count = (data, number) => frames(data).filter((f) => f.charCodeAt(3) * 16 + (f.charCodeAt(4) >> 4) === number).length;
const near = (got, low, high, what) => A.ok(got >= low && got <= high, `${what}　${got}（${low}〜${high}）`);

suite(() => {
  for (const version of [1, 2]) scene(`NTRIP ${version}：つなぐ，FloatからFix，切れる，戻る，やめる`, async (ui) => {
    const user = version === 2 ? { user: 'wasa', password: 'himitsu' } : {};
    const board = await ui.board({ first: ui.BASIC }), c = await ui.caster({ version, ...user }), { page } = ui;
    await ui.connect(board);
    await fill(ui, to(c, user));
    await ui.until('つなぐ前', flow(ui), ['未接続', '—', '—', '単独測位']);
    await ui.until('つなぐ前の診断', ui.states, [...OK, '—']);
    A.deepEqual(await ui.table('#rtcm'), { 番号: ['内容', '周期 [s]', '最後に届いた時刻', 'CRCエラー [回]'] });
    A.equal((await stages(ui)).基準局まで[0], '—');

    const past = await watch(ui);
    await line(ui, 'open').click();
    await ui.until('流れ始め', flow(ui), ['受信中', '正常', '送信中', '単独測位']);
    A.deepEqual(await diag(ui)(), ['注意', '解に未使用']);
    A.equal(await line(ui, 'host').locator('input').isDisabled(), true);
    // 緯度の差 0.0248°×110.946 km と，経度の差 0.0339°×90.944 km から √(2.7515²＋3.0830²)＝4.132 km
    await ui.until('基準局まで', async () => (await stages(ui)).基準局まで[0], '4.13');
    await ui.until('Fix', async () => (await stages(ui)).解[0], 'RTK Fix', 15);
    const all = await past(), drawn = (fix) => all.find((p) => p[1] === fix)[0];
    A.deepEqual(fixes(all), ['単独測位', 'RTK Float', 'RTK Fix']);
    // 長さは，基板のところで測る．画面で測ると，補正データが来たことを描くのが遅れただけで，短く出る．画面は，基板が出したあと，次に変わるまでに替わる
    const began = await fed(board), float = await turned(board, 5), fix = await turned(board, 4);
    near(float - began, 4.8, 7, 'Floatまで');
    near(fix - began, 9.8, 12, 'Fixまで');
    near(drawn('RTK Float'), float, fix, 'Floatと出た時刻');
    A.ok(drawn('RTK Fix') >= fix, `Fixと出た時刻　${drawn('RTK Fix')}（${fix}から）`);
    await ui.until('Fixの診断', ui.states, [...OK, '正常']);
    A.match((await ui.values())[5], /^[0-2]\.\d s$/);

    // RTCMの表：番号，周期，時刻．10周期に1回の3つは，まだ1つか2つの間隔しか測れない．PCに届くのが0.1秒遅れれば，9.9や10.1が正しいので，届いた時刻から決める
    const rtcm = await ui.until('RTCMの周期', () => ui.table('#rtcm'), (t) => /^\d/.test(t[1005]?.[1]) && t[1074][1] === '1.0', 14), read = Date.now() / 1000;
    const slow = periods((await cycles(c, board)).filter((_, i) => i % 10 === 0));
    A.deepEqual(Object.keys(rtcm), [...Object.keys(NUMBERS), '番号']); // 数の名前は，小さい順に並ぶ
    A.deepEqual(await page.locator('#rtcm tr').evaluateAll((rows) => rows.slice(1).map((r) => r.cells[0].textContent)), Object.keys(NUMBERS));
    for (const [n, title] of Object.entries(NUMBERS)) {
      A.deepEqual([rtcm[n][0], rtcm[n][3]], [title, '0'], n);
      if (/^1(005|033|230)$/.test(n)) A.ok(slow.some(([low, high]) => rtcm[n][1] >= low && rtcm[n][1] <= high), `${n}の周期　${rtcm[n][1]}（${slow.map((x) => x.map((v) => v.toFixed(3)).join('〜'))}）`);
      else A.equal(rtcm[n][1], '1.0', n);
    }
    const [h, m, sec] = rtcm[1074][2].split(':').map(Number), late = (read - (h * 3600 + m * 60 + sec) + 86400) % 86400;
    near(late, 0, 2.5, `最後に届いた時刻 ${rtcm[1074][2]}`);
    // 量．配信局が送ったものと，1つも違わない．周期を見終わってから，止めて比べる
    await c.hold(true);
    await ui.until('枠の数とバイト数', rest(ui, c), [0, 0]);
    const s = await stages(ui), whole = await c.data();
    A.deepEqual([s.配信局[2], s.PC[2], s.UM982[2], s.解[2]], ['B/s', '枠', 'B', '機']);
    near(+s.配信局[1] / (whole.length / count(whole, 1074)), 0.7, 1.3, '速さ．1秒に1周期ぶん');
    for (const name of ['配信局', 'PC', 'UM982', '解']) near(+s[name][3], 0, 2, `${name}の古さ`);
    A.equal(await page.locator('#stages .B, #stages .W').count(), 0);
    await c.hold(false);
    await ui.until('続き', async () => (await c.data()).length > whole.length, true);

    // 番号ごとの回数と，1005の中身
    await ui.layout('設定');
    await page.locator('#tree .g', { hasText: 'RTCM' }).click();
    await page.locator('#tree').getByText('1005', { exact: true }).click();
    await ui.until('1005の中身', async () => {
      const inside = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#fields tr')].slice(1).map((r) => [r.cells[1].textContent, r.cells[2].textContent])));
      return [inside.内容, inside.回数 - count(await c.data(), 1005), inside.基準局ID, inside.緯度, inside.経度, inside.楕円体高];
    }, ['基準局の座標', 0, '43', '35.32000000', '136.28000000', '130.000']);
    await ui.layout('補正');

    // 切れる．1，2，4秒の間を空けてつなぎ直す
    const why = await reasons(ui);
    await c.stop();
    await ui.until('切れる', flow(ui), ['切断', '正常', '—', 'RTK Fix']);
    A.deepEqual(await diag(ui)(), ['異常', '切断']);
    A.equal((await ui.status()).diag, '補正データ：切断');
    A.match(await ui.advice(), /^処置　補正データの接続先/);
    const age = await page.waitForFunction(() => { // 止まったと出たときの，古さ．分けて読むと，その間に古くなる
      const cell = (table, title, k) => [...document.querySelectorAll(`#${table} tr`)].find((r) => r.cells[0].textContent === title).cells[k].textContent;
      return cell('rtcm', '1074', 2) === '—' && cell('stages', '配信局', 4);
    });
    near(+(await age.jsonValue()), 2.8, 4, '切れている間の古さ');
    await c.start();
    await ui.until('戻る', flow(ui), ['受信中', '正常', '送信中', 'RTK Fix']);
    await ui.until('戻ったあとの診断', ui.states, [...OK, '正常']);
    A.deepEqual(await why(), ['', 'TESTが切れました．再接続待ち', `127.0.0.1:${c.port}に接続できません．ポート番号，配信局の停止`, '']);
    A.equal((await ui.status()).diag, '');
    await ui.until('戻ったあとの周期', async () => (await ui.table('#rtcm'))[1074][1], '1.0');
    A.deepEqual(fixes(await past()), ['単独測位', 'RTK Float', 'RTK Fix']); // 途切れても，Fixのまま

    // やめる．最後の枠から10秒で単独測位．流れている途中で切ると，切る直前の周期は，基板へ書く前に捨てることがある．数を比べるので，止めて，全部届いてから切る
    await c.hold(true);
    await ui.until('全部届く', rest(ui, c), [0, 0]);
    const last = (await board.came()).at(-1)[0] / 1000;
    await ui.menu('補正データ', '切断');
    await ui.until('やめる', flow(ui), ['未接続', '正常', '—', 'RTK Fix']);
    await ui.until('配信局との接続', c.linked, false); // 流れは止めてあるので，受信が続いていても，画面や基板には出ない
    A.equal((await ui.states())[5], '正常'); // 解は，まだ補正を使っている
    await ui.until('単独測位', flow(ui), ['未接続', '正常', '—', '単独測位'], 13);
    const seen = await past();
    near(seen[seen.findLastIndex((p) => p[1] === 'RTK Fix') + 1][0] - last, 8.5, 11.5, '単独測位まで');
    await ui.until('やめたあとの診断', diag(ui), ['—', '']);
    await ui.until('移り変わりの終わり', async () => (await past()).at(-1).slice(1), ['単独測位', '—']);
    A.equal((await stages(ui)).解[3], '—');
    A.equal(await line(ui, 'host').locator('input').isDisabled(), false);

    // 基板の側：届いたのは版の問い合わせと，送った枠そのまま．GGAの古さは10秒まで，基準局は0043
    await ui.until('基板に届いたもの', arrived(board, c), { commands: ['VERSIONA'], frames: frames(await c.data()).length });
    const gga = (await board.said()).split('\r\n').filter((x) => /^\$GNGGA.*\*..$/.test(x)).map((x) => x.split('*')[0].split(','));
    const used = gga.filter((g) => g[6] === '4'), right = (g) => +g[13] <= 10 && g[14] === '0043'; // 10秒未満を，0.1秒に丸めた値
    A.ok(used.length > 20 && used.every(right), String(used.find((g) => !right(g))));
    A.ok(Math.max(...used.map((g) => +g[13])) > 9.5);
    A.deepEqual(gga.at(-1).slice(13), ['', '']);
    A.equal((await c.requests()).length, 2);
  });

  for (const version of [1, 2]) scene(`NTRIP ${version}：認証の失敗，マウントポイントなし，配信局なし`, async (ui) => {
    const right = { user: 'wasa', password: 'himitsu' };
    const board = await ui.board({ first: ui.BASIC }), c = await ui.caster({ version, period: 0.2, ...right });
    await ui.connect(board);
    const now = async () => { const s = await stages(ui); return [s.配信局[0], s.PC[0], s.UM982[0], await reason(ui)(), (await c.requests()).length]; };
    for (const [i, [values, error]] of [[{ ...right, password: 'chigau' }, '認証の失敗．ユーザー名，パスワード'], [{ ...right, mount: 'NOPE' }, 'マウントポイントNOPEがありません．配信局の一覧']].entries()) {
      await fill(ui, to(c, values));
      await line(ui, 'open').click();
      await ui.until('理由', now, ['未接続', '—', '—', error, i + 1]);
      await ui.keep('繰り返さない', now, ['未接続', '—', '—', error, i + 1], 3.5); // 繰り返すなら，1秒と3秒のあとに要求が来る
      A.deepEqual(await diag(ui)(), ['—', '']);
    }
    // 誰も待っていない番号．こちらは，つなぎ直しを続ける
    const port = await ui.rig('dead_port');
    await fill(ui, { host: c.host, port, mount: 'TEST', ...right });
    await line(ui, 'open').click();
    await ui.until('配信局なし', now, ['切断', '—', '—', `127.0.0.1:${port}に接続できません．ポート番号，配信局の停止`, 2]);
    await ui.until('配信局なしの診断', diag(ui), ['異常', '切断']);
    await line(ui, 'open').click();
    await ui.until('やめる', async () => (await now())[0], '未接続');
    await ui.until('やめたあとの診断', diag(ui), ['—', '']);
    A.deepEqual(await board.heard(), 'VERSIONA\r\n'); // 401や一覧の文字は，基板へ流れない

    // 失敗したあと，すぐ直してつなぐ．前の失敗の知らせは，その場で消える
    const say = async () => (await ui.status()).say;
    await fill(ui, to(c, { ...right, mount: 'NOPE' }));
    await line(ui, 'open').click();
    await ui.until('失敗の知らせ', say, '補正データ　マウントポイントNOPEがありません．配信局の一覧');
    await fill(ui, to(c, right));
    await ui.page.evaluate(() => { window.heard = []; (function each() { heard.push([performance.now(), document.getElementById('s-say').textContent]); requestAnimationFrame(each); })(); });
    await line(ui, 'open').click();
    const pressed = await ui.page.evaluate(() => performance.now());
    await ui.until('正しい設定', now, ['受信中', '正常', '送信中', '', 4]);
    await ui.keep('知らせは出ない', say, '', 1);
    A.deepEqual(await ui.page.evaluate((t) => [...new Set(heard.filter((x) => x[0] > t + 250).map((x) => x[1]))], pressed), ['']); // 描くのは0.1秒ごと
    A.deepEqual((await c.requests()).map((r) => r.path), ['/TEST', '/NOPE', '/NOPE', '/TEST']);
  });

  for (const version of [1, 2]) scene(`NTRIP ${version}：配信局の一覧から選んでつなぐ`, async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), c = await ui.caster({ version, mode: 'garbled', period: 0.2 }), { page } = ui;
    await ui.connect(board);
    await ui.until('測位', async () => (await ui.states())[2], '正常');
    await fill(ui, { host: c.host, port: c.port });
    await ui.menu('補正データ', '配信局の一覧');
    await ui.until('件数', () => ui.text('.pane-corr [data-help="corr.table"]'), '配信局の一覧　127.0.0.1　6 件');
    const rows = await page.locator('.pane-corr .roll tbody tr').evaluateAll((a) => a.map((r) => [...r.cells].map((x) => x.textContent)));
    // 近い順．中身は test/caster.py の table()．Shift_JIS，UTF-8，latin-1が混ざる．座標は，小数2桁なので約4.1 km．オルレアンまでは，球の公式（半径6371.0 km）で9712.5 km．楕円体なので，0.5%までの差は出る
    const nav = 'GPS+GLO+GAL+QZS+BDS', far = rows[2][1];
    A.deepEqual(rows, [['GIFU', '4.1', 'RTCM 3.3', nav, '岐阜'], ['TEST', '4.1', 'RTCM 3.3', nav, '琵琶湖　試験用'], ['ORLEANS', far, 'RTCM 3.2', 'GPS+GLO', 'Orléans'],
      ['EXTRA', '—', 'colon', '2', 'Semi'], ['NOPOS', '—', 'RTCM 3.2', 'GPS', 'No position'], ['SHORT', '—', '—', '—', 'Short']]);
    near(+far, 9712.5 * 0.995, 9712.5 * 1.005, 'オルレアンまで');
    A.equal(await line(ui, 'mount').locator('input').inputValue(), '');

    await page.locator('.pane-corr .roll tbody tr', { hasText: '琵琶湖' }).click();
    A.equal(await line(ui, 'mount').locator('input').inputValue(), 'TEST');
    A.deepEqual(await page.locator('.pane-corr .roll tr.sel td:first-child').allTextContents(), ['TEST']);
    await ui.menu('補正データ', '接続');
    await ui.until('流れ始め', flow(ui), ['受信中', '正常', '送信中', '単独測位']);
    // つないだまま，もう一度取れる．流れは切れない
    await line(ui, 'list').click();
    await ui.until('要求', async () => (await c.requests()).map((r) => r.path), ['/', '/TEST', '/']);
    await ui.keep('流れ', flow(ui), ['受信中', '正常', '送信中', '単独測位'], 1);
    A.equal(await page.locator('.pane-corr .roll tbody tr').count(), 6);
    await ui.until('枠の終わりまで', arrived(board, c), (got) => got.frames); // 一覧の文字が混ざっていない
  });

  scene('位置を待つ配信局：GGAを送るまで流れない．測位するまでは送らない', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, scn: 'NOANT', speed: 4 }), c = await ui.caster({ gga: true, period: 0.25 });
    await ui.connect(board);
    await fill(ui, to(c, { gga: '送らない' }));
    await line(ui, 'open').click();
    await ui.until('送らない設定', flow(ui), ['受信待ち', '—', '—', '測位なし']); // つながっていても，データが来ていなければ「受信中」ではない
    await ui.type('SIM OK');
    await ui.until('測位', flow(ui), ['受信待ち', '—', '—', '単独測位']);
    await ui.keep('送らない設定', flow(ui), ['受信待ち', '—', '—', '単独測位'], 2);
    A.deepEqual((await c.requests()).map((r) => r.gga), [[]]);
    A.deepEqual(await diag(ui)(), ['注意', '受信待ち']); // 4行の表と同じ言葉
    await line(ui, 'open').click();
    await ui.type('SIM NOANT');
    await ui.until('測位なし', flow(ui), ['未接続', '—', '—', '測位なし']);

    await fill(ui, { gga: '1' });
    await line(ui, 'open').click();
    const quiet = ['位置待ち', '—', '—', '測位なし']; // 送る設定なのに，まだ送る位置がない
    await ui.until('測位していない', flow(ui), quiet);
    await ui.keep('測位していない', flow(ui), quiet, 2.5);
    A.deepEqual(await diag(ui)(), ['注意', '位置待ち']);
    A.equal(await reason(ui)(), '');
    const gga = async () => (await c.requests()).at(-1).gga;
    A.deepEqual(await gga(), []);
    await ui.type('SIM OK');
    await ui.until('流れ始め', flow(ui), ['受信中', '正常', '送信中', '単独測位'], 3);
    await ui.until('Fix', flow(ui), ['受信中', '正常', '送信中', 'RTK Fix']);
    // 送ったのは，基板が出した行そのまま．1秒おき
    const n = (await gga()).length, said = (await board.said()).split('\r\n');
    await new Promise((done) => setTimeout(done, 3000));
    const more = await gga();
    near(more.length - n, 2, 4, '3秒の間に送った数');
    A.ok(more.slice(0, n).every((x) => said.includes(x) && /^\$GNGGA,[\d.]+,3517\./.test(x)), String(more));
    A.equal(new Set(more).size, more.length);
    await ui.type('SIM NOANT'); // 測位しなくなったら，送らない．流れは続く
    await ui.until('測位なし', flow(ui), ['受信中', '正常', '送信中', '測位なし']);
    const last = (await gga()).length;
    await ui.keep('送らない', async () => (await gga()).length, last, 2);
    A.equal((await c.requests()).length, 2);
  });
});
