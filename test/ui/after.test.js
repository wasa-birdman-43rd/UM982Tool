/* 受信元が変わったあと：ログの終わり，切断，つなぎ直し，別の基板．前の値や結果を，今のもののように見せない．
   統計と解析は本物．受信元（SRC）は，試験が手で進める偽物 */
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const BOOT = `
window.saved = []; window.saves = []; window.asked = []; window.reply = {}; // replyは，関数の名前ごとの返事
const ok = { ok: true, error: '' }, give = (name, value) => (reply[name] ? reply[name]() : value);
window.api = { load: async () => ({ port: { device: 'COM3', id: 'A' } }), save: async (s) => { saves.push(s); return give('save', ok); }, info: async () => ({}), poll: async () => ({}), quit: async () => ok,
  ports: async () => give('ports', [{ device: 'COM3', name: 'CH340', id: 'A' }]), record: async () => ({ ...ok, path: 'C:/a.log', bytes: 0 }), corr_open: async () => ok, corr_close: async () => ok,
  corr_list: async (c) => { asked.push(c); return give('list', { ...ok, list: [] }); },
  save_file: async (name, text) => { saved.push([name, text]); return { ...ok, path: 'C:/' + name, text: '' }; }, open_file: async () => ({ ...ok, path: 'C:/' + window.logName, text: 'x' }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
/* 基板．lineAfter の行は，試験が src.feed か src.lines で渡す．boardが偽なら，命令に答えない */
SRC.serial = (poller, port) => { const s = window.src = hand('serial', port), send = s.send; s.t = 50000; s.send = async (t) => { if (window.board) return send(t); s.sent.push(t); return ok; }; return s; };
/* ログ．終わったあとも時計は進む（source.js の log と同じ） */
SRC.log = (text, name) => { const s = window.src = Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 100, playing: true, ended: false }, pause() { s.state.playing = false; }, resume() { s.state.playing = true; }, step() {},
  seek(r) { s.state.pos = r * 100; s.state.ended = r === 1; }, async rows() { return APP.rx.rows; }, end() { Object.assign(s.state, { pos: 100, ended: true, playing: false }); }, idle(sec) { s.t += sec * 1000; s.onLines([], s.t); } }); return s; };
window.tell = (more = {}) => APP.poller.onStatus({ state: 'open', opens: 1, port: 'COM3', baud: 115200, error: '', dropped: 0, now: src.t, rec: { on: false, path: '', bytes: 0 }, corr: { state: 'closed', error: '' }, ...more });
window.version = (fw) => UM.uni('VERSIONA,89,GPS,FINE,2451,51547000,0,0,18,11;UM982,' + fw + ',-,-,-,2026/12/27');
window.gga = (sec, min = '17.70', alt = '86.0') => UM.nmea('GNGGA,0300' + String(sec).padStart(2, '0') + '.00,35' + min + ',N,13614.76596200,E,1,27,0.6,' + alt + ',M,37.1,M,,');
window.logName = 'um982_20261228_065538.log';
APP.boot({ api });`;
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: BOOT }); p = ui.page; await p.waitForFunction(() => APP.poller); });
after(() => ui.close());
beforeEach(async () => { await ev(async () => { window.board = true; reply = {}; while (APP.src) { APP.act('connect'); await new Promise((r) => setTimeout(r, 20)); } }); });
const ev = (fn, arg) => p.evaluate(fn, arg);
const until = async (what, fn) => { for (let i = 0; i < 80; i++) { if (await fn()) return; await sleep(50); } A.fail(what); };
const press = (id) => p.click(`[data-help="${id}"]`);
const said = () => p.locator('#s-say').textContent();
const fake = () => p.locator('#fake').textContent();
const link = async () => { await ev(() => APP.act('connect')); await until('接続', () => ev(() => APP.link.state === 'open')); };
const cut = async () => { await ev(() => APP.act('connect')); await until('切断', () => ev(() => APP.link.state === 'closed' && !APP.src)); };
const openLog = async (name = 'a.log') => { await ev((x) => { window.logName = x; APP.act('logOpen'); }, name); await until('ログ', () => ev((x) => APP.link.name === x && APP.link.state === 'open', name)); };
/* 静止試験の [経過時間，方位の点数，方位の欠落，東西の点数，東西の欠落] */
const still = () => p.evaluate(() => { const c = (k, i) => document.querySelector(`#static [data-help="static.${k}"]`).children[i].textContent; return [document.querySelector('[data-help="static.dur"] b').textContent, c('hdg', 5), c('hdg', 6), c('e', 5), c('e', 6)]; });
const cell = (id, i = 1) => p.locator(`#p-twopoint [data-help="twopoint.${id}"] td`).nth(i).textContent();
const csv = async (id) => { await press(id); await until('保存', () => ev(() => saved.length)); return ev(() => saved.pop()); };
const both = () => ev(() => { APP.act('layout', 'head'); APP.act('show', 'static'); APP.act('show', 'twopoint'); });

