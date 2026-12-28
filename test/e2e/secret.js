// 補正データのパスワードが，保存した設定，記録，書き出したファイル，エラー文，画面，標準出力のどこにも出ない
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep } = require('./_kit.js');
const { line, fill, to, stages, flow, reason, reasons } = require('./_corr.js');

const CORE = 'Zq7Himitsu9kXw', PASSWORD = `${CORE}&"<あ`, USER = 'wasa';
/* 探す形：そのまま，大文字と小文字の違い，base64（始まりの位置が3通り．端の文字は前後で変わるので除く） */
const base64 = [0, 1, 2].map((k) => Buffer.from('?'.repeat(k) + CORE).toString('base64').replace(/=+$/, '').slice(k ? 4 : 0, -2));
const leaks = (text) => [CORE, CORE.slice(0, 8), CORE.slice(-8)].some((x) => text.toLowerCase().includes(x.toLowerCase())) || base64.some((x) => text.includes(x));
const clean = (what, text) => A.ok(!leaks(String(text)), `${what}にパスワードがある`);
function* files(folder) {
  for (const f of fs.readdirSync(folder, { withFileTypes: true })) {
    const place = path.join(folder, f.name);
    if (f.isDirectory()) yield* files(place); else if (f.isFile()) yield place;
  }
}

