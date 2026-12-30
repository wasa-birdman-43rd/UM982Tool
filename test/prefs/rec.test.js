// 環境設定「記録」の効き目．画面は test/ui/_page.js で開く．Pythonの側の効き目は，py に書いた試験で見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../../web/prefs.js');
const UM = require('../../web/core.js');
const { effects } = require('./_run.js');
const { open, sleep } = require('../ui/_page.js');

/* api.prefs に最後に渡った値．入っていないか，まだ呼ばれていなければ「なし」 */
const told = (id) => async (ui) => { const last = (await ui.calls('prefs')).at(-1); return last && Object.hasOwn(last[0], id) ? last[0][id] : 'なし'; };
const py = (id, value, name) => ({ value, was: 'なし', now: value, see: told(id), py: name });
const status = (ui) => ui.ev(() => { const n = document.querySelector('#s-rec'); return [n.textContent.replace(/ \d\d:\d\d:\d\d$/, ' 時刻'), n.className]; });
/* poll() の結果の，記録の所 */
const poll = (ui, rec) => ui.ev((r) => APP.poller.onStatus({ now: 1000, state: 'closed', rec: r }), rec);
const OFF = { on: false, path: '', bytes: 0 };
let files = 0; // 記録のファイルの名前．終えた記録と同じ名前は，古い結果として捨てられる
/* 記録を始め，画面の時計を90秒進めて，呼ばれた record と，ステータスバー，知らせを見る．まだ記録中なら，最後に止める */
const recorded = async (ui) => {
  await ui.ev(() => {
    if (!window.real) { window.real = performance.now.bind(performance); window.skew = 0; performance.now = () => real() + skew; }
    calls.splice(0, calls.length, ...calls.filter(([n]) => n !== 'record'));
    answers.record = (on) => ({ ok: true, path: on ? 'C:\\記録\\a.log' : 'C:\\記録\\a.log', bytes: 0, error: '' });
    return APP.act('record');
  });
  await poll(ui, { on: true, path: 'C:\\記録\\a.log', bytes: 12000 });
  await ui.ev(() => { src.lines(src.machine.command('VERSIONA')); skew += 90000; });
  await sleep(1500); // 止める前に，版の行と，次の poll() を待つ
  const seen = [(await ui.calls('record')).flat(), ...await status(ui), await ui.text('#s-say')];
  if (await ui.ev(() => APP.rec.on)) await ui.ev(() => APP.act('record'));
  await poll(ui, OFF);
  return seen;
};
const csv = async (ui) => {
  await ui.ev(() => { calls.splice(0, calls.length, ...calls.filter(([n]) => n !== 'save_file')); return APP.act('csv'); });
  const [head, ...rows] = (await ui.calls('save_file'))[0][1].slice(1).split('\r\n').filter(Boolean);
  return [head, [',', ';', '\t'].filter((c) => rows.every((row) => row.split(c).length === 22))]; // 全部の行を22の欄に分ける字
};
const HEAD = 'UTC,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],標高 [m],使用衛星 [機],HDOP,緯度σ [m],経度σ [m],標高σ [m],対地速度 [m/s],進路 [°],補正の古さ [s],方位 [°],ピッチ [°],方位σ [°],ピッチσ [°],基線長 [m],方位の解,主 平均受信強度 [dB-Hz],副 平均受信強度 [dB-Hz],日付（UTC）';

effects(['rec'], {
  'rec.folder': py('rec.folder', 'D:\\記録', 'test_api.RecordPlaceTest.test_folder'),
  'rec.name': py('rec.name', '電装_{port}_{date}{time}', 'test_link.RecordPrefsTest.test_name'),
  'rec.split': py('rec.split', 5, 'test_link.RecordPrefsTest.test_split'),
  'rec.splitTime': py('rec.splitTime', 10, 'test_link.RecordPrefsTest.test_split_time'),
  'rec.limit': { value: 1, was: [[true], '記録 12.0 kB', '', ''], now: [[true, false], '自動停止 時刻', 'x', '記録　自動停止　1 分　保存　C:\\記録\\a.log'], see: recorded },
  'rec.free': { value: 500, was: [['記録 3.2 MB', ''], 'なし'], now: [['記録 3.2 MB　空き 480.0 MB', 'x'], 500], py: 'test_link.RecordPrefsTest.test_room',
    before: (ui) => poll(ui, { on: true, path: `${++files}.log`, bytes: 3.2e6, free: 480e6 }), see: async (ui) => { const seen = [await status(ui), await told('rec.free')(ui)]; await poll(ui, OFF); return seen; } }, // 記録中のままだと，版を3秒ごとに聞き直し，次の番号に混ざる
  'rec.awake': py('rec.awake', 'link', 'test_link.RecordPrefsTest.test_awake'),
  'csv.cols': { value: ['hdg', 'utc', 'len'], was: HEAD, now: '方位 [°],UTC,基線長 [m]', see: async (ui) => (await csv(ui))[0] },
  'csv.sep': { value: 'semi', was: [HEAD, [',']], now: [HEAD.replaceAll(',', ';'), [';']], see: csv },
});

