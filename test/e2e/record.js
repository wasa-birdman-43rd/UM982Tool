// 記録と再生：受信したままのバイト列，同じ値と診断，倍率，1行送り，位置，終わり，CSV，抜き差しをまたいだ記録
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, UM } = require('./_kit.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'], WEAK = ['正常', '正常', '正常', '注意', '注意', '—'], NONE = ['—', '—', '—', '—', '—', '—'];
const PLAY = '再生　擬似UM982';
const count = async (ui) => +/^\d+/.exec((await ui.status()).lines)[0];
const says = (ui) => async () => (await ui.status()).say;
const paused = (ui) => async () => (await ui.status()).paused;
/* 記録のファイルの行．再生と同じく，途中から始まる最初の行は除く */
const rowsOf = (text) => text.split('\r\n').slice(/^[$#]/.test(text) ? 0 : 1, -1);

async function record(ui, work) {
  await ui.press('F3');
  await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
  const place = await ui.page.evaluate(() => APP.rec.path);
  A.match(path.relative(ui.logs, place), /^um982_\d{8}_\d{6}\.log$/);
  await work();
  await ui.press('F3');
  await ui.until('記録の終わり', async () => [(await ui.status()).rec, await says(ui)()], ['', `保存　${place}`]);
  return place;
}
async function open(ui, place) {
  await ui.pick(place);
  await ui.menu('ファイル', 'ログを開く');
  await ui.until('再生', async () => (await ui.status()).port, path.basename(place));
}
/* 画面に出ている値を，1回で全部読む．通信の行の，行数だけは除く */
const snapshot = (ui) => ui.page.evaluate(() => {
  const all = (s) => [...document.querySelectorAll(s)].map((n) => n.textContent);
  return { nav: all('#nav tr'), heading: all('#hv > div'), level: all('#p-level em span'), diag: [...document.querySelectorAll('#diag tr')].slice(2).map((r) => r.textContent), link: document.querySelectorAll('#diag tr')[1].cells[1].textContent,
    fix: document.querySelector('#fix').textContent, model: document.querySelector('#s-model').textContent, note: document.querySelector('#s-diag').textContent, tree: all('#tree [role=treeitem] > :first-child') };
});

/* 画面のUTCが，実時間の何倍で進むか．文字が変わった瞬間どうしで測る */
const pace = (ui, ms) => ui.page.evaluate((ms) => new Promise((done) => {
  const node = document.querySelector('#nav td'), read = () => { const [h, m, s] = node.textContent.split(':'); return h * 3600 + m * 60 + +s; };
  let old = node.textContent, first = null;
  const begin = performance.now();
  (function look() {
    const at = performance.now();
    if (node.textContent !== old) {
      old = node.textContent;
      if (Number.isNaN(read())) first = null; // つまみを動かした直後の「—」
      else if (!first) first = [at, read()];
      else if (at - first[0] >= ms) return done((read() - first[1]) / ((at - first[0]) / 1000));
    }
    if (at - begin > ms + 5000) return done(null);
    requestAnimationFrame(look);
  })();
}), ms);

/* CSVの見出し．単位まで（docs/CONTRACT.md 第2節の列） */
const HEAD = 'UTC,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],標高 [m],使用衛星 [機],HDOP,緯度σ [m],経度σ [m],標高σ [m],対地速度 [m/s],進路 [°],補正の古さ [s],方位 [°],ピッチ [°],方位σ [°],ピッチσ [°],基線長 [m],方位の解,主 平均受信強度 [dB-Hz],副 平均受信強度 [dB-Hz]';
const DIGITS = [null, 0, 9, 9, 4, 0, 2, 4, 4, 4, 3, 2, 1, 4, 4, 4, 4, 4, null, 1, 1];
/* 受信文字列の行から，CSVにあるはずの値を作る．core.js は使わない．1行は [UTC, …数か文字かnull] */
function expected(lines) {
  const rows = new Map(), sats = { GSV: new Map(), GSVH: new Map() };
  let last = null;
  const row = (ms) => { if (!rows.has(ms)) rows.set(ms, last = [ms, ...Array(20).fill(null)]); return rows.get(ms); };
  const put = (ms, at, values) => values.forEach((v, i) => { row(ms)[at + i] = v; });
  const num = (s) => (s === '' || s === undefined ? null : +s), day = (s) => Math.round((s.slice(0, 2) * 3600 + s.slice(2, 4) * 60 + +s.slice(4)) * 1000);
  const deg = (s, whole, side) => (s ? (+s.slice(0, whole) + s.slice(whole) / 60) * (/[SW]/.test(side) ? -1 : 1) : null);
  for (const line of lines) {
    const body = line.slice(1, line.lastIndexOf('*'));
    if (/^\$..GGA/.test(line)) {
      const f = body.split(',');
      put(day(f[1]), 1, f[6] === '0' ? [0, null, null, null, num(f[7]), null] : [+f[6], deg(f[2], 2, f[3]), deg(f[4], 3, f[5]), num(f[9]), num(f[7]), num(f[8])]);
      put(day(f[1]), 12, [num(f[13])]);
    } else if (/^\$..RMC/.test(line)) {
      const f = body.split(',');
      if (f[2] === 'A') put(day(f[1]), 10, [num(f[7]) === null ? null : (f[7] * 1852) / 3600, num(f[8])]);
    } else if (/^\$..GST/.test(line)) {
      const f = body.split(',');
      if (f[6]) put(day(f[1]), 7, [+f[6], +f[7], +f[8]]);
    } else if (/^\$..GSVH?,/.test(line)) {
      const f = body.split(','), seen = sats[f[0].slice(2)];
      for (let i = 4; i + 4 < f.length; i += 4) seen.set(f[0].slice(0, 2) + f[i], [last[0], +f[i + 3]]);
      const now = [...seen.values()].filter(([ms]) => last[0] - ms < 4000).map((x) => x[1]); // 4秒前までに届いた衛星
      last[f[0].endsWith('H') ? 20 : 19] = now.length ? now.reduce((a, b) => a + b) / now.length : null;
    } else if (line.startsWith('#UNIHEADINGA,')) {
      const [head, data] = body.split(';'), f = data.split(','), ms = (+head.split(',')[5] - 18000) % 86400e3;
      put(ms, 13, f[0] === 'SOL_COMPUTED' ? [+f[3], +f[4], +f[6], +f[7], +f[2]] : Array(5).fill(null));
      put(ms, 18, [f[1]]);
    }
  }
  return [...rows.values()];
}
/* CSVを読む．先頭のBOM，改行，見出しも確かめる */
function parse(place) {
  const bytes = fs.readFileSync(place);
  A.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM');
  const text = bytes.toString('utf8').slice(1), lines = text.split('\r\n');
  A.equal(text.replaceAll('\r\n', '').includes('\n'), false);
  A.equal(lines.pop(), '');
  A.equal(lines.shift(), HEAD);
  return lines.map((line) => line.split(','));
}
const clock = (ms) => new Date(ms).toISOString().slice(11, 23);
function agree(cells, want, what) {
  A.equal(cells.length, 21, what);
  want.forEach((v, i) => {
    const cell = cells[i], where = `${what} ${HEAD.split(',')[i]}　CSV ${cell}　行 ${v}`;
    if (i === 0) A.equal(cell, clock(v), where);
    else if (v === null) A.equal(cell, '', where);
    else if (typeof v === 'string') A.equal(cell, v, where);
    else {
      A.match(cell, DIGITS[i] ? new RegExp(`^-?\\d+\\.\\d{${DIGITS[i]}}$`) : /^\d+$/, where);
      A.ok(Math.abs(cell - v) <= 0.51 * 10 ** -DIGITS[i], where);
    }
  });
}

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
      await sleep(1500);
      await ui.type('UNLOG'); // 出力を止める．最後に届いた値が，3秒は画面に残る
      await ui.until('止まった', board.said, (s) => s.includes('$command,UNLOG,response: OK'));
      await sleep(400);
      live = await snapshot(ui);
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
    await ui.press('F2'); // 止めずに切っても，ファイルは残り，置き場所が分かる
    const cut = await ui.until('切断したときの知らせ', says(ui), (s) => s.startsWith('保存　'));
    A.ok(fs.statSync(cut.slice(3)).size > 0);
    await sleep(1000); // 次の記録と，名前の時刻を分ける
    await ui.connect();
    await ui.until('診断', ui.states, OK);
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

  scene('実物の記録，空のファイル，関係ないファイル', async (ui) => {
    const at = (i) => `0300${String(i % 60).padStart(2, '0')}.00`, real = Array.from({ length: 40 }, (_, i) => UM.nmea(`GNGGA,${at(i)},3517.71200000,N,13614.76600000,E,1,28,0.6,86.4000,M,37.1000,M,,`));
    await ui.page.locator('#p-diag h2').click();
    await open(ui, ui.file('real.log', `${UM.uni('VERSIONA,89,GPS,FINE,2451,18018000,0,0,18,11;UM982,R4.10Build11833,-,-,-,2023/11/24')}\r\n${real.join('\r\n')}\r\n`));
    await ui.until('版', async () => (await ui.status()).model, 'UM982 R4.10Build11833');
    A.equal((await ui.status()).fake, '再生'); // 本物は「擬似UM982」と出さない
    await ui.menu('ファイル', 'CSVで書き出す');
    const [saved] = await ui.until('書き出し', ui.saved, (s) => s.length === 1 && fs.existsSync(s[0]));
    A.match(path.basename(saved), /^um982_\d{8}_\d{6}\.csv$/);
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
