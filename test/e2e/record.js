// 記録と再生：受信したままのバイト列，同じ値と診断，倍率，1行送り，位置，終わり，CSV，抜き差しをまたいだ記録
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, UM } = require('./_kit.js');
const { over, record, count, rowsOf, pace, HEAD, expected, parse, clock, agree } = require('./_record.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'], WEAK = ['正常', '正常', '正常', '注意', '注意', '—'], NONE = ['—', '—', '—', '—', '—', '—'];
const PLAY = '再生　擬似UM982';
const says = (ui) => async () => (await ui.status()).say;
const paused = (ui) => async () => (await ui.status()).paused;

async function open(ui, place) {
  await ui.pick(place);
  await ui.menu('ファイル', 'ログを開く');
  await ui.until('再生', async () => (await ui.status()).port, path.basename(place));
}
/* 画面に出ている値を，1回で全部読む．通信の行の，行数だけは除く．lastを渡すと，コンソールの最後の行がそれを含むまで，画面の中で待つ．どの枠も一度に描くので，そのときは，ほかの値もその行まで進んでいる */
const snapshot = async (ui, last = '') => (await ui.page.waitForFunction((last) => {
  if (!(document.querySelector('#raw').lastChild?.textContent ?? '').includes(last)) return null;
  const all = (s) => [...document.querySelectorAll(s)].map((n) => n.textContent);
  return { nav: all('#nav tr'), heading: all('#hv > div'), level: all('#p-level em span'), diag: [...document.querySelectorAll('#diag tr')].slice(2).map((r) => r.textContent), link: document.querySelectorAll('#diag tr')[1].cells[1].textContent,
    fix: document.querySelector('#fix').textContent, model: document.querySelector('#s-model').textContent, note: document.querySelector('#s-diag').textContent, tree: all('#tree [role=treeitem] > :first-child') };
}, last, { polling: 20 })).jsonValue();

