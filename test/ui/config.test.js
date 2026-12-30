// 設定の枠：今の値，変更，命令の表示，送信，読み直し，失敗，再起動する命令の確認，設定ファイル
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const { open, sleep } = require('./_page.js');

let ui, p;
// 擬似の受信機を実時間で動かし，返事が届くようにする．設定の配置で始める
const BOOT = `window.src = hand(); APP.boot({ source: src }).then(() => { APP.act('layout', 'conf'); src.feed('ok', 2); window.run = setInterval(() => src.feed(src.machine.scn, 0.05), 50); });`;
before(async () => { ui = await open({ size: [1366, 768], boot: BOOT }); p = ui.page; await p.locator('#config').waitFor(); await sleep(200); });
after(() => ui.close());
const READ = ['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST'];
const row = (id) => p.locator(`#config [data-help="config.${id}"]`);
const now = (id) => row(id).locator('td').nth(1).textContent();
const button = (id) => p.locator(`.pane-config .bar [data-help="config.${id}"]`);
const lines = () => p.locator('#cmds tbody tr').evaluateAll((a) => a.map((r) => [r.children[0].textContent, r.children[1].textContent]));
const yellow = () => p.locator('#config tr.W').evaluateAll((a) => a.map((r) => r.dataset.help));
const sent = () => p.evaluate(() => src.sent.splice(0));
const until = async (what, fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await sleep(50); } A.fail(`${what}：${JSON.stringify(await lines())} ${await p.locator('#s-say').textContent()}`); };
const pick = async (id, label) => { await row(id).locator('button').click(); await p.locator('.pop').getByText(label, { exact: true }).click(); };
const type = (id, v) => row(id).locator('input').fill(v);
const head = () => p.locator('#config [data-help="config.now"]').textContent();
const said = () => p.locator('#s-say').textContent();