/* ---- CSVの列と区切り ---- */
/* 位置，方位，日付のそろった，1つの時刻 */
function rows() {
  const rx = new UM.Rx();
  [UM.nmea('GNRMC,143000.00,A,3523.7100,N,13614.7700,E,10.0,200.0,271226,,,A,V'), UM.nmea('GNGGA,143000.00,3523.7100,N,13614.7700,E,1,20,0.6,86.4,M,37.1,M,,'),
    UM.uni('UNIHEADINGA,89,GPS,FINE,2451,52218000,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5018,270.1234,1.2345,0.0000,0.1234,0.8000,"999",29,25,25,21,3,01,3,f3')].forEach((s, i) => rx.feed(s, 1000 + i));
  return rx.rows;
}
const set = (values) => { A.equal(PREFS.resetAll().ok, true); for (const [id, v] of Object.entries(values)) A.deepEqual(PREFS.set(id, v), { ok: true, why: '' }, id); };
const lines = (text) => { A.equal(text[0], '\ufeff'); return text.slice(1).split('\r\n').filter(Boolean); };

test('列の表は，core.js の並びと同じ．列と区切りを変えて「UTCとm」にしても，値は同じ', () => {
  A.deepEqual(PREFS.item('csv.cols').choices.map(([k]) => k), UM.COLUMNS.map(([k]) => k));
  set({ 'csv.cols': ['utc', 'date', 'alt', 'v', 'hdg', 'len'], 'csv.sep': 'tab', 'fmt.time': 'jst', 'fmt.height': 'ell', 'fmt.speed': 'kmh', 'fmt.heading': '180', 'fmt.length': 'cm' });
  A.deepEqual(lines(UM.csv(rows())), ['日本時間\t日付（日本時間）\t楕円体高 [m]\t対地速度 [km/h]\t方位 [°，±180]\t基線長 [cm]', '23:30:00.000\t2026-12-27\t123.5000\t18.520\t-89.8766\t50.18']);
  A.equal(PREFS.set('fmt.csv', 'fixed').ok, true);
  A.deepEqual(lines(UM.csv(rows())), ['UTC\t日付（UTC）\t標高 [m]\t対地速度 [m/s]\t方位 [°]\t基線長 [m]', '14:30:00.000\t2026-12-27\t86.4000\t5.144\t270.1234\t0.5018']);
  set({});
});
test('欄の中に区切りがあれば，その区切りのときだけ囲む', () => {
  const S = require('../../web/stats.js'), result = { e: 1, n: 1, u: 1, h: 1, d: 1, az: 1, sh: 1 };
  const first = (name) => lines(S.twoPointCsv(result, name))[0];
  for (const [sep, char, boxed] of [['comma', ',', 'a,b'], ['tab', '\t', 'a\tb'], ['semi', ';', 'a;b']]) {
    set({ 'csv.sep': sep });
    for (const name of ['a,b', 'a\tb', 'a;b']) A.equal(first(name), `受信元${char}${name === boxed ? `"${name}"` : name}`);
    A.equal(first('a"b'), `受信元${char}"a""b"`);
  }
  set({ 'csv.sep': 'semi' });
  const row = [{ ...rows()[0], type: 'A;B' }];
  A.match(lines(UM.csv(row))[1], /;"A;B";/);
  A.match(lines(S.staticCsv({ dur: 1, lat: 35, lon: 136, q: 1, items: [{ key: 'e', label: '東西', n: 1, mean: 1, sd: 1, max: 1, miss: 0 }] }, 'x;y'))[0], /^受信元;"x;y"$/);
  set({});
});

