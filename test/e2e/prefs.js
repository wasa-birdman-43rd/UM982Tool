// 環境設定：保存と起動し直し，2つ起動，壊れた値と前の版の設定ファイル．本物の Store と Api を通す
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, Ui } = require('./_kit.js');
const { line, fill, to, reasons } = require('./_corr.js');

const show = async (ui) => { await ui.press('Control+Comma'); await ui.page.locator('#prefs nav').getByText('診断').click(); };
const put = async (ui, id, value) => {
  if (!(await ui.page.locator('#prefs').count())) await show(ui);
  const box = ui.page.locator(`#prefs tr[data-id="${id}"] input`);
  await box.fill(String(value));
  await box.press('Enter');
};
const back = (ui, id) => ui.page.locator(`#prefs tr[data-id="${id}"] .b button`).click();
const value = (ui, id) => ui.page.locator(`#prefs tr[data-id="${id}"] input`).inputValue();
const kept = (ui) => ui.settings()?.prefs;
/* 「単位と書式」の，はじめと違う値 */
const OTHER = { time: 'jst', latlon: 'dms', latlonDigits: 6, height: 'ell', heightDigits: 1, heading: '180', angleDigits: 3, sigmaDigits: 3, testAngleDigits: 2, speed: 'kt', speedDigits: 1, length: 'mm', lengthDigits: 4, testLengthDigits: 5, cnDigits: 1 };
/* 書いた字のままの設定ファイルで，起動し直す */
const from = async (ui, text) => { ui.keepSettings({}); fs.writeFileSync(ui.settingsFile, text); await ui.restart(); };