test('読むまでは—．読むと，基板の値だけが入る', async () => {
  await sent();
  for (const id of ['GPGGA', 'HEADING_LENGTH', 'MODE', 'SIGNALGROUP', 'COM1']) A.equal(await now(id), '—', id);
  A.equal(await button('send').isDisabled(), true);
  A.deepEqual(await lines(), []);
  A.equal(await head(), '今の値　未読'); // 「読む」を押せばよいと分かる
  A.equal((await sent()).length, 0); // 自動では読まない
  await button('read').click();
  await until('読む', async () => (await said()) === '設定の読み取り　OK');
  A.deepEqual(await sent(), READ);
  await until('値', async () => (await now('GPGGA')) === '5');
  A.equal(await head(), '今の値'); // 読んだあとの—は，基板が答えなかった項目
  const want = { GPGGA: '5', GPRMC: '1', UNIHEADINGA: '10', FREQJAMSTATUSA: '1', HEADING_LENGTH: '—', HEADING_TOL: '—', HEADING_OFFSET: '0.0', HEADING_PITCH: '0.0', MODE: '移動局（測量）', SIGNALGROUP: '3 6', COM1: '115200', COM3: '115200' };
  for (const [k, v] of Object.entries(want)) A.equal(await now(k), v, k);
  A.deepEqual(await yellow(), []);
});
test('返事の列は，新しい値の列と左がそろう．命令の名前は，枠の中を送るときも切れない', async () => {
  const left = (sel) => p.locator(sel).evaluate((n) => n.getBoundingClientRect().left);
  A.equal(await left('#cmds [data-help="config.reply"]'), await left('#config [data-help="config.new"]'));
  const cut = () => p.locator('#config td .mono').evaluateAll((a) => a.filter((n) => n.parentNode.scrollWidth > n.parentNode.clientWidth).map((n) => n.textContent));
  A.deepEqual([await p.locator('#config td .mono').count(), await cut()], [8, []]);
  const heads = () => p.locator('#config th, #cmds th').evaluateAll((a) => a.filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent));
  A.deepEqual(await heads(), []);
  await p.evaluate(() => { document.querySelector('.pane-config').style.paddingBottom = '600px'; }); // 縦に送る棒が出て，枠が狭くなる
  A.ok(await p.locator('.pane-config').evaluate((n) => n.offsetWidth - n.clientWidth > 10));
  A.deepEqual([await cut(), await heads()], [[], []]);
  await p.evaluate(() => { document.querySelector('.pane-config').style.paddingBottom = ''; });
});
test('変えた行だけ黄色．送る命令をそのまま出し，押すまで送らない', async () => {
  await type('HEADING_LENGTH', '50');
  A.deepEqual(await lines(), [['基線長の許容差', '新しい値なし']]); // 相手の値が分からないと，命令を作れない
  A.equal(await button('send').isDisabled(), true);
  await type('HEADING_TOL', '２'); // 全角でも読む
  await row('GPGGA').locator('button').click();
  A.deepEqual(await p.locator('.pop [aria-checked=true]').allTextContents(), ['✓変えない']);
  await p.locator('.pop').getByText('10 Hz', { exact: true }).click();
  A.deepEqual(await lines(), [['CONFIG HEADING LENGTH 50 2', ''], ['GPGGA 0.1', '']]);
  A.deepEqual(await yellow(), ['config.GPGGA', 'config.HEADING_LENGTH', 'config.HEADING_TOL']);
  A.equal(await row('GPGGA').evaluate((n) => getComputedStyle(n.children[0]).backgroundColor), 'rgb(255, 240, 184)'); // #fff0b8
  await type('HEADING_PITCH', '95');
  A.deepEqual((await lines()).at(-1), ['ピッチの補正', '範囲外　-90〜90']);
  A.equal(await button('send').isDisabled(), true);
  await type('HEADING_PITCH', '0'); // 今と同じ値は，変えたことにしない
  await pick('GPRMC', '1 Hz');
  A.deepEqual(await yellow(), ['config.GPGGA', 'config.HEADING_LENGTH', 'config.HEADING_TOL']);
  A.deepEqual(await sent(), []);
});
test('送ると，読み直した値に替わる', async () => {
  await button('send').click();
  await until('送った', async () => (await said()) === '設定　OK');
  A.deepEqual(await sent(), ['CONFIG HEADING LENGTH 50 2', 'GPGGA 0.1', ...READ]);
  A.deepEqual([await now('HEADING_LENGTH'), await now('HEADING_TOL'), await now('GPGGA')], ['50.0', '2.0', '10']);
  A.deepEqual(await yellow(), []);
  A.deepEqual(await lines(), [['CONFIG HEADING LENGTH 50 2', 'OK'], ['GPGGA 0.1', 'OK']]);
  A.equal(await row('HEADING_LENGTH').locator('input').inputValue(), '');
  A.equal(await button('send').isDisabled(), true);
  // 片方だけ変えると，もう片方は今の値で送る
  await type('HEADING_TOL', '3.5');
  A.deepEqual(await lines(), [['CONFIG HEADING LENGTH 50 3.5', '']]);
  await button('undo').click();
  A.deepEqual([await lines(), await yellow(), await row('HEADING_TOL').locator('input').inputValue()], [[], [], '']);
});
test('断られた命令と，読み直しても変わらない値は，黄色のまま残る', async () => {
  await p.evaluate(() => {
    window.real = src.machine.command.bind(src.machine);
    src.machine.command = (c) => (c === 'GPGST 0.2' ? [UM.reply(`$command,${c},response: PARSING FAILD NO MATCHING FUNC  ${c}`)] : c === 'AGCA 0.2' ? [UM.reply(`$command,${c},response: OK`)] : real(c));
  });
  await pick('GPGST', '5 Hz');
  await pick('AGCA', '5 Hz');
  await pick('GPGSV', '5 Hz');
  await button('send').click();
  await until('送っている途中', async () => (await lines()).every((r) => r[1] === '送信中'));
  A.deepEqual(await Promise.all(['read', 'send', 'undo', 'store', 'open', 'save'].map((id) => button(id).isDisabled())), Array(6).fill(true)); // 終わるまで，どれも押せない
  await until('送った', async () => /^設定　1件失敗　GPGST 0\.2/.test(await said()));
  await until('読み直し', async () => (await now('GPGSV')) === '5');
  const got = await lines();
  A.deepEqual(got.map((r) => r[0]), ['GPGST 0.2', 'GPGSV 0.2', 'AGCA 0.2']);
  A.match(got[0][1], /^PARSING FAILD/);
  A.deepEqual([got[1][1], got[2][1]], ['OK', '反映なし']);
  A.deepEqual(await yellow(), ['config.GPGST', 'config.AGCA']);
  A.equal(await p.locator('#cmds tr.B').count(), 2);
  // もう一度送れる
  await p.evaluate(() => { src.machine.command = real; });
  await sent();
  await button('send').click();
  await until('送り直し', async () => (await said()) === '設定　OK');
  A.deepEqual((await sent()).slice(0, 2), ['GPGST 0.2', 'AGCA 0.2']);
  A.deepEqual(await yellow(), []);
});
test('信号の組：確認の既定は「やめる」．送ると，基板が戻るのを待って読み直す', async () => {
  // 信号の組で再起動するので，ほかの設定は先に保存する（docs/UM982.md）
  await button('store').click();
  await p.locator('#ask').getByText('基板に保存', { exact: true }).click();
  await until('保存', async () => (await said()) === '基板に保存　OK');
  A.deepEqual(await sent(), ['SAVECONFIG']);
  await pick('SIGNALGROUP', '4 5');
  A.deepEqual(await lines(), [['CONFIG SIGNALGROUP 4 5', '']]);
  await button('send').click();
  A.equal(await p.locator('#ask p').textContent(), '信号の組を変える．基板は信号の組だけを自動で保存し，再起動する．保存していないほかの設定は消える');
  await p.keyboard.press('Enter');
  await sleep(200);
  A.deepEqual(await sent(), []);
  A.deepEqual(await lines(), [['CONFIG SIGNALGROUP 4 5', '']]);
  await button('send').click();
  await p.locator('#ask').getByText('送る', { exact: true }).click();
  await until('再起動のあとの読み直し', async () => (await now('SIGNALGROUP')) === '4 5');
  await until('終わり', async () => (await lines())[0][1] === 'OK' && (await said()) === '設定　OK');
  const got = await sent();
  A.equal(got[0], 'CONFIG SIGNALGROUP 4 5');
  A.deepEqual(got.slice(-3), READ.slice(1));
  // 先に保存したので，ほかの設定は残る．保存していないと消えることは，contract/core.test.js と e2e/config.js
  A.deepEqual([await now('HEADING_LENGTH'), await now('HEADING_TOL'), await now('GPGGA')], ['50.0', '2.0', '10']);
});
const CONFIG_NAME = /^um982_config_\d{8}_\d{6}\.txt$/;
test('設定ファイル：保存したものを開くと，新しい値に入る．開いただけでは送らない', async () => {
  const [file] = await Promise.all([p.waitForEvent('download'), button('save').click()]);
  A.match(file.suggestedFilename(), CONFIG_NAME); // 残すたびに別の名前．前に残した，元の設定に重ねない
  const text = fs.readFileSync(await file.path(), 'utf8'), list = text.trim().split('\r\n');
  A.ok(list.includes('CONFIG HEADING LENGTH 50 2') && list.includes('GPGGA 0.1') && list.includes('CONFIG SIGNALGROUP 4 5'), text);
  A.ok(!/SAVECONFIG|RESET/.test(text), text);
  await until('知らせ', async () => (await said()) === `保存　${file.suggestedFilename()}`);
  const load = async (body) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), button('open').click()]); await c.setFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from(body) }); };
  await sent();
  await load(text.replace('GPGGA 0.1', 'GPGGA 1') + 'FRESET\r\nFOO 1\r\n');
  await until('読む', async () => (await yellow()).length === 1);
  A.deepEqual(await yellow(), ['config.GPGGA']); // 今と違うものだけ
  A.deepEqual(await lines(), [['GPGGA 1', ''], ['FRESET', '読まない行'], ['FOO 1', '読まない行']]);
  A.deepEqual(await sent(), []);
  await button('undo').click();
  A.deepEqual(await lines(), []);
});
test('設定ファイル：まだ読めていない項目があるまま保存したら，数を知らせる', async () => {
  await p.locator('#cmd input').fill('GPGGA 0.2'); // コンソールから変えた項目は，読み直すまで—
  await p.locator('#cmd input').press('Enter');
  await until('—に戻る', async () => (await now('GPGGA')) === '—');
  const [file] = await Promise.all([p.waitForEvent('download'), button('save').click()]), body = fs.readFileSync(await file.path(), 'utf8');
  A.ok(!body.includes('GPGGA') && body.includes('GPRMC 1'), body);
  await until('知らせ', async () => (await said()) === `保存　${file.suggestedFilename()}　—の項目 1`);
  await button('read').click();
  await until('読む', async () => (await now('GPGGA')) === '5');
});
test('設定ファイル：関係のない大きいファイルを開いても，画面が重くならない', async () => {
  const load = async (body) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), button('open').click()]); await c.setFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from(body) }); };
  await load('GPGGA 1\r\n' + 'x'.repeat(5000) + '\r\n' + '$GNGGA,,,,,,0,,,,,,,,*78\r\n'.repeat(20000));
  await until('読む', async () => (await said()) === '設定ファイル　1項目　読まない行 20001');
  const got = await lines();
  A.deepEqual([got.length, got[0], got[2], got.at(-1)], [102, ['GPGGA 1', ''], ['$GNGGA,,,,,,0,,,,,,,,*78', '読まない行'], ['ほか 19901行', '読まない行']]);
  A.equal(got[1][0].length, 200);
  await button('undo').click();
  A.deepEqual(await lines(), []);
});
test('切ったら，今の値を残さず，送れない．ログの再生中は，変えることもできない', async () => {
  await type('HEADING_OFFSET', '90');
  A.equal(await button('send').isDisabled(), false);
  await p.keyboard.press('Escape');
  await p.evaluate(() => APP.act('connect')); // 切断
  await until('切断', async () => (await now('GPGGA')) === '—');
  A.equal(await head(), '今の値'); // つないでいなければ，「読む」も押せない
  A.equal(await button('send').isDisabled(), true);
  A.equal(await row('HEADING_OFFSET').locator('input').inputValue(), '90'); // 書きかけは残す
  await p.evaluate(() => { SRC.log = (text, name) => Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 1, playing: true, ended: false }, pause() {} }); });
  const [c] = await Promise.all([p.waitForEvent('filechooser'), p.evaluate(() => { APP.act('logOpen'); })]);
  await c.setFiles({ name: 'a.log', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await until('再生', () => p.evaluate(() => APP.link.kind === 'log' && APP.link.state === 'open'));
  await sleep(150);
  for (const id of ['read', 'send', 'store', 'open']) A.equal(await button(id).isDisabled(), true, id);
  A.equal(await row('HEADING_OFFSET').locator('input').isDisabled(), true);
});
test('メッセージの中身：名前の分からない欄は—．欄が多ければ，出していない数を書く．長い値は折り返す', async () => {
  const show = async (name, body) => { await p.evaluate(([name, line]) => { APP.pick = name; log.lines([line]); }, [name, await p.evaluate((b) => UM.uni(b), body)]); await sleep(230); return p.locator('#fields tr').evaluateAll((a) => a.slice(1).map((r) => [...r.cells].map((c) => c.textContent))); };
  await p.evaluate(() => { window.log = APP.src; });
  const got = await show('UNIHEADINGA', 'UNIHEADINGA,89,GPS,FINE,2451,51547000,0,0,18,11;SOL_COMPUTED,L1_FLOAT,0.4590,145.8776,4.1964,0.0000,1.7302,3.4605,"999",13,9,25,21,3,01,3,f3');
  A.deepEqual(got.slice(2, 4), [['3', '基線長', '0.4590', 'm'], ['4', '方位', '145.8776', '°']]);
  A.deepEqual(got.slice(12), [['13', 'L2あり', '21', ''], ['14', '—', '3', ''], ['15', '—', '01', ''], ['16', '—', '3', ''], ['17', '—', 'f3', '']]);
  const many = await show('OBSVMA', `OBSVMA,89,GPS,FINE,2451,51547000,0,0,18,11;${Array.from({ length: 1000 }, (_, i) => i + 1).join()}`);
  A.deepEqual([many.length, many[299], many[300]], [301, ['300', '—', '300', ''], ['', 'ほか 700欄', '', '']]);
  const long = 'abcdefghij'.repeat(20);
  A.deepEqual(await show('HWSTATUSA', `HWSTATUSA,89,GPS,FINE,2451,51547000,0,0,18,11;${long},1`), [['1', '—', long, ''], ['2', '—', '1', '']]);
  A.deepEqual(await p.locator('.pane-fields').evaluate((n) => [n.scrollWidth <= n.clientWidth, n.querySelector('table').rows[1].cells[2].scrollWidth <= n.querySelector('table').rows[1].cells[2].clientWidth]), [true, true]);
});
test('911×512：メッセージの中身は，横に送らなくても値と古さが見える', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  await p.evaluate(() => { APP.pick = 'UNIHEADINGA'; log.feed('ok', 1); });
  await sleep(300);
  const got = await p.locator('#p-fields').evaluate((s) => { const b = s.children[1], end = s.querySelector('h2').getBoundingClientRect().right, r = s.querySelector('[data-help="fields.age"]').getBoundingClientRect(); return { width: b.clientWidth < 300, whole: b.scrollWidth <= b.clientWidth, age: s.querySelector('[data-help="fields.age"]').textContent, right: r.right <= end }; });
  A.match(got.age, /^\d\.\d s$/);
  A.deepEqual({ ...got, age: '' }, { width: true, whole: true, age: '', right: true });
  await p.setViewportSize({ width: 1366, height: 768 });
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
