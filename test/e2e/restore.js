// 閉じて起動し直したときに戻るもの：配置，選んだ段，ポート，速度，基線長，ヒント，補正データの設定．パスワードは残らない
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene } = require('./_kit.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
/* 画面に見えている配置と，ツールバーの値 */
const look = (ui) => ui.page.evaluate(() => {
  const text = (s) => document.querySelector(s).textContent, box = (n) => { const r = n.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
  return { panes: Object.fromEntries([...document.querySelectorAll('#w > .p')].filter((n) => n.getClientRects().length).map((n) => [n.id, box(n)])), bands: [...document.querySelectorAll('#p-series .band > div')].map((n) => n.textContent), span: text('#p-series h2 .lk'),
    layout: text('#layout'), port: text('#port'), baud: text('#baud'), base: document.querySelector('#base').value };
});
/* 保存が終わるのを待つ．画面の設定と，ファイルの中身が同じになるまで */
const kept = async (ui) => ui.until('保存', async () => JSON.stringify(ui.settings()) === await ui.page.evaluate(() => JSON.stringify(APP.set)), true, 3);
/* 起動し直し，読み込んだ設定で描き直す（0.1秒ごと）まで待つ．早く読むと，読み込む前の「—」を見てしまう */
const again = async (ui) => { await ui.restart(); await ui.page.evaluate(() => new Promise((done) => setTimeout(done, 250))); };
const files = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
const field = (ui, id) => ui.page.locator(`[data-help="corr.${id}"] input`);
const checked = async (ui, bar, name) => { // メニューの印
  await ui.page.locator('#menu > span', { hasText: bar }).click();
  const on = await ui.page.locator('.pop [role^=menuitem]', { hasText: name }).getAttribute('aria-checked');
  await ui.press('Escape');
  return on === 'true';
};
const choose = async (ui, target, name) => { await ui.page.locator(target).click({ button: 'right' }); await ui.page.locator('.pop').getByText(name, { exact: true }).click(); };

suite(() => {
  scene('変えて閉じ，起動し直すと戻る', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), { page } = ui, first = await look(ui);
    A.deepEqual([first.layout, first.port, first.baud, first.base, first.span], ['標準', '—', '自動', '', '60 s']);
    A.equal(await checked(ui, 'ヘルプ', 'ヒントを出す'), true);
    A.equal(ui.settings(), null); // 何も変えなければ，書かない

    await ui.choose(board);
    await ui.baud('115200');
    await page.locator('#base').fill('48.5');
    await ui.menu('ヘルプ', 'ヒントを出す');
    // 標準の配置：段を変え，枠を1つ閉じる
    await choose(ui, '#p-series canvas', '水平 σ');
    await choose(ui, '#p-series canvas', '方位');
    await ui.until('段だけ変えても保存', () => ui.settings()?.layouts?.std?.bands?.length, 4);
    await ui.menu('ウィンドウ', '衛星配置');
    await ui.until('段', async () => (await look(ui)).bands, ['ピッチ', '基線長', '受信強度', '水平 σ']);
    const std = await look(ui);
    A.ok(!std.panes['p-sky'] && std.panes['p-nav'], Object.keys(std.panes).join());
    // 補正の配置：接続の設定
    await ui.layout('補正');
    for (const [id, value] of Object.entries({ host: 'caster.example.jp', port: '2102', mount: 'RTCM3', user: 'wasa', password: 'himitsu-43' })) await field(ui, id).fill(value);
    // 方位の配置：仕切り線を動かし，枠を差し替え，時間の幅を変える
    await ui.layout('方位');
    const gut = await page.locator('.gut.v').first().boundingBox(), y = gut.y + 300;
    await page.mouse.move(gut.x + 2, y);
    await page.mouse.down();
    await page.mouse.move(gut.x + 72, y, { steps: 4 });
    await page.mouse.up();
    await choose(ui, '#p-static h2', '位置の散らばり');
    await page.locator('#p-series h2 .lk').click();
    await page.locator('.pop').getByText('5 min', { exact: true }).click();
    await ui.until('幅', async () => (await look(ui)).span, '5 min');
    const head = await look(ui);
    A.ok(Math.abs(head.panes['p-diag'][2] - first.panes['p-diag'][2] - 70) < 2 && head.panes['p-scatter'], JSON.stringify(head.panes));
    A.deepEqual([head.layout, head.baud, head.base], ['方位', '115200', '48.5']);
    A.match(head.port, new RegExp(`^${await board.device()}　`));
    await kept(ui);

    await ui.restart();
    await ui.until('戻る', () => look(ui), head);
    A.equal(await checked(ui, 'ヘルプ', 'ヒントを出す'), false);
    A.equal((await ui.status()).port, '未接続');
    await ui.layout('標準');
    await ui.until('標準の配置', () => look(ui), { ...std, port: head.port });
    await ui.layout('補正');
    A.deepEqual(await Promise.all(['host', 'port', 'mount', 'user', 'password'].map((id) => field(ui, id).inputValue())), ['caster.example.jp', '2102', 'RTCM3', 'wasa', '']);
    // 選んであったポートと基線長で，そのまま働く
    await ui.layout('方位');
    await ui.press('F2');
    await ui.until('つながる', async () => (await ui.status()).port, `${await board.device()} 115200`);
    await ui.until('診断', ui.states, OK);
    A.equal((await ui.heading()).設定, '0.485');

    // 初期状態に戻したことも残る．ほかの配置はそのまま
    await ui.menu('表示', '配置を初期状態に戻す');
    await ui.until('初期状態', async () => (await look(ui)).span, '60 s');
    const back = await look(ui);
    A.ok(back.panes['p-static'] && !back.panes['p-scatter']);
    await kept(ui);
    await ui.restart();
    await ui.until('初期状態のまま', () => look(ui), back);
    A.deepEqual(Object.keys(ui.settings().layouts), ['std']);
  });

  scene('変えた直後に「終了」しても残る', async (ui) => {
    await ui.page.locator('#base').fill('61');
    await ui.menu('ファイル', '終了');
    await ui.until('終了', () => ui.rig('quit_count'), 1);
    A.equal(ui.settings().base, 0.61); // 窓が閉じる前に，書き終わっている
    await ui.restart();
    A.equal(await ui.page.locator('#base').inputValue(), '61.0');
  });

  scene('前回のポートがないとき，名前が変わったとき', async (ui) => {
    const id = '1A86:7523:SIM43', a = { device: '/dev/ttyUM982A', name: 'CH340', id }, b = { ...a, device: '/dev/ttyUM982B' }, c = { ...a, device: '/dev/ttyUM982C' };
    const start = async (...list) => { await ui.rig('ports', list); await again(ui); return ui.text('#port'); };
    await ui.rig('ports', [a]);
    await ui.choose('/dev/ttyUM982A');
    await kept(ui);
    A.equal(await start(a), '/dev/ttyUM982A　CH340');
    A.equal(await start(), '—');
    await ui.press('F2');
    await ui.until('ポートなし', async () => (await ui.status()).say, 'ポートなし');
    A.equal((await ui.status()).port, '未接続');
    A.equal(await start(b), '/dev/ttyUM982B　CH340'); // 同じ基板が，別の名前になった
    A.equal(await start(b, c), '—'); // どちらか決められない
    A.equal(await start({ ...a, id: '10C4:EA60:X' }), '—'); // 同じ名前の，別の機器
    A.equal(await start({ ...a, id: '10C4:EA60:X' }, b), '/dev/ttyUM982B　CH340');
    A.equal(await start(a, b), '/dev/ttyUM982A　CH340'); // 選び直していないので，覚えているのは前のまま
  });

  scene('壊れた設定ファイル', { settings: { version: 1, layout: 'head', base: 0.5 } }, async (ui) => {
    A.equal(await ui.text('#layout'), '方位');
    for (const [body, broken] of [['{"layout":"head","ba', true], ['{"layout":7,"baud":"x","base":"y","hints":0,"port":3,"layouts":{"std":{"cols":[1]}},"corr":[]}', false]]) {
      fs.writeFileSync(ui.settingsFile, body);
      await again(ui);
      A.deepEqual(await ui.page.evaluate(() => [document.querySelector('#layout').textContent, document.querySelector('#port').textContent, document.querySelector('#baud').textContent, document.querySelector('#base').value]), ['標準', '—', '自動', '']);
      A.equal(await ui.page.locator('#w > .p:visible').count(), 8);
      const kept = path.join(path.dirname(ui.settingsFile), 'settings.broken.json');
      if (broken) A.equal(fs.readFileSync(kept, 'utf8'), body); // 消さずに残す
      await ui.page.locator('#base').fill('70');
      await ui.until('書き直し', () => ui.settings()?.base, 0.7);
    }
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