suite(() => {
  scene('つなぐ，記録，保存，間違い，起動し直しのあと，どこにもない', async (ui) => {
    const board = await ui.board({ first: ui.BASIC, speed: 4 }), c = await ui.caster({ version: 2, user: USER, password: PASSWORD, period: 0.25 });
    /* 画面へ返るものと，画面から出るもの．パスワードを渡す2つの関数だけは，渡す側に入る */
    const passed = [], seen = [];
    const listen = () => {
      ui.page.on('console', (m) => seen.push(m.text()));
      ui.page.on('request', (r) => { if (r.url().includes('/api/')) (/corr_(open|list)$/.test(r.url()) ? passed : seen).push(r.postData()); });
      ui.page.on('response', async (r) => { if (r.url().includes('/api/')) seen.push(await r.text().catch(() => '')); });
    };
    /* 画面にあるもの全部．枠の中身，知らせ，コンソール，入力欄，覚えている設定 */
    const screen = async (what, except = []) => {
      const found = await ui.page.evaluate((except) => ({
        html: document.documentElement.outerHTML, title: document.title,
        inputs: [...document.querySelectorAll('input')].filter((n) => n.type !== 'password' && !except.includes(n.getAttribute('aria-label'))).map((n) => n.value).join('\n'),
        raw: JSON.stringify(APP.rx.raw), state: JSON.stringify([APP.corr, APP.link, APP.rec, except.length ? null : APP.set]),
        store: JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]),
      }), except);
      for (const [name, text] of Object.entries(found)) clean(`${what}　画面の${name}`, text);
    };
    const disk = (what) => { let n = 0; for (const f of files(ui.folder)) { clean(`${what}　${f}`, f); clean(`${what}　${f}`, fs.readFileSync(f, 'latin1')); n++; } return n; };
    const open = () => line(ui, 'open').click(), idle = () => ui.until('やめる', async () => (await stages(ui)).配信局[0], '未接続');
    listen();

    await ui.connect(board);
    await fill(ui, to(c, { user: USER, password: PASSWORD }));
    A.equal(await line(ui, 'password').locator('input').getAttribute('type'), 'password');
    await screen('入れたとき');
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 /.test(s));
    await line(ui, 'list').click();
    await open();
    await ui.until('Fix', flow(ui), ['受信中', '正常', '送信中', 'RTK Fix']);
    await screen('つないだあと');
    // 使われたことと，探し方が働くこと
    const auth = (await c.requests()).map((r) => r.headers.authorization);
    A.deepEqual(auth, Array(2).fill(`Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`));
    A.ok(leaks(auth[0]) && leaks(passed.join()) && passed.length === 2 && leaks(`x${PASSWORD}`));

    await ui.menu('受信機', '今の設定を読む');
    await ui.until('設定', async () => (await ui.status()).say, '設定の読み取り　OK');
    await ui.menu('ファイル', '設定ファイルを保存');
    await ui.menu('ファイル', 'CSVで書き出す');
    await ui.until('書き出し', async () => (await ui.saved()).filter((f) => fs.existsSync(f)).length, 2);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).rec, '');

    // 切れる，つなげない，認証の失敗，マウントポイントなし
    const why = await reasons(ui), refused = `127.0.0.1:${c.port}に接続できません．ポート番号，配信局の停止`;
    await c.stop();
    await ui.until('つなげない', reason(ui), refused);
    A.deepEqual(await why(), ['', 'TESTが切れました．再接続待ち', refused]);
    await screen('切れたとき');
    await open();
    await idle();
    await c.start();
    for (const [values, error] of [[{ password: `${PASSWORD}x` }, '認証の失敗．ユーザー名，パスワード'], [{ password: PASSWORD, mount: 'NOPE' }, 'マウントポイントNOPEがありません．配信局の一覧']]) {
      await fill(ui, values);
      await open();
      await ui.until('理由', reason(ui), error);
      await screen(error);
    }
    await ui.until('設定の保存', ui.settings, (s) => s?.corr?.mount === 'NOPE');
    A.deepEqual({ ...ui.settings().corr, port: 0 }, { kind: 'ntrip', host: c.host, port: 0, mount: 'NOPE', user: USER, gga: 0, device: '', baud: 115200, path: '', rate: 500, loop: false });
    A.ok(disk('はじめの起動') >= 4); // 設定，記録，CSV，設定ファイル
    A.ok(passed.length >= 4);
    clean('やりとり', seen.join('\n')); // ここまでは，パスワードの欄にだけ入れた

    // 配信局の欄に，一緒に書いた．欄には残るが，知らせと保存には出ない
    seen.length = 0;
    await fill(ui, { host: `${USER}:${PASSWORD}@127.0.0.1`, mount: 'TEST' });
    await open();
    await ui.until('書式', reason(ui), '配信局のアドレスの書式が不正');
    await screen('一緒に書いたとき', ['配信局']);
    await ui.until('保存した配信局', ui.settings, (s) => s.corr.host === '' && s.corr.mount === 'TEST');
    disk('一緒に書いたとき');
    await line(ui, 'list').click(); // 一覧の題にも出ない
    await ui.until('一覧', () => line(ui, 'table').textContent(), '配信局の一覧　—　0 件　配信局のアドレスの書式が不正');
    await screen('一緒に書いて，一覧を取ったとき', ['配信局']);

    // 起動し直すと，パスワードだけが空
    await fill(ui, { host: c.host });
    await sleep(700);
    A.equal(ui.settings().corr.host, ''); // 打っている途中の文字は，保存しない
    await line(ui, 'host').locator('input').press('Tab');
    await ui.until('設定の保存', ui.settings, (s) => s.corr.host === c.host);
    await ui.restart();
    listen();
    const again = Object.fromEntries(await Promise.all(['host', 'port', 'mount', 'user', 'password'].map(async (id) => [id, await line(ui, id).locator('input').inputValue()])));
    A.deepEqual(again, { host: c.host, port: String(c.port), mount: 'TEST', user: USER, password: '' });
    const n = (await c.requests()).length;
    await ui.menu('補正データ', '接続');
    await ui.until('パスワードなし', async () => (await ui.status()).say, 'パスワードなし');
    await sleep(500);
    A.equal((await c.requests()).length, n);
    await screen('起動し直したあと');
    disk('起動し直したあと');
    clean('台の標準出力', ui.stdout);
    clean('台のエラー出力', ui.stderr);
    clean('基板に届いたもの', await board.heard());
  });
});
