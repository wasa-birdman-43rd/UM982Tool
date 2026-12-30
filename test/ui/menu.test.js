// 全部のメニュー項目を1つずつ押す．押したあとに起きることと，例外が出ないことを見る．受信元は，シリアル，デモ（ブラウザ），ログ
const { describe, test } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 偽のPython．シリアルの受信元は擬似の受信機で動かす */
const API = `
window.calls = []; const ok = { ok: true, error: '' }, put = (name, r = ok) => async (...a) => { calls.push([name, ...a]); return r; };
window.api = { load: async () => ({ layout: 'corr', corr: { kind: 'ntrip', host: 'ntrip.example.jp', port: 2101, mount: 'TEST', user: '', gga: 0 } }), save: async (s) => ok, ports: async () => [{ device: 'COM3', name: 'CH340', id: 'A' }], info: async () => ({ version: '1.2.3' }), quit: put('quit'),
  record: put('record', { ok: true, path: 'C:/log/a.log', bytes: 0, error: '' }), save_file: put('save_file', { ok: true, path: 'C:/x', text: '', error: '' }), open_file: async (kind) => { calls.push(['open_file', kind]); return { ok: true, path: 'C:/log/a.' + kind, text: 'GPGGA 0.5', error: '' }; },
  corr_open: put('corr_open'), corr_close: put('corr_close'), corr_list: put('corr_list', { ok: true, error: '', list: [] }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
SRC.serial = (poller, port, baud) => { window.src = hand('serial', port); src.baud = baud; return src; };
SRC.log = (text, name) => { window.src = Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 9, playing: true, ended: false }, pause() {}, resume() {}, step() {}, seek() {}, async rows() { return [{ utc: 0, q: 1 }]; } }); return src; };
window.poll = (change = {}) => APP.poller.onStatus({ ok: true, state: 'open', opens: 1, port: 'COM3', baud: 115200, dropped: 0, now: src.t, error: '', rec: { on: false, path: '', bytes: 0 }, corr: { state: 'closed', kind: null, name: '', bytes: 0, sent: 0, rate: 0, age: null, sent_age: null, error: '' }, ...change });`;
const RUN = `window.run = setInterval(() => { if (window.src && src.on !== false) src.feed(src.machine.scn, 0.05); }, 50);`;
const SERIAL = `${API} APP.boot({ api }).then(async () => { await APP.act('port', { device: 'COM3', id: 'A' }); await APP.act('connect'); poll(); src.feed('ok', 2); ${RUN} });`;
const DEMO = `window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 2); ${RUN} });`;

const NAMES = ['ファイル', '表示', '受信機', '補正データ', '解析', 'ウィンドウ', 'ヘルプ'];
const PANES = ['メッセージ', '診断', '衛星レベル', '時系列', 'コンソール', '方位', '衛星配置', '測位', '補正データ', 'RTCM', '位置の散らばり', '静止試験', '2点の差', '設定', 'メッセージの中身'];

