// 環境設定：保存と起動し直し，2つ起動，壊れた値と前の版の設定ファイル．本物の Store と Api を通す
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const { suite, scene, Ui } = require('./_kit.js');

const put = async (ui, id, value) => {
  if (!(await ui.page.locator('#prefs').count())) await ui.press('Control+Comma');
  const box = ui.page.locator(`#prefs tr[data-id="${id}"] input`);
  await box.fill(String(value));
  await box.press('Enter');
};
const back = (ui, id) => ui.page.locator(`#prefs tr[data-id="${id}"] .b button`).click();
const value = (ui, id) => ui.page.locator(`#prefs tr[data-id="${id}"] input`).inputValue();
const kept = (ui) => ui.settings()?.prefs;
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
    await ui.press('Control+Comma');
    A.deepEqual([await value(ui, 'diag.len'), await value(ui, 'diag.sigma')], ['4', '1.0']);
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
    await ui.press('Control+Comma');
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
});
