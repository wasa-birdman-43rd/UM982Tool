/* 2つ同時に起動．2つ目も開き，別々の基板につながり，片方を閉じても，もう片方が動き続けるか．
   設定，記録，WebView2のデータのフォルダを取り合わないか．設定の置き場所，一時フォルダ，「ドキュメント」は，2つとも同じ．

   同じCOMポートを2つで開いたときの「使用中」は，本物のポートが要るので，ここでは見ていない */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, Exe, WINDOWS } = require('./_exe.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const lines = (exe) => () => exe.page.evaluate(() => APP.rx.lines);
const rec = (exe) => () => exe.page.evaluate(() => [APP.rec.on, APP.rec.path]);
const names = (exe) => { try { return fs.readdirSync(path.dirname(exe.settingsFile)); } catch { return []; } };
/* WebView2のデータのフォルダ．起動ごとに，一時フォルダの中に別の名前で作る */
const data = (exe) => fs.readdirSync(exe.temp).filter((name) => fs.existsSync(path.join(exe.temp, name, 'EBWebView'))).sort();
/* 2つが交ざらず，続いているか */
async function going(exe, what) {
  const before = await lines(exe)();
  await exe.until(`${what}：行が続く`, lines(exe), (n) => n > before + 20);
  await exe.until(`${what}：診断`, exe.states, OK);
}
/* 記録が，その基板の出したものか */
async function same(place, board) {
  const file = fs.readFileSync(place, 'latin1'), said = await board.said();
  A.ok(file.length > 3000 && said.includes(file), `${place} の${file.length}文字が，つないだ基板の出した文字列と違う`);
}

suite(() => {
  scene('2つ同時に使い，片方を閉じる', { limit: 240000 }, async (one) => {
    const alone = data(one), two = await Exe.open({ beside: one });
    let failed = null;
    try {
      A.notEqual(one.pid, two.pid);
      A.deepEqual([one.appdata, one.temp], [two.appdata, two.temp]);
      const pair = [one, two], folders = data(one);
      one.note('WebView2のデータのフォルダ［1つ目だけのとき］［2つ］', [alone, folders]);
      if (WINDOWS) {
        A.equal(alone.length, 1);
        A.deepEqual([folders.length, folders.includes(alone[0])], [2, true]);
      }

      const boards = await Promise.all([one.board({ first: one.BASIC }), two.board({ first: [...two.BASIC, 'GPGGA 0.1'] })]);
      await Promise.all(pair.map((exe, i) => exe.connect(boards[i])));
      await Promise.all(pair.map((exe) => exe.until('診断', exe.states, OK)));
      A.notEqual((await one.status()).port, (await two.status()).port);

      // 同時に記録を始めては終える．同じ秒に始まるので，名前を譲り合う
      const places = [];
      for (let i = 0; i < 3; i++) {
        await Promise.all(pair.map((exe) => exe.press('F3')));
        const both = await Promise.all(pair.map((exe) => exe.until('記録', rec(exe), ([on, place]) => on && !places.includes(place))));
        places.push(...both.map(([, place]) => place));
        await sleep(1500);
        for (const place of places.slice(-2)) await one.until('記録が延びる', async () => fs.readFileSync(place).length, (n) => n > 3000); // same() が見る長さ．混んだPCでは，1.5秒で届かないことがある
        if (i === 2) break; // 3回目は，そのまま続ける
        await Promise.all(pair.map((exe) => exe.press('F3')));
        await Promise.all(pair.map((exe) => exe.until('記録の終わり', async () => (await rec(exe)())[0], false)));
        await same(places.at(-2), boards[0]);
        await same(places.at(-1), boards[1]);
      }
      A.equal(new Set(places).size, 6, places.join('\n'));

      // どちらも設定を書き続ける．いつ読んでも，どちらかが書いた正しい中身
      const bodies = [], stop = Date.now() + 5000;
      const change = (exe, from) => exe.page.evaluate(async ([from, seconds]) => {
        const wrong = [], real = APP.api.save;
        let n = 0;
        APP.api.save = async (...a) => { const r = await real(...a); n++; if (!r.ok) wrong.push(r.error); return r; };
        for (const end = performance.now() + seconds * 1000; performance.now() < end; await new Promise((done) => setTimeout(done, 20))) APP.act('base', from + (performance.now() % 100) / 1e4);
        APP.act('base', 0.5); // 基板と同じ長さに戻す
        await APP.save();
        APP.api.save = real;
        return { n, wrong };
      }, [from, 5]);
      const read = async () => {
        while (Date.now() < stop) {
          try { bodies.push(fs.readFileSync(one.settingsFile, 'utf8')); } catch (e) { if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e; } // 置き換えの最中に読めないことはある
          await sleep(15);
        }
      };
      const [a, b] = await Promise.all([change(one, 0.4), change(two, 0.6), read()]);
      const kinds = bodies.map((body) => { try { return JSON.parse(body).base; } catch { return `壊れている：${body.slice(0, 200)}`; } });
      one.note('同時に書いた設定', { 書いた回数: [a.n, b.n], 読んだ回数: bodies.length, 断られた: [...a.wrong, ...b.wrong] });
      A.deepEqual(kinds.filter((x) => typeof x === 'string'), []); // 変える前に保存したものは，基線長が null
      A.ok(kinds.some((x) => x && x < 0.45) && kinds.some((x) => x > 0.55), '片方の設定しか書かれていない');
      A.deepEqual([...a.wrong, ...b.wrong], []);
      A.ok(a.n > 5 && b.n > 5, `書いた回数 ${a.n} ${b.n}`);
      await one.until('途中のファイルが残らない', () => names(one), ['settings.json']);

      // 別々の設定を変えると，どちらも残る
      await two.page.evaluate(() => { APP.act('hints'); return APP.save(); });
      await one.page.evaluate(() => { APP.act('base', 0.51); return APP.save(); });
      A.deepEqual((({ base, hints }) => [base, hints])(one.settings()), [0.51, false]);

      // 1つ目を×で閉じる．2つ目の行，記録，画面は続く
      const said = await lines(two)(), [, place] = await rec(two)();
      await one.quit();
      await going(two, '1つ目を閉じたあと');
      A.deepEqual(await two.page.evaluate(() => [APP.link.state, APP.link.opens, APP.link.dropped, APP.rx.bad]), ['open', 1, 0, 0]);
      A.ok(await lines(two)() > said);
      A.deepEqual(await rec(two)(), [true, place]);
      if (WINDOWS) A.deepEqual(folders.filter((name) => name !== alone[0] && !data(two).includes(name)), [], '2つ目のデータのフォルダが消えた');

      // もう一度開いた1つ目は，2つを合わせた設定で始まる．2つ目は変わらない
      await one.start();
      A.deepEqual(await one.page.evaluate(() => [APP.base, APP.set.hints]), [0.51, false]);
      await one.connect(boards[0]);
      await going(one, '開き直した1つ目');
      await going(two, '1つ目を開き直したあと');
      await two.press('F3');
      await two.until('記録の終わり', async () => (await rec(two)())[0], false);
      await same(place, boards[1]);
      await two.quit();
      await going(one, '2つ目を閉じたあと');
      A.deepEqual(names(one), ['settings.json']);
      A.deepEqual(two.errors, [], '2つ目の画面の中の例外');
      A.equal(two.stderr, '');
    } catch (e) { failed = e; e.message += `\n2つ目\n${await two.brief()}`; throw e; } finally { await two.close().catch((e) => { if (!failed) throw e; }); }
  });

  // 起動の途中（展開，WebView2の用意，設定の読み込み）が重なっても，両方開く
  scene('同時に起動する', { limit: 240000 }, async (one) => {
    await one.quit();
    fs.mkdirSync(path.dirname(one.settingsFile), { recursive: true });
    for (const body of ['{"base":0.5}', '{"base":0.5']) { // 2回目は，壊れた設定を2つで同時に読む
      fs.writeFileSync(one.settingsFile, body);
      const [first, second] = await Promise.allSettled([one.start(), Exe.open({ beside: one })]), two = second.value;
      if (first.reason && two) await two.close().catch(() => {}); // 片方だけが開いたとき，開いた方を残さない
      if (first.reason || second.reason) throw first.reason || second.reason;
      try {
        const want = body.endsWith('}') ? '50.0' : '';
        A.deepEqual(await Promise.all([one, two].map((exe) => exe.page.locator('#base').inputValue())), [want, want]);
        A.deepEqual(names(one), [want ? 'settings.json' : 'settings.broken.json']);
      } finally { await two.close(); }
      await one.quit();
    }
  });
}, 1);
