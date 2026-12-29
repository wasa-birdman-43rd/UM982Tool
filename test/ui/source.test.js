/* 受信元：接続，途切れ，つなぎ直し，切断，再起動，ログの操作，偽データの表示．
   source.js の serial，poller，log は偽物に差し替え，時計はPlaywrightの偽の時計で進める */
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const BOOT = `
window.calls = []; window.links = []; window.logs = []; window.link = { state: 'closed', opens: 7, port: null, baud: null, error: '', dropped: 0, now: 5e6 };
const ok = { ok: true, error: '' };
window.api = { load: async () => ({ port: { device: 'COM3', id: 'A' }, base: 0.5 }), save: async (s) => ok, info: async () => ({ version: '1.2.3' }),
  ports: async () => [{ device: 'COM3', name: 'USB-SERIAL CH340 (COM3)', id: 'A' }, { device: 'COM5', name: 'CP2102', id: 'B' }],
  record: async (on) => { calls.push('record ' + on); return { ok: true, path: 'C:/log/a.log', bytes: 0, error: '' }; }, poll: async () => ({}), quit: async () => { calls.push('quit'); return ok; },
  save_file: async (name, text) => { calls.push('save_file ' + name); window.saved = text; return { ok: true, path: 'C:/' + name, text: '', error: '' }; }, open_file: async (kind) => ({ ok: true, path: 'C:/log/um982_x.log', text: 'LOG', error: '' }) };
SRC.poller = () => ({ start() { calls.push('poller'); }, stop() {}, async tick() {} });
SRC.serial = (poller, port, baud) => { const s = { kind: 'serial', name: port, baud, sim: false, sent: [], onLines() {},
    start() { calls.push('open ' + port + ' ' + baud); link.state = 'opening'; link.port = port; return new Promise((r) => { s.done = r; if (window.auto) up(s); }); },
    async stop() { if (window.slow) await new Promise((r) => setTimeout(r, slow)); calls.push('close ' + port); link.state = 'closed'; if (s.done) s.done({ ok: false, error: '' }); },
    async send(t) { s.sent.push(t); if (window.board) board(t, s); return ok; } }; links.push(s); return s; };
SRC.log = (text, name) => { const s = { kind: 'log', name, sim: !!window.logIsSim, speed: 1, state: { pos: 0, total: 100, playing: false, ended: false }, onLines() {}, did: [],
    async start() { s.state.playing = true; return ok; }, async stop() {}, async send() { return { ok: false, error: '再生中は送れません' }; }, pause() { s.state.playing = false; s.did.push('pause'); }, resume() { s.state.playing = true; s.did.push('resume'); },
    step() { s.did.push('step'); }, seek(r) { s.did.push('seek ' + r + ' ' + APP.rx.lines); s.state.pos = r * 100; s.state.ended = false; }, async rows() { return [{ utc: 0, q: 1 }]; } }; logs.push(s); return s; };
/* poller の1回ぶん．行は今の受信元へ */
window.poll = (lines = [], ms = 50, more = {}) => { link.now += ms; APP.poller.onStatus({ ...link, rec: { on: false, path: '', bytes: 0 }, corr: { state: 'closed', error: '' }, ...more }); if (APP.src && APP.src.kind === 'serial') APP.src.onLines(lines, link.now); };
window.up = (s) => { link.state = 'open'; link.opens++; link.baud = s.baud === 'auto' ? 230400 : s.baud; poll(); s.done({ ok: true, baud: link.baud, error: '' }); };
window.last = () => links.at(-1);
window.ver = (fw) => UM.uni('VERSIONA,89,GPS,FINE,2451,51547000,0,0,18,11;UM982,' + fw + ',-,-,-,2026/12/27');
window.gga = () => UM.nmea('GNGGA,030001.00,3517.71156800,N,13614.76596200,E,1,27,0.6,86.9300,M,37.1,M,,');
APP.boot({ api });`;
let ui, p;
before(async () => { ui = await open({ boot: BOOT, size: [1366, 768], init: () => {} }); p = ui.page; await p.clock.install(); await p.reload(); await p.waitForFunction(() => APP.poller && document.querySelector('#port').textContent.startsWith('COM3'));
  await p.clock.pauseAt((await p.evaluate(() => Date.now())) + 1000); }); // ここからは，pass() の分だけ進む．止めないと実際の時間でも進み，負荷が高いときに順が変わる
after(() => ui.close());
beforeEach(async () => { await p.evaluate(() => { calls.length = 0; window.auto = false; window.board = null; window.logIsSim = false; }); });
const pass = (ms) => p.clock.runFor(ms);
const link = () => p.evaluate(() => ({ ...APP.link }));
const text = (id) => p.locator(id === 'fake' ? '#fake' : `#s-${id}`).textContent();
/* 記録の欄 [字, 地の色の印]．画面のPCの時計で，今の時刻 */
const recCell = () => p.locator('#s-rec').evaluate((n) => [n.hidden ? '' : n.textContent, n.className]);
const clock = async () => { const d = new Date(await p.evaluate(() => Date.now())); return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':'); };
const ev = (fn, arg) => p.evaluate(fn, arg);
const settle = () => ev(async () => { for (let i = 0; i < 20; i++) await null; });
const connect = async () => { await ev(() => { window.auto = true; }); await p.keyboard.press('F2'); await p.waitForFunction(() => APP.link.state === 'open'); await ev(() => { window.auto = false; }); };
const cut = async () => { if ((await link()).state !== 'closed') { await p.keyboard.press('F2'); await p.waitForFunction(() => APP.link.state === 'closed' && !APP.src); } };

