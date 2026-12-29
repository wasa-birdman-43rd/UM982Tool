// 「ヘルプ」メニューの，配布ページ，不具合の報告，報告用の情報をコピー．画面は _page.js で開く．外へはつながない（開く関数は偽物）
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PREFS = require('../../web/prefs.js');
const R = require('../../web/report.js');
const { open, sleep } = require('./_page.js');

const HOME = 'https://github.com/wasa-birdman-43rd/UM982Tool', NEW = `${HOME}/issues/new?template=bug_report.md`;

/* ---- 知らせの文から落とすもの ---- */
test('知らせの文から，場所，名前，アドレス，命令の中身を落とす．理由は残す', () => {
  const cases = [ // [知らせ, 残る字, 落とす字]
    ['C:\\Users\\昌樹\\Documents\\UM-centerを使えません．保存先　D:\\昌樹 の記録', '（省略）を使えません．', ['昌樹', 'Users', 'D:', 'の記録']],
    ['C:\\Users\\電装　太郎．次郎\\a.logを開けません．権限なし', '権限なし', ['電装', '太郎', '次郎', 'Users', 'a.log']],
    ['\\\\server\\共有\\昌樹を使えません．保存先　C:\\Users\\昌樹\\Documents\\UM-center', '', ['server', '共有', '昌樹']],
    ['記録の終わりを書き込み中　C:\\Users\\昌樹\\Documents\\UM-center\\um982_1.log', '記録の終わりを書き込み中', ['昌樹', 'Users', '.log']],
    ['記録の終わりを書けません．空き容量なし　D:\\昌樹 の記録\\um982_1.log', '記録の終わりを書けません．空き容量なし', ['昌樹', 'D:', '.log']],
    ['記録を止めました．書き込みの遅れ．保存先　C:\\Users\\昌樹\\Documents\\UM-center', '記録を止めました．書き込みの遅れ', ['昌樹', 'Users']],
    ['/home/masaki/Documentsを使えません．保存先　/home/masaki', '', ['masaki', 'home']],
    ['昌樹の家.logを開けません．ほかのソフトが使用中', '（省略）を開けません．ほかのソフトが使用中', ['昌樹', '.log']],
    ['昌樹の家を開けません．権限なし', '（省略）を開けません．権限なし', ['昌樹']],
    ['補正データ　caster.example.jpから30秒データなし．再接続待ち', '補正データ　（省略）から30秒データなし．再接続待ち', ['caster', 'example']],
    ['補正データ　MOUNT01が切れました．再接続待ち', '補正データ　（省略）が切れました．再接続待ち', ['MOUNT01']],
    ['補正データ　192.168.10.5を開けません．相手の応答なし', '相手の応答なし', ['192', '168']],
    ['補正データ　認証の失敗　user:himitsu@caster', '補正データ　認証の失敗', ['user', 'himitsu', 'caster']],
    ['socket://127.0.0.1:5000を開けません．相手の応答なし', '相手の応答なし', ['127', '5000']],
    ['設定　1件失敗　MODE BASE 35.39516667 136.24616667 85.4：PARSING FAILD', '設定　1件失敗　MODE', ['35', '136', '85', 'PARSING']],
    ['コンソール　1件失敗　LOG ひみつ：返事なし', '1件失敗', ['ひみつ']],
    ['MODE BSE 35.39516667 136.24616667 85.40　この命令はない', 'MODE　この命令はない', ['BSE', '35', '136', '85']],
    ['MODE BSE 35.40 136.25 85.4　PARSING FAILD', 'MODE', ['BSE', '35', '136', '85', 'PARSING']],
    ['mode base 35.40 136.25 85.4　返事なし', '返事なし', ['35', '136', '85']],
    ['MOED BASE 35.40 136.25 85.4　返事なし', '返事なし', ['35', '136', '85']],
    ['設定　送信なし　MODE BASE 35.40 136.25 85.4', '設定　送信なし　MODE', ['35', '136', '85']],
    ['基本の出力　3件失敗　GPGGA 0.2：返事なし', '基本の出力　3件失敗　GPGGA', []],
    ['文字の大きさ　今の窓では 13 pxまで', '13', []],
    ['記録　自動停止　30 分', '30 分', []],
    ['再接続の間隔　範囲外　0.5〜10 s', '範囲外　0.5〜10 s', []],
    ['位置の送信間隔　範囲外　-180〜360 °', '範囲外　-180〜360', []],
    ['名前　20文字まで', '名前　20文字まで', []],
    ['$GNGGA,030000.00,3523.7100,N,13614.7700,E,1,20,0.6,85.0,M,37.0,M,,*5C', '', ['3523', '13614', 'GNGGA', '85.0']],
    ['位置　35.39516667　136.24616667', '位置', ['35.39', '136.24']],
    ['COM3を開けません．ほかのソフトが使用中', 'COM3を開けません．ほかのソフトが使用中', []],
    ['COM12が切れました．再接続待ち', 'COM12が切れました．再接続待ち', []],
    ['記録を止めました．空き容量なし', '記録を止めました．空き容量なし', []],
    ['ブラウザを開けません', 'ブラウザを開けません', []],
    ['プログラムの内部で失敗．ValueError', 'プログラムの内部で失敗．ValueError', []],
    ['位置の送信間隔　範囲外　1〜60', '位置の送信間隔　範囲外　1〜60', []],
  ];
  for (const [text, keep, drop] of cases) {
    const got = R.clean(text);
    A.ok(got.includes(keep), `${text} → ${got}`);
    for (const s of drop) A.ok(!got.includes(s), `${s} が残った：${text} → ${got}`);
  }
  A.equal(R.clean('基地　切断', ['基地', '', null, undefined]), '（省略）　切断');
  A.equal(R.clean('a'.repeat(100000)).length < 600, true);
});
test('環境設定：場所，自由な文字，一覧と，secret の印の付いた項目，緯度と経度は，「変更あり」だけにする', () => {
  const x = (id, type, more) => ({ id, type, ...more });
  for (const hide of [x('rec.folder', 'path'), x('rec.name', 'text'), x('console.macros', 'list'), x('console.hide', 'text'), x('scatter.lat', 'number'), x('scatter.lon', 'number'), x('scatter.alt', 'number'), PREFS.item('graph.y.alt.lo'), PREFS.item('graph.y.alt.hi'), x('zz.a', 'choice', { secret: true })]) A.equal(R.hidden(hide), true, hide.id);
  for (const show of [x('fmt.latlonDigits', 'number'), x('fmt.height', 'choice'), x('corr.silence', 'number'), x('key.connect', 'key')]) A.equal(R.hidden(show), false, show.id);
  for (const item of PREFS.ITEMS) if (['path', 'text', 'list'].includes(item.type)) A.ok(R.hidden(item), item.id);
  A.equal(PREFS.set('rec.folder', 'C:\\Users\\昌樹\\log').ok && PREFS.set('rec.name', '昌樹_{date}_{time}').ok && PREFS.set('diag.len', 5).ok && PREFS.set('csv.sep', 'tab').ok, true);
  A.deepEqual(R.prefs().sort(), ['csv.sep　CSVの区切り：タブ', 'diag.len　基線長の差の上限：5 cm', 'rec.folder　保存先：変更あり', 'rec.name　ファイル名の形：変更あり']);
  A.deepEqual(R.mine().sort(), ['C:\\Users\\昌樹\\log', '昌樹_{date}_{time}']);
  PREFS.resetAll();
});