/* ---- 記録の保存先の知らせと，自動で止めるときの決まり ---- */
describeUi();
function describeUi() {
  let ui, p, ev;
  before(async () => {
    ui = await open({ boot: `
const ok = { ok: true, error: '' };
window.calls = [];
window.answers = {};
window.api = new Proxy({}, { get: (_, name) => async (...a) => { calls.push([name, ...a]); return answers[name] ? answers[name](...a) : { load: {}, info: { version: '1' }, ports: [], poll: { ...ok, state: 'closed' } }[name] || ok; } });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
const real = performance.now.bind(performance); window.skew = 0; performance.now = () => real() + skew;
APP.boot({ api, source: src }).then(() => { src.feed('ok', 5); src.lines(src.machine.command('VERSIONA')); window.done = true; });` });
    p = ui.page;
    ev = (f, a) => p.evaluate(f, a);
    await p.waitForFunction(() => window.done);
  });
  after(() => ui.close());
  const at = (rec, more = {}) => ev((r) => APP.poller.onStatus(r), { now: 1000, state: 'closed', rec, ...more });
  const say = () => p.locator('#s-say').textContent();
  const start = async (path = 'C:\\a.log', error = '') => {
    await ev(([a, b]) => { answers.record = (on) => ({ ok: true, path: on ? a : a, bytes: 0, error: on ? b : '' }); return APP.act('record'); }, [path, error]);
    await sleep(130);
    const said = await say();
    await at({ on: true, path, bytes: 1 });
    await ev(() => src.lines(src.machine.command('VERSIONA')));
    await sleep(130);
    return said;
  };
  const stops = () => ev(() => calls.filter(([n, on]) => n === 'record' && !on).length);

  test('保存先が使えず，はじめの場所に書いているときは，知らせを出す', async () => {
    A.equal(await start('C:\\Documents\\a.log', 'E:\\記録を使えません．保存先　C:\\Documents'), 'E:\\記録を使えません．保存先　C:\\Documents');
    A.equal(await p.locator('#s-rec').textContent(), '記録 1 B');
    await ev(() => APP.act('record'));
    await at(OFF);
  });
  test('自動で止める時間：始めたときの値を使う．分かれても数え続ける．最小化していても止まる．次に自分で止めたときは，ふだんの字', async () => {
    await ev(() => PREFS.set('rec.limit', 2));
    await start();
    await ev(() => { PREFS.set('rec.limit', 1); skew += 90000; });
    await sleep(1300);
    A.equal(await stops(), 1, '始めたあとに短くしても，その記録には効かない'); // 1つは，上の試験の分
    await at({ on: true, path: 'C:\\b.log', bytes: 2 }); // 分かれた
    await ev(() => { src.lines(src.machine.command('VERSIONA')); Object.defineProperty(document, 'hidden', { value: true, configurable: true }); skew += 40000; });
    await p.waitForFunction(() => !APP.rec.on);
    A.equal(await stops(), 2);
    await ev(() => { delete document.hidden; });
    await at(OFF);
    await sleep(130);
    A.match(await p.locator('#s-rec').textContent(), /^自動停止 \d\d:\d\d:\d\d$/);
    A.equal(await p.locator('#s-rec').getAttribute('class'), 'x');
    A.equal(await say(), '記録　自動停止　2 分　保存　C:\\a.log');
    await start();
    await ev(() => APP.act('record'));
    await at(OFF);
    await sleep(130);
    A.match(await p.locator('#s-rec').textContent(), /^記録終了 /);
    A.equal(await p.locator('#s-rec').getAttribute('class'), '');
    await ev(() => { skew += 200000; });
    await sleep(1300);
    A.equal(await stops(), 3, '止めたあとに，もう一度止めない');
    await ev(() => PREFS.resetAll());
    A.deepEqual(ui.errors, []);
  });
  test('空きの警告は，見ない設定（0）のときと，足りているときは出ない', async () => {
    const seen = async (mb, free) => { await ev((v) => PREFS.set('rec.free', v), mb); await at({ on: true, path: 'a', bytes: 1000, ...(free != null && { free }) }); await sleep(130); return p.locator('#s-rec').textContent(); };
    A.equal(await seen(0, 5), '記録 1.0 kB');
    A.equal(await seen(100, null), '記録 1.0 kB');
    A.equal(await seen(100, 100e6), '記録 1.0 kB');
    A.equal(await seen(100, 99.9e6), '記録 1.0 kB　空き 99.9 MB');
    await at(OFF);
    await ev(() => PREFS.resetAll());
  });
}
