// 環境設定「起動と接続」「基本の出力」：擬似UM982に届いた命令の全部と，記録のファイルで見る．利用者がオンにしていない命令と，保存の命令が出ないこと
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, UM } = require('./_kit.js');

const prefs = (values, more = {}) => ({ settings: { version: 1, prefs: values, ...more } });
const count = (list) => list.reduce((n, c) => ({ ...n, [c]: (n[c] || 0) + 1 }), {});
/* 版の問い合わせは，答えが来るまでくり返すので，回数は見ない */
const but = (list) => list.filter((c) => c !== 'VERSIONA');
const logs = (ui) => (fs.existsSync(ui.logs) ? fs.readdirSync(ui.logs).filter((f) => f.endsWith('.log')) : []);
const quiet = async (board) => { await sleep(1500); return board.commands(); };

suite(() => {
  scene('何も選んでいなければ，つないでも，版を聞くだけ．記録もしない．起動し直しても，つながない', async (ui) => {
    const board = await ui.board();
    await ui.connect(board);
    A.deepEqual([but(await quiet(board)), logs(ui)], [[], []]);
    await ui.restart();
    await sleep(1500);
    A.equal(await ui.page.evaluate(() => APP.link.state), 'closed');
    A.equal(await board.linked(), false);
  });

  scene('接続したら基本の出力：版の答えのあとに1回だけ．表のとおりの周期．切れてつなぎ直しても送らない', prefs({ 'start.basic': true, 'out.gga': 10, 'out.heading': 5, 'out.gsv': 0, 'out.jam': 0 }), async (ui) => {
    const want = ['GPGGA 0.1', 'GPRMC 1', 'GPGST 1', 'UNIHEADINGA 0.2', 'GPGSVH 1', 'AGCA 1'], board = await ui.board();
    await ui.connect(board);
    await ui.until('届く', async () => but(await board.commands()), want);
    A.equal((await board.commands())[0], 'VERSIONA');
    await ui.until('流れる', ui.heading, (h) => h.方位 && h.方位 !== '—');
    const n = await ui.page.evaluate(() => APP.link.opens);
    await board.drop(0.5);
    await ui.until('つなぎ直す', () => ui.page.evaluate(() => [APP.link.state, APP.link.opens]), ['open', n + 1], 20);
    A.deepEqual(but(await quiet(board)), want);
    A.deepEqual(logs(ui), []);
  });

  scene('再接続でも基本の出力，接続したら記録：切れてつなぎ直すと，出力だけがもう1回．ログには，はじめの行から入る', prefs({ 'start.basic': true, 'start.again': true, 'start.record': true }), async (ui) => {
    const board = await ui.board();
    await ui.connect(board);
    await ui.until('届く', async () => but(await board.commands()), UM.BASIC);
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 /.test(s));
    await board.drop(0.5);
    await ui.until('もう1回', async () => but(await board.commands()), [...UM.BASIC, ...UM.BASIC], 20);
    A.deepEqual(but(await quiet(board)), [...UM.BASIC, ...UM.BASIC]);
    A.equal(logs(ui).length, 1);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).rec, (s) => /^記録終了 /.test(s));
    const text = fs.readFileSync(path.join(ui.logs, logs(ui)[0]), 'latin1');
    A.match(text, /^[^]{0,2000}#VERSIONA/); // 記録を始めてから，版を聞き直している
    A.match(text, /GNGGA/);
  });

  scene('前回のポートへ自動で接続：起動するとつながり，オンにしたものだけが動く．前回のポートがなければ，挿すまで待つ', async (ui) => {
    const board = await ui.board({ pty: true });
    await ui.connect(board);
    await ui.until('保存', () => ui.settings()?.port?.device, await board.device());
    await ui.page.evaluate(() => { for (const id of ['start.connect', 'start.wait', 'start.record']) PREFS.set(id, true); });
    await ui.until('保存', () => ui.settings()?.prefs, { 'start.connect': true, 'start.wait': true, 'start.record': true });
    A.deepEqual(logs(ui), []); // 値を変えただけでは，始まらない
    await ui.restart();
    await ui.until('つながる', () => ui.page.evaluate(() => APP.link.state), 'open', 20);
    await ui.until('記録', () => logs(ui).length, 1);
    await ui.until('型番', async () => (await ui.status()).model, (s) => /UM982/.test(s));
    await ui.press('F2');
    await ui.until('切る', () => ui.page.evaluate(() => APP.link.state), 'closed');
    await ui.page.evaluate(() => PREFS.reset('start.record'));
    await ui.until('保存', () => ui.settings()?.prefs, { 'start.connect': true, 'start.wait': true });
    board.drop(6);
    await sleep(300);
    await ui.restart();
    await ui.until('待つ', async () => (await ui.status()).say, (s) => s.startsWith('前回のポート待ち　'));
    await ui.until('つながる', () => ui.page.evaluate(() => APP.link.state), 'open', 25);
    A.equal(logs(ui).length, 1);
  });

  scene('自動の処理を全部オンにしても，初期化と再起動のあとは，読み直すだけ．保存の命令は出ない', { ...prefs({ 'start.basic': true, 'start.again': true, 'start.record': true }), limit: 120000 }, async (ui) => {
    const board = await ui.board();
    await ui.connect(board);
    await ui.until('届く', async () => but(await board.commands()), UM.BASIC);
    for (const [menu, cmd] of [['再起動', 'RESET'], ['初期化', 'FRESET']]) {
      const n = (await board.commands()).length;
      await ui.menu('受信機', menu);
      await ui.answer(menu);
      await ui.until(menu, async () => (await board.commands()).slice(n), (list) => list.includes(cmd) && list.slice(list.indexOf(cmd)).includes('UNILOGLIST'), 30);
      const after = (await quiet(board)).slice(n);
      A.deepEqual(after.filter((c) => UM.BASIC.includes(c) || /^SAVECONFIG|SIGNALGROUP/.test(c)), [], menu);
      A.equal(after.filter((c) => c === cmd).length, 1);
    }
    A.equal(logs(ui).length, 1);
  });

  scene('版の答えがない基板へは，基本の出力を送らない', prefs({ 'start.basic': true }), async (ui) => {
    const board = await ui.board({ scn: 'MUTE' });
    await ui.connect(board);
    await ui.until('知らせ', async () => (await ui.status()).say, '基本の出力　送信なし　版の応答なし', 30);
    A.deepEqual(but(await quiet(board)), []);
  });

  scene('切れたときの再接続を切ると，挿し直してもつながない．入に戻すとつながる', prefs({ 'link.retry': false }), async (ui) => {
    const board = await ui.board();
    await ui.connect(board);
    await board.drop(0.3);
    const link = () => ui.page.evaluate(() => [APP.link.state, APP.link.opens, /再接続/.test(document.body.textContent)]);
    await ui.until('切れる', link, (x) => x[0] === 'lost');
    await ui.keep('つながない', async () => (await link()).slice(0, 2), ['lost', 1], 4);
    await ui.page.evaluate(() => PREFS.reset('link.retry'));
    await ui.until('つながる', async () => (await link()).slice(0, 2), ['open', 2], 20);
  });

  scene('つないだまま，2つの分類の全部の値を変えて戻しても，基板へは何も届かず，記録も接続も変わらない', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    const before = count(await quiet(board));
    const tried = await ui.page.evaluate(async () => {
      let n = 0;
      for (const x of PREFS.ITEMS.filter((q) => ['start', 'out'].includes(q.group))) {
        const values = x.choices && x.type !== 'order' ? x.choices.map((c) => c[0]) : x.type === 'number' ? [x.min, x.max] : x.type === 'order' ? [[9600], [57600, 115200]] : [true, false];
        for (const v of values) { const r = PREFS.set(x.id, v); if (!r.ok) throw new Error(`${x.id} ${JSON.stringify(v)} ${r.why}`); n++; await new Promise((done) => setTimeout(done, 20)); }
      }
      return n;
    });
    A.ok(tried > 50, String(tried));
    await sleep(1000);
    await ui.page.evaluate(() => PREFS.resetAll());
    A.deepEqual(count(await quiet(board)), before);
    A.deepEqual([logs(ui), await ui.page.evaluate(() => [APP.link.state, APP.link.opens])], [[], ['open', 1]]);
    A.deepEqual(await ui.until('戻る', () => ui.settings()?.prefs, {}), {});
  });
});