/* ---- 画面から ---- */
const BOOT = `
const ok = { ok: true, error: '' };
window.calls = [];
window.answers = { load: () => window.stored, info: () => ({ version: '1.2.0-rc.2' }), machine: () => ({ ...ok, os: 'Windows 11（10.0.26100）', webview2: '143.0.3650.96' }), ports: () => [{ device: 'COM3', name: '昌樹のポート', id: 'A' }], poll: () => ({ ...ok, state: 'closed' }) };
window.api = new Proxy({}, { get: (_, name) => async (...a) => { calls.push([name, ...a]); return (answers[name] || (() => ok))(...a); } });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api, source: src }).then(() => { src.feed('ok', 5); src.lines(src.machine.command('VERSIONA')); window.done = true; });`;
/* 開く関数と，クリップボードを差し替える．どちらも，外へは出ない */
const FAKE = (s) => {
  window.stored = s;
  window.opened = [];
  window.copied = [];
  window.open = (...a) => { opened.push(a); return null; };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { if (window.noClipboard) throw new Error('x'); copied.push(t); } }, configurable: true });
};
const SECRETS = { corr: { kind: 'ntrip', host: 'caster.example.jp', port: 2101, mount: 'HIMITSU01', user: 'masaki43', gga: 0, path: 'C:\\Users\\昌樹\\基準局.rtcm' }, prefs: { 'rec.folder': 'C:\\Users\\昌樹\\記録', 'rec.name': 'ひみつ_{date}_{time}', 'diag.len': 5 } };
let ui, p, ev;
const start = async (boot, stored) => {
  if (ui) await ui.close();
  ui = await open({ boot, init: FAKE, arg: { version: 1, ...stored } });
  p = ui.page;
  ev = (f, a) => p.evaluate(f, a);
  await p.waitForFunction(() => window.done);
};
before(() => start(BOOT, SECRETS));
after(() => ui.close());
const pick = async (name) => { await p.locator('#menu span').nth(6).click(); await p.click(`.pop >> text="${name}"`); await sleep(200); };
const copy = async () => { await ev(() => { copied.length = 0; }); await pick('報告用の情報をコピー'); const all = await ev(() => copied); A.equal(all.length, 1); return all[0]; };