suite(() => {
  scene('変えた値だけが保存され，起動し直しても残る．値を変えても，基板へは何も送らない', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    await ui.until('診断', ui.states, (s) => s[0] === '正常');
    const sent = board.commands().length;
    await put(ui, 'diag.sigma', 0.05); // 正常な受信のσより小さい
    await ui.until('効く', async () => (await ui.states())[4], '注意');
    await ui.until('保存', () => kept(ui), { 'diag.sigma': 0.05 });
    await back(ui, 'diag.sigma');
    await ui.until('戻る', async () => (await ui.states())[4], '正常');
    await ui.until('保存から消える', () => kept(ui), {});
    await put(ui, 'diag.len', 4);
    await ui.until('保存', () => kept(ui), { 'diag.len': 4 });
    A.equal(board.commands().length, sent);
    await ui.restart();
    await show(ui);
    A.deepEqual([await value(ui, 'diag.len'), await value(ui, 'diag.sigma')], ['4', '1.0']);
  });

  scene('単位と時刻を全部変えて記録しても，ログは基板が出したバイト列のまま．CSVは，今の単位になる', async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.page.evaluate((set) => { for (const [k, v] of Object.entries(set)) { const r = PREFS.set(`fmt.${k}`, v); if (!r.ok) throw new Error(k + r.why); } }, OTHER);
    await ui.connect(board);
    await ui.until('診断', ui.states, (s) => s[0] === '正常' && s[4] === '正常');
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 /.test(s));
    const nav = await ui.until('位置', () => ui.table('#nav'), (x) => x.楕円体高 && x.楕円体高[0] !== '—');
    A.match(nav.日本時間[0], /^\d\d:\d\d:\d\d\.\d\d$/);
    A.match(nav.緯度[0], /^\d+°\d\d′[\d.]+″$/);
    await ui.until('たまる', () => fs.readdirSync(ui.logs).reduce((n, f) => n + fs.statSync(path.join(ui.logs, f)).size, 0), (n) => n > 20000);
    await ui.type('UNLOG');
    await ui.until('止まる', async () => board.commands().then((c) => c.at(-1)), 'UNLOG');
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).rec, (s) => /^記録終了 /.test(s));
    const name = fs.readdirSync(ui.logs).find((f) => f.endsWith('.log')), file = fs.readFileSync(path.join(ui.logs, name), 'latin1'), said = await board.said();
    A.ok(file.length > 20000 && said.includes(file), '基板が出した文字列と違う');
    A.deepEqual(kept(ui), Object.fromEntries(Object.entries(OTHER).map(([k, v]) => [`fmt.${k}`, v])));
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('CSV', async () => (await ui.saved()).length, 1);
    const head = fs.readFileSync((await ui.saved())[0], 'utf8').split('\r\n')[0];
    for (const s of ['日本時間', '楕円体高 [m]', '対地速度 [kt]', '方位 [°，±180]', '基線長 [mm]', '日付（日本時間）']) A.ok(head.includes(s), s);
  });

  scene('2つ起動して，別々の項目を変えると，どちらも残る．同じ項目は，あとの方．戻すと，その項目だけが消える', async (one) => {
    const two = await Ui.open({ beside: one });
    try {
      await put(one, 'diag.bad', 5);
      await one.until('1つ目', () => kept(one), { 'diag.bad': 5 });
      await put(two, 'diag.len', 4);
      await one.until('両方', () => kept(one), { 'diag.bad': 5, 'diag.len': 4 });
      await put(two, 'diag.bad', 10);
      await one.until('あとの方', () => kept(one), { 'diag.bad': 10, 'diag.len': 4 });
      await back(one, 'diag.bad');
      await one.until('戻す', () => kept(one), { 'diag.len': 4 });
      A.deepEqual([two.errors, two.stderr], [[], '']);
    } finally { await two.close(); }
  });

  scene('1e999 と NaN：起動が止まらず，その項目だけが初期値．ファイルの値は，変えるまで残る', async (ui) => {
    await from(ui, '{"version": 1, "base": 1e999, "hints": false, "prefs": {"diag.sigma": 1e999, "diag.bad": NaN, "diag.len": 4}}');
    A.equal((await ui.status()).say, '環境設定　使えない値 2　方位のσの上限，読めない行の割合の上限'); // ファイルの順
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board); // 描画と通信が進む
    await ui.until('診断', ui.states, (s) => s[0] === '正常');
    A.deepEqual([await ui.page.evaluate(() => APP.set.hints), await ui.page.locator('#base').inputValue()], [false, '']);
    await show(ui);
    A.deepEqual(await Promise.all(['diag.sigma', 'diag.bad', 'diag.len'].map((id) => value(ui, id))), ['1.0', '2', '4']);
    await put(ui, 'diag.age', 20);
    const text = () => fs.readFileSync(ui.settingsFile, 'utf8');
    await ui.until('保存', text, (s) => /"diag\.age": 20/.test(s));
    A.match(text(), /"diag\.sigma": Infinity/); // Pythonの書き方．次に読むときも同じ扱いになる
    A.match(text(), /"diag\.bad": NaN/);
    await put(ui, 'diag.bad', 5);
    await ui.until('変えると消える', text, (s) => /"diag\.bad": 5/.test(s));
  });

  scene('使えない値，知らない番号，prefs の形の違い，前の版のファイル：ほかの設定は生きる', async (ui) => {
    const prefs = { 'diag.bad': '3', 'diag.sigma': -1, 'diag.len': 1e300, 'diag.age': 1.5, 'new.one': { a: 1 }, toString: 1 };
    await from(ui, JSON.stringify({ version: 1, base: 0.5, prefs }));
    A.equal((await ui.status()).say, '環境設定　使えない値 4　読めない行の割合の上限，方位のσの上限，基線長の差の上限，…　新しい版の項目 2');
    A.equal(await ui.page.locator('#base').inputValue(), '50.0');
    await ui.page.locator('#base').fill('48'); // ほかを変えて保存しても，生の値は残る
    await ui.until('保存', () => ui.settings().base, 0.48);
    A.deepEqual(kept(ui), prefs);
    for (const more of [{}, { prefs: null }, { prefs: [] }, { prefs: 'x' }, { prefs: 3 }, { prefs: {} }]) {
      await from(ui, JSON.stringify({ version: 1, base: 0.5, ...more }));
      A.deepEqual([await ui.page.locator('#base').inputValue(), (await ui.status()).say], ['50.0', ''], JSON.stringify(more));
      await put(ui, 'diag.len', 4);
      await ui.until('保存', () => kept(ui), { 'diag.len': 4 });
    }
  });

  scene('設定を読むのが遅く，先に1回描かれても，起動の待ちは，読んだあとの描画まで待つ', async (ui) => {
    ui.keepSettings({ version: 1, prefs: { 'diag.bad': '3' } });
    await ui.page.context().addInitScript(() => { const real = window.fetch; window.fetch = async (url, ...rest) => { if (/\/api\/load$/.test(url)) await new Promise((done) => setTimeout(done, 250)); return real(url, ...rest); }; });
    const seen = [];
    for (let i = 0; i < 5; i++) { await ui.page.reload(); await ui.booted(); seen.push((await ui.status()).say); }
    A.deepEqual(seen, Array(5).fill('環境設定　使えない値 1　読めない行の割合の上限'));
  });

  scene('補正データの「無音で切るまで」：つないでいる間に変えた値で，黙った配信局を切ってつなぎ直す', async (ui) => {
    const c = await ui.caster({ version: 1 });
    await fill(ui, to(c));
    const why = await reasons(ui);
    await line(ui, 'open').click();
    await ui.until('受信', async () => (await c.data()).length > 0, true);
    await show(ui);
    await ui.page.locator('#prefs nav').getByText('補正データ').click();
    await put(ui, 'corr.silence', 10); // はじめは30秒
    await ui.until('保存', () => kept(ui), { 'corr.silence': 10 });
    await c.hold(true);
    const from = Date.now();
    await ui.until('切る', why, (all) => all.includes('TESTから10秒データなし．再接続待ち'), 16);
    const took = (Date.now() - from) / 1000;
    A.ok(took > 8 && took < 14, `${took}秒`); // 最後の補正データから10秒．1秒ごとに届いていた
    await ui.until('つなぎ直し', async () => (await c.requests()).length >= 2, true, 5);
  });
});