/* ---- 静止試験と2点の差が終わるとき ---- */
// 60秒ぶんの行：UNIHEADINGAは10 Hz，GGAは5 Hz．経過は，押してから最後の行まで．点の間は抜けていない
test('静止試験：ログが終わったら，そこで終わる．10分たっても，経過時間も欠落も増えない', async () => {
  await both();
  await openLog();
  await ev(() => { src.feed('ok', 1); src.lines([]); });
  await press('static.start');
  await ev(() => { src.feed('ok', 60); src.end(); });
  await until('終わり', () => ev(() => APP.link.ended));
  await ev(() => src.idle(600));
  await sleep(1200);
  A.deepEqual(await still(), ['0:01:00', '600', '0', '300', '0']);
  A.equal(await p.locator('[data-help="static.stop"]').isDisabled(), true);
  const [, text] = await csv('static.csv');
  const row = text.split('\r\n').find((l) => l.startsWith('方位')).split(',');
  A.deepEqual([row[2], row[6], row[7]], ['600', '0', '60.0']); // 点数，欠落，経過時間
});
test('静止試験：「切断」で終わる．そのあと10分たっても変わらない', async () => {
  await both();
  await link();
  await ev(() => { src.feed('ok', 1); src.lines([]); });
  await press('static.start');
  await ev(() => src.feed('ok', 60));
  await cut();
  await sleep(150);
  A.equal(await said(), '静止試験　停止');
  await ev(() => { APP.t += 600e3; });
  await sleep(1200);
  A.deepEqual(await still(), ['0:01:00', '600', '0', '300', '0']);
});
test('静止試験：通信が途切れても続き，欠落に数える', async () => {
  await both();
  await link();
  await ev(() => { src.feed('ok', 1); src.lines([]); });
  await press('static.start');
  await ev(() => { src.feed('ok', 20); tell({ state: 'lost', opens: 1 }); for (let i = 0; i < 200; i++) { src.machine.step(0.05); src.lines([]); } tell({ opens: 2 }); src.feed('ok', 30); });
  await until('続き', async () => (await still())[0] === '0:01:00');
  await press('static.stop');
  // 10秒の間に届くはずだったのは，10 Hzで100回，5 Hzで50回．前後の1周期ずつは数え方で1回ずれる
  const [, n, miss, m, lack] = (await still()).map((x, i) => (i ? +x : x));
  A.deepEqual([n, m], [500, 250]);
  A.ok(Math.abs(miss - 100) <= 1 && Math.abs(lack - 50) <= 1, `${miss} ${lack}`);
});
test('静止試験と2点の差：終わったログで「開始」を押してから「再生」すると，初めの行から測る', async () => {
  await both();
  await openLog();
  await ev(() => { src.feed('ok', 5); src.end(); });
  await until('終わり', () => ev(() => APP.link.ended));
  await press('static.start');
  await press('twopoint.startA');
  await ev(() => src.idle(30)); // 迷っている間は，測った時間に入れない
  await sleep(1200);
  A.equal((await still())[0], '0:00:00');
  await ev(() => { APP.act('play'); src.idle(7); src.feed('ok', 10); });
  await until('測る', async () => (await still())[0] === '0:00:10' || (await still())[0] === '0:00:09');
  A.deepEqual((await still()).slice(1), ['100', '0', '50', '0']);
  await until('点A', async () => (await cell('count')) === '50');
  A.equal(await p.locator('[data-help="twopoint.stopA"]').isDisabled(), false);
  // 1点でもたまっていれば，位置を移すと終わる．前の行と混ぜない
  await ev(() => APP.act('seek', 0.5));
  await sleep(150);
  A.match(await said(), /^(静止試験|2点の差)　停止$/);
  A.deepEqual([await p.locator('[data-help="static.stop"]').isDisabled(), await p.locator('[data-help="twopoint.stopA"]').isDisabled(), (await still())[1], await cell('count')], [true, true, '100', '50']);
});
test('2点の差：ログの終わりと「切断」で，測っている点が終わる', async () => {
  await both();
  await openLog();
  await press('twopoint.startA');
  await ev(() => { src.feed('ok', 5); src.end(); });
  await until('終わり', () => ev(() => APP.link.ended));
  await sleep(150);
  A.deepEqual([await p.locator('[data-help="twopoint.stopA"]').isDisabled(), await cell('count')], [true, '25']);
  await cut(); // ログを閉じる
  await link();
  await press('twopoint.startB');
  await ev(() => src.feed('ok', 2));
  await cut();
  await sleep(150);
  A.deepEqual([await p.locator('[data-help="twopoint.stopB"]').isDisabled(), await cell('count', 2)], [true, '10']);
});

