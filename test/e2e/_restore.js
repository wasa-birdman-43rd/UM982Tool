/* 閉じて起動し直したときに戻るもの：配置，枠の差し替え，仕切り線，選んだ段，時間の幅，ポート，速度，基線長，ヒント，補正データの設定．壊れた設定，古い形の設定．
   Linuxの通し試験（restore.js）と，Windowsのexeの試験（test/windows/restore.js）が，同じ場面を動かす．{題:働き}

   exeでは，起動し直すのに数秒かかる．設定を何通りも読ませるところは，画面だけを読み直す（again）．設定は，どちらでもPythonが読む */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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
const again = async (ui, reload = false) => { await (reload && ui.reload ? ui.reload() : ui.restart()); await ui.page.evaluate(() => new Promise((done) => setTimeout(done, 250))); };
const field = (ui, id) => ui.page.locator(`[data-help="corr.${id}"] input`);
const checked = async (ui, bar, name) => { // メニューの印
  await ui.page.locator('#menu > span', { hasText: bar }).click();
  const on = await ui.page.locator('.pop [role^=menuitem]', { hasText: name }).getAttribute('aria-checked');
  await ui.press('Escape');
  return on === 'true';
};
const choose = async (ui, target, name) => { await ui.page.locator(target).click({ button: 'right' }); await ui.page.locator('.pop').getByText(name, { exact: true }).click(); };
/* 窓が閉じるまで待つ．exeでは，プロセスが終わるまで */
const closed = (ui) => ui.over || ui.until('終了', () => ui.rig('quit_count'), 1);

module.exports = {
  '変えて閉じ，起動し直すと戻る': async (ui) => {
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
    const before = (await look(ui)).panes['p-diag'][2], gut = await page.locator('.gut.v').first().boundingBox(), y = gut.y + 300;
    await page.mouse.move(gut.x + 2, y);
    await page.mouse.down();
    await page.mouse.move(gut.x + 72, y, { steps: 4 });
    await page.mouse.up();
    await choose(ui, '#p-static h2', '位置の散らばり');
    await page.locator('#p-series h2 .lk').click();
    await page.locator('.pop').getByText('5 min', { exact: true }).click();
    await ui.until('幅', async () => (await look(ui)).span, '5 min');
    const head = await look(ui);
    A.ok(Math.abs(head.panes['p-diag'][2] - before - 70) < 2 && head.panes['p-scatter'], JSON.stringify(head.panes));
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
  },

  '変えた直後に「終了」しても残る': async (ui) => {
    await ui.page.locator('#base').fill('61');
    await ui.menu('ファイル', '終了');
    await closed(ui);
    A.equal(ui.settings().base, 0.61); // 窓が閉じる前に，書き終わっている
    await ui.restart();
    A.equal(await ui.page.locator('#base').inputValue(), '61.0');
  },

  '前回のポートがないとき，名前が変わったとき': async (ui) => {
    const id = '1A86:7523:SIM43', a = { device: '/dev/ttyUM982A', name: 'CH340', id }, b = { ...a, device: '/dev/ttyUM982B' }, c = { ...a, device: '/dev/ttyUM982C' };
    const start = async (...list) => { await ui.rig('ports', list); await again(ui, true); return ui.text('#port'); };
    await ui.rig('ports', [a]);
    await ui.choose('/dev/ttyUM982A');
    await kept(ui);
    A.equal(await start(a), '/dev/ttyUM982A　CH340');
    A.equal(await start(), '—');
    // Windowsでは，本物のポートがあることもある．そのときは，選ぶ一覧が開く
    const real = (await ui.page.evaluate(() => APP.api.ports())).length > 0;
    await ui.press('F2');
    await ui.until('選んでいない知らせ', async () => (await ui.status()).say, real ? 'ポート未選択' : 'ポートなし');
    A.equal((await ui.status()).port, '未接続');
    A.equal(await start(b), '/dev/ttyUM982B　CH340'); // 同じ基板が，別の名前になった
    A.equal(await start(b, c), '—'); // どちらか決められない
    A.equal(await start({ ...a, id: '10C4:EA60:X' }), '—'); // 同じ名前の，別の機器
    A.equal(await start({ ...a, id: '10C4:EA60:X' }, b), '/dev/ttyUM982B　CH340');
    A.equal(await start(a, b), '/dev/ttyUM982A　CH340'); // 選び直していないので，覚えているのは前のまま
  },

  '壊れた設定ファイル，古い形の設定': async (ui) => {
    const NEW = { layout: '標準', port: '—', baud: '自動', base: '', span: '60 s', count: 8 };
    const gone = { cols: [264, 780, 380], panes: [[['diag', 190], ['nav', 582]], [['series', 600], ['graph', 100], ['console', 172]], [['heading', 262], ['static', 510]]], bands: ['hdg', 'speed'], span: 300 }; // graph と speed は，もうない名前
    for (const [name, body, want, reload] of [
      ['書きかけ', '{"layout":"head","ba', NEW],
      ['別の形', '[1,2]', NEW, true],
      ['空', '', NEW, true],
      ['値の種類が違う', '{"layout":7,"baud":"x","base":"y","hints":0,"port":3,"layouts":{"std":{"cols":[1]}},"corr":[]}', NEW, true],
      ['古い形', JSON.stringify({ theme: 'dark', layout: 'head', port: 'COM3', baud: 115200, base: 0.5, layouts: { head: gone, old: gone } }), { layout: '方位', port: '—', baud: '115200', base: '50.0', span: '5 min', count: 6 }, true],
    ]) {
      fs.mkdirSync(path.dirname(ui.settingsFile), { recursive: true });
      fs.writeFileSync(ui.settingsFile, body);
      const kept = path.join(path.dirname(ui.settingsFile), 'settings.broken.json');
      fs.rmSync(kept, { force: true });
      await again(ui, reload);
      if (!/^\{.*\}$/.test(body)) await ui.until('知らせ', async () => ui.said || (await ui.status()).say, '前回の設定を読めません．壊れたファイル'); // saidは，exeの台が，画面が出てすぐ読んだもの
      const { panes, bands, ...now } = await look(ui);
      A.deepEqual({ ...now, count: Object.keys(panes).length }, want, name);
      if (!/^\{.*\}$/.test(body)) A.equal(fs.readFileSync(kept, 'utf8'), body); // 消さずに残す
      await ui.page.locator('#base').fill('70');
      await ui.until('書き直し', () => ui.settings()?.base, 0.7);
    }
  },
};