/* 開いたページで，メニューの項目を1つ押す道具 */
function tools(p) {
  const until = async (what, fn) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await sleep(50); } A.fail(what); };
  const drop = async (menu) => { await p.locator('#menu span').nth(NAMES.indexOf(menu)).click(); await p.locator('.pop').waitFor(); };
  const names = async (menu) => { await drop(menu); const a = await p.locator('.pop [role^=menuitem]').evaluateAll((n) => n.map((x) => [x.querySelector('span').textContent, x.getAttribute('aria-disabled') === 'true'])); await p.keyboard.press('Escape'); return a; };
  const press = async (menu, name) => { await drop(menu); await p.locator('.pop [role^=menuitem]').filter({ has: p.getByText(name, { exact: true }) }).click(); };
  const calls = () => p.evaluate(() => calls.splice(0).filter((c) => c[0] !== 'save'));
  const sent = () => p.evaluate(() => src.sent.splice(0));
  const said = () => p.locator('#s-say').textContent();
  const shown = () => p.locator('.p:not([hidden]) > h2 > span:first-child').allTextContents();
  const layout = () => p.evaluate(() => APP.set.layout);
  return { until, names, press, calls, sent, said, shown, layout };
}
async function common(p, t) { // 受信元によらない項目
  const { until, press, names, shown, layout } = t;
  for (const [name, id] of [['方位', 'head'], ['補正', 'corr'], ['設定', 'conf'], ['標準', 'std']]) { await press('表示', name); A.equal(await layout(), id); }
  await press('表示', '最大化');
  A.equal((await shown()).length, 1);
  await press('表示', '最大化');
  A.equal((await shown()).length, 8);
  // 全部の枠を出して，消す．標準にある8つは消してから出す
  A.deepEqual((await names('ウィンドウ')).map((x) => x[0]), PANES);
  for (const name of PANES) {
    const was = (await shown()).includes(name);
    for (const want of [!was, was]) { await press('ウィンドウ', name); if (want) await sleep(110); A.equal((await shown()).includes(name), want, name); }
  }
  await press('表示', '配置を初期状態に戻す');
  A.equal((await shown()).length, 8);
  for (const name of ['静止試験', '2点の差']) { await press('解析', name); await until(name, async () => (await shown()).includes(name)); }
  await press('表示', '配置を初期状態に戻す');
  await press('解析', '統計を消去');
  A.ok(await p.evaluate(() => APP.rx.pos.length < 20));
  await press('補正データ', '受け取り方');
  await until('補正データの枠', async () => (await shown()).includes('補正データ'));
  A.equal(await p.evaluate(() => document.activeElement.closest('[data-help]').dataset.help), 'corr.kind');
  const before = await shown();
  for (const close of [() => p.keyboard.press('Escape'), () => p.locator('#p-manual h2').getByRole('button', { name: '閉じる' }).click()]) { // キーを知らなくても，見出しのボタンで閉じられる
    await press('ヘルプ', '使い方');
    A.deepEqual(await shown(), ['使い方']);
    await close();
    A.deepEqual(await shown(), before);
  }
  const hints = () => p.evaluate(() => APP.set.hints);
  await press('ヘルプ', 'ヒントを出す');
  A.equal(await hints(), false);
  await press('ヘルプ', 'ヒントを出す');
  A.equal(await hints(), true);
}

