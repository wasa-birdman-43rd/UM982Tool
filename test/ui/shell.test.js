// メニュー，キー，一時停止，確認，偽データの表示
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

let ui, p;
before(async () => { ui = await open({ size: [1366, 768], boot: 'window.src = hand(); APP.boot({ source: src }).then(() => src.feed("ok", 5));' }); p = ui.page; });
after(() => ui.close());
const status = (id) => p.locator(id === 'fake' ? '#fake' : `#s-${id}`);
const until = async (what, fn) => { for (let i = 0; i < 140; i++) { if (await fn()) return; await sleep(50); } A.fail(what); }; // 衛星は4秒で古くなる
const sent = () => p.evaluate(() => src.sent);
const layout = () => p.evaluate(() => APP.set.layout);
const items = () => p.locator('.pop [role^=menuitem] span').allTextContents();
const steady = async () => { await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.evaluate(() => document.activeElement.blur()); };

test('メニュー：UI.mdの表の全部の項目がある', async () => {
  const want = {
    ファイル: ['ログを開く', '記録開始', 'CSVで書き出す', '設定ファイルを開く', '設定ファイルを保存', '環境設定', '終了'],
    表示: ['標準', '方位', '補正', '設定', '配置を初期状態に戻す', '最大化'],
    受信機: ['切断', '基本の出力を始める', '今の設定を読む', '基板に保存', '再起動', '初期化'],
    補正データ: ['接続', '配信局の一覧', '受け取り方'],
    解析: ['静止試験', '2点の差', '統計を消去'],
    ウィンドウ: ['メッセージ', '診断', '衛星レベル', '時系列', 'コンソール', '方位', '衛星配置', '測位'],
    ヘルプ: ['使い方', 'ヒントを出す', '配布ページ', '不具合の報告', '報告用の情報をコピー', '版の情報'],
  };
  const names = Object.keys(want);
  A.deepEqual(await p.locator('#menu span').allTextContents(), names.map((n, i) => `${n}(${'FVRCAWH'[i]})`));
  for (const [i, name] of names.entries()) {
    await p.locator('#menu span').nth(i).click();
    const got = await items();
    A.deepEqual(got.slice(0, want[name].length), want[name]);
    for (const row of await p.locator('.pop [role^=menuitem]').all()) A.match(await row.getAttribute('data-help'), /^menu\.\w+$/);
    await p.keyboard.press('Escape');
    A.equal(await p.locator('.pop').count(), 0);
  }
  // 受信機がないとできないものは押せない（ブラウザで開いたとき）
  await p.locator('#menu span').first().click();
  const off = await p.locator('.pop [aria-disabled=true] span').allTextContents();
  A.ok(off.includes('記録開始') && off.includes('終了'), off.join());
  await p.keyboard.press('Escape');
});
test('メニュー：Alt，矢印，Enter，Alt+文字で動く', async () => {
  await p.keyboard.press('Alt');
  A.equal(await p.evaluate(() => document.activeElement.textContent), 'ファイル(F)');
  await p.keyboard.press('ArrowRight');
  await p.keyboard.press('ArrowDown');
  A.equal(await p.evaluate(() => document.activeElement.textContent.trim()), '✓標準Ctrl+1');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  A.equal(await layout(), 'head');
  A.equal(await p.locator('.pop').count(), 0);
  await p.keyboard.press('Alt+KeyV');
  A.equal((await items())[0], '標準');
  await p.keyboard.press('ArrowRight');
  A.equal((await items())[1], '基本の出力を始める');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('Home');
  await p.keyboard.press('Enter');
  A.equal(await layout(), 'std');
});
test('キー：Ctrl+1〜4，Ctrl+L，F5，デモの状態の切り替え', async () => {
  for (const [n, id] of [[2, 'head'], [3, 'corr'], [4, 'conf'], [1, 'std']]) { await p.keyboard.press(`Control+Digit${n}`); A.equal(await layout(), id); }
  await p.keyboard.press('Control+KeyL');
  await until('入力欄', () => p.evaluate(() => document.activeElement === document.querySelector('#cmd input')));
  await steady();
  await p.evaluate(() => { window.run = setInterval(() => src.feed(src.machine.scn, 0.05), 50); });
  await p.keyboard.press('F5');
  await until('READの最後まで', async () => (await sent()).at(-1) === 'UNILOGLIST');
  A.deepEqual((await sent()).slice(-12), ['GPGGA 0.2', 'GPRMC 1', 'GPGST 1', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1', 'VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST']);
  await until('結果', async () => (await status('say').textContent()) === '基本の出力　OK');
  await p.locator('#menu span').nth(2).click();
  await p.click('.pop >> text=デモ：副アンテナが未接続');
  await until('診断が変わる', async () => /^副アンテナ：衛星なし$/.test(await status('diag').textContent()));
  A.equal(await status('diag').getAttribute('class'), 'bad');
  await p.evaluate(() => { src.machine.scn = 'ok'; });
});
test('一時停止：描画だけ止まり，受信は続く．偽データの表示は残る', async () => {
  const hdg = p.locator('#p-heading [data-help="heading.hdg"] b'), n = () => p.evaluate(() => APP.rx.lines);
  await steady();
  await until('方位が出る', async () => (await hdg.textContent()) !== '—');
  await p.keyboard.press('Space');
  await until('一時停止の表示', async () => (await status('paused').textContent()) === '一時停止');
  await sleep(150);
  const [v, from] = [await hdg.textContent(), await n()], row = await p.locator('#raw div').last().textContent();
  await sleep(600);
  await until('受信が続いている', async () => (await n()) > from + 5); // ふつうは0.6秒で，方位とGGAだけでも9行
  A.equal(await hdg.textContent(), v);
  A.equal(await p.locator('#raw div').last().textContent(), row);
  A.equal(await status('fake').textContent(), '偽データ');
  A.equal(await status('fake').isVisible(), true);
  // 止めたまま枠を広げても，止めた時点の値のまま
  await p.dblclick('#p-heading h2 span');
  await sleep(250);
  A.equal(await hdg.textContent(), v);
  await p.dblclick('#p-heading h2 span');
  await p.click('[data-help="tool.play"]');
  await until('再開', async () => (await hdg.textContent()) !== v);
  await until('表示が消える', async () => !(await status('paused').isVisible()));
});
test('Spaceは，入力中には効かない．ボタンを押したあとも，そのボタンには効かない', async () => {
  await p.click('#cmd input');
  await p.keyboard.type('A B');
  A.equal(await p.inputValue('#cmd input'), 'A B');
  A.equal(await p.evaluate(() => APP.frozen), false);
  await p.fill('#cmd input', '');
  await steady();
  await p.click('[data-help="tool.connect"]'); // 切断
  A.equal(await p.evaluate(() => APP.link.state), 'closed');
  await p.keyboard.press('Space');
  A.equal(await p.evaluate(() => APP.link.state), 'closed');
  A.equal(await status('fake').textContent(), '偽データ'); // 切ったあとも，残っている値は偽
  await p.keyboard.press('F2'); // ブラウザでは，SRC.demo() で始まる
  await until('接続', () => p.evaluate(() => APP.link.state === 'open' && APP.rx.lines > 0));
});
test('Spaceは，枠の中のボタンを押したあとも，Tabで移ったときも，一時停止に効く．ボタンはEnterで押せる', async () => {
  const state = () => p.evaluate(() => [APP.frozen, document.querySelector('[data-help="console.hold"]').getAttribute('aria-pressed')]);
  await p.click('[data-help="console.hold"]');
  A.deepEqual(await state(), [false, 'true']);
  await p.keyboard.press('Space');
  A.deepEqual(await state(), [true, 'true']);
  await p.keyboard.press('Space');
  A.deepEqual(await state(), [false, 'true']);
  await p.focus('[data-help="console.hold"]');
  await p.keyboard.press('Enter');
  A.deepEqual(await state(), [false, 'false']);
  await steady();
});
test('基線長：範囲外は，赤い地だけでなく文字でも出し，比べる値に使わない', async () => {
  for (const v of ['-5', '0', 'abc', '99999']) {
    await p.fill('#base', v);
    A.equal(await p.locator('#base').evaluate((n) => getComputedStyle(n).backgroundColor), 'rgb(255, 217, 214)', v);
    A.equal(await p.evaluate(() => APP.base), null, v);
    await until(v, async () => (await status('say').textContent()) === '基線長　範囲外　0.1〜10000 cm');
  }
  await p.fill('#base', '５０．５'); // 全角でも読む
  await until('消える', async () => !(await status('say').isVisible()));
  A.equal(await p.evaluate(() => APP.base), 0.505);
  await p.keyboard.press('Enter');
  A.equal(await p.inputValue('#base'), '50.5');
  await p.fill('#base', '');
  A.equal(await p.evaluate(() => APP.base), null);
  await p.keyboard.press('Enter');
  await p.evaluate(() => APP.act('base', 1.25)); // 欄の外から変えても，欄と食い違わない
  A.equal(await p.inputValue('#base'), '125.0');
  await p.evaluate(() => APP.act('base', null));
  A.equal(await p.inputValue('#base'), '');
  await steady();
});
test('確認：既定は「やめる」．EnterでもEscでも送らない', async () => {
  const tx = () => p.evaluate(() => APP.rx.raw.filter((r) => r.kind === 'tx').map((r) => r.text));
  const ask = async (name) => { await steady(); await p.locator('#menu span').nth(2).click(); await p.click(`.pop >> text=${name}`); await p.locator('#ask').waitFor(); };
  for (const [name, text] of [['初期化', '保存した設定と衛星の情報をすべて消し，再起動する．通信速度は115200に戻る'], ['再起動', '再起動する．保存していない設定が消える'], ['基板に保存', '今の設定の全部を基板に保存する．前に保存した内容は上書きされる']]) {
    await ask(name);
    A.equal(await p.locator('#ask p').textContent(), text);
    A.equal(await p.locator('#ask p').evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); return new Set([...r.getClientRects()].map((b) => b.top)).size; }), 1, `${name}：1行`); // docs/UI.md
    A.equal(await p.evaluate(() => document.activeElement.textContent), 'やめる');
    await p.keyboard.press(name === '再起動' ? 'Escape' : 'Enter');
    A.equal(await p.locator('#ask').count(), 0);
  }
  // 出ている間は，ほかのキーと画面の操作が効かない
  await ask('初期化');
  await p.keyboard.press('F2');
  await p.keyboard.press('Control+Digit2');
  A.deepEqual([await p.evaluate(() => APP.link.state), await layout()], ['open', 'std']);
  await p.keyboard.press('Escape');
  A.ok(!(await tx()).some((c) => /RESET|SAVECONFIG/.test(c)));
  await ask('基板に保存');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await until('送った', async () => (await tx()).includes('SAVECONFIG'));
});
test('コンソールに直接打った危険な命令は，確認を出さずに送る', async () => {
  await p.fill('#cmd input', 'saveconfig');
  await p.press('#cmd input', 'Enter');
  A.equal(await p.locator('#ask').count(), 0);
  A.ok(await p.evaluate(() => APP.rx.raw.some((r) => r.kind === 'tx' && r.text === 'saveconfig')));
});
test('版の情報と，画面の中の例外', async () => {
  await p.locator('#menu span').nth(6).click();
  await p.click('.pop >> text=版の情報');
  A.equal(await p.locator('#ask p').textContent(), 'UM-center　—\n作者　WASA 43代 鳥人間電装班\n© 2026 WASA 43代 鳥人間電装班\nライセンス　MIT\nWASA電装班の自作ソフト．u-blox，Unicoreとは関係ありません');
  await p.keyboard.press('Enter');
  A.equal(await p.locator('#ask').count(), 0);
  A.deepEqual(ui.errors, []);
});
test('index.htmlを直接開くと，デモで動く．外へは何も取りに行かない', async () => {
  const page = await ui.browser.newPage({ viewport: { width: 1440, height: 860 } }), urls = [], errors = [];
  page.on('request', (r) => urls.push(r.url()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(require('node:url').pathToFileURL(require('node:path').join(__dirname, '../../web/index.html')).href);
  await page.waitForFunction(() => APP.rx && APP.rx.lines > 20 && document.querySelector('#s-model').textContent === 'UM982 SIM-DEMO');
  A.equal(await page.locator('#fake').textContent(), '偽データ');
  A.deepEqual(urls.filter((u) => !/^(file|data):/.test(u)), []);
  A.deepEqual(errors, []);
  await page.close();
});
