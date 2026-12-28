// 補正データの枠：接続の設定，パスワード，4行の表，配信局の一覧，エラー．RTCMの枠と，中身の枠のRTCM．Pythonと監視（RTCM）は偽物
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const LIST = [{ mount: 'FAR', name: '遠い局', format: 'RTCM 3.2', nav: 'GPS', lat: 36.2952, lon: 136.2461 }, { mount: 'NOPOS', name: '<b>x</b>', format: 'RTCM 3.3', nav: 'GPS+GLO', lat: null, lon: null }, { mount: 'NEAR', name: '近い局', format: 'RTCM 3.2', nav: 'GPS+QZS', lat: 35.3952, lon: 136.2461 }];
const boot = (saved) => `
window.calls = []; window.saves = []; window.src = hand('serial', 'COM3'); // 位置が配信局へ送られ，補正が解に効くのは，基板につないでいるときだけ
const ok = { ok: true, error: '' };
RTCM.Monitor = class { constructor() { this.reset(); } reset() { Object.assign(this, { bytes: 0, frames: 0, bad: 0, last: null, station: null, rows: [], resets: (this.resets || 0) + 1 }); } push() {} rate() { return 612.4; } list() { return this.rows; } };
RTCM.distance = (s, lat, lon) => (s ? Math.abs(s.lat - lat) * 111000 : null);
window.api = { load: async () => (${JSON.stringify(saved)}), save: async (s) => { saves.push(s); return ok; }, info: async () => ({}),
  ports: async () => [{ device: 'COM3', name: 'CH340', id: 'A' }, { device: 'COM5', name: 'CP2102', id: 'B' }],
  corr_open: async (c) => { calls.push(['open', c]); await window.gate; return window.refuse ? { ok: false, error: refuse } : ok; }, corr_close: async () => { calls.push(['close']); return ok; },
  corr_list: async (c) => { calls.push(['list', c]); return window.noList ? { ok: false, error: noList, list: [] } : { ok: true, error: '', list: ${JSON.stringify(LIST)} }; },
  open_file: async (kind) => { calls.push(['file', kind]); return { ok: true, path: 'C:/log/base.rtcm3', text: '', error: '' }; } };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.corr = { state: 'closed', kind: null, name: '', bytes: 0, sent: 0, rate: 0, age: null, sent_age: null, rtcm: null, error: '' };
window.poll = (change = {}, now = 9e5) => APP.poller.onStatus({ ok: true, state: 'open', opens: 1, port: 'COM3', baud: 115200, dropped: 0, now, rec: { on: false, path: '', bytes: 0 }, corr: Object.assign(corr, change), error: '' });
APP.boot({ source: src, api }).then(() => { APP.act('layout', 'corr'); src.feed('ok', 2); });`;
let ui, p;
before(async () => { ui = await open({ size: [1366, 768], boot: boot({}) }); p = ui.page; await p.locator('#p-corr').waitFor(); await sleep(150); });
after(() => ui.close());
const ev = (fn, arg) => p.evaluate(fn, arg);
const line = (id, page = p) => page.locator(`#p-corr [data-help="corr.${id}"]`);
const press = (id) => line(id).click();
const calls = () => ev(() => calls.splice(0));
const drawn = () => sleep(230);
const pick = async (id, label) => { await line(id).locator('button').click(); await p.locator('.pop').getByText(label, { exact: true }).click(); };
const stage = async (id) => (await line(id).locator('td').allTextContents()).slice(1);
const said = () => p.locator('#s-say').textContent();
const menu = async (name) => { await p.locator('#menu span').nth(3).click(); await p.locator('.pop').getByText(name, { exact: true }).click(); };
const focus = () => ev(() => document.activeElement.closest('[data-help]').dataset.help);