/* ---- 結果の受信元 ---- */
test('擬似UM982で測った結果は，版の分からない基板につないだあとも，擬似だと分かる', async () => {
  await both();
  await link();
  await ev(() => { APP.send('VERSIONA'); src.feed('ok', 1); });
  await until('擬似', async () => (await fake()) === '擬似UM982');
  await press('static.start');
  await press('twopoint.startA');
  await ev(() => src.feed('ok', 5));
  await press('static.stop');
  await press('twopoint.stopA');
  await press('twopoint.startB');
  await ev(() => src.feed('ok', 5));
  await press('twopoint.stopB');
  const mark = (id) => p.locator(`#p-${id} .bar .x`).evaluateAll((a) => a.filter((n) => n.getClientRects().length).map((n) => n.textContent));
  A.deepEqual([await mark('static'), await mark('twopoint')], [[], []]); // ステータスバーに出ている間は，2つ出さない
  await cut();
  await ev(() => { window.board = false; });
  await link();
  await ev(() => src.lines([gga(1), gga(2)]));
  await until('消えた', async () => (await fake()) === '');
  A.deepEqual([(await still())[1], await mark('static'), await mark('twopoint')], ['50', ['擬似UM982'], ['擬似UM982']]);
  const names = [(await csv('static.csv'))[0], (await csv('twopoint.csv'))[0]];
  A.match(names[0], /^um982_static_\d{8}_\d{6}_sim\.csv$/);
  A.match(names[1], /^um982_twopoint_\d{8}_\d{6}_sim\.csv$/);
  // 本物の版が分かったら，前の結果は捨てる
  await ev(() => src.lines([version('R4.10Build11833')]));
  await until('捨てた', async () => (await still())[0] === '—');
  A.deepEqual([await mark('static'), await mark('twopoint'), await cell('count')], [[], [], '—']);
});
test('つないだ直後に始めた測定は，あとから前と違う種類の基板だと分かっても続く．途切れて別の基板に替わったら捨てる', async () => {
  await both();
  await ev(() => { window.board = false; }); // 版は，下で渡すものだけ
  await link();
  await ev(() => { tell({ opens: 1 }); src.feed('ok', 1); src.lines([version('R4.10Build11833')]); }); // 前は本物
  await cut();
  await link();
  await ev(() => { tell({ opens: 2 }); src.feed('ok', 1); src.lines([]); });
  await press('static.start');
  await press('twopoint.startA');
  await ev(() => { src.feed('ok', 5); src.lines([version('SIM-ESP32')]); src.feed('ok', 5); });
  await until('擬似', async () => (await fake()) === '擬似UM982');
  await press('static.stop');
  await press('twopoint.stopA');
  A.deepEqual([await still(), await cell('count')], [['0:00:10', '100', '0', '50', '0'], '50']);
  await press('static.start');
  await press('twopoint.startB');
  await ev(() => { src.feed('ok', 5); tell({ opens: 2, state: 'lost' }); src.lines([], 1000); tell({ opens: 3 }); src.feed('ok', 1); src.lines([version('R4.10Build11833')]); });
  await until('捨てた', async () => (await still())[0] === '—');
  A.deepEqual([await cell('count'), await cell('count', 2)], ['—', '—']);
});
test('つないでいる間に，擬似UM982と本物の配線だけを替えたら，版の行が届いた時点で，静止試験と2点の差を捨てる', async () => {
  await both();
  await ev(() => { window.board = false; });
  for (const [i, [from, to, stop]] of [['SIM-ESP32', 'R4.10Build11833', true], ['SIM-ESP32', 'R4.10Build11833', false], ['R4.10Build11833', 'SIM-ESP32', true]].entries()) {
    await link();
    await ev(([fw, n]) => { tell({ opens: n }); src.feed('ok', 1); src.lines([version(fw)]); }, [from, 10 + i]);
    await press('static.start');
    await press('twopoint.startA');
    await ev(() => src.feed('ok', 5));
    if (stop) { await press('static.stop'); await press('twopoint.stopA'); }
    await until('測った', async () => (await still())[1] !== '0' && (await cell('count')) !== '—');
    await ev((fw) => src.lines([version(fw)]), to); // 接続は切れていない
    await until('捨てた', async () => (await still())[0] === '—');
    A.deepEqual([await cell('count'), await p.locator('[data-help="twopoint.stopA"]').isDisabled()], ['—', true]);
    await cut();
  }
});
test('版の行が届く前に測って止めた結果は，あとで擬似UM982だと分かったら，擬似の結果になる．本物なら，ポートの名前のまま', async () => {
  await both();
  await ev(() => { window.board = false; });
  for (const [i, [fw, from, end]] of [['SIM-ESP32', '擬似UM982', '_sim'], ['R4.10Build11833', 'COM3', '']].entries()) {
    await openLog(`before${i}.log`); // 前がログなら，基板のことは何も分かっていない．起動して，はじめての接続と同じ
    await cut();
    await link();
    await ev((n) => { tell({ opens: n }); src.feed('ok', 1); }, 30 + i);
    await press('static.start');
    await press('twopoint.startA');
    await ev(() => src.feed('ok', 2));
    await press('static.stop');
    await press('twopoint.stopA');
    await press('twopoint.startB');
    await ev(() => src.feed('ok', 2));
    await press('twopoint.stopB');
    await ev((n) => { tell({ opens: n, state: 'lost' }); src.lines([], 1000); tell({ opens: n + 100 }); src.feed('ok', 1); }, 30 + i); // 版が分からないまま，線が抜けて戻った
    await ev((v) => src.lines([version(v)]), fw);
    await until('版', async () => (await fake()) === (end && from));
    A.deepEqual([(await still())[1], await cell('count'), await cell('count', 2)], ['20', '10', '10']); // 別の基板だと分かったのではないので，残る
    for (const id of ['static', 'twopoint']) {
      const [name, text] = await csv(`${id}.csv`);
      A.match(name, new RegExp(`^um982_${id}_\\d{8}_\\d{6}${end}\\.csv$`));
      A.equal(text.split('\r\n')[0], `\ufeff受信元,${from}`);
    }
    await cut();
  }
});
test('つないだまま基板の種類が替わり，測っている途中の結果を捨てたら，知らせる．止めたあとや，まだ1行も測っていないときは知らせない', async () => {
  await both();
  await ev(() => { window.board = false; });
  for (const [i, [id, stop, sec, want]] of [['static.start', '', 2, '静止試験　停止　基板の変化'], ['twopoint.startA', '', 2, '2点の差　停止　基板の変化'], ['static.start', 'static.stop', 2, ''], ['twopoint.startA', '', 0, '']].entries()) {
    await link();
    await ev((n) => { tell({ opens: n }); src.feed('ok', 1); src.lines([version('SIM-ESP32')]); APP.say(''); }, 40 + i);
    await press(id);
    await ev((n) => src.feed('ok', n), sec);
    if (stop) await press(stop);
    await ev(() => src.lines([version('R4.10Build11833')]));
    await until('替わった', async () => (await fake()) === '');
    await sleep(150);
    A.deepEqual([await said(), (await still())[0], await cell('count')], [want, '—', '—'], id);
    await cut();
  }
});
test('「接続中」と「切断中」に押した測定は，前と違う種類の基板につながっても続く．つながったときの最初の行から測る', async () => {
  await both();
  await ev(() => { window.board = false; });
  await link();
  await ev(() => { tell({ opens: 20 }); src.feed('ok', 1); src.lines([version('R4.10Build11833')]); }); // 前は本物
  await cut();
  await ev(() => { const make = SRC.serial; SRC.serial = (...a) => { SRC.serial = make; const s = make(...a), { start } = s; s.start = () => new Promise((done) => { window.opened = () => start().then(done); }); return s; }; APP.act('connect'); });
  await until('接続中', () => ev(() => APP.link.state === 'opening'));
  /* つながったあとの最初の poll()．行は，それを聞いた時刻より前に届いている．版の行は，測り始めて5秒後か，一番はじめ */
  const arrive = (opens, fw, early) => ev(([n, v, early]) => { tell({ opens: n, now: src.t + 50, t: [src.t + 20] }); if (early) src.lines([version(v)], 20); src.lines([gga(1)], 20); src.feed('ok', 5); src.lines(early ? [] : [version(v)]); src.feed('ok', 5); }, [opens, fw, early]);
  const going = async (id) => [await p.locator('[data-help="static.stop"]').isDisabled(), await p.locator(`[data-help="twopoint.stop${id}"]`).isDisabled()];
  await press('static.start');
  await press('twopoint.startA');
  await ev(() => opened());
  await arrive(21, 'SIM-ESP32');
  await until('擬似', async () => (await fake()) === '擬似UM982');
  A.deepEqual(await going('A'), [false, false]);
  await press('static.stop');
  await press('twopoint.stopA');
  A.deepEqual([(await still())[1], (await still())[3], await cell('count')], ['100', '51', '51']);
  await ev(() => { tell({ state: 'lost', opens: 21 }); src.lines([], 1000); });
  await press('static.start');
  await press('twopoint.startB');
  await arrive(22, 'R4.10Build11833', true);
  await until('本物', async () => (await fake()) === '');
  A.deepEqual(await going('B'), [false, false]);
  await press('static.stop');
  await press('twopoint.stopB');
  A.deepEqual([(await still())[1], (await still())[3], await cell('count'), await cell('count', 2)], ['100', '51', '—', '51']); // 点Aは，前の基板のもの
  await cut();
});
test('静止試験：計算に時間がかかるときは，間隔をあける．かかった時間の20倍', async () => {
  await both();
  await link();
  await ev(() => { src.feed('ok', 1); src.lines([]); });
  await until('押せる', () => p.locator('[data-help="static.start"]').isEnabled()); // 下は画面の中で押す．描き直す前だと，押せないボタンを押して空振りする
  const [cost, gap, stop] = await ev(async () => {
    const real = STATS.Static.prototype.result, runs = []; // 計算ごとの [始め，終わり]
    STATS.Static.prototype.result = function (t) { const at = performance.now(); while (performance.now() < at + 100); const r = real.call(this, t); runs.push([at, performance.now()]); return r; };
    document.querySelector('[data-help="static.start"]').click(); // 1回目．押したときは，すぐ計算する
    src.feed('ok', 5);
    for (let i = 0; i < 300 && runs.length < 2; i++) await new Promise((r) => setTimeout(r, 100)); // ふつうは100 msかかるので，2秒あける．混んだPCでは，どちらも延びる
    const many = runs.length;
    document.querySelector('[data-help="static.stop"]').click(); // 停止は待たない
    STATS.Static.prototype.result = real;
    return [runs[0][1] - runs[0][0], many === 2 && runs[1][0] - runs[0][1], runs.length - many];
  });
  A.ok(cost >= 100 && gap >= 20 * cost && gap <= 35 * cost, `かかった時間 ${cost}　間隔 ${gap}`);
  A.equal(stop, 1);
  A.deepEqual(await still(), ['0:00:05', '50', '0', '25', '0']);
});
/* ---- 送った命令と，確認 ---- */
const replies = () => p.locator('#cmds tbody tr').evaluateAll((a) => a.map((r) => [r.children[0].textContent, r.children[1].textContent]));
const now = (id) => p.locator(`#config [data-help="config.${id}"] td`).nth(1).textContent();
const choose = async (id, label) => { await p.locator(`#config [data-help="config.${id}"] button`).click(); await p.locator('.pop').getByText(label, { exact: true }).click(); };
const button = (id) => p.locator(`.pane-config .bar [data-help="config.${id}"]`);
/* 設定の配置でつなぐ．基板は実時間で動く */
const bench = async () => { await ev(() => { clearInterval(window.run); APP.act('layout', 'conf'); }); await link(); await ev(() => { tell({ opens: 1 }); src.feed('ok', 1); window.run = setInterval(() => src.feed(src.machine.scn, 0.05), 50); }); };
const stopBench = () => ev(() => { clearInterval(window.run); });
test('設定：送った命令と返事の表は，その接続だけのもの．切断，つなぎ直し，基板の再起動，別の受信元で消える．新しい値は残る', async () => {
  const gone = { 切断: () => cut(), つなぎ直し: () => ev(() => { tell({ state: 'lost', opens: 1 }); tell({ opens: 2 }); }), 電源の入れ直し: () => ev(() => src.lines([UM.reply('$devicename,COM1')])), 別の受信元: () => openLog() };
  for (const [name, act] of Object.entries(gone)) {
    await bench();
    await choose('GPGGA', '10 Hz');
    await button('send').click();
    await until('送った', async () => (await said()) === '設定　OK');
    A.deepEqual(await replies(), [['GPGGA 0.1', 'OK']], name);
    await sleep(300);
    A.deepEqual(await replies(), [['GPGGA 0.1', 'OK']], name); // 何もなければ残る
    await choose('GPRMC', '5 Hz');
    await ev(() => { APP.say(''); });
    await button('undo').click();
    await choose('GPGGA', '5 Hz');
    await button('send').click();
    await until('送った', async () => (await said()) === '設定　OK');
    A.deepEqual(await replies(), [['GPGGA 0.2', 'OK']], name);
    await act();
    await until(name, async () => (await replies()).length === 0);
    await stopBench();
    await ev(() => { APP.say(''); });
    if (await ev(() => !!APP.src)) await cut();
  }
  // 新しい値を入れたまま切ったら，つなぎ直したあとも入っている
  await bench();
  await choose('GPGGA', '20 Hz');
  await cut();
  await sleep(150);
  A.deepEqual(await replies(), [['GPGGA 0.05', '']]);
  await button('undo').click();
  await stopBench();
});
test('確認の間に別の基板へ自動でつながったら，押しても送らない．送っていないと知らせる', async () => {
  const swap = () => ev(() => { tell({ state: 'lost', opens: 1, error: 'COM3が切れました．再接続待ち' }); tell({ opens: 2 }); });
  for (const [act, label] of [['store', '基板に保存'], ['reset', '再起動'], ['factory', '初期化']]) {
    await bench();
    await ev((x) => { src.sent.length = 0; APP.act(x); }, act);
    await p.locator('#ask .btn', { hasText: label }).waitFor();
    await swap();
    await p.locator('#ask .btn', { hasText: label }).click();
    await until('知らせ', async () => (await said()) === `${label}　送信なし　接続の変化`);
    A.deepEqual(await ev(() => src.sent.filter((c) => c !== 'VERSIONA')), [], act);
    await cut();
  }
  await bench();
  await choose('SIGNALGROUP', '4 5');
  await ev(() => { src.sent.length = 0; });
  await button('send').click();
  await p.locator('#ask .btn', { hasText: '送る' }).waitFor();
  await swap();
  await p.locator('#ask .btn', { hasText: '送る' }).click();
  await until('知らせ', async () => (await said()) === '設定　送信なし　接続の変化');
  A.deepEqual(await ev(() => src.sent.filter((c) => c !== 'VERSIONA')), []);
  A.deepEqual(await replies(), [['CONFIG SIGNALGROUP 4 5', '']]); // 送っていないので，新しい値は残る
  await button('undo').click();
  await stopBench();
});
test('基板に保存：送っていない新しい値があれば，入らない数を確認に書く', async () => {
  const asked = async (press) => { await press(); const s = await p.locator('#ask p').textContent(); await p.keyboard.press('Escape'); return s; };
  await bench();
  const plain = await ev(() => UM.danger('SAVECONFIG').text);
  A.equal(await asked(() => button('store').click()), plain);
  await choose('GPGGA', '10 Hz');
  await p.locator('#config [data-help="config.HEADING_OFFSET"] input').fill('90');
  await p.locator('#config [data-help="config.HEADING_PITCH"] input').fill('95'); // 範囲外の値も，送っていない
  for (const from of [() => button('store').click(), () => ev(() => { APP.act('store'); })]) A.equal(await asked(from), `${plain}\n送っていない新しい値 3件は入らない`);
  await button('undo').click();
  A.equal(await asked(() => button('store').click()), plain);
  await stopBench();
});
test('設定：OKでも，今の値が分からないままなら，そう書く．遅れて届いた一覧は待つ', async () => {
  await bench();
  // Build23575は，LENGTHにOKを返しても，CONFIGの一覧にその行を出さない（docs/UM982.md）
  await ev(() => { const real = src.machine.command.bind(src.machine); src.machine.command = (c) => real(c).filter((l) => !/^\$CONFIG,HEADING,/.test(l)); });
  await p.locator('#config [data-help="config.HEADING_LENGTH"] input').fill('50');
  await p.locator('#config [data-help="config.HEADING_TOL"] input').fill('2');
  await button('send').click();
  await until('送った', async () => !['', '送信中'].includes((await replies())[0][1]));
  A.deepEqual(await replies(), [['CONFIG HEADING LENGTH 50 2', 'OK（今の値は不明）']]);
  A.equal(await now('HEADING_LENGTH'), '—');
  // UNILOGLISTの行が，OKより0.8秒遅れて届く．変わっていなければ「反映なし」
  await ev(() => { const real = src.machine.command.bind(src.machine); src.machine.command = (c) => { if (c === 'GPGGA 0.1') return [UM.reply(`$command,${c},response: OK`)]; const r = real(c); if (c !== 'UNILOGLIST') return r; setTimeout(() => src.lines(r.slice(1)), 800); return r.slice(0, 1); }; });
  await choose('GPGGA', '10 Hz');
  await choose('GPRMC', '5 Hz');
  await button('send').click();
  await until('送った', async () => (await replies()).every((r) => !['', '送信中'].includes(r[1])));
  A.deepEqual(await replies(), [['GPGGA 0.1', '反映なし'], ['GPRMC 0.2', 'OK']]);
  A.deepEqual([await now('GPGGA'), await now('GPRMC')], ['5', '5']);
  await until('知らせ', async () => (await said()) === '設定　1件反映なし');
  await button('undo').click();
  await stopBench();
});