suite(() => {
  scene('記録はバイト列のまま．再生すると，同じ値と同じ診断', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.page.locator('#base').fill('50');
    await ui.connect(board);
    await ui.until('診断', ui.states, OK);
    let live;
    const place = await record(ui, async () => {
      await sleep(3000);
      await ui.type('SIM WEAK');
      await ui.until('WEAKの診断', ui.states, WEAK);
      await ui.until('前の衛星が消える', () => ui.text('#p-level em .slave'), '副 21'); // 受からなくなった10機も，4秒は残る．残っているうちに止めると，写しを取るまでに消えることがある．21は，擬似UM982の表で，仰角が30°を超える数
      [live] = await Promise.all([snapshot(ui, '$command,UNLOG,response: OK'), ui.type('UNLOG')]); // 出力を止める．最後に届いた値が，3秒は画面に残る
    });
    const file = fs.readFileSync(place, 'latin1'), said = await board.said();
    A.ok(said.endsWith(file) && file.length > 10000, `記録 ${file.length}文字が，基板の出した文字列の終わりと違う`);
    A.deepEqual([file.match(/#VERSIONA/g).length, live.diag[2].startsWith('副アンテナ注意')], [1, true]);
    A.ok(!live.nav.slice(0, 8).some((s) => s.includes('—')), live.nav.join());

    await open(ui, place);
    const steady = await ui.watchFake(PLAY);
    await ui.until('はじめの診断', ui.states, (now) => { A.ok(now.every((s) => s === '正常' || s === '—'), String(now)); return now.join() === OK.join(); });
    await ui.until('WEAKの診断', ui.states, WEAK);
    await ui.page.locator('#p-diag h2').click(); // 命令の入力欄から出る．入力欄の中では，Spaceは文字になる
    await ui.press('Space');
    await ui.until('一時停止', paused(ui), '一時停止');
    // 最後の行（UNLOGへの返事）の手前まで送る．つまみは1/1000きざみ
    const total = rowsOf(file).length, near = Array.from({ length: 1001 }, (_, k) => k).findLast((k) => Math.round((k / 1000) * total) < total - 1);
    await ui.page.locator('#seek').fill(String(near));
    for (let n = Math.round((near / 1000) * total); n < total - 1; n++) await ui.page.locator('#tb [aria-label="1行送り"]').click();
    await ui.until('行数', () => count(ui), total - 1);
    A.deepEqual(await snapshot(ui), live);
    await sleep(3200); // 止めている間は，古くならない
    A.deepEqual(await snapshot(ui), live);
    A.deepEqual(await board.commands(), ['VERSIONA', 'VERSIONA', 'SIM WEAK', 'UNLOG']);
    await steady();
  });

  // 版の行がないと，開いたとき，本物の基板の記録に見える
  const marked = async (ui, place) => {
    const text = fs.readFileSync(place, 'latin1');
    A.ok(text.includes('"SIM-ESP32"'), `${path.basename(place)} に版の行がない（${text.length}文字）`);
    await open(ui, place);
    await ui.until('再生の表示', async () => (await ui.status()).fake, PLAY);
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('CSVの名前', async () => path.basename((await ui.saved()).at(-1) || ''), path.basename(place).replace('.log', '_sim.csv'));
  };
  scene('分かれた記録：どのファイルを開いても，擬似UM982だと分かる', { split: 40000 }, async (ui) => {
    const board = await ui.board({ speed: 5, first: ui.BASIC });
    await ui.connect(board);
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s)); // 記録の置き場所は，始まったときにできる
    const size = () => { const names = fs.readdirSync(ui.logs).sort(); return names.length < 3 ? 0 : fs.statSync(path.join(ui.logs, names.at(-1))).size; };
    await ui.until('3つ目の途中', size, (n) => n > 10000 && n < 25000, 20);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).say, (s) => s.startsWith('保存　'));
    const files = fs.readdirSync(ui.logs).sort().map((f) => path.join(ui.logs, f)), said = await board.said();
    const texts = files.map((f) => fs.readFileSync(f, 'latin1')), where = () => texts.map((s, i) => `${path.basename(files[i])}　${s.length}文字　始め ${said.indexOf(s.slice(0, 200))}　終わり ${said.indexOf(s.slice(-200))}　全部 ${said.includes(s)}`);
    A.ok(said.includes(texts.join('')), `分けたファイルをつなげたものが，基板の出した文字列と違う\n${where().join('\n')}`);
    for (const place of files) await marked(ui, place);
  });
  scene('基板が黙っているうちに始めた記録にも，版の行が入る', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    await ui.type('SIM CUT');
    await ui.until('黙った', async () => (await ui.values())[0], '受信なし');
    await ui.press('F3');
    await ui.until('戻る', ui.states, OK, 15);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).say, (s) => s.startsWith('保存　'));
    await marked(ui, path.join(ui.logs, fs.readdirSync(ui.logs)[0]));
  });

  scene('再生の操作：倍率，一時停止，1行送り，位置，終わり', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 10 }), { page } = ui; // 10倍の時計で，短い間に長い記録を作る
    await ui.connect(board);
    const place = await record(ui, () => sleep(4500)), rows = rowsOf(fs.readFileSync(place, 'latin1')), utc = rows.map((x) => (/^\$GNGGA,(\d\d)(\d\d)([\d.]+)/.exec(x) || []).slice(1).join(':'));
    const nav = async () => (await ui.table('#nav')).UTC[0], button = (name) => page.locator(`#tb [aria-label="${name}"]`), line = () => page.evaluate(() => document.querySelector('#raw').lastChild?.textContent);
    const seen = (n) => utc.slice(0, n).findLast((x) => x); // n行目までの，最後のGGAの時刻
    await open(ui, place);
    const steady = await ui.watchFake(PLAY);
    A.deepEqual(await Promise.all(['記録', 'ポート'].map((x) => (x === '記録' ? button(x) : page.locator('#port')).isEnabled())), [false, false]);
    await ui.type('GPGGA 1');
    await ui.until('送れない', says(ui), '再生中は送れません');

    for (const [name, speed] of [['×1', 1], ['×2', 2], ['×5', 5], ['×10', 10]]) {
      if (speed > 1) { await page.locator('#speed').click(); await page.locator('.pop').getByText(name, { exact: true }).click(); }
      await ui.until('倍率', () => ui.text('#speed'), name);
      await page.locator('#seek').fill('0'); // 測っている間に終わらないように
      const got = await pace(ui, 1200);
      A.ok(got > speed * 0.7 && got < speed * 1.35, `${name} のはずが ${got}倍`);
    }

    // 一時停止と1行送り
    await page.locator('#seek').fill('300');
    await button('一時停止').click();
    await ui.until('一時停止', paused(ui), '一時停止');
    let n = await count(ui);
    await ui.keep('止まったまま', async () => [await count(ui), await nav()], [n, seen(n)], 0.7);
    for (let i = 0; i < 5; i++) {
      await button('1行送り').click();
      await ui.until('1行送り', () => count(ui), ++n);
      A.equal(await line(), rows[n - 1]);
    }
    A.equal(await nav(), seen(n));

    // つまみ．前へも後ろへも
    const box = await page.locator('#seek').boundingBox();
    for (const at of [0.75, 0.25]) {
      await page.mouse.click(box.x + box.width * at, box.y + box.height / 2);
      n = Math.round((await page.locator('#seek').inputValue() / 1000) * rows.length);
      A.ok(Math.abs(n / rows.length - at) < 0.06, `${at} を押して ${n} / ${rows.length}`);
      await ui.until('移した先', async () => [await count(ui), await nav(), await line()], [n, seen(n), rows[n - 1]]);
      A.equal(await paused(ui)(), '一時停止');
      A.deepEqual(await ui.states(), OK);
    }

    // 終わりまで
    await button('再生').click();
    await ui.until('再生終了', paused(ui), '再生終了', 15);
    await ui.until('終わりの行', async () => [await count(ui), await line()], [rows.length, rows.at(-1)]);
    A.deepEqual([await ui.states(), (await ui.values())[0], (await ui.status()).diag], [NONE, '再生終了', '']);
    A.equal(await nav(), seen(rows.length));
    await ui.until('終わったあとの値', async () => [await nav(), (await ui.heading()).方位], ['—', '—']);
    await page.locator('#p-diag h2').click();
    await ui.press('Space'); // はじめから
    await ui.until('はじめから', async () => [await paused(ui)(), await nav() < seen(rows.length >> 1), (await ui.states())[0]], ['', true, '正常']);
    await page.locator('#seek').fill('1000');
    await ui.until('終わりへ', async () => [await paused(ui)(), await count(ui), await nav()], ['再生終了', rows.length, seen(rows.length)]);
    await page.locator('#seek').fill('500');
    await ui.until('終わりから戻す', async () => [await paused(ui)(), (await ui.states()).join()], ['', OK.join()]);
    await steady();
  });

  scene('CSV：中身が元の行と合う．欠けた値は空欄', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    await ui.until('診断', ui.states, OK);
    const place = await record(ui, async () => { // 衛星の値は4秒残るので，どの状態も4秒より短くする
      await sleep(1500);
      for (const name of ['NOANT', 'NOSLAVE', 'OK']) { await ui.type(`SIM ${name}`); await sleep(1600); }
    });
    const save = async (n) => { await ui.menu('ファイル', 'CSVで書き出す'); return (await ui.until('書き出し', ui.saved, (s) => s.length === n && fs.existsSync(s[n - 1]) && fs.statSync(s[n - 1]).size > 1000)).at(-1); };
    const live = parse(await save(1)), want = expected(rowsOf(fs.readFileSync(place, 'latin1')));

    await open(ui, place);
    const saved = await save(2), got = parse(saved);
    A.match(path.basename(saved), /^um982_\d{8}_\d{6}_sim\.csv$/); // 偽の値だと，名前で分かる
    A.ok(want.length > 60, `${want.length}行`);
    A.equal(got.length, want.length);
    got.forEach((cells, i) => agree(cells, want[i], `再生 ${i}行目`));
    // 欠けた値がある行も，ない行も入っている
    const blank = (i) => got.filter((r) => r[i] === '').length;
    for (const i of [2, 7, 13, 17, 20]) A.ok(blank(i) > 3 && blank(i) < got.length - 3, `${HEAD.split(',')[i]} の空欄 ${blank(i)} / ${got.length}`);
    A.deepEqual([blank(11), blank(12)], [got.length, got.length]); // 進路と補正の古さは，どの行にもない

    // つないでいる間に書き出したものも，同じ．はじめと終わりの1秒は，記録の外の行が混ざるので除く
    const inner = want.slice(12, -12), by = new Map(live.map((r) => [r[0], r]));
    inner.forEach((w) => agree(by.get(clock(w[0])) || [], w, `受信中 ${clock(w[0])}`));
  });

  scene('抜き差しをまたいだ記録', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
    await ui.until('届いた分がある', () => ui.page.evaluate(() => APP.rec.bytes > 0), true); // 1行も届かないうちに切ると，ファイルは空
    await ui.press('F2'); // 止めずに切っても，ファイルは残り，置き場所が分かる
    const cut = await ui.until('切断したときの知らせ', says(ui), (s) => s.startsWith('保存　'));
    A.ok(fs.statSync(cut.slice(3)).size > 0);
    const ended = await over(ui, false);
    await sleep(1000); // 次の記録と，名前の時刻を分ける
    await ui.connect();
    await ui.until('診断', ui.states, OK);
    A.equal(await over(ui, false), ended); // つなぎ直しても残る．次の記録で消えるのは，record() の中で見る
    let half;
    const place = await record(ui, async () => {
      await sleep(1500);
      await board.drop(4);
      await ui.until('切断', async () => (await ui.states())[0], '異常');
      half = await ui.until('記録は続く', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
      await ui.until('戻る', () => ui.page.evaluate(() => [APP.link.opens, APP.link.state]), [3, 'open']);
      await ui.until('戻ったあとの診断', ui.states, OK);
      await sleep(1000);
    });
    A.equal(fs.readdirSync(ui.logs).length, 2); // 1つのファイルに続く
    const file = fs.readFileSync(place, 'latin1'), said = await board.said();
    // 前の半分と後ろの半分が，それぞれ基板の出した文字列の一部．切れた瞬間に届かなかった分だけが抜ける
    let k = 0;
    for (let step = 1 << 20; step; step >>= 1) if (k + step <= file.length && said.includes(file.slice(0, k + step))) k += step;
    const a = said.indexOf(file.slice(0, k)) + k, b = said.indexOf(file.slice(k), a);
    A.ok(k > 3000 && (k === file.length || (b >= a && b - a < 5000)), `前 ${k}文字，後ろ ${file.length - k}文字，抜け ${b - a}文字，表示 ${half}`);

    const rows = rowsOf(file), end = rows.findLast((x) => x.startsWith('$GNGGA')).split(',')[1];
    await open(ui, place);
    const steady = await ui.watchFake(PLAY);
    await ui.until('はじめの診断', ui.states, OK);
    await ui.page.locator('#tb [aria-label="一時停止"]').click();
    await ui.page.locator('#seek').fill('1000');
    await ui.until('終わり', async () => [await paused(ui)(), (await ui.table('#nav')).UTC[0].replaceAll(':', '')], ['再生終了', end]);
    const [, lines, bad] = /^(\d+) 行　エラー (\d+)$/.exec((await ui.status()).lines);
    A.ok(+lines === rows.length && +bad <= 1, `${lines} / ${rows.length} 行　エラー ${bad}`); // 切れ目の1行だけ
    await ui.page.locator('#seek').fill('980');
    await ui.until('抜き差しのあとの診断', ui.states, OK);
    await steady();
  });

  scene('保存先が返事をしないまま，切断，ログを開く，つなぎ直す：書き終わるまで「保存」と出ない．書けなければ理由が出る', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), log = ui.file('old.log', `${UM.nmea('GNGGA,030000.00,3517.71200000,N,13614.76600000,E,1,28,0.6,86.4000,M,37.1000,M,,')}\r\n`);
    const said = async () => { const all = []; for (let i = 0; i < 25; i++) { all.push(await says(ui)()); await sleep(100); } return [...new Set(all)].filter(Boolean); };
    const link = () => ui.page.locator('#tb').getByRole('button', { name: '接続', exact: true }).click();
    const leave = { 切断: () => link(), ログを開く: async () => { await ui.pick(log); await ui.menu('ファイル', 'ログを開く'); }, つなぎ直す: async () => { await leave.切断(); await link(); } };
    for (const [how, full] of [['切断', false], ['切断', true], ['ログを開く', false], ['ログを開く', true], ['つなぎ直す', true]]) {
      if (await ui.page.evaluate(() => !!APP.src)) await link(); // 前のログを閉じる
      await ui.connect(board);
      await ui.press('F3');
      await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
      const place = await ui.page.evaluate(() => APP.rec.path);
      await ui.rig('disk_stuck');
      await sleep(300);
      await leave[how]();
      const busy = `記録の終わりを書き込み中　${place}`;
      await ui.until(`${how}：書き込み中`, says(ui), busy, 8);
      A.deepEqual(await said(), [busy]);
      await ui.rig('disk_go', full);
      await ui.until(`${how}：結果`, says(ui), full ? `記録の終わりを書けません．空き容量なし　${place}` : `保存　${place}`);
      if (!full) A.ok((await board.said()).includes(fs.readFileSync(place, 'latin1').slice(-2000)), '終わりが，届いた文字列にない');
    }
  });

  scene('実物の記録，空のファイル，関係ないファイル', async (ui) => {
    const at = (i) => `0300${String(i % 60).padStart(2, '0')}.00`, real = Array.from({ length: 40 }, (_, i) => UM.nmea(`GNGGA,${at(i)},3517.71200000,N,13614.76600000,E,1,28,0.6,86.4000,M,37.1000,M,,`));
    await ui.page.locator('#p-diag h2').click();
    await open(ui, ui.file('real.log', `${UM.uni('VERSIONA,89,GPS,FINE,2451,18018000,0,0,18,11;UM982,R4.10Build11833,-,-,-,2023/11/24')}\r\n${real.join('\r\n')}\r\n`));
    await ui.until('版', async () => (await ui.status()).model, 'UM982 R4.10Build11833');
    A.equal((await ui.status()).fake, '再生'); // 本物は「擬似UM982」と出さない
    await ui.menu('ファイル', 'CSVで書き出す');
    const [saved] = await ui.until('書き出し', ui.saved, (s) => s.length === 1 && fs.existsSync(s[0]));
    A.equal(path.basename(saved), 'real.csv'); // ログと同じ名前
    A.equal(parse(saved).length, 40);

    for (const [name, body, error] of [['empty.log', '', 'empty.logは空'], ['none.log', null, 'none.logを開けません．ファイルかフォルダなし']]) {
      if (body === null) await ui.pick(path.join(ui.folder, name)); else await ui.pick(ui.file(name, body));
      await ui.menu('ファイル', 'ログを開く');
      await ui.until(name, async () => Object.values(await ui.status()), (cells) => cells.includes(error));
    }
    const noise = Buffer.from(Array.from({ length: 60000 }, (_, i) => (i * 7919 + (i >> 3) * 31) & 255));
    await open(ui, ui.file('photo.jpg', noise));
    await ui.until('読めない', async () => (await ui.status()).lines, (s) => /エラー [1-9]/.test(s));
    await ui.until('終わり', paused(ui), '再生終了');
    A.deepEqual([await ui.states(), (await ui.table('#nav')).緯度[0]], [NONE, '—']);
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('値なし', says(ui), '書き出す値なし');
  });
});