test('足りない欄があると，つながずに，その欄へ移る', async () => {
  await press('open');
  await drawn();
  A.deepEqual([await focus(), await said()], ['corr.host', '配信局なし']);
  await line('host').locator('input').fill('ntrip.example.jp');
  await line('mount').locator('input').fill('TEST');
  await line('user').locator('input').fill('wasa');
  await menu('接続');
  await drawn();
  A.deepEqual([await focus(), await said()], ['corr.password', 'パスワードなし']); // 保存しないので，起動ごとに入れる
  A.deepEqual((await calls()).filter((c) => c[0] === 'open'), []);
});
test('パスワード：保存しない欄だと分かる．設定，画面，知らせに出ない', async () => {
  A.equal(await line('password').locator('th').textContent(), 'パスワード（保存しない）');
  const input = line('password').locator('input');
  A.equal(await input.getAttribute('type'), 'password');
  await input.fill('s3cret-x');
  await pick('gga', '10');
  await sleep(500);
  const last = await ev(() => saves.at(-1));
  A.deepEqual([last.corr.kind, last.corr.host, last.corr.port, last.corr.mount, last.corr.user, last.corr.gga], ['ntrip', 'ntrip.example.jp', 2101, 'TEST', 'wasa', 10]);
  A.ok(!(await ev(() => JSON.stringify(saves))).includes('s3cret'));
  A.ok(!(await ev(() => document.documentElement.outerHTML + JSON.stringify(APP.rx.raw))).includes('s3cret'));
});
test('配信局とユーザー名：打っている途中の文字は保存しない．欄を離れたら保存する', async () => {
  const last = () => ev(() => { const c = (saves.at(-1) || {}).corr; return c && [c.host, c.user]; });
  for (const [id, old, typed] of [['host', 'ntrip.example.jp', 'p4ss-w'], ['user', 'wasa', 'wasa2']]) {
    const input = line(id).locator('input'), before = await ev(() => saves.length);
    await input.fill(typed);
    await ev(() => APP.save()); // ほかの所を変えたとき
    await sleep(500);
    A.ok(await ev(() => saves.length) > before);
    A.deepEqual(await last(), ['ntrip.example.jp', 'wasa']);
    A.equal(await ev((id) => APP.corrConfig[id], id), typed); // 接続には，今の文字を使う
    await input.press('Tab');
    await sleep(500);
    A.equal((await last())[id === 'host' ? 0 : 1], typed);
    await input.fill(old);
    await input.press('Tab');
    await sleep(500);
    A.deepEqual(await last(), ['ntrip.example.jp', 'wasa']);
  }
});
test('接続：設定をそのまま渡す．二重に開かない．監視は，つなぐ前に始めからにする', async () => {
  const resets = await ev(() => { window.gate = new Promise((r) => { window.pass = r; }); return APP.mon.resets; });
  await press('open');
  await ev(() => APP.act('corr')); // 返事の前にもう一度
  await ev(() => { APP.mon.frames = 8; pass(); }); // 返事より先に枠が届く
  await drawn();
  A.deepEqual(await stage('pc'), ['正常', '8', '枠', '—']); // 返事のあとも残る
  await ev(() => { APP.mon.frames = 0; });
  A.deepEqual(await calls(), [['open', { kind: 'ntrip', host: 'ntrip.example.jp', port: 2101, mount: 'TEST', user: 'wasa', password: 's3cret-x', gga: 10 }]]);
  A.equal(await ev(() => APP.mon.resets), resets + 1);
  await ev(() => poll({ state: 'connecting' }));
  await drawn();
  A.deepEqual(await stage('caster'), ['接続中', '0', 'B/s', '—']);
  A.equal(await line('open').textContent(), '切断');
  for (const id of ['host', 'port', 'mount', 'user', 'password']) A.equal(await line(id).locator('input').isDisabled(), true, id);
});
test('4行の表：状態，量，古さ', async () => {
  A.deepEqual([await stage('pc'), await stage('um982')], [['—', '—', '枠', '—'], ['—', '—', 'B', '—']]);
  await ev(() => { poll({ state: 'open', rate: 612.4, age: 0.42, sent: 48210, sent_age: 0.5, bytes: 48300 }); Object.assign(APP.mon, { frames: 317, last: 9e5 - 1200, station: { id: 43, lat: 35.3322, lon: 136.28, h: 130, x: -3787000.1234, y: 3625000, z: 3667000 } }); src.feed('rtk', 2); });
  await drawn();
  A.deepEqual(await stage('caster'), ['受信中', '612', 'B/s', '0.4']);
  A.deepEqual(await stage('pc'), ['正常', '317', '枠', '1.2']);
  A.deepEqual(await stage('um982'), ['送信中', '48210', 'B', '0.5']);
  const fix = await stage('fix');
  A.deepEqual(fix.slice(0, 3), ['RTK Float', '29', '機']);
  A.match(fix[3], /^1\.[0-4]$/);
  A.match((await line('distance').locator('td').allTextContents())[1], /^4\.1\d$/); // 緯度の差 0.037°
  A.equal(await p.locator('#stages .W, #stages .B').count(), 0); // 正常には色を付けない
  await ev(() => { APP.mon.bad = 3; poll({ error: 'COM3が切れました．再接続待ち' }); });
  await drawn();
  A.deepEqual([(await stage('pc'))[0], (await stage('um982'))[0]], ['CRCエラー 3', '送れない']);
  A.deepEqual([await line('pc').getAttribute('class'), await line('um982').getAttribute('class')], ['W', 'B']);
  A.equal(await line('error').textContent(), 'COM3が切れました．再接続待ち');
  await ev(() => poll({ error: '未接続' })); // 基板につながずに，補正データだけを見ているとき
  await drawn();
  A.deepEqual([(await stage('caster'))[0], (await stage('um982'))[0], await line('error').textContent()], ['受信中', '送れない', '基板：未接続']); // 配信局のことと紛れない
  await ev(() => poll({ state: 'lost', error: 'ntrip.example.jp:2101から返事なし．ポート番号，配信局の停止' }));
  await drawn();
  A.deepEqual([(await stage('caster'))[0], await line('caster').getAttribute('class')], ['切断', 'B']);
  A.deepEqual([await stage('um982'), await line('um982').getAttribute('class')], [['—', '48210', 'B', '0.5'], 'O']); // 送った量は残るが，今は送っていないので灰色
  await ev(() => poll({ state: 'open', error: '', sent: 0, sent_age: null }));
  await drawn();
  A.equal((await stage('um982'))[0], '—');
  await ev(() => poll({ sent: 48210, sent_age: 9 }));
});
test('4行の表：どこで止まっているか．データが来ていないうちは「受信中」と書かない', async () => {
  const rows = async () => { await drawn(); return Promise.all(['caster', 'pc', 'um982', 'fix'].map(async (id) => [(await stage(id))[0], await line(id).getAttribute('class') || ''])); };
  const clean = () => { Object.assign(APP.mon, { bytes: 0, frames: 0, bad: 0, last: null }); }, kept = await ev(() => ({ ...APP.mon, gga: APP.corrConfig.gga })), mon = (v) => ev((v) => Object.assign(APP.mon, v), v);
  const idle = { state: 'open', rate: 0, bytes: 0, age: null, sent: 0, sent_age: null, error: '' };
  A.equal(kept.gga, 10);
  await ev(clean);
  await ev((c) => { poll(c); src.feed('ok', 1); }, idle);
  A.deepEqual(await rows(), [['受信待ち', ''], ['—', 'O'], ['—', 'O'], ['単独測位', '']]); // 位置は送れている
  await ev(() => src.feed('noant', 1));
  A.deepEqual(await rows(), [['位置待ち', ''], ['—', 'O'], ['—', 'O'], ['測位なし', '']]); // 送る位置がまだない
  await ev(() => { poll(); src.lines([], 3000); });
  A.deepEqual(await rows(), [['位置待ち', ''], ['—', 'O'], ['—', 'O'], ['—', 'O']]); // 基板が黙っても同じ
  // 枠の最大（6＋1023バイト）を超えて届いても，1つも読めない：通信速度の間違い，RTCMではない形式
  await ev(() => poll({ rate: 600, bytes: 1029, age: 0.1 }));
  await mon({ bytes: 1029 });
  A.deepEqual((await rows())[1], ['—', '']);
  await ev(() => poll({ bytes: 1030, rtcm: false, error: 'RTCMなし．通信速度，データの形式' }));
  await mon({ bytes: 1030 });
  A.deepEqual((await rows()).slice(0, 3), [['受信中', ''], ['RTCMなし', 'W'], ['—', '']]); // 基板へ送るものがない．基板が受け取らないのではない
  A.equal(await line('error').textContent(), 'RTCMなし．通信速度，データの形式');
  // 流れていたものが，つながったまま止まる
  await ev(() => poll({ rtcm: true, error: '', sent: 9000, sent_age: 6 }));
  await mon({ bytes: 9000, frames: 30, last: 9e5 - 6000 });
  await ev(() => poll({ rate: 0, bytes: 9000, age: 6 }));
  A.deepEqual((await rows()).slice(0, 3), [['受信待ち', ''], ['正常', 'O'], ['送信中', 'O']]);
  A.deepEqual(await stage('caster'), ['受信待ち', '0', 'B/s', '6.0']);
  await ev(() => poll({ state: 'closed' }));
  await ev(clean);
  A.deepEqual((await rows()).slice(0, 3), [['未接続', 'O'], ['—', 'O'], ['—', 'O']]);
  const { gga, ...back } = kept;
  await mon(back);
  await ev(() => { poll({ state: 'open', rate: 612.4, bytes: 48300, age: 0.42, sent: 48210, sent_age: 9 }); src.feed('rtk', 2); });
});
test('基板につないでいないとき：ログやデモの位置は配信局へ行かず，その解に補正は効いていない', async () => {
  const own = await open({ size: [1366, 768], boot: boot({ layout: 'corr', corr: { host: 'ntrip.example.jp', mount: 'TEST', gga: 10 } }).replace("hand('serial', 'COM3')", "hand('demo')") });
  try {
    const page = own.page, state = async (id) => (await line(id, page).locator('td').allTextContents())[1];
    await page.evaluate(() => { APP.mon.station = { id: 43, lat: 35.3, lon: 136.2 }; src.feed('rtk', 2); });
    await drawn();
    A.deepEqual([await state('fix'), await state('caster')], ['RTK Float', '未接続']); // 補正データをつないでいなければ，デモの解をそのまま
    A.notEqual(await state('distance'), '—');
    await page.evaluate(() => { poll({ state: 'open', kind: 'ntrip', bytes: 0, rate: 0 }); src.feed('rtk', 1); });
    await drawn();
    A.deepEqual([await state('caster'), await state('fix'), await state('distance')], ['位置待ち', '—', '—']);
    A.deepEqual(own.errors, []);
  } finally { await own.close(); }
});
test('つなぎ直している間（切断）は，欄を変えられない．「切断」を押すと，変えられる', async () => {
  const host = line('host').locator('input');
  await calls();
  await ev(() => poll({ state: 'lost', kind: 'ntrip', error: '127.0.0.1:39997に接続できません．ポート番号，配信局の停止' }));
  await drawn();
  A.deepEqual([(await stage('caster'))[0], await host.isDisabled(), await line('open').textContent()], ['切断', true, '切断']);
  await press('open');
  await drawn();
  A.deepEqual(await calls(), [['close']]);
  await ev(() => poll({ state: 'closed', error: '' }));
  await drawn();
  A.deepEqual([(await stage('caster'))[0], await host.isDisabled(), await line('open').textContent()], ['未接続', false, '接続']);
});
test('切断したあとも，理由は次の接続まで残る．解の古い値は残さない', async () => {
  await ev(() => poll({ state: 'closed', error: '認証の失敗．ユーザー名，パスワード' }));
  await ev(() => { poll({ error: '' }); src.lines([], 3000); });
  await drawn();
  A.equal(await line('error').textContent(), '認証の失敗．ユーザー名，パスワード');
  A.deepEqual(await stage('fix'), ['—', '—', '機', '—']);
  A.deepEqual([(await stage('caster'))[0], (await stage('um982'))[0]], ['未接続', '—']);
  A.equal(await line('host').locator('input').isDisabled(), false);
  await ev(() => { window.refuse = 'マウントポイントの書式が不正'; });
  await press('open');
  await drawn();
  A.deepEqual([await line('error').textContent(), await said()], ['マウントポイントの書式が不正', '補正データ　マウントポイントの書式が不正']); // 枠を見ていなくても分かる
  await ev(() => { window.refuse = ''; });
  await press('open');
  await drawn();
  A.equal(await line('error').isVisible(), false);
  await ev(() => poll({ state: 'open' }));
  await drawn();
  await calls();
  await press('open'); // 切断
  await drawn();
  A.deepEqual(await calls(), [['close']]);
  await ev(() => poll({ state: 'closed' }));
});
test('失敗の知らせは，つなぎ直したときと，受信が始まったときに消える．ほかの知らせは残る', async () => {
  const now = async () => { await drawn(); return said(); };
  await ev(() => { APP.say(''); poll({ state: 'connecting', error: '' }); poll({ state: 'closed', error: 'マウントポイントNAIがありません．配信局の一覧' }); });
  A.equal(await now(), '補正データ　マウントポイントNAIがありません．配信局の一覧');
  await ev(() => { window.gate = new Promise((r) => { window.pass = r; }); });
  await press('open'); // 直して，すぐつなぐ
  A.equal(await now(), '');
  await ev(() => poll()); // つなぎ始める前の状態が，あとから届く
  A.equal(await now(), '');
  await ev(() => pass());
  await ev(() => { poll({ state: 'connecting', error: '' }); poll({ state: 'open' }); poll({ state: 'lost', error: 'TESTが切れました．再接続待ち' }); });
  A.equal(await now(), '補正データ　TESTが切れました．再接続待ち');
  await ev(() => poll({ state: 'connecting' })); // まだ戻っていない
  A.equal(await now(), '補正データ　TESTが切れました．再接続待ち');
  await ev(() => poll({ state: 'open', error: '' }));
  A.equal(await now(), '');
  await ev(() => { APP.say('設定の読み取り　OK'); poll({ state: 'lost' }); poll({ state: 'open' }); });
  A.equal(await now(), '設定の読み取り　OK');
  await ev(() => { APP.say(''); poll({ state: 'closed' }); });
  await drawn();
  await calls();
});
test('配信局の一覧：近い順．選ぶとマウントポイントに入る．受信した文字はHTMLにしない', async () => {
  await ev(() => src.feed('ok', 1));
  await menu('配信局の一覧');
  await drawn();
  A.deepEqual((await calls()).map((c) => [c[0], c[1].host, c[1].port]), [['list', 'ntrip.example.jp', 2101]]);
  const rows = () => p.locator('.pane-corr .roll tbody tr').evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)));
  A.deepEqual(await rows(), [['NEAR', '11.1', 'RTCM 3.2', 'GPS+QZS', '近い局'], ['FAR', '111.0', 'RTCM 3.2', 'GPS', '遠い局'], ['NOPOS', '—', 'RTCM 3.3', 'GPS+GLO', '<b>x</b>']]);
  A.equal(await line('table').textContent(), '配信局の一覧　ntrip.example.jp　3 件');
  await p.locator('.pane-corr .roll tbody tr').first().click();
  A.equal(await line('mount').locator('input').inputValue(), 'NEAR');
  A.equal(await p.locator('.pane-corr .roll .sel td').first().textContent(), 'NEAR');
  A.equal(await ev(() => APP.corrConfig.mount), 'NEAR');
  await ev(() => { window.noList = 'ntrip.example.jp:2101から応答なし．アドレス，ポート番号，ネットワーク'; });
  await press('list');
  await drawn();
  A.equal(await line('table').textContent(), '配信局の一覧　ntrip.example.jp　0 件　ntrip.example.jp:2101から応答なし．アドレス，ポート番号，ネットワーク');
  A.equal(await rows().then((r) => r.length), 0);
});
test('低い枠：失敗の理由と，配信局の一覧は，見える所まで送る．理由は知らせにも出る', async () => {
  /* 枠の中で見えている割合（縦） */
  const part = (sel) => p.locator(sel).evaluate((n) => { const r = n.getBoundingClientRect(), b = document.querySelector('.pane-corr').getBoundingClientRect(); return Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)) / r.height; });
  const why = 'マウントポイントNOSUCHがありません';
  await ev(() => { window.noList = ''; });
  for (const [l, w, h] of [['std', 1440, 860], ['std', 911, 512], ['corr', 911, 512]]) {
    await p.setViewportSize({ width: w, height: h });
    await ev((l) => { APP.act('layout', l); APP.act('layoutReset'); APP.act('show', 'corr'); APP.say(''); document.querySelector('.pane-corr').scrollTop = 0; poll({ state: 'connecting', error: '' }); }, l);
    await drawn();
    await ev((e) => poll({ state: 'closed', error: e }), why); // つなぎに行ったあとで，失敗が分かる
    await drawn();
    A.deepEqual([await line('error').textContent(), await said()], [why, `補正データ　${why}`]);
    A.ok(await part('#corrError') > 0.95, `${l} ${w}：理由が見えない`);
    // 送ったあとは，利用者が動かした位置を変えない
    await ev(() => { document.querySelector('.pane-corr').scrollTop = 0; });
    await drawn();
    A.equal(await ev(() => document.querySelector('.pane-corr').scrollTop), 0);
    await menu('配信局の一覧');
    await drawn();
    A.ok(await part('.pane-corr .roll tbody tr >> nth=0') > 0.95, `${l} ${w}：一覧が見えない`);
    A.equal(await p.locator('.pane-corr .roll').evaluate((n) => n.scrollWidth - n.clientWidth), 0);
    await ev(() => { document.querySelector('.pane-corr').scrollTop = 0; });
  }
  await p.setViewportSize({ width: 1366, height: 768 });
  await ev(() => { APP.act('layout', 'std'); APP.act('layoutReset'); APP.act('layout', 'corr'); });
  await drawn();
  await calls();
});
test('配信局の一覧：長い名前があっても，5つの列が全部，横に送らずに見える．長いものは折り返す', async () => {
  await ev(() => { window.noList = ''; const list = api.corr_list; api.corr_list = async (c) => { const r = await list(c); r.list.push({ mount: 'VERY-LONG-MOUNTPOINT-NAME-RTCM33-MSM7-0001', name: '長い名前'.repeat(30), format: 'RTCM 3.3', nav: 'GPS+GLO+GAL+BDS+QZS', lat: null, lon: null }); api.corr_list = list; return r; }; });
  await press('list');
  await drawn();
  for (const width of [1366, 911]) { // 補正の配置の枠．911では，縦のスクロールバーも出る
    await p.setViewportSize({ width, height: width === 911 ? 512 : 768 });
    await drawn();
    const got = await p.locator('.pane-corr .roll').evaluate((n) => { const r = n.getBoundingClientRect(), of = (c) => c.getBoundingClientRect(), long = [...n.querySelectorAll('tbody tr')].at(-1).cells; return { wide: n.scrollWidth - n.clientWidth, shown: [...n.querySelectorAll('th')].filter((c) => of(c).right <= r.left + n.clientWidth).map((c) => c.textContent), cut: [...long].filter((c) => c.scrollWidth > c.clientWidth || c.scrollHeight > c.clientHeight + 1).map((c) => c.textContent), text: [...long].map((c) => c.textContent), rows: n.querySelectorAll('tbody tr').length }; });
    A.deepEqual(got, { wide: 0, shown: ['マウントポイント', '距離 [km]', '形式', '衛星系', '名前'], cut: [], text: ['VERY-LONG-MOUNTPOINT-NAME-RTCM33-MSM7-0001', '—', 'RTCM 3.3', 'GPS+GLO+GAL+BDS+QZS', '長い名前'.repeat(30)], rows: 4 }, `${width}`);
  }
  await p.setViewportSize({ width: 1366, height: 768 });
});
test('配信局の一覧：低い枠では枠だけを送る．数と「件」が，行の終わりで分かれない', async () => {
  const host = await line('host').locator('input').inputValue(), lines = [];
  await ev(() => { const list = api.corr_list; api.corr_list = async (c) => { api.corr_list = list; const r = await list(c); return { ...r, list: Array.from({ length: 12 }, (_, i) => ({ ...r.list[0], mount: `M${i}` })) }; }; });
  await press('list');
  await drawn();
  for (const [w, h, inner] of [[1366, 768, true], [1280, 720, true], [911, 512, false]]) {
    await p.setViewportSize({ width: w, height: h });
    await drawn();
    const got = await ev(() => { const n = document.querySelector('.pane-corr'), r = n.querySelector('.roll'); return [r.scrollHeight > r.clientHeight, n.scrollHeight > n.clientHeight]; });
    A.deepEqual(got, [inner, !inner], `${w}×${h}：一覧の中の送り，枠の送り`); // どちらか1つだけ
  }
  for (let n = 10; n <= 44; n++) { // 名前の長さを1字ずつ変えて，折れる所を動かす
    const parts = await ev((s) => { const c = document.querySelector('[data-help="corr.table"]'), old = c.firstChild.data; c.firstChild.data = `配信局の一覧　${s}　`; const k = c.querySelector('span'), out = [k.getClientRects().length, c.offsetHeight]; c.firstChild.data = old; return out; }, 'n'.repeat(n));
    A.equal(parts[0], 1, `${n}字`);
    lines.push(parts[1]);
  }
  A.ok(Math.min(...lines) < Math.max(...lines), '折れる長さまで試していない');
  await p.setViewportSize({ width: 1366, height: 768 });
  A.equal(await line('host').locator('input').inputValue(), host);
  await calls();
});
test('接続の設定：実際の長さの配信局の名前が，切れずに入る', async () => {
  for (const [id, v] of [['host', 'ntrip.example-network.co.jp'], ['mount', 'RTCM33-MSM7-TOKYO-01']]) {
    const input = line(id).locator('input'), old = await input.inputValue();
    await input.fill(v);
    A.ok(await input.evaluate((n) => n.scrollWidth <= n.clientWidth), id);
    await input.fill(old);
  }
});
test('2台目のシリアルとファイル：渡す設定', async () => {
  const opened = async () => { await calls(); await press('open'); await drawn(); return (await calls()).filter((c) => c[0] === 'open'); };
  await pick('kind', '2台目のシリアル');
  A.equal(await line('host').isVisible(), false);
  A.deepEqual(await opened(), []);
  A.equal(await said(), 'ポートなし');
  await line('device').locator('button').click();
  await p.locator('.pop').getByText('COM5　CP2102', { exact: true }).click();
  await pick('baud', '57600');
  A.deepEqual(await opened(), [['open', { kind: 'serial', device: 'COM5', baud: 57600 }]]);
  // 別の受け取り方でつないでいる間は，設定を配信局へ切り替えない
  await ev(() => { APP.say(''); poll({ state: 'open', kind: 'serial' }); });
  await drawn();
  A.equal(await line('list').isDisabled(), true);
  await p.locator('#menu span').nth(3).click();
  const item = p.locator('.pop [role^=menuitem]', { hasText: '配信局の一覧' });
  A.equal(await item.getAttribute('aria-disabled'), 'true'); // メニューも，枠のボタンと同じに灰色
  await item.click({ force: true }); // 灰色でも押してみる
  await drawn();
  A.deepEqual([await said(), await ev(() => APP.corrConfig.kind), (await calls()).length], ['', 'serial', 0]);
  await p.keyboard.press('Escape');
  await ev(() => poll({ state: 'closed', kind: null }));
  await drawn();
  await pick('kind', 'ファイル');
  await press('browse');
  A.equal(await line('path').locator('input').first().inputValue(), 'C:/log/base.rtcm3');
  // 長い場所は，終わりのファイル名が見える
  await ev(() => { document.querySelector('#p-corr [data-help="corr.path"] input').value = 'C:/Users/wasa/Documents/UM-center/2026/base.rtcm3'; });
  await drawn();
  A.ok(await line('path').locator('input').first().evaluate((n) => n.scrollWidth > n.clientWidth && n.scrollLeft >= n.scrollWidth - n.clientWidth - 1));
  await line('rate').locator('input').fill('0');
  A.equal(await line('rate').locator('input').getAttribute('class'), 'r bad');
  await drawn();
  A.equal(await said(), '流す速さ　範囲外　1〜1000000');
  await line('rate').locator('input').fill('800');
  await pick('loop', 'あり');
  A.deepEqual(await opened(), [['open', { kind: 'file', path: 'C:/log/base.rtcm3', rate: 800, loop: true }]]);
});
test('次の起動：設定は戻り，パスワードは空', async () => {
  await pick('kind', 'NTRIP');
  await sleep(400);
  const saved = await ev(() => saves.at(-1)), next = await open({ size: [1366, 768], boot: boot(saved) });
  try {
    await next.page.locator('#p-corr').waitFor();
    A.deepEqual(await Promise.all(['host', 'port', 'mount', 'user', 'password'].map((id) => line(id, next.page).locator('input').inputValue())), ['ntrip.example.jp', '2101', 'NEAR', 'wasa', '']);
    A.equal(await line('gga', next.page).locator('button').textContent(), '10');
    A.deepEqual(next.errors, []);
  } finally { await next.close(); }
});
test('RTCM：番号，内容，周期，PCの時計での時刻，CRCエラー．止まったものは—', async () => {
  await ev(() => { APP.mon.rows = [{ num: 1005, title: '基準局の座標', n: 12, bad: 0, period: 10, rate: 0.1, last: 9e5 - 4000 }, { num: 1074, title: 'GPS MSM4', n: 120, bad: 2, period: 1, rate: 0, last: 9e5 - 8000 }]; APP.mon.frames = 132; APP.mon.bad = 2; APP.mon.station = { id: 43, lat: 35.3322, lon: 136.28, h: 130, x: -3787000.1234, y: 3625000, z: 3667000 }; });
  await drawn();
  const at = await ev(() => Date.now()), rows = (await p.locator('#rtcm tr').evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)))).slice(1);
  A.deepEqual(rows.map((r) => [r[0], r[1], r[2], r[4]]), [['1005', '基準局の座標', '10.0', '0'], ['1074', 'GPS MSM4', '—', '2']]);
  const ms = rows.map((r) => { const m = /^(\d\d):(\d\d):(\d\d\.\d)$/.exec(r[3]); return (m[1] * 3600 + m[2] * 60 + +m[3]) * 1000; });
  A.ok(Math.abs(((at % 86400e3) - ms[0]) - 4000) < 1000, `${rows[0][3]}`); // UTC．届いたのは4秒前
  A.ok(Math.abs(ms[0] - ms[1] - 4000) <= 200, `${rows.map((r) => r[3])}`);
  A.match(await p.locator('#p-rtcm h2').textContent(), /132 枠612 B\/sCRCエラー 2$/);
  // 止まったものは灰色．1回だけ届いた番号（10〜30秒おきのもの）は，30秒までは止まったとみなさない
  const gray = async (r) => { await ev((r) => { APP.mon.rows = [{ num: 1005, title: '基準局の座標', n: 1, bad: 0, period: null, rate: 0, last: 9e5 - 4000, ...r }]; }, r); await drawn(); return p.locator('#rtcm tr').nth(1).evaluate((n) => [n.className, n.cells[2].textContent]); };
  const before = await ev(() => APP.mon.rows);
  A.deepEqual([await gray({}), await gray({ last: 9e5 - 29900 }), await gray({ last: 9e5 - 30000 }), await gray({ n: 5, period: 1 }), await gray({ n: 5, period: 10, rate: 0.1 })], [['', '—'], ['', '—'], ['O', '—'], ['O', '—'], ['', '10.0']]);
  await ev((rows) => { APP.mon.rows = rows; }, before);
  // メッセージの木で選ぶと，中身の枠に基準局の座標が出る
  await ev(() => { APP.act('layout', 'conf'); });
  await p.click('#tree [data-help="message.rtcm"]');
  await drawn();
  await p.locator('#tree .mono', { hasText: '1005' }).click();
  await drawn();
  const fields = Object.fromEntries((await p.locator('#fields tr').evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)))).slice(1).map((r) => [r[1], `${r[2]} ${r[3]}`.trim()]));
  A.deepEqual([fields.内容, fields.周期, fields.基準局ID, fields.緯度, fields.楕円体高, fields.X], ['基準局の座標', '10.0 s', '43', '35.33220000 °', '130.000 m', '-3787000.1234 m']);
});
test('一時停止：補正データの表も，止めた時点の値のまま', async () => {
  await ev(() => { APP.act('layout', 'corr'); poll({ state: 'open', rate: 100, age: 0.1, error: '' }); });
  await drawn();
  await ev(() => APP.act('pause'));
  await drawn();
  await ev(() => { poll({ rate: 999, age: 9 }, 9.5e5); APP.mon.frames = 5000; });
  await p.dblclick('#p-corr h2 span'); // 大きさを変えて描き直させる
  await drawn();
  A.deepEqual([(await stage('caster'))[1], (await stage('pc'))[1]], ['100', '132']);
  await p.dblclick('#p-corr h2 span');
  await ev(() => APP.act('play'));
  await drawn();
  A.deepEqual([(await stage('caster'))[1], (await stage('pc'))[1]], ['999', '5000']);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
