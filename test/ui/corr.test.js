// 補正データの枠：接続の設定，パスワード，4行の表，配信局の一覧，エラー．RTCMの枠と，中身の枠のRTCM．Pythonと監視（RTCM）は偽物
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

const LIST = [{ mount: 'FAR', name: '遠い局', format: 'RTCM 3.2', nav: 'GPS', lat: 36.2952, lon: 136.2461 }, { mount: 'NOPOS', name: '<b>x</b>', format: 'RTCM 3.3', nav: 'GPS+GLO', lat: null, lon: null }, { mount: 'NEAR', name: '近い局', format: 'RTCM 3.2', nav: 'GPS+QZS', lat: 35.3952, lon: 136.2461 }];
const boot = (saved) => `
window.calls = []; window.saves = []; window.src = hand();
const ok = { ok: true, error: '' };
RTCM.Monitor = class { constructor() { this.reset(); } reset() { Object.assign(this, { bytes: 0, frames: 0, bad: 0, last: null, station: null, rows: [], resets: (this.resets || 0) + 1 }); } push() {} rate() { return 612.4; } list() { return this.rows; } };
RTCM.distance = (s, lat, lon) => (s ? Math.abs(s.lat - lat) * 111000 : null);
window.api = { load: async () => (${JSON.stringify(saved)}), save: async (s) => { saves.push(s); return ok; }, info: async () => ({}),
  ports: async () => [{ device: 'COM3', name: 'CH340', id: 'A' }, { device: 'COM5', name: 'CP2102', id: 'B' }],
  corr_open: async (c) => { calls.push(['open', c]); await window.gate; return window.refuse ? { ok: false, error: refuse } : ok; }, corr_close: async () => { calls.push(['close']); return ok; },
  corr_list: async (c) => { calls.push(['list', c]); return window.noList ? { ok: false, error: noList, list: [] } : { ok: true, error: '', list: ${JSON.stringify(LIST)} }; },
  open_file: async (kind) => { calls.push(['file', kind]); return { ok: true, path: 'C:/log/base.rtcm3', text: '', error: '' }; } };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.corr = { state: 'closed', kind: null, name: '', bytes: 0, sent: 0, rate: 0, age: null, sent_age: null, error: '' };
window.poll = (change = {}, now = 9e5) => APP.poller.onStatus({ ok: true, state: 'closed', opens: 0, now, rec: { on: false, path: '', bytes: 0 }, corr: Object.assign(corr, change), error: '' });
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
test('接続：設定をそのまま渡す．二重に開かない．成功したら監視を始めからにする', async () => {
  const resets = await ev(() => { window.gate = new Promise((r) => { window.pass = r; }); return APP.mon.resets; });
  await press('open');
  await ev(() => APP.act('corr')); // 返事の前にもう一度
  await ev(() => pass());
  await drawn();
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
  A.deepEqual([await stage('um982'), await line('um982').getAttribute('class') || ''], [['—', '48210', 'B', '0.5'], '']); // 送った量は残るが，今は送っていない
  await ev(() => poll({ state: 'open', error: '', sent: 0, sent_age: null }));
  await drawn();
  A.equal((await stage('um982'))[0], '—');
  await ev(() => poll({ sent: 48210, sent_age: 9 }));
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
  A.equal(await line('error').textContent(), 'マウントポイントの書式が不正');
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
  await ev(() => poll({ state: 'open' }));
  await drawn();
  A.equal(await line('list').isDisabled(), true);
  await menu('配信局の一覧');
  await drawn();
  A.deepEqual([await said(), await ev(() => APP.corrConfig.kind), (await calls()).length], ['配信局の一覧　接続中', 'serial', 0]);
  await ev(() => poll({ state: 'closed' }));
  await drawn();
  await pick('kind', 'ファイル');
  await press('browse');
  A.equal(await line('path').locator('input').first().inputValue(), 'C:/log/base.rtcm3');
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