test('exeでは，Pythonに決まった名前だけを渡す．選ぶまでは，何も開かない', async () => {
  A.deepEqual(await ev(() => [calls.filter(([n]) => n === 'browse' || n === 'machine'), opened, copied]), [[], [], []]);
  await pick('配布ページ');
  await pick('不具合の報告');
  A.deepEqual(await ev(() => calls.filter(([n]) => n === 'browse')), [['browse', 'home'], ['browse', 'report']]);
  A.deepEqual(await ev(() => opened), []);
  await ev(() => { answers.browse = () => ({ ok: false, error: 'ブラウザを開けません' }); });
  await pick('配布ページ');
  A.equal(await p.locator('#s-say').textContent(), 'ブラウザを開けません');
});
test('報告用の情報：版，診断，直近の知らせ，変えた環境設定が入り，外に出せないものは入らない', async () => {
  await ev(() => APP.act('layout', 'corr'));
  await p.fill('#p-corr tr[data-help="corr.password"] input', 'himitsu-9713');
  await ev(() => {
    for (const s of ['C:\\Users\\昌樹\\記録を使えません．保存先　C:\\Users\\昌樹\\Documents\\UM-center', '補正データ　HIMITSU01が切れました．再接続待ち', '設定　1件失敗　MODE BASE 35.39516667 136.24616667 85：返事なし']) APP.say(s);
    APP.say('保存　C:\\Users\\昌樹\\うまくいった.log');
    src.machine.scn = 'noslave';
    APP.poller.onStatus({ now: 1000, state: 'closed', rec: { on: true, path: 'C:\\Users\\昌樹\\記録\\ひみつ_1.log', bytes: 5 }, corr: { state: 'lost', kind: 'ntrip', name: 'HIMITSU01', bytes: 0, sent: 0, rate: 0, age: null, sent_age: null, rtcm: null, error: 'caster.example.jpから30秒データなし．再接続待ち' } });
  });
  await ev(() => APP.say('認証の失敗　himitsu-9713'));
  await ev(() => src.feed('noslave', 6));
  const text = await copy(), lines = text.split('\n');
  A.equal(await p.locator('#s-say').textContent(), '報告用の情報　コピー済み');
  A.deepEqual(lines.slice(0, 7), ['報告用の情報', 'UM-center：1.2.0-rc.2', 'Windows：Windows 11（10.0.26100）', 'WebView2：143.0.3650.96', `基板のファーム：${await ev(() => `${APP.rx.ver.model} ${APP.rx.ver.fw}`)}`, '値の出どころ：偽データ（擬似UM982）', '診断：']);
  A.match(lines[7], /^- 通信　正常　\d+ \/ \d+$/);
  A.match(lines[8], /^- 主アンテナ　正常　\d+ 機　\d+ dB-Hz$/);
  A.match(lines[10], /^- 副アンテナ　異常　衛星なし$/);
  A.equal(lines[13], '直近の知らせ：');
  A.match(text, /^- \d\d:\d\d:\d\d　（省略）を使えません/m);
  A.match(text, /設定　1件失敗　MODE$/m);
  A.match(text, /から30秒データなし．再接続待ち$/m);
  A.match(text, /^変えた環境設定：\n- diag\.len　基線長の差の上限：5 cm\n- rec\.folder　保存先：変更あり\n- rec\.name　ファイル名の形：変更あり\n$/m);
  const at = await ev(() => ({ lat: APP.rx.gga.lat, lon: APP.rx.gga.lon, alt: APP.rx.gga.alt, raw: APP.rx.raw.map((r) => r.text) }));
  for (const bad of ['昌樹', 'Users', 'Documents', 'caster', 'example', 'HIMITSU', 'masaki43', 'himitsu', 'ひみつ', '基準局.rtcm', '2101', 'うまくいった', 'GNGGA', '$', '35.39', '136.24', at.lat.toFixed(3), at.lon.toFixed(3), at.alt.toFixed(1)]) A.ok(!text.includes(bad), `${bad} が残った\n${text}`);
  for (const s of at.raw) A.ok(!text.includes(s), s);
  A.equal(await ev(() => calls.filter(([n]) => n === 'write').length), 0);
  A.deepEqual(ui.errors, []);
});
test('クリップボードが使えない窓では，古いやり方でコピーする．どちらもだめなら知らせる', async () => {
  await ev(() => { window.noClipboard = true; window.ran = []; document.execCommand = (name) => { ran.push([name, document.activeElement.value]); return true; }; });
  await pick('報告用の情報をコピー');
  const [[name, text]] = await ev(() => ran);
  A.equal(name, 'copy');
  A.match(text, /^報告用の情報\n/);
  A.equal(await p.locator('textarea').count(), 0);
  await ev(() => { document.execCommand = () => false; });
  await pick('報告用の情報をコピー');
  A.equal(await p.locator('#s-say').textContent(), 'コピーできません');
});
test('ブラウザで開いたデモ：同じページを，同じ窓を残して開く．情報には，偽データと出る', async () => {
  await start('window.src = hand(); APP.boot({ source: src }).then(() => { src.feed("ok", 5); window.done = true; });', {});
  await pick('配布ページ');
  await pick('不具合の報告');
  A.deepEqual(await ev(() => opened), [[HOME, '_blank', 'noopener'], [NEW, '_blank', 'noopener']]);
  const text = await copy();
  A.match(text, /^値の出どころ：偽データ（デモ）$/m);
  A.match(text, /^直近の知らせ：なし$/m);
  A.match(text, /^変えた環境設定：なし$/m);
  A.deepEqual(ui.errors, []);
});
test('画面とPythonのページが同じ．ひな形の先頭に，公開される場所だと書いてある', () => {
  const api = fs.readFileSync(path.join(__dirname, '../../app/api.py'), 'utf8');
  for (const url of [HOME, NEW]) A.ok(api.includes(`'${url}'`), url);
  const form = fs.readFileSync(path.join(__dirname, '../../.github/ISSUE_TEMPLATE/bug_report.md'), 'utf8').split('---\n').slice(2).join('---\n').trim();
  A.match(form.split('\n')[0], /公開される場所.*ログには，位置.*貼る前に.*確かめ/);
  A.deepEqual([...form.matchAll(/^### (.*)$/gm)].map((m) => m[1]), ['何をしたか', 'どうなったか', 'どうなるはずか', '報告用の情報']);
});