/* ---- 一時停止中の操作 ---- */
test('一時停止中：選んだメッセージの中身，「読む」の結果，補正の接続のボタンは，すぐ替わる', async () => {
  await bench();
  await ev(() => { APP.act('show', 'corr'); APP.pick = 'UNIHEADINGA'; });
  await sleep(200);
  const lat = await ev(() => { APP.act('pause'); return APP.rx.msgs.GNGGA.f[1]; });
  await sleep(500);
  const name = () => p.locator('[data-help="fields.name"]').textContent(), value = (n) => p.locator('#fields tr').nth(n).locator('td').nth(2).textContent();
  await p.locator('#tree-GNGGA').click();
  await until('中身', async () => (await name()) === 'GNGGA');
  await until('止めたときの値', async () => (await value(2)) === lat);
  A.equal(await now('GPGGA'), '—');
  await button('read').click();
  await until('読んだ値', async () => (await now('GPGGA')) === '5');
  // 補正データ：ボタンは今の状態．表は止めたときのまま
  const label = () => p.locator('[data-help="corr.open"]').textContent(), state = () => p.locator('#stages [data-help="corr.caster"] td').nth(1).textContent();
  await ev(() => tell({ corr: { state: 'open', kind: 'ntrip', rate: 500, bytes: 1000, sent: 0, age: 0.1, error: '' } }));
  await until('切断', async () => (await label()) === '切断');
  await ev(() => APP.act('layout', 'conf')); // 描き直しても同じ
  await p.setViewportSize({ width: 1430, height: 860 });
  await sleep(300);
  A.deepEqual([await label(), await state(), await p.locator('[data-help="corr.host"] input').isDisabled()], ['切断', '未接続', true]);
  await p.setViewportSize({ width: 1440, height: 860 });
  await ev(() => { tell({}); APP.act('pause'); APP.act('pane', 'corr'); });
  await stopBench();
});
/* ---- つなぐ，保存する，書き出す ---- */
test('抜き差しでポート名が変わったら，ツールバーと，次に使う設定も，新しい名前にする', async () => {
  await link();
  await ev(() => { tell({ opens: 1 }); saves.length = 0; window.reply.ports = () => [{ device: 'COM7', name: 'USB-SERIAL CH340 (COM7)', id: 'A' }, { device: 'COM3', name: '別の機器', id: 'Z' }]; tell({ state: 'lost', opens: 1, error: 'COM3が切れました．再接続待ち' }); tell({ port: 'COM7', opens: 2 }); });
  await until('ツールバー', async () => (await p.locator('#port').textContent()) === 'COM7　USB-SERIAL CH340');
  await until('保存', () => ev(() => saves.length > 0));
  A.deepEqual(await ev(() => saves.at(-1).port), { device: 'COM7', id: 'A' });
  await cut();
  await link(); // 切ってつなぐと，新しい名前のほうを開く
  A.equal(await ev(() => APP.src.name), 'COM7');
  await ev(() => { tell({ port: 'COM3', opens: 3 }); window.reply.ports = null; });
  await until('戻す', async () => (await p.locator('#port').textContent()).startsWith('COM3'));
  await cut();
});
test('設定の保存に失敗したら，理由を1回だけ知らせる．直ってからまた失敗したら，また知らせる', async () => {
  const change = async (m) => { const n = await ev(() => saves.length); await ev((v) => { APP.say(''); APP.act('base', v); }, m); await until('保存', () => ev((x) => saves.length > x, n)); await sleep(150); return said(); };
  const why = '設定を保存できません．空き容量なし';
  await ev((x) => { window.reply.save = () => ({ ok: false, error: x }); }, why);
  A.equal(await change(0.5), why);
  A.equal(await change(0.6), '');
  await ev(() => { window.reply.save = null; });
  A.equal(await change(0.7), '');
  await ev((x) => { window.reply.save = () => ({ ok: false, error: x }); }, why);
  A.equal(await change(0.5), why);
  await ev(() => { window.reply.save = null; });
  A.equal(await change(null), '');
});
test('前の設定を読めなかったら，起動したときに知らせる', async () => {
  const other = await open({ size: [1366, 768], boot: BOOT.replace("load: async () => ({ port", "load: async () => ({ error: '前回の設定　読めません', port") });
  try {
    await other.page.waitForFunction(() => APP.poller);
    await sleep(200);
    A.equal(await other.page.locator('#s-say').textContent(), '前回の設定　読めません');
    A.equal(await other.page.evaluate(() => 'error' in APP.set), false);
  } finally { await other.close(); }
});
test('切断：ポートを閉じられなかった理由を知らせる', async () => {
  await link();
  await ev(() => { src.stop = async () => { src.on = false; return { ok: false, error: 'COM3を閉じられません' }; }; });
  await cut();
  await until('知らせ', async () => (await said()) === 'COM3を閉じられません');
});
test('F3，F5，Space，使えないときは，理由をステータスバーに出す', async () => {
  const key = async (k) => { await ev(() => APP.say('')); await sleep(120); await p.keyboard.press(k); await sleep(150); return said(); };
  A.deepEqual([await key('F3'), await key('F5'), await key('Space')], ['未接続', '未接続', '未接続']);
  await openLog();
  A.deepEqual([await key('F3'), await key('F5')], ['再生中は記録できません', '再生中は送れません']);
  await cut();
  await ev(() => { SRC.demo = () => { window.src = hand(); return window.src; }; APP.act('port', { demo: true }); });
  await link();
  A.equal(await key('F3'), 'デモは記録できません');
  await cut();
  await ev(() => APP.act('port', { device: 'COM3', name: 'CH340', id: 'A' }));
  await link();
  await ev(() => tell({ state: 'lost', opens: 1, error: 'COM3が切れました．再接続待ち' }));
  A.deepEqual([await key('F3'), await key('F5')], ['切断中', '切断中']);
  // つながったら，前の失敗の知らせは消える
  await ev(() => tell({ opens: 2 }));
  await sleep(150);
  A.equal(await said(), '');
  // つながりと関係のない知らせは，消さない
  await ev(() => { APP.say('保存　C:/a.csv'); tell({ state: 'lost', opens: 2, error: 'x' }); tell({ opens: 3 }); });
  await sleep(150);
  A.equal(await said(), '保存　C:/a.csv');
});
test('版の欄が空の返事：「null」と書かない', async () => {
  await link();
  const model = async (body) => { await ev((x) => src.lines([UM.uni(`VERSIONA,89,GPS,FINE,2451,51547000,0,0,18,11;${x}`)]), body); await sleep(150); return p.locator('#s-model').textContent(); };
  A.deepEqual([await model('UM982,,-,-,-,2026/12/27'), await model(',,-,-,-,2026/12/27'), await model('UM982,R4.10Build11833,-,-,-,2026/12/27')], ['UM982', '—', 'UM982 R4.10Build11833']);
});
test('メッセージの中身：別の基板につながったら，前の基板の版は残さない', async () => {
  await ev(() => { APP.act('layout', 'conf'); APP.pick = 'VERSIONA'; });
  await link();
  const fw = () => p.locator('#fields tr').nth(2).locator('td').nth(2).textContent();
  await ev(() => { tell({ opens: 1 }); src.lines([version('R4.10Build11833')]); for (let i = 0; i < 10; i++) src.lines([gga(i)], 1000); });
  await until('版', async () => (await fw()) === 'R4.10Build11833'); // 1回しか届かないので，10秒たっても残す
  await ev(() => { tell({ state: 'lost', opens: 1 }); tell({ opens: 2 }); src.lines([gga(20)], 1000); });
  await until('消える', async () => (await fw()) === '—');
});
test('ログから書き出すCSVは，ログと同じ名前にする', async () => {
  const name = async (log, sim = false) => { await openLog(log); await ev((s) => { src.sim = s; src.lines([gga(1)]); saved.length = 0; }, sim); await sleep(150); await ev(() => APP.act('csv')); await until('保存', () => ev(() => saved.length)); const [n] = await ev(() => saved.pop()); await cut(); return n; };
  A.deepEqual([await name('um982_20261228_065538.log'), await name('飛行 1.0.txt'), await name('um982_20261228_065539.log', true)], ['um982_20261228_065538.csv', '飛行 1.0.csv', 'um982_20261228_065539_sim.csv']);
});
test('ログのCSVをまとめている間に，ほかへ替えても，擬似UM982の値だと名前で分かる', async () => {
  await openLog('um982_20261228_065540.log');
  await ev(() => { src.sim = true; src.lines([gga(1)]); saved.length = 0; const rows = APP.rx.rows.slice(); src.rows = () => new Promise((done) => { window.ready = () => done(rows); }); });
  await sleep(150);
  await ev(() => { APP.act('csv'); });
  await cut();
  await link(); // 大きなログは，まとめるのに時間がかかる．その間に，基板につないだ
  await ev(() => ready());
  await until('保存', () => ev(() => saved.length));
  A.equal((await ev(() => saved.pop()))[0], 'um982_20261228_065540_sim.csv');
  await cut();
});
test('F1：メニューの項目を選んでいるときは，その項目の使い方を開く', async () => {
  for (const [open, id] of [[() => p.keyboard.press('Alt+f'), 'menu.logOpen'], [async () => { const b = await p.locator('#menu span').nth(2).boundingBox(); await p.mouse.click(b.x + 5, b.y + 5); await p.locator('.pop [data-help="menu.store"]').hover(); }, 'menu.store']]) {
    await open();
    await p.keyboard.press('F1');
    await until(id, () => ev((x) => APP.manualAt === x, id));
    A.equal(await p.locator('.pop').count(), 0);
    await p.keyboard.press('Escape');
  }
});
/* ---- 配信局の一覧 ---- */
const caption = () => p.locator('#p-corr [data-help="corr.table"]').textContent();
const mounts = () => p.locator('.pane-corr .roll tbody tr').evaluateAll((a) => a.map((r) => [r.cells[0].textContent, r.cells[1].textContent, r.cells[4].textContent]));
const host = (v) => p.locator('#p-corr [data-help="corr.host"] input').fill(v);
const list = async () => { const n = await ev(() => asked.length); await p.click('[data-help="corr.list"]'); await until('一覧', () => ev((x) => asked.length > x, n)); await sleep(150); };
// 緯度35.295°から，北へ0.1°は11.1 km，南へ0.05°は5.5 km（1°は約111 km）．名前の順と近い順を逆にしてある
const TWO = [{ mount: 'A', name: 'x|y', format: 'RTCM 3.2', nav: 'GPS+GLO', lat: 35.395, lon: 136.24610 }, { mount: 'B', name: 'b', format: 'RTCM 3.2', nav: 'GPS', lat: 35.245, lon: 136.24610 }];
test('配信局の一覧：距離と並びは，今の位置で直す．位置が古くなったら—．「|」のある名前も，そのまま出す', async () => {
  await ev((t) => { APP.act('layout', 'corr'); window.reply.list = () => ({ ok: true, error: '', list: t }); }, TWO);
  await link();
  await host('ntrip.example.jp');
  await list();
  A.deepEqual(await mounts(), [['A', '—', 'x|y'], ['B', '—', 'b']]); // 位置がまだない
  await ev(() => src.lines([gga(1, '17.70')])); // 35.295°
  await until('距離', async () => (await mounts())[0][0] === 'B');
  A.deepEqual((await mounts()).map((r) => [r[0], Math.round(+r[1])]), [['B', 6], ['A', 11]]);
  await p.locator('.pane-corr .roll tbody tr').first().click();
  A.equal(await p.locator('#p-corr [data-help="corr.mount"] input').inputValue(), 'B');
  await ev(() => src.lines([gga(3, '23.70')], 2000)); // 0.1°北へ．Aのすぐ隣
  await until('並び', async () => (await mounts())[0][0] === 'A');
  A.deepEqual((await mounts()).map((r) => Math.round(+r[1])), [0, 17]);
  A.equal(await p.locator('.pane-corr .roll .sel td').first().textContent(), 'B'); // 選んだものは変わらない
  await ev(() => src.lines([], 4000));
  await until('古い', async () => (await mounts()).every((r) => r[1] === '—'));
  A.deepEqual((await mounts()).map((r) => r[0]), ['A', 'B']); // 途切れただけで，並びは変えない
  await cut();
});
test('配信局の一覧：欄にパスワードが混ざっていても，題に出さない．配信局を変えたら，前の一覧は消える', async () => {
  await ev((t) => { APP.act('layout', 'corr'); window.reply.list = () => ({ ok: true, error: '', list: t }); }, TWO);
  await host('ntrip.example.jp');
  await list();
  A.equal(await caption(), '配信局の一覧　ntrip.example.jp　2 件');
  await ev(() => { window.reply.list = () => ({ ok: false, error: '配信局のアドレスの書式が不正', list: [] }); });
  await host('taro:himitsu@ntrip.example.jp');
  A.deepEqual([await caption(), (await mounts()).length], ['配信局の一覧　—', 0]);
  await list();
  A.equal(await caption(), '配信局の一覧　—　0 件　配信局のアドレスの書式が不正');
  A.equal(await ev(() => document.body.innerText.includes('himitsu')), false);
  // 書いてよい形は，そのまま出す（ntrip.py が読む形）
  for (const [v, want] of [['http://203.0.113.5/', '203.0.113.5'], ['ntrip://a-b.example.jp', 'a-b.example.jp']]) { await host(v); await list(); A.ok((await caption()).startsWith(`配信局の一覧　${want}　`), await caption()); }
  // 取っている間に配信局を変えたら，届いた一覧は別の配信局のもの
  await ev((t) => { window.reply.list = () => new Promise((r) => { window.arrive = () => r({ ok: true, error: '', list: t }); }); }, TWO);
  await host('one.example.jp');
  await p.click('[data-help="corr.list"]');
  await host('two.example.jp');
  await ev(() => arrive());
  await sleep(150);
  A.deepEqual([await caption(), (await mounts()).length], ['配信局の一覧　—', 0]);
});

