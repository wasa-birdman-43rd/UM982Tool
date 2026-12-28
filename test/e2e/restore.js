// 閉じて起動し直したときに戻るもの（中身は _restore.js）．パスワードは残らない
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, Ui } = require('./_kit.js');

/* 保存が終わるのを待つ．画面の設定と，ファイルの中身が同じになるまで */
const kept = async (ui) => ui.until('保存', async () => JSON.stringify(ui.settings()) === await ui.page.evaluate(() => JSON.stringify(APP.set)), true, 3);
const files = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
const field = (ui, id) => ui.page.locator(`[data-help="corr.${id}"] input`);

suite(() => {
  for (const [name, work] of Object.entries(require('./_restore.js'))) scene(name, work);

  scene('2つ起動して，別々の設定を変えると，どちらも残る', async (one) => {
    const two = await Ui.open({ beside: one }); // 設定のファイルがまだないので，どちらも初期値で始まる
    try {
      await one.page.locator('#base').fill('52.3');
      await one.layout('補正');
      for (const [id, value] of Object.entries({ host: 'caster.example', mount: 'AAA', user: 'wasa' })) await field(one, id).fill(value);
      await one.press('Tab');
      await kept(one);
      await two.menu('ヘルプ', 'ヒントを出す');
      await two.until('2つ目の分', () => two.settings().hints, false);
      const both = () => { const { base, layout, hints, corr } = one.settings(); return [base, layout, hints, corr.host, corr.mount, corr.user]; };
      A.deepEqual(both(), [0.523, 'corr', false, 'caster.example', 'AAA', 'wasa']);
      await one.page.locator('#base').fill('48');
      await one.until('1つ目の分', () => one.settings().base, 0.48);
      A.deepEqual(both(), [0.48, 'corr', false, 'caster.example', 'AAA', 'wasa']); // 2つ目の分も消えない
      await two.restart();
      A.deepEqual([await two.page.locator('#base').inputValue(), await field(two, 'host').inputValue(), await two.text('#layout')], ['48.0', 'caster.example', '補正']);
      A.deepEqual([two.errors, two.stderr], [[], '']);
    } finally { await two.close(); }
  });

  scene('補正データのパスワードは，どのファイルにも残らない', async (ui) => {
    const secret = 'himitsu-43', board = await ui.board({ first: ui.BASIC }), caster = await ui.caster({ user: 'wasa', password: secret, period: 0.25 });
    await ui.connect(board);
    await ui.press('F3');
    await ui.layout('補正');
    for (const [id, value] of Object.entries({ host: caster.host, port: String(caster.port), mount: 'TEST', user: 'wasa', password: 'machigai-43' })) await field(ui, id).fill(value);
    await ui.menu('補正データ', '接続');
    const refused = await ui.until('認証の失敗', () => ui.text('#corrError'), (s) => /認証/.test(s));
    A.ok(!refused.includes('machigai'), refused);
    await field(ui, 'password').fill(secret);
    await ui.menu('補正データ', '接続');
    await ui.until('受信中', async () => (await ui.table('#stages')).配信局[0], '受信中');
    await ui.until('届く', caster.sent, (n) => n > 1000);
    await ui.menu('受信機', '今の設定を読む');
    await ui.until('読む', async () => (await ui.status()).say, '設定の読み取り　OK');
    await ui.menu('ファイル', '設定ファイルを保存');
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('書き出し', ui.saved, (s) => s.length === 2 && s.every((x) => fs.existsSync(x)));
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).rec, '');
    await kept(ui);
    A.deepEqual([ui.settings().corr.host, ui.settings().corr.user], [caster.host, 'wasa']);
    await ui.restart();
    await ui.layout('補正');
    A.equal(await field(ui, 'password').inputValue(), '');

    const all = files(ui.folder), hidden = [secret, 'machigai-43', ...[secret, 'machigai-43'].map((x) => Buffer.from(`wasa:${x}`).toString('base64'))];
    A.ok(['.log', '.csv', '.txt', '.json'].every((end) => all.some((f) => f.endsWith(end))), all.join());
    for (const f of all) { const body = fs.readFileSync(f, 'latin1'); A.deepEqual(hidden.filter((x) => body.includes(x)), [], f); }
    const page = await ui.page.content();
    A.deepEqual(hidden.filter((x) => page.includes(x)), []);
  });
}, 4);