test('起動：前回のポートを選ぶだけで，つながない．ポートと速度の一覧', async () => {
  A.equal(await p.locator('#port').textContent(), 'COM3　USB-SERIAL CH340');
  A.equal((await link()).state, 'closed');
  A.equal(await ev(() => links.length), 0);
  await pass(200);
  A.deepEqual([await text('port'), await text('fake'), await recCell()], ['未接続', '', ['', '']]); // 起動したときは，記録の終わりを出さない
  await p.click('#port');
  A.deepEqual(await p.locator('.pop span').allTextContents(), ['COM3　USB-SERIAL CH340', 'COM5　CP2102', 'デモ']);
  await p.keyboard.press('Escape');
});
test('接続：接続中を出し，F2でやめられる', async () => {
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'opening');
  await ev(() => { link.baud = 460800; poll(); });
  await pass(150);
  A.equal(await text('port'), 'COM3 460800　接続中');
  A.equal(await p.locator('#port').isDisabled(), true);
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'closed' && !APP.src);
  A.deepEqual(await ev(() => calls), ['open COM3 auto', 'close COM3']);
  A.equal((await link()).error, '');
});
test('接続の失敗：理由を，次につなぐまで残す', async () => {
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'opening');
  await ev(() => { link.state = 'closed'; last().done({ ok: false, baud: null, error: 'COM3を開けません．ほかのソフトが使用中' }); });
  await p.waitForFunction(() => APP.link.state === 'closed');
  await ev(() => { poll(); poll(); });
  await pass(150);
  A.equal(await text('port'), 'COM3を開けません．ほかのソフトが使用中');
  A.equal(await p.locator('#s-port').getAttribute('class'), 'bad');
  await connect();
  await pass(150);
  A.equal(await text('port'), 'COM3 230400');
});
test('つながったら版を1回聞く．返事がなければ3秒おきに10回まで．ほかの命令は送らない', async () => {
  const n = () => ev(() => last().sent.length);
  A.deepEqual(await ev(() => last().sent), ['VERSIONA']);
  await pass(4000);
  A.equal(await n(), 1); // 行が届いていない間は送り直さない
  for (let i = 0; i < 45; i++) { await ev(() => poll([gga()], 1000)); await pass(1000); }
  A.equal(await n(), 11);
  A.deepEqual([...new Set(await ev(() => last().sent))], ['VERSIONA']);
  // 基板が起動し直したら，10回を数え直す．差し替えた基板の版が分からないままにしない．最後に送ってから3秒はたっているので，すぐと，3秒後
  await ev(() => poll([UM.reply('$devicename,COM1')], 1000));
  for (let i = 0; i < 4; i++) { await ev(() => poll([gga()], 1000)); await pass(1000); }
  A.equal(await n(), 13);
});
test('途切れて戻ったら，版と設定を忘れて聞き直す．グラフは残す．擬似の表示は消えない', async () => {
  await ev(() => { poll([ver('SIM-ESP32'), UM.reply('$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6'), gga()]); });
  await pass(150);
  A.deepEqual([await text('fake'), await text('model')], ['擬似UM982', 'UM982 SIM-ESP32']);
  A.equal(await ev(() => APP.rx.cfg.SIGNALGROUP.value), '3 6');
  const pos = await ev(() => { last().sent.length = 0; return APP.rx.pos.length; });
  await ev(() => { link.state = 'lost'; link.error = 'COM3が切れました．再接続待ち'; poll([], 1000); });
  await pass(150);
  A.equal(await text('port'), 'COM3が切れました．再接続待ち');
  A.equal(await text('diag'), '通信：切断');
  await ev(() => { link.state = 'open'; link.error = ''; link.opens++; poll([], 1000); });
  await pass(150);
  A.deepEqual(await ev(() => [APP.rx.ver, Object.keys(APP.rx.cfg), last().sent, APP.sim]), [null, [], ['VERSIONA'], true]);
  A.equal(await text('fake'), '擬似UM982');
  A.equal(await ev(() => APP.rx.pos.length), pos);
  await ev(() => poll([ver('R4.10Build1')]));
  await pass(150);
  A.equal(await text('fake'), '');
});
test('相対の0：線が抜けて，自動で戻ったときは残る．切断してつなぐと消える', async () => {
  const rel = () => p.locator('#p-heading [data-help="heading.rel"] b').textContent(), point = (deg) => ev((d) => poll([UM.uni(`UNIHEADINGA,89,GPS,FINE,2451,51547000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5000,${d},-3.4200,0.0000,0.2100,0.4200,"999",29,25,25,21,3,01,3,f3`)]), deg);
  await cut();
  await connect();
  await point('10.0000');
  await pass(150);
  await p.click('#zero');
  await ev(() => { link.state = 'lost'; link.error = 'COM3が切れました．再接続待ち'; poll([], 1000); });
  await pass(150);
  await ev(() => { link.state = 'open'; link.error = ''; link.opens++; poll([], 1000); });
  await point('12.5000');
  await pass(150);
  A.equal(await rel(), '+2.5');
  await cut();
  await connect();
  await point('12.5000');
  await pass(150);
  A.equal(await rel(), '—');
});
test('切断したあとも時計は進み，3秒で値が消える', async () => {
  await ev(() => poll([gga()]));
  await pass(150);
  const lat = p.locator('#p-nav [data-help="nav.lat"] td').first();
  A.equal(await lat.textContent(), '35.29519280');
  await cut();
  A.deepEqual(await ev(() => calls), ['close COM3']);
  await pass(2500);
  A.equal(await lat.textContent(), '35.29519280');
  await pass(800);
  A.equal(await lat.textContent(), '—');
});
test('自動判定に3秒より長くかかっても，つながった直後に「受信なし」を出さない', async () => {
  await ev(() => { link.now = APP.t; }); // 上で進めたのは，画面の時計だけ
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'opening');
  for (let i = 0; i < 4; i++) { await ev(() => poll([], 1000)); await pass(50); }
  await ev(() => { last().done({ ok: true, baud: 230400, error: '' }); }); // 開けたという返事が，次の poll() より先に届く
  await p.waitForFunction(() => APP.link.state === 'open');
  await pass(110);
  A.deepEqual([...(await ev(() => [APP.diag[0].st, APP.diag[0].text])), await text('diag')], ['off', '受信待ち', '']);
  await ev(() => { Object.assign(link, { state: 'open', baud: 230400 }); link.opens++; poll(); poll([], 2900); });
  await pass(110);
  A.equal(await text('diag'), '');
  await ev(() => poll([], 200)); // つながってから3秒
  await pass(110);
  A.equal(await text('diag'), '通信：受信なし');
  await cut();
});
test('一時停止のまま切断しても，Spaceと再生ボタンで止めた値から戻せる', async () => {
  const lat = p.locator('#p-nav [data-help="nav.lat"] td').first();
  for (const back of ['Space', 'play']) {
    await connect();
    await ev(() => poll([gga()]));
    await pass(150);
    await p.keyboard.press('Space');
    await cut();
    await pass(4000);
    A.deepEqual([await lat.textContent(), await text('paused')], ['35.29519280', '一時停止']); // 止めた値は，止めたと出して残す
    if (back === 'play') await p.click('[data-help="tool.play"]'); else await p.keyboard.press('Space');
    await pass(150);
    A.deepEqual([await lat.textContent(), await text('paused')], ['—', ''], back);
    await p.keyboard.press('Space'); // つないでいないときは，止めるものがない
    A.equal(await ev(() => APP.frozen), false);
  }
});
test('一時停止のまま切断してつなぎ直したら，一時停止は解ける．前の値も残らない', async () => {
  await connect();
  await ev(() => poll([gga()]));
  await pass(150);
  await p.keyboard.press('Space');
  await cut();
  await connect();
  await pass(150);
  const lat = p.locator('#p-nav [data-help="nav.lat"] td').first();
  A.deepEqual([await lat.textContent(), await text('paused'), await ev(() => APP.frozen)], ['—', '', false]);
  await ev(() => poll([gga()]));
  await pass(150);
  A.equal(await lat.textContent(), '35.29519280');
  await cut();
});
test('確認を出している間に接続先が替わったら，「はい」でも危険な命令を送らない', async () => {
  for (const [act, label] of [['store', '基板に保存'], ['reset', '再起動'], ['factory', '初期化']]) {
    await connect();
    await ev((act) => { APP.act(act); }, act);
    await p.locator('#ask .btn', { hasText: label }).waitFor();
    await ev(() => { window.auto = true; APP.act('connect'); APP.act('connect'); }); // 画面では，確認の間は押せない
    await p.waitForFunction(() => APP.link.state === 'open' && APP.src === last());
    await p.locator('#ask .btn', { hasText: label }).click();
    await pass(200);
    A.deepEqual(await ev(() => links.flatMap((s) => s.sent).filter((c) => /SAVECONFIG|RESET/.test(c))), [], act);
    await cut();
  }
});
test('ポートの一覧が出る前につないだら，一覧を出さない', async () => {
  await ev(() => { window.ports = api.ports; api.ports = () => new Promise((r) => { window.give = async () => r(await ports()); }); });
  await pass(150); // 切断を描く
  await p.click('#port');
  await connect();
  await ev(() => give());
  await settle();
  A.equal(await p.locator('.pop').count(), 0);
  await cut();
  await ev(() => { api.ports = ports; calls.length = 0; });
});
test('受信元を替えるときは，前のものを止めてから始める．値は消す', async () => {
  await connect();
  await ev(() => poll([gga()]));
  await p.locator('#menu span').first().click();
  await p.click('.pop >> text=ログを開く');
  await p.waitForFunction(() => APP.link.kind === 'log' && APP.link.state === 'open');
  A.deepEqual(await ev(() => calls.filter((c) => /open C|close/.test(c))), ['open COM3 auto', 'close COM3']);
  A.deepEqual(await ev(() => [APP.rx.lines, APP.rx.gga, APP.src.name]), [0, null, 'um982_x.log']);
  await pass(150);
  A.deepEqual([await text('fake'), await text('port')], ['再生', 'um982_x.log']);
});
test('ログの操作：一時停止，1行送り，倍率，位置．命令と記録は使えない', async () => {
  const did = () => ev(() => logs.at(-1).did.splice(0));
  await p.keyboard.press('Space');
  await p.click('[data-help="tool.step"]');
  A.deepEqual(await did(), ['pause', 'pause', 'step']);
  await pass(150);
  A.equal(await ev(() => APP.frozen), false); // ログでは描画は止めない
  A.equal(await text('paused'), '一時停止');
  A.equal(await text('fake'), '再生');
  await p.click('[data-help="tool.play"]');
  A.deepEqual(await did(), ['resume']);
  await p.click('#speed');
  await p.click('.pop >> text=×5');
  A.equal(await ev(() => logs.at(-1).speed), 5);
  await ev(() => logs.at(-1).onLines([gga()], 1000));
  await p.locator('#seek').fill('500');
  A.deepEqual(await did(), ['seek 0.5 0']); // 先に rx.reset()
  await ev(() => { logs.at(-1).state.ended = true; logs.at(-1).state.playing = false; });
  await p.keyboard.press('Space');
  A.deepEqual(await did(), ['seek 0 0', 'resume']); // 終わったあとは，はじめから
  // 終わったあとも playing が真のままの受信元でも，再生中とは扱わない
  await ev(() => { logs.at(-1).state.ended = true; logs.at(-1).state.playing = true; });
  await pass(150);
  A.deepEqual([await p.locator('[data-help="tool.play"]').getAttribute('class'), await text('paused')], ['ib', '再生終了']);
  await p.keyboard.press('Space');
  A.deepEqual(await did(), ['seek 0 0', 'resume']);
  // 止めたまま位置を移した直後は，まだ何も流れていないだけなので，「受信なし」（異常）にしない
  await ev(() => { const s = logs.at(-1); s.onLines([gga()], 5000); s.onLines([], 60000); s.pause(); APP.act('seek', 0.5); });
  await pass(150);
  A.deepEqual([await ev(() => APP.diag[0].st), await p.locator('#s-diag').isVisible(), await text('paused')], ['off', false, '一時停止']);
  await ev(() => { logs.at(-1).resume(); logs.at(-1).did.length = 0; });
  await pass(150);
  for (const name of ['record', 'port', 'baud']) A.equal(await p.locator(`[data-help="tool.${name}"]`).isDisabled(), true, name);
  A.equal(await p.locator('#cmd button').isDisabled(), true);
  A.deepEqual(await ev(() => APP.send('MODE')), { ok: false, error: '再生中は送れません' });
  await p.keyboard.press('F5');
  await p.keyboard.press('F3');
  A.deepEqual(await ev(() => calls.filter((c) => /record/.test(c))), []);
  await p.locator('#menu span').first().click();
  await p.click('.pop >> text=CSVで書き出す');
  await p.waitForFunction(() => window.saved);
  A.equal(await ev(() => calls.at(-1)), 'save_file um982_x.csv'); // ログと同じ名前
  A.match(await ev(() => saved), /^\ufeffUTC,/);
  await cut();
  await ev(() => { window.logIsSim = true; });
  await ev(() => APP.act('logOpen'));
  await p.waitForFunction(() => APP.link.state === 'open');
  await pass(150);
  A.equal(await text('fake'), '再生　擬似UM982');
  await cut();
  await pass(150);
  A.equal(await text('fake'), '再生　擬似UM982'); // 残っている値は，まだ偽
});
test('ログが終わったら，診断は「再生終了」で，赤くしない．値は3秒で消え，はじめから再生すれば戻る', async () => {
  await ev(() => { window.logIsSim = false; APP.act('logOpen'); });
  await p.waitForFunction(() => APP.src && APP.src.kind === 'log' && APP.link.state === 'open');
  const lat = p.locator('#p-nav [data-help="nav.lat"] td').first(), rows = () => p.locator('#diag tr').evaluateAll((a) => a.slice(1).map((r) => [...r.children].slice(1).map((c) => c.textContent)));
  await ev(() => logs.at(-1).onLines([gga()], 5000));
  await pass(150);
  A.equal(await lat.textContent(), '35.29519280');
  await ev(() => { const s = logs.at(-1); s.state.ended = true; s.state.playing = false; s.onLines([], 5050); });
  await pass(250);
  A.deepEqual(await ev(() => [APP.link.state, APP.link.ended, APP.t]), ['closed', true, 5050]); // 時計を進めるのは受信元だけ
  A.deepEqual(await rows(), [['—', '再生終了'], ...Array(5).fill(['—', ''])]);
  A.deepEqual([await p.locator('#s-diag').isVisible(), await text('port'), await text('paused'), await text('fake')], [false, 'um982_x.log', '再生終了', '再生']);
  A.equal(await lat.textContent(), '35.29519280');
  await ev(() => logs.at(-1).onLines([], 8000));
  await pass(150);
  A.equal(await lat.textContent(), '—');
  A.equal(await ev(() => APP.can('csv')), true);
  await ev(() => { logs.at(-1).did.length = 0; });
  await p.keyboard.press('Space');
  A.deepEqual(await ev(() => [logs.at(-1).did, APP.link.state, APP.link.ended]), [['seek 0 0', 'resume'], 'open', false]);
  await pass(150);
  A.equal((await rows())[0][1], '受信待ち');
  await ev(() => { logs.at(-1).state.ended = true; });
  await pass(150);
  await p.keyboard.press('F2'); // 終わったログを閉じる
  await p.waitForFunction(() => !APP.src);
  await pass(150);
  A.deepEqual([await ev(() => [APP.link.state, APP.link.ended]), (await rows())[0][1], await text('port')], [['closed', false], '未接続', '未接続']);
});
test('記録：つないでいるときだけ．始めたら版を聞く', async () => {
  await connect();
  A.equal(await p.locator('[data-help="tool.record"]').isDisabled(), true); // まだ描き直していない
  await pass(150);
  await ev(() => { last().sent.length = 0; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => last().sent.length);
  A.deepEqual(await ev(() => [calls.at(-1), last().sent]), ['record true', ['VERSIONA']]);
  await ev(() => poll([], 50, { rec: { on: true, path: 'C:/log/a.log', bytes: 12345 } }));
  await pass(110);
  A.equal(await text('rec'), '記録 12.3 kB');
  // F3で止めずに終わったときも，置き場所を知らせる．切断，ログを開く，初期化のあとのつなぎ直し
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'closed' && !APP.src);
  await ev(() => poll([]));
  const at = await clock(); // 時計を進める前に読む．進めてからでは，秒が変わっていることがある
  await pass(110);
  A.deepEqual([await recCell(), await text('say')], [[`記録終了 ${at}`, 'x'], '保存　C:/log/a.log']); // 利用者が「記録停止」で止めたのでなければ，注意の色
  // 書けなくなって止まったときは，保存とは言わない
  await connect();
  await pass(3000);
  await ev(() => { APP.say(''); poll([], 50, { rec: { on: true, path: 'C:/log/b.log', bytes: 1 } }); poll([], 50, { error: '記録を止めました．空き容量なし' }); });
  const full = await clock();
  await pass(110);
  A.deepEqual([await text('say'), await text('port'), await recCell()], ['', '記録を止めました．空き容量なし', [`記録終了 ${full}`, 'x']]);
  A.notEqual(full, at);
});
test('記録のファイルごとに，版の行が入るまで聞く．分かれたときも，黙っているうちに始めたときも', async () => {
  const sent = () => ev(() => last().sent.splice(0)), rec = (path, lines = [], ms = 50) => ev(([path, lines, ms]) => poll(lines === 'ver' ? [ver('SIM-ESP32')] : lines, ms, { rec: { on: !!path, path, bytes: 1 } }), [path, lines, ms]);
  const g = await ev(() => gga());
  await ev(() => poll([ver('SIM-ESP32')])); // 版はもう分かっている
  await sent();
  await ev(() => { api.record = async (on) => { calls.push('record ' + on); return { ok: true, path: 'C:/log/c1.log', bytes: 0, error: '' }; }; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => last().sent.length);
  for (let i = 0; i < 70; i++) { await rec('C:/log/c1.log'); await pass(50); } // 3.5秒，黙っている．聞いても届かない
  A.deepEqual(await sent(), ['VERSIONA']);
  await rec('C:/log/c1.log', [g]); // 話し始めた
  await pass(110);
  A.deepEqual(await sent(), ['VERSIONA']);
  for (let i = 0; i < 50; i++) { await rec('C:/log/c1.log', [g]); await pass(50); }
  A.deepEqual(await sent(), []);
  for (let i = 0; i < 20; i++) { await rec('C:/log/c1.log', [g]); await pass(50); }
  A.deepEqual(await sent(), ['VERSIONA']); // 3秒おき
  await rec('C:/log/c1.log', 'ver');
  for (let i = 0; i < 80; i++) { await rec('C:/log/c1.log', [g]); await pass(50); }
  A.deepEqual(await sent(), []);
  await rec('C:/log/c2.log', [g]); // 90 MBを超えて，次のファイルに分かれた
  await pass(110);
  A.deepEqual(await sent(), ['VERSIONA']);
  // 版の行を待ってから終える．来なければ1秒
  await ev(() => { calls.length = 0; });
  await p.keyboard.press('F3');
  await pass(300);
  A.deepEqual(await ev(() => calls), []);
  await rec('C:/log/c2.log', 'ver');
  await pass(50);
  await settle();
  A.deepEqual(await ev(() => calls), ['record false']);
  await rec('');
  await pass(110);
});
test('分かれた直後に記録を止めても，新しいファイルに版の行が入ってから終える', async () => {
  const rec = (name, ver) => ev(([name, v]) => poll([v ? ver('SIM-ESP32') : gga()], 50, { rec: { on: true, path: `C:/log/${name}.log`, bytes: 1 } }), [name, ver]);
  await ev(() => { calls.length = 0; api.record = async (on) => { calls.push('record ' + on); return { ok: true, path: on ? 'C:/log/d1.log' : 'C:/log/d2.log', bytes: 0, error: '' }; }; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length);
  await rec('d1', true);
  await pass(110);
  await ev(() => { calls.length = 0; last().sent.length = 0; });
  await p.keyboard.press('F3'); // もう分かれているが，画面はまだ知らない
  await pass(40);
  A.deepEqual(await ev(() => calls), []);
  for (let i = 0; i < 4; i++) { await rec('d2'); await pass(50); }
  A.deepEqual(await ev(() => [calls, last().sent]), [[], ['VERSIONA']]);
  await rec('d2', true);
  await pass(50);
  await settle();
  A.deepEqual(await ev(() => calls), ['record false']);
  await ev(() => poll());
  await pass(110);
});
/* 混んだPCの通し試験で見つけた：聞き直すのは3秒おきで，止めるときに待つのは1秒まで．順番が来る前に，版の行のないまま終えていた */
test('黙っているうちに始めた記録を，話し始めてすぐ止めても，版の行が入ってから終える', async () => {
  const rec = (line) => ev((line) => poll(line ? [line === 'ver' ? ver('SIM-ESP32') : gga()] : [], 50, { rec: { on: true, path: 'C:/log/g1.log', bytes: 1 } }), line);
  await ev(() => { calls.length = 0; api.record = async (on) => { calls.push('record ' + on); return { ok: true, path: 'C:/log/g1.log', bytes: 0, error: '' }; }; });
  for (let i = 0; i < 70; i++) { await ev(() => poll()); await pass(50); } // 3.5秒，黙っている
  await ev(() => { last().sent.length = 0; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length);
  for (let i = 0; i < 20; i++) { await rec(); await pass(50); } // 1秒．聞いても届かない
  A.deepEqual(await ev(() => [calls.splice(0), last().sent.splice(0)]), [['record true'], ['VERSIONA']]);
  await rec('gga'); // 話し始めた
  await p.keyboard.press('F3');
  for (let i = 0; i < 8; i++) { await rec('gga'); await pass(50); await settle(); }
  A.deepEqual(await ev(() => [calls, last().sent]), [[], ['VERSIONA']]);
  await rec('ver');
  await pass(50);
  await settle();
  A.deepEqual(await ev(() => calls), ['record false']);
  await ev(() => poll());
  await pass(110);
});
test('記録を止める待ちの間は，次の「記録」を受け付けない．すぐあとに始めた記録を，止めてしまわないように', async () => {
  const run = async (name, n, ver) => { for (let i = 0; i < n; i++) { await ev(([name, v]) => poll([v ? ver('SIM-ESP32') : gga()], 50, { rec: { on: !!name, path: name && `C:/log/${name}.log`, bytes: 1 } }), [name, ver]); await pass(50); await settle(); } };
  const did = () => ev(() => calls);
  await ev(() => { calls.length = 0; api.record = async (on) => { calls.push('record ' + on); return { ok: true, path: 'C:/log/e.log', bytes: 0, error: '' }; }; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length);
  await run('e1', 3); // 版の行は，まだ届かない
  await p.keyboard.press('F3');
  await run('e1', 12);
  A.deepEqual([await did(), await p.locator('[data-help="tool.record"]').isDisabled()], [['record true'], true]);
  await p.keyboard.press('F3'); // 待っている間に，もう1度
  await run('e1', 3);
  A.equal(await text('say'), '記録　停止中');
  await run('e1', 12);
  A.deepEqual(await did(), ['record true', 'record false']);
  await run('', 3);
  await p.keyboard.press('F3'); // すぐ，次の記録を始める
  await run('e2', 40);
  A.deepEqual(await did(), ['record true', 'record false', 'record true']);
  await run('e2', 1, true);
  await p.keyboard.press('F3');
  await run('e2', 5);
  A.deepEqual((await did()).slice(3), ['record false']);
  await run('', 3);
});
test('記録を止め終わった直後に押した「記録」は，次の poll() が届く前でも，新しい記録を始める', async () => {
  const run = async (path) => { await ev((path) => poll([ver('SIM-ESP32')], 50, { rec: { on: !!path, path, bytes: 1 } }), path); await pass(50); await settle(); };
  const did = () => ev(() => calls);
  await ev(() => { calls.length = 0; api.record = async (on) => { calls.push('record ' + on); return { ok: true, path: 'C:/log/f.log', bytes: 0, error: '' }; }; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length);
  await run('C:/log/f1.log');
  await p.keyboard.press('F3');
  for (let i = 0; i < 10 && (await did()).length < 2; i++) await run('C:/log/f1.log');
  await pass(110); // 描き直すだけ．poll() は，まだ届かない
  A.deepEqual([await did(), await text('say'), (await recCell()).map((s) => s.replace(/\d/g, '0'))], [['record true', 'record false'], '保存　C:/log/f.log', ['記録終了 00:00:00', '']]);
  await p.keyboard.press('F3'); // 止めたあとの poll() は，まだ1度も届いていない
  await settle();
  A.deepEqual(await did(), ['record true', 'record false', 'record true']);
  await run('C:/log/f2.log');
  await pass(110);
  A.match(await text('rec'), /^記録 1 B$/);
  await p.keyboard.press('F3');
  for (let i = 0; i < 10 && (await did()).length < 4; i++) await run('C:/log/f2.log');
  A.deepEqual((await did()).slice(3), ['record false']);
  await run('');
});
test('始める命令の返事より先に「記録中」が届いても，止めたあとの「保存」は1度だけで，最後のファイルの場所', async () => {
  const run = async (path) => { await ev((path) => poll([ver('SIM-ESP32')], 50, { rec: { on: !!path, path, bytes: 1 } }), path); await pass(50); await settle(); };
  await ev(() => { calls.length = 0; api.record = (on) => { calls.push('record ' + on); return new Promise((r) => { window.letGo = (path) => r({ ok: true, path, bytes: 1, error: '' }); }); }; });
  await p.keyboard.press('F3');
  await p.waitForFunction(() => calls.length);
  await run('C:/log/k1.log');
  await ev(() => letGo('C:/log/k1.log'));
  await run('C:/log/k1.log');
  await run('C:/log/k2.log'); // 90 MBを超えて分かれた
  await p.keyboard.press('F3');
  for (let i = 0; i < 10 && await ev(() => calls.length) < 2; i++) await run('C:/log/k2.log');
  await ev(() => letGo('C:/log/k2.log'));
  await settle();
  await pass(7000); // 知らせが消えるまで
  A.equal(await text('say'), '');
  await run('');
  await run('');
  await pass(110);
  A.deepEqual([await text('say'), (await recCell())[0].slice(0, 5)], ['', '記録終了 ']);
});
test('記録が終わったこと：次に記録を始めるまで，何をしても出し続ける．止めたときより前に聞いた結果で，戻らない', async () => {
  const on = (path, more = {}) => ev(([path, more]) => poll([ver('SIM-ESP32')], 50, { rec: { on: true, path, bytes: 1 }, ...more }), [path, more]);
  const start = async (path) => { await ev((path) => { api.record = async (on) => { calls.push('record ' + on); return { ok: true, path, bytes: 0, error: '' }; }; }, path); await p.keyboard.press('F3'); await settle(); await on(path); await pass(110); };
  const stop = async (path, more) => { const n = await ev(() => calls.length); await p.keyboard.press('F3'); for (let i = 0; i < 10 && await ev(() => calls.length) === n; i++) { await on(path, more); await pass(50); await settle(); } };
  await start('C:/log/g.log');
  A.deepEqual(await recCell(), ['記録 1 B', '']);
  await pass(1000 - await ev(() => Date.now() % 1000)); // 秒の始めから止める．終わってから時刻を読むまでの間（1秒より短い）に，秒が変わらないように
  await stop('C:/log/g.log');
  const want = [`記録終了 ${await clock()}`, ''];
  await pass(110);
  A.deepEqual([await recCell(), await text('say')], [want, '保存　C:/log/g.log']);
  await on('C:/log/g.log'); // 止める前に聞いた結果が，あとから届いた
  await pass(110);
  A.deepEqual(await recCell(), want);
  A.equal(await ev(() => APP.rec.on), false);
  await ev(() => poll());
  await pass(10000);
  A.deepEqual([await recCell(), await text('say')], [want, '']); // 知らせは消えても，残る
  await p.keyboard.press('Space');
  await pass(110);
  A.deepEqual(await recCell(), want);
  await p.keyboard.press('Space');
  await cut();
  await ev(() => poll());
  await pass(110);
  A.deepEqual(await recCell(), want);
  await ev(() => APP.act('logOpen'));
  await p.waitForFunction(() => APP.link.kind === 'log' && APP.link.state === 'open');
  await pass(110);
  A.deepEqual(await recCell(), want);
  await cut();
  await connect();
  await pass(110);
  // 始められなかったら，残る．始まったら，消える
  await ev(() => { api.record = async () => ({ ok: false, path: '', bytes: 0, error: '記録できません．権限なし' }); });
  await p.keyboard.press('F3');
  await settle();
  await pass(110);
  A.deepEqual([await recCell(), await text('say')], [want, '記録できません．権限なし']);
  await start('C:/log/h.log');
  A.deepEqual(await recCell(), ['記録 1 B', '']);
  // 線が抜けている間に，利用者が止めた．pollの知らせがあっても，注意の色にしない
  const lost = { state: 'lost', error: 'COM3が切れました．再接続待ち' };
  await on('C:/log/h.log', lost);
  await stop('C:/log/h.log', lost);
  await ev((lost) => poll([], 50, lost), lost);
  await pass(110);
  A.deepEqual([(await recCell())[0].slice(0, 5), (await recCell())[1], await text('port')], ['記録終了 ', '', 'COM3が切れました．再接続待ち']);
  await ev(() => poll());
  // 止める命令がPythonに届いてから返るまでの間に，止まった結果が先に届いた
  await start('C:/log/i.log');
  await ev(() => { api.record = () => new Promise((r) => { window.letGo = () => r({ ok: true, path: 'C:/log/i.log', bytes: 1, error: '' }); }); window.letGo = null; });
  await p.keyboard.press('F3');
  for (let i = 0; i < 10 && !(await ev(() => !!letGo)); i++) { await on('C:/log/i.log'); await pass(50); await settle(); }
  await ev(() => poll());
  await ev(() => letGo());
  await settle();
  await pass(110);
  A.deepEqual([(await recCell())[0].slice(0, 5), (await recCell())[1]], ['記録終了 ', '']);
  // 止めるのを待っている間（1秒まで）に切断したら，利用者が止めたのではない
  await start('C:/log/j.log');
  await ev(() => { api.record = async () => ({ ok: true, path: '', bytes: 0, error: '' }); });
  await p.keyboard.press('F3');
  await ev(() => { poll(); poll(); });
  for (let i = 0; i < 5; i++) { await ev(() => poll()); await pass(50); await settle(); }
  await pass(110);
  A.deepEqual([(await recCell())[0].slice(0, 5), (await recCell())[1]], ['記録終了 ', 'x']);
});
test('始めた直後に書けなくなり，記録中と一度も聞かないうちに終わっても，終わったことを出す．始める前に聞いた結果では出さない', async () => {
  const begin = async (path) => { await ev((path) => { api.record = async () => ({ ok: true, path, bytes: 0, error: '' }); }, path); await p.keyboard.press('F3'); await settle(); };
  await ev(() => APP.say(''));
  await begin('C:/log/l.log');
  await ev(() => poll()); // 始める前に聞いた結果が，あとから届いた
  await pass(110);
  A.deepEqual(await recCell(), ['', '']);
  await ev(() => poll([], 50, { rec: { on: true, path: 'C:/log/l.log', bytes: 1 } }));
  await pass(110);
  A.deepEqual([await recCell(), await text('say')], [['記録 1 B', ''], '']);
  await ev(() => { poll(); APP.say(''); });
  await begin('C:/log/m.log');
  const full = { error: '記録を止めました．空き容量なし' };
  await ev((full) => { poll([], 50, full); poll([], 50, full); }, full);
  const at = await clock();
  await pass(110);
  A.deepEqual([await recCell(), await text('port')], [[`記録終了 ${at}`, 'x'], full.error]);
  await ev((full) => poll([], 50, full), full);
  await pass(3000);
  A.deepEqual(await recCell(), [`記録終了 ${at}`, 'x']);
  await ev(() => poll());
});
test('記録が終わった時刻は，UTCでなく，PCの時計の時刻', async () => {
  const s = await p.context().newCDPSession(p);
  await s.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
  await ev(() => { poll([], 50, { rec: { on: true, path: 'C:/log/k.log', bytes: 1 } }); poll(); });
  const utc = await ev(() => Date.now()); // 時計は止まっている
  await pass(110);
  A.equal((await recCell())[0], `記録終了 ${new Date(utc + 9 * 3600e3).toISOString().slice(11, 19)}`); // 日本は，UTCより9時間先
  await s.send('Emulation.setTimezoneOverride', { timezoneId: '' });
  await s.detach();
});
test('今の設定を読む：つないでいるポートが分かるまで，出力の「今の値」を出さない', async () => {
  const now = () => p.locator('#config [data-help="config.GPGGA"] td').nth(1).textContent(), steps = async (n) => { for (let i = 0; i < n; i++) { await pass(50); await settle(); } };
  await ev(() => { APP.act('layout', 'conf'); });
  for (const [answer, before, want] of [ // 一覧にあるのは，つないでいないCOM2の出力だけ
    [['<LOGLIST COM1 11 89.000000 FINE 2451 51547000.000000 0 18 11', '<\t1', '<\tGPGGA COM2 0.1'], 'OK', '出さない'],
    [[], 'PARSING FAILD NO MATCHING FUNC  LOGLIST', '10'], // 断る版では，決められない．docs/OPEN.md
  ]) {
    await cut();
    await connect();
    await ev(() => { last().sent.length = 0; window.board = (t) => { if (t !== 'LOGLIST') setTimeout(() => poll([UM.reply(`$command,${t},response: OK`), ...(t === 'UNILOGLIST' ? ['#UNILOGLIST,89,GPS,FINE,2451,51547000,0,0,18,11;', '1', 'GPGGA COM2 0.1'] : [])]), 10); }; APP.act('read'); });
    for (let i = 0; i < 40 && (await ev(() => last().sent.at(-1))) !== 'LOGLIST'; i++) await steps(1);
    await steps(4);
    A.deepEqual([await ev(() => last().sent.at(-1)), await now()], ['LOGLIST', '—']);
    A.deepEqual([await ev(() => APP.can('configSave')), await p.locator('[data-help="config.save"]').isDisabled()], [false, true]); // 値のそろわないファイルを作らせない
    await ev(([text, lines]) => poll([UM.reply(`$command,LOGLIST,response: ${text}`), ...lines]), [before, answer]);
    await steps(4); // 断られたら，そこで待つのをやめる
    A.deepEqual([await now(), await p.locator('[data-help="config.save"]').isDisabled()], [want, false]);
  }
  await ev(() => { window.board = null; APP.act('layout', 'std'); });
});
test('run：1つずつ送り，返事を待つ．返事がなければ1秒で次へ．同時に呼んでも混ざらない', async () => {
  await ev(() => { last().sent.length = 0; window.board = (t) => { if (t !== 'B') setTimeout(() => poll([UM.reply(`$command,${t},response: ${t === 'C' ? 'PARSING FAILD' : 'OK'}`)]), 60); }; window.out = null; Promise.all([APP.run(['A', 'B']), APP.run(['C'])]).then((r) => { out = r; }); });
  await pass(50);
  A.deepEqual(await ev(() => last().sent), ['A']);
  for (let i = 0; i < 12; i++) { await pass(50); await settle(); }
  A.deepEqual(await ev(() => last().sent), ['A', 'B']);
  for (let i = 0; i < 30; i++) { await pass(50); await settle(); }
  A.deepEqual(await ev(() => out), [[{ cmd: 'A', ok: true, text: 'OK' }, { cmd: 'B', ok: false, text: '返事なし' }], [{ cmd: 'C', ok: false, text: 'PARSING FAILD' }]]);
});
/* 再起動する基板のまね．OKを返して黙り，quiet ms後から答える */
const boardOf = (quiet, fw = 'R4.10') => ev(([ms, fw]) => { poll([ver(fw)]); last().sent.length = 0; window.dead = 0; window.board = (t) => { const now = performance.now(); if (now < dead) return; setTimeout(() => poll([UM.reply(`$command,${t},response: OK`), ...(t === 'VERSIONA' ? [ver(fw)] : [])]), 30); if (/RESET/.test(t)) dead = now + ms; }; }, [quiet, fw]);
const steps = async (n) => { for (let i = 0; i < n; i++) { await pass(100); await settle(); } };
test('再起動：版の行が来るまで，次の命令を送らない', async () => {
  await boardOf(3500);
  await ev(() => { window.out = null; APP.run(['RESET', 'MODE']).then((r) => { out = r; }); });
  await steps(9);
  A.deepEqual(await ev(() => last().sent), ['RESET']);
  await steps(24); // 約3.3秒
  A.deepEqual([...new Set(await ev(() => last().sent.slice(1)))], ['VERSIONA']);
  await steps(20);
  A.equal(await ev(() => last().sent.at(-1)), 'MODE');
  A.deepEqual(await ev(() => out), [{ cmd: 'RESET', ok: true, text: 'OK' }, { cmd: 'MODE', ok: true, text: 'OK' }]);
});
test('再起動：15秒戻らなければ，残りを送らずに「応答なし」', async () => {
  await boardOf(1e9);
  await ev(() => { window.out = null; APP.run(['RESET', 'MODE']).then((r) => { out = r; }); });
  await steps(140);
  A.equal(await ev(() => out), null);
  await steps(25);
  A.deepEqual(await ev(() => [out, last().sent.includes('MODE')]), [[{ cmd: 'RESET', ok: false, text: '応答なし' }, { cmd: 'MODE', ok: false, text: '応答なし' }], false]);
});
test('初期化（FRESET）：115200でつなぎ直してから続ける．擬似の表示は消えない', async () => {
  await ev(() => { window.auto = true; });
  await boardOf(2000, 'SIM-ESP32');
  await ev(() => { window.out = null; APP.run(['FRESET', 'MODE']).then((r) => { out = r; }); });
  await steps(5);
  await pass(150);
  A.deepEqual(await ev(() => calls), ['close COM3', 'open COM3 115200']);
  A.equal(await text('fake'), '擬似UM982');
  await steps(45);
  A.deepEqual(await ev(() => out), [{ cmd: 'FRESET', ok: true, text: 'OK' }, { cmd: 'MODE', ok: true, text: 'OK' }]);
  A.equal(await ev(() => links.at(-2).sent.includes('MODE')), false);
  A.equal(await ev(() => last().sent.at(-1)), 'MODE');
});
test('初期化（FRESET）：115200以外でつないでいれば，つなぎ直しで記録が終わる．終わったことは，初期化が済んでも残る', async () => {
  await cut();
  await connect(); // 230400
  await ev(() => { window.auto = true; calls.length = 0; });
  await boardOf(2000, 'SIM-ESP32');
  A.equal((await link()).baud, 230400);
  await ev(() => { window.kept = { on: true, path: 'C:/log/h.log', bytes: 1 }; window.realPoll = window.poll; window.poll = (lines, ms, more) => { if (calls.includes('close COM3')) kept = { on: false, path: '', bytes: 0 }; realPoll(lines, ms, { rec: kept, ...more }); }; }); // 閉じると，Pythonの側で記録が終わる
  await ev(() => poll());
  await pass(110);
  A.match((await recCell())[0], /^記録 1 B$/);
  await ev(() => { window.out = null; APP.order('初期化', ['FRESET', 'MODE']).then((r) => { out = r; }); });
  await steps(5);
  await pass(150);
  A.deepEqual(await ev(() => calls), ['close COM3', 'open COM3 115200']);
  const [said, look] = await recCell();
  A.match(said, /^記録終了 \d\d:\d\d:\d\d$/);
  A.equal(look, 'x');
  await steps(45);
  A.deepEqual(await ev(() => out.map((r) => r.ok)), [true, true]);
  A.equal(await text('say'), '初期化　OK'); // 「保存　場所」は，この知らせに替わっている
  await steps(200); // 10秒
  A.deepEqual([await recCell(), await text('say')], [[said, 'x'], '']);
  await ev(() => { window.poll = realPoll; });
});
test('送っている途中で切ったら，残りは別の基板へ送らない', async () => {
  await ev(() => { window.board = null; window.out = null; last().sent.length = 0; APP.run(['A', 'B', 'C']).then((r) => { out = r; }); });
  await steps(1);
  await cut();
  await connect();
  await steps(30);
  A.deepEqual(await ev(() => out.map((r) => r.ok)), [false, false, false]);
  A.ok(!(await ev(() => last().sent)).some((c) => /^[ABC]$/.test(c)));
});
test('続けて送った命令は，前の送信が終わってから渡す．切ったら，待っていた分は送らない', async () => { // pywebviewは呼び出しごとにスレッドを作るので，同時に渡すと順が入れ替わる
  await ev(() => { window.board = null; window.out = null; window.late = []; const s = last(); s.sent.length = 0; s.send = (t) => { s.sent.push(t); return new Promise((r) => late.push(() => r({ ok: true, error: '' }))); }; Promise.all(['A', 'B', 'C'].map((c) => APP.send(c))).then((r) => { out = r.map((x) => [x.ok, x.error]); }); });
  await settle();
  A.deepEqual(await ev(() => last().sent), ['A']);
  await ev(() => late.shift()());
  await settle();
  A.deepEqual(await ev(() => last().sent), ['A', 'B']);
  await cut();
  await connect();
  A.equal((await ev(() => late.length)), 1);
  await ev(() => { APP.send('D'); }); // 前の基板への送信が終わらなくても，次の基板へは送れる
  await settle();
  A.equal(await ev(() => last().sent.at(-1)), 'D');
  await ev(() => late.shift()());
  await settle();
  A.deepEqual(await ev(() => out), [[true, ''], [true, ''], [false, '切断']]);
  A.deepEqual(await ev(() => [links.at(-2).sent, last().sent.includes('C'), APP.rx.raw.some((r) => r.kind === 'er')]), [['A', 'B'], false, false]);
});
test('切ってすぐつなぐ：前の停止が終わってから開く', async () => {
  await ev(() => { window.slow = 300; calls.length = 0; window.auto = true; });
  await p.keyboard.press('F2');
  await p.keyboard.press('F2');
  await steps(2);
  A.deepEqual(await ev(() => calls), []);
  await steps(4);
  A.deepEqual(await ev(() => calls), ['close COM3', 'open COM3 auto']);
  A.equal((await link()).state, 'open');
  await ev(() => { window.slow = 0; });
});
test('接続をやめたあとに「始まった」という返事が届いても，つながったことにしない．命令も送らない', async () => {
  await cut();
  const now = () => ev(() => [APP.link.state, APP.link.error, APP.link.opens, APP.src]), opens = (await now())[2];
  await ev(() => { window.demo = SRC.demo; window.told = []; SRC.demo = () => ({ kind: 'demo', name: 'デモ', sim: true, onLines() {}, start: () => new Promise((r) => { window.begun = r; }), async stop() {}, async send(t) { told.push(t); return { ok: true, error: '' }; } }); APP.act('port', { demo: true }); });
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'opening' && window.begun);
  await p.keyboard.press('F2');
  await ev(() => begun({ ok: true, error: '' }));
  await settle();
  A.deepEqual(await now(), ['closed', '', opens, null]);
  A.deepEqual(await ev(() => told), []);
  await ev(() => { SRC.demo = demo; APP.act('port', { device: 'COM3', name: 'USB-SERIAL CH340 (COM3)', id: 'A' }); });
  await pass(150);
});
test('やめた接続の返事が遅れて届いても，その理由を出さない．次の接続は，返事を待ってから開く', async () => {
  await cut();
  await ev(() => { window.auto = false; calls.length = 0; });
  await p.keyboard.press('F2');
  await p.waitForFunction(() => APP.link.state === 'opening');
  await ev(() => { const s = last(), done = s.done; window.tardy = () => done({ ok: false, baud: null, error: 'COM3を開けません' }); s.done = null; }); // 止めても，まだ返事が来ない
  await p.keyboard.press('F2');
  await settle();
  const seen = await ev(async () => { const all = []; tardy(); for (let i = 0; i < 20; i++) { await null; all.push(APP.link.state + APP.link.error); } return [...new Set(all)]; });
  A.deepEqual(seen, ['closed']);
  await p.keyboard.press('F2'); // もう一度．今度は，返事の前に次をつなぐ
  await p.waitForFunction(() => APP.link.state === 'opening');
  await ev(() => { const s = last(), done = s.done; window.tardy = () => done({ ok: false, baud: null, error: 'COM3を開けません' }); s.done = null; window.auto = true; });
  await p.keyboard.press('F2');
  await p.keyboard.press('F2');
  await settle();
  A.deepEqual(await ev(() => calls), ['open COM3 auto', 'close COM3', 'open COM3 auto', 'close COM3']);
  await ev(() => tardy());
  await p.waitForFunction(() => APP.link.state === 'open');
  A.deepEqual([(await link()).error, await ev(() => calls.length), await ev(() => APP.src === last())], ['', 5, true]);
  await ev(() => { window.auto = false; });
});
test('取りこぼしは，0より大きいときだけ出す．長い理由が出ても，偽データの表示は窓の中', async () => {
  await ev(() => poll([ver('SIM-ESP32')]));
  await pass(150);
  A.ok(!(await text('lines')).includes('取りこぼし'));
  await ev(() => { link.dropped = 12; link.error = 'とても長い理由'.repeat(40); poll(); APP.say('長い知らせ'.repeat(40)); });
  await pass(150);
  A.match(await text('lines'), /取りこぼし 12$/);
  const b = await p.locator('#fake').boundingBox();
  A.ok(b.x + b.width <= 1366 && b.width > 60, JSON.stringify(b));
  await ev(() => { link.dropped = 0; link.error = ''; poll(); });
});
test('静止試験と2点の差のCSVに，測ったときの受信元の名前が入る．切ったあとに書き出しても変わらない', async () => {
  const press = (id) => p.click(`[data-help="${id}"]`), head = () => ev(() => saved.split('\r\n')[0].slice(1));
  const show = (id) => ev((x) => { if (!document.querySelector('#p-' + x)?.offsetWidth) APP.act('pane', x); }, id);
  const feed = (n) => ev((k) => { for (let i = 0; i < k; i++) poll([gga()], 100); }, n);
  const write = async (id) => { await ev(() => { window.saved = null; }); await press(id); await p.waitForFunction(() => window.saved); return head(); };
  await cut();
  await show('static');
  await connect();
  await ev(() => poll([ver('R4.10Build11833')]));
  await press('static.start');
  await feed(5);
  await press('static.stop');
  A.equal(await write('static.csv'), '受信元,COM3');
  await cut();
  A.equal(await write('static.csv'), '受信元,COM3');
  await show('twopoint');
  await connect();
  for (const k of 'AB') { await press(`twopoint.start${k}`); await feed(3); await press(`twopoint.stop${k}`); }
  A.equal(await write('twopoint.csv'), '受信元,COM3');
  A.match(await ev(() => saved.split('\r\n').slice(-3).join()), /^A,3,1,35\.295192800,136\.246099367,86\.9300,0\.0000,0\.0000,0\.0000,B,3,1,/);
  // 点Bだけ，抜き差しで名前の変わった同じ基板で測り直す
  await ev(() => { link.port = 'COM9'; link.opens++; poll(); });
  await press('twopoint.startB'); await feed(2); await press('twopoint.stopB');
  A.equal(await write('twopoint.csv'), '受信元,COM3，COM9');
  await cut();
  await connect();
  await ev(() => poll([ver('SIM1.0')]));
  await press('static.start'); await feed(3); await press('static.stop');
  A.equal(await write('static.csv'), '受信元,擬似UM982');
  await cut();
  for (const [sim, want] of [[false, '受信元,um982_x.log'], [true, '受信元,um982_x.log　擬似UM982']]) {
    await ev((v) => { window.logIsSim = v; APP.act('logOpen'); }, sim);
    await p.waitForFunction(() => APP.src && APP.src.kind === 'log' && APP.link.state === 'open');
    await press('static.start');
    await ev(() => { logs.at(-1).onLines([gga()], 6e6); logs.at(-1).onLines([gga()], 6e6 + 1000); });
    await press('static.stop');
    A.equal(await write('static.csv'), want);
    await cut();
  }
});
test('静止試験：つないだ直後に始めても，前の受信元の時計で測らない．最初の行から測る', async () => {
  await ev(() => { if (!document.querySelector('#p-static')?.offsetWidth) APP.act('pane', 'static'); });
  for (const jump of [36e5, -36e5]) { // 受信元ごとに時計が違う．進んでいる方へも，戻る方へも替わる
    await cut();
    await connect();
    await p.click('[data-help="static.start"]');
    await ev((ms) => { link.now += ms; poll([gga()], 0); }, jump);
    await ev(() => { for (let i = 0; i < 4; i++) poll([gga()], 100); });
    await p.click('[data-help="static.stop"]');
    A.deepEqual(await ev(() => [document.querySelector('[data-help="static.dur"] b').textContent, ...[5, 6].map((k) => document.querySelector('#static [data-help="static.u"]').cells[k].textContent)]), ['0:00:00', '5', '0'], String(jump));
  }
});
test('終了：保存してから閉じる．画面の中の例外がない', async () => {
  await p.locator('#menu span').first().click();
  await p.click('.pop >> text=終了');
  await pass(500);
  await p.waitForFunction(() => calls.includes('quit'));
  A.deepEqual(ui.errors, []);
});