/* ---- 見え方 ---- */
test('診断：行を選んでも，6行の値の列は枠の中にあり，左がそろう', async () => {
  await ev(() => APP.act('layout', 'std'));
  await link();
  await ev(() => src.feed('ok', 5));
  await sleep(150);
  await p.locator('#diag tr').nth(4).click();
  const [out, left] = await p.locator('#p-diag').evaluate((n) => { const b = n.getBoundingClientRect(), r = [...n.querySelectorAll('#diag tr')].map((t) => t.cells[2].getBoundingClientRect()); return [r.filter((x) => x.right > b.right || x.width < 50).length, new Set(r.map((x) => Math.round(x.left))).size]; });
  A.deepEqual([out, left], [0, 1]);
  A.notEqual(await p.locator('#diag tr').nth(4).locator('td').first().evaluate((n) => getComputedStyle(n).borderTopColor), await p.locator('#diag tr').nth(2).locator('td').first().evaluate((n) => getComputedStyle(n).borderTopColor)); // 選んだと分かる
  // 正常な行を選んだまま，別の行が新しく異常になったら，その処置を出す
  const fix = () => p.locator('#fix').textContent();
  A.equal(await fix(), '処置　—');
  await ev(() => src.feed('noant', 7));
  await sleep(150);
  const want = await ev(() => APP.diag.find((x) => x.st === 'bad').fix);
  A.ok(want);
  A.equal(await fix(), `処置　${want}`);
  await cut();
});
test('コンソール：横に長い行があっても，「停止」のあとさかのぼって見られる', async () => {
  await ev(() => APP.act('layout', 'std'));
  await link();
  await ev(() => src.lines(Array.from({ length: 100 }, (_, i) => UM.nmea(`GNTXT,${i},${'x'.repeat(400)}`))));
  await sleep(150);
  await p.click('[data-help="console.hold"]');
  const b = await p.locator('#raw').boundingBox(), top = () => p.locator('#raw').evaluate((n) => n.scrollTop);
  A.ok(await p.locator('#raw').evaluate((n) => n.scrollWidth > n.clientWidth)); // 横のつまみが出ている
  const end = await top();
  await p.mouse.move(b.x + 50, b.y + 30);
  await p.mouse.wheel(0, -300);
  await sleep(500);
  const at = await top();
  A.ok(at < end - 200, `${end} → ${at}`);
  await ev(() => src.feed('ok', 1));
  await sleep(300);
  A.equal(await top(), at);
  await p.click('[data-help="console.hold"]');
  await cut();
});
test('方位は，丸めて360になるときは0．ピッチの−0.0は0.0', async () => {
  await both();
  await link();
  const head = (hdg, pitch) => ev(([a, b]) => src.lines([UM.uni(`UNIHEADINGA,89,GPS,FINE,2451,51547000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5000,${a},${b},0.0000,0.2100,0.4200,"999",29,25,25,21,3,01,3,f3`)], 100), [hdg, pitch]);
  await head('359.9600', '-0.0400');
  await sleep(150);
  const big = (id) => p.locator(`#p-heading [data-help="heading.${id}"] b`).textContent(), band = (id) => p.locator(`#p-series .band[data-help="series.${id}"] p`).first().textContent();
  A.deepEqual([await big('hdg'), await big('pitch'), await band('hdg'), await band('pitch')], ['0.0', '0.0', '0.0 °', '0.0 °']);
  await head('359.9400', '-0.0600');
  await sleep(150);
  A.deepEqual([await big('hdg'), await big('pitch'), await band('hdg'), await band('pitch')], ['359.9', '-0.1', '359.9 °', '-0.1 °']);
  // 静止試験の平均．3桁
  await press('static.start');
  for (let i = 0; i < 5; i++) await head('359.9997', '0.0000');
  await press('static.stop');
  A.equal(await p.locator('#static [data-help="static.hdg"] td').nth(1).textContent(), '0.000');
  // 2点の差．0.01分（約18.5 m）北で，0.0000001分（約0.15 mm）西：方位は 360 − atan(0.15/18500) = 359.9995°
  const gga = (min, lon) => ev(([a, b]) => src.lines([UM.nmea(`GNGGA,030001.00,35${a},N,136${b},E,4,27,0.6,86.0,M,37.1,M,,`)], 200), [min, lon]);
  await press('twopoint.startA'); await gga('17.7000000', '14.7659620'); await press('twopoint.stopA');
  await press('twopoint.startB'); await gga('17.7100000', '14.7659619'); await press('twopoint.stopB');
  A.equal(await cell('az'), '0.000');
  await cut();
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