describe('メニュー', { concurrency: true }, () => { // 別々の窓なので，並べて動かす
test('ポートを選ばずに接続を押す：あれば一覧を開き，なければ「ポートなし」', async () => {
  const ui = await open({ size: [1366, 768], boot: `${API} APP.boot({ api }).then(() => { window.done = true; });` }), p = ui.page, { until, said } = tools(p), rows = () => p.locator('.pop [role^=menuitem] span').allTextContents();
  try {
    await p.waitForFunction(() => window.done);
    await p.locator('[data-help="tool.connect"]').click();
    await until('知らせ', async () => (await said()) === 'ポート未選択');
    A.deepEqual(await rows(), ['COM3　CH340', 'デモ']);
    await p.locator('.pop').getByText('COM3　CH340').click();
    await until('選んだポート', async () => (await p.locator('#port').textContent()) === 'COM3　CH340');
    A.equal(await p.evaluate(() => APP.link.state), 'closed'); // 選んだだけでは，つながらない
    A.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
  const none = await open({ size: [1366, 768], boot: `${API} api.ports = async () => []; APP.boot({ api }).then(() => { window.done = true; });` });
  try {
    await none.page.waitForFunction(() => window.done);
    await none.page.keyboard.press('F2');
    const t = tools(none.page);
    await t.until('知らせ', async () => (await t.said()) === 'ポートなし');
    A.equal(await none.page.locator('.pop').count(), 0);
    A.deepEqual(none.errors, []);
  } finally { await none.close(); }
});
test('シリアル：全部の項目が働く', async () => {
  const ui = await open({ size: [1366, 768], boot: SERIAL }), p = ui.page, t = tools(p), { until, names, press, calls, sent, said } = t;
  try {
    await p.waitForFunction(() => APP.link.state === 'open' && APP.rx.gga);
    const all = [];
    for (const m of NAMES) all.push(...(await names(m)).filter((x) => x[1]).map((x) => x[0]));
    A.deepEqual(all, ['設定ファイルを保存']); // まだ設定を読んでいない
    await common(p, t);
    await calls();
    await sent();
    await press('受信機', '今の設定を読む');
    await until('読む', async () => (await said()) === '設定の読み取り　OK');
    A.deepEqual(await sent(), ['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST']); // つないでいるポートを聞く．このデモの受信機は，答えない
    await press('受信機', '基本の出力を始める');
    await until('基本', async () => (await said()) === '基本の出力　OK');
    A.deepEqual((await sent()).length, (await p.evaluate(() => UM.BASIC.length)) + 5);
    // 危険なものは，確認の文が出て，やめると送らない．続けると送る
    for (const [name, cmd] of [['基板に保存', 'SAVECONFIG'], ['再起動', 'RESET'], ['初期化', 'FRESET']]) {
      await press('受信機', name);
      A.equal(await p.locator('#ask p').textContent(), await p.evaluate((c) => UM.danger(c).text, cmd));
      await p.keyboard.press('Enter');
      await sleep(80);
      A.deepEqual(await sent(), [], name);
    }
    await press('受信機', '基板に保存');
    await p.locator('#ask').getByText('基板に保存', { exact: true }).click();
    await until('保存', async () => (await said()) === '基板に保存　OK');
    A.deepEqual(await sent(), ['SAVECONFIG']);
    await press('ファイル', '記録開始');
    await until('記録', async () => (await sent())[0] === 'VERSIONA');
    await p.evaluate(() => poll({ rec: { on: true, path: 'C:/log/a.log', bytes: 10 } }));
    await press('ファイル', '記録停止');
    await until('記録停止', async () => (await said()) === '保存　C:/log/a.log');
    await p.evaluate(() => poll());
    await press('ファイル', 'CSVで書き出す');
    await sleep(80);
    await press('ファイル', '設定ファイルを保存');
    await sleep(80);
    await press('ファイル', '設定ファイルを開く');
    await until('設定の枠', async () => (await t.shown()).includes('設定'));
    A.equal(await p.locator('#cmds tbody td').first().textContent(), 'GPGGA 0.5'); // 開いた中身が，枠を初めて出したときも入る
    await press('補正データ', '配信局の一覧');
    await press('補正データ', '接続');
    await until('補正データ', () => p.evaluate(() => calls.some((c) => c[0] === 'corr_open')));
    await p.evaluate(() => poll({ corr: { ...APP.corr, state: 'open' } }));
    await press('補正データ', '切断');
    await sleep(80);
    const got = await calls();
    A.deepEqual(got.map((c) => c[0]), ['record', 'record', 'save_file', 'save_file', 'open_file', 'corr_list', 'corr_open', 'corr_close']);
    A.deepEqual([got[0][1], got[1][1]], [true, false]);
    A.match(got[2][1], /^um982_\d{8}_\d{6}(_sim)?\.csv$/);
    A.match(got[3][1], /^um982_config_\d{8}_\d{6}\.txt$/);
    A.equal(got[4][1], 'config');
    A.equal(got[6][1].host, 'ntrip.example.jp');
    await press('ヘルプ', '版の情報');
    A.equal(await p.locator('#ask p').textContent(), 'UM-center　1.2.3\n作者　WASA 43代 鳥人間電装班\n© 2026 WASA 43代 鳥人間電装班\nライセンス　MIT\nWASA電装班の自作ソフト．u-blox，Unicoreとは関係ありません');
    await p.keyboard.press('Escape');
    await press('受信機', '切断');
    await until('切断', () => p.evaluate(() => APP.link.state === 'closed'));
    await press('受信機', '接続');
    await until('接続', () => p.evaluate(() => APP.src !== null));
    await press('ファイル', 'ログを開く');
    await until('ログ', () => p.evaluate(() => APP.link.kind === 'log' && APP.link.name === 'a.log'));
    // 再生中は，送るものと記録が押せない
    A.deepEqual((await names('ファイル')).filter((x) => x[1]).map((x) => x[0]), ['記録開始', '設定ファイルを保存']);
    A.deepEqual((await names('受信機')).filter((x) => x[1]).map((x) => x[0]), ['基本の出力を始める', '今の設定を読む', '基板に保存', '再起動', '初期化']);
    await calls();
    await press('ファイル', 'CSVで書き出す');
    await sleep(80);
    await press('ファイル', '終了'); // 設定を保存してから閉じる
    await until('終了', () => p.evaluate(() => calls.some((c) => c[0] === 'quit')));
    A.deepEqual((await calls()).map((c) => c[0]), ['save_file', 'quit']);
    A.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});
test('ブラウザで開いたとき：使えないものは押せず，ファイルはブラウザの機能で代える', async () => {
  const ui = await open({ size: [1366, 768], boot: DEMO }), p = ui.page, t = tools(p), { until, names, press, sent, said } = t;
  try {
    await p.waitForFunction(() => APP.link.state === 'open' && APP.rx.gga);
    const off = {};
    for (const m of NAMES) off[m] = (await names(m)).filter((x) => x[1]).map((x) => x[0]);
    A.deepEqual(off, { ファイル: ['記録開始', '設定ファイルを保存', '終了'], 表示: [], 受信機: [], 補正データ: ['接続', '配信局の一覧'], 解析: [], ウィンドウ: [], ヘルプ: [] });
    await common(p, t);
    const scenes = (await names('受信機')).slice(6).map((x) => x[0]), seen = new Set();
    A.ok(scenes.length > 1 && scenes.every((x) => x.startsWith('デモ：')), scenes.join());
    for (const name of [...scenes, scenes[0]]) { await press('受信機', name); seen.add(await p.evaluate(() => APP.src.machine.scn)); }
    A.equal(seen.size, scenes.length); // 1つずつ別の状態に替わる
    await press('受信機', '今の設定を読む');
    await until('読む', async () => (await said()) === '設定の読み取り　OK');
    await sent();
    await press('受信機', '再起動');
    await p.locator('#ask').getByText('再起動', { exact: true }).click();
    await until('再起動', async () => (await said()) === '再起動　OK');
    A.equal((await sent())[0], 'RESET');
    const save = async (menu, name) => { const [f] = await Promise.all([p.waitForEvent('download'), press(menu, name)]); return f.suggestedFilename(); };
    A.match(await save('ファイル', 'CSVで書き出す'), /^um982_\d{8}_\d{6}_sim\.csv$/);
    A.match(await save('ファイル', '設定ファイルを保存'), /^um982_config_\d{8}_\d{6}\.txt$/);
    await press('ヘルプ', '版の情報');
    A.equal(await p.locator('#ask p').textContent(), 'UM-center　—\n作者　WASA 43代 鳥人間電装班\n© 2026 WASA 43代 鳥人間電装班\nライセンス　MIT\nWASA電装班の自作ソフト．u-blox，Unicoreとは関係ありません');
    await p.keyboard.press('Escape');
    const choose = async (name) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), press('ファイル', name)]); return c; };
    await (await choose('設定ファイルを開く')).setFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('GPRMC 0.5') });
    await until('設定', async () => (await p.locator('#cmds tbody td').allTextContents())[0] === 'GPRMC 0.5');
    await press('受信機', '切断');
    await until('切断', () => p.evaluate(() => APP.link.state === 'closed'));
    await press('受信機', '接続');
    await until('デモ', () => p.evaluate(() => APP.link.state === 'open' && APP.link.kind === 'demo'));
    A.match(await p.locator('#fake').textContent(), /偽データ/);
    A.deepEqual(ui.errors, []);
  } finally { await ui.close(); }
});
});
