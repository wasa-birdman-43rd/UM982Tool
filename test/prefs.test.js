// 環境設定の表（web/prefs.js）：表の決まり，初期値，全部の番号に効き目の試験があること，壊れた設定と書き出しのファイル
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PREFS = require('../web/prefs.js');
const { load } = require('./prefs/_types.js');

const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');

/* ---- 初期値．環境設定を足す前と同じ動きになる値．手で書く．分類を足した人が，その分類の区切りに足す ---- */
const INIT = {
  /* 起動と接続 */
  'start.connect': false, 'start.wait': false, 'start.layout': 'last', 'window.restore': false, 'window.max': false, 'start.basic': false, 'start.again': false, 'start.record': false,
  'link.bauds': [115200, 460800, 230400, 921600, 57600, 38400, 19200, 9600], 'link.retry': true, 'link.retryGap': 1, 'link.ask': false, 'link.play': 1, 'quit.ask': 'off',
  /* 基本の出力 */
  'out.gga': 5, 'out.rmc': 1, 'out.gst': 1, 'out.heading': 10, 'out.gsv': 1, 'out.gsvh': 1, 'out.agc': 1, 'out.jam': 1,
  /* 見た目 */
  'look.theme': 'std', 'look.main': null, 'look.sub': null, 'look.text': 12, 'look.row': 19, 'look.font': 'std', 'look.mono': 'std',
  'look.toolbar': ['record', 'log', 'pause', 'layout', 'base'], 'look.status': ['model', 'lines', 'last', 'diag'],
  'look.rate': 10, 'look.hints': true, 'look.delay': 500, 'look.say': 6,
  /* 単位と書式 */
  'fmt.time': 'utc', 'fmt.latlon': 'deg', 'fmt.latlonDigits': 8, 'fmt.height': 'msl', 'fmt.heightDigits': 2,
  'fmt.heading': '360', 'fmt.angleDigits': 1, 'fmt.sigmaDigits': 2, 'fmt.testAngleDigits': 3,
  'fmt.speed': 'ms', 'fmt.speedDigits': 2, 'fmt.length': 'm', 'fmt.lengthDigits': 3, 'fmt.testLengthDigits': 4,
  'fmt.cnDigits': 0, 'fmt.csv': 'same',
  /* グラフ */
  'graph.span.std': 60, 'graph.span.head': 60, 'graph.span.corr': 60, 'graph.span.conf': 60,
  'graph.bands.std': ['hdg', 'pitch', 'len', 'cn'], 'graph.bands.head': ['hdg', 'pitch', 'hs', 'len'], 'graph.bands.corr': ['q', 'age', 'sh'], 'graph.bands.conf': ['hdg', 'pitch', 'len', 'cn'],
  'graph.width': 1, 'graph.sigma': 'span', 'graph.least': 1,
  'graph.y.hdg.lo': null, 'graph.y.hdg.hi': null, 'graph.y.pitch.lo': null, 'graph.y.pitch.hi': null, 'graph.y.hs.lo': null, 'graph.y.hs.hi': null, 'graph.y.ps.lo': null, 'graph.y.ps.hi': null,
  'graph.y.len.lo': null, 'graph.y.len.hi': null, 'graph.y.alt.lo': null, 'graph.y.alt.hi': null, 'graph.y.sh.lo': null, 'graph.y.sh.hi': null, 'graph.y.age.lo': null, 'graph.y.age.hi': null, 'graph.y.cn.lo': null, 'graph.y.cn.hi': null,
  'level.max': 55, 'level.sort': 'id', 'level.numbers': true, 'level.under': 'sub', 'level.guide': false, 'sky.numbers': true, 'sky.step': 30, 'sky.mask': 0,
  'scatter.center': 'mean', 'scatter.lat': null, 'scatter.lon': null, 'scatter.points': 3600, 'scatter.use': 'any', 'scatter.radius': null,
  /* 診断 */
  'diag.silent': 3, 'diag.bad': 2, 'diag.badLines': 300, 'diag.cnMain': 35, 'diag.cnSub': 35, 'diag.satMain': 10, 'diag.satSub': 10, 'diag.sigma': 1, 'diag.len': 3, 'diag.age': 15,
  'diag.useMain': true, 'diag.useFix': true, 'diag.useSub': true, 'diag.useHeading': true, 'diag.useCorr': true, 'diag.fixLevel': 'any', 'diag.headingInt': false,
  'diag.sound': 'off', 'diag.volume': 50, 'diag.repeat': 0, 'diag.flash': 'off', 'diag.hold': 2,
  /* コンソール */
  'console.keep': 2000, 'console.show': 200, 'console.time': 'off', 'console.wrap': false, 'console.color': 'std', 'console.filter': 'all', 'console.hide': '', 'console.stopOnError': false,
  'console.history': 100, 'console.macros': [],
  /* キー */
  'key.manual': 'F1', 'key.connect': 'F2', 'key.record': 'F3', 'key.basic': 'F5', 'key.pause': 'Space', 'key.layout1': 'Ctrl+Digit1', 'key.layout2': 'Ctrl+Digit2', 'key.layout3': 'Ctrl+Digit3', 'key.layout4': 'Ctrl+Digit4',
  'key.console': 'Ctrl+KeyL', 'key.prefs': 'Ctrl+Comma',
  'key.logOpen': null, 'key.csv': null, 'key.configOpen': null, 'key.configSave': null, 'key.read': null, 'key.maximize': null, 'key.layoutReset': null, 'key.clear': null, 'key.step': null, 'key.corr': null,
  /* 試験 */
  'test.staticStop': 0, 'test.pointStop': 0,
  /* 記録 */
  'rec.folder': null, 'rec.name': 'um982_{date}_{time}', 'rec.split': 90, 'rec.splitTime': 0, 'rec.limit': 0, 'rec.free': 0, 'rec.awake': 'off',
  'csv.cols': ['utc', 'q', 'lat', 'lon', 'alt', 'n', 'hdop', 'sn', 'se', 'su', 'v', 'crs', 'age', 'hdg', 'pitch', 'hs', 'ps', 'len', 'type', 'cm', 'cs', 'date'], 'csv.sep': 'comma',
  /* 補正データ */
  'corr.retryMin': 1, 'corr.retryMax': 15, 'corr.silence': 30, 'corr.answer': 10, 'corr.gga': 0, 'corr.old': 0,
};
test('初期値が，手で書いた表と，欠けも余りもなく同じ', () => A.deepEqual(Object.fromEntries(PREFS.ITEMS.map((x) => [x.id, x.init])), INIT));

test('全部の番号に，効き目の試験がある', () => {
  const texts = fs.readdirSync(path.join(__dirname, 'prefs')).filter((f) => f.endsWith('.test.js')).map((f) => read(`prefs/${f}`));
  const tested = texts.flatMap((s) => [...s.matchAll(/^effects\(\[([^\]]*)\]/gm)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1])));
  for (const s of texts) A.match(s, /_page[.]js/, '1行目に，画面の試験の印を書く'); // tools/check.py が，この字で見分ける
  A.deepEqual(tested.sort(), [...new Set(PREFS.ITEMS.map((x) => x.group))].sort()); // どの分類も，ちょうど1回
  for (const [, name] of texts.join('\n').matchAll(/\bpy: '([^']+)'/g)) { // Pythonの試験の名前
    const [file, group, method] = name.split('.'), body = read(`${file}.py`).split(new RegExp(`^class ${group}\\b`, 'm'))[1];
    A.ok(body && new RegExp(`^    def ${method}\\(`, 'm').test(body.split(/^class /m)[0]), name);
  }
});

test('表の決まり', () => {
  const ids = PREFS.ITEMS.map((x) => x.id), groups = PREFS.GROUPS.map(([id]) => id);
  A.equal(new Set(ids).size, ids.length, '番号の重なり');
  A.equal(new Set(groups).size, 11);
  for (const x of PREFS.ITEMS) {
    A.match(x.id, /^[a-z]\w*(\.\w+)+$/, x.id);
    A.doesNotMatch(x.id, /pass|pw/i, `${x.id}：保存のときに落とされる`); // web/shell.js と app/store.py
    A.doesNotMatch(x.id, /\.(host|user)$/, `${x.id}：保存のときに調べられる`);
    A.ok(groups.includes(x.group) && x.part && x.name, x.id);
    A.ok(x.help && /．$/.test(x.help.what) && !/．$/.test(x.help.change || ''), `${x.id}：ヘルプ`);
    A.deepEqual(PREFS.check(x.id, x.init), { ok: true, why: '' }, `${x.id}：初期値`);
    if (x.choices) { A.equal(new Set(x.choices.map(([v]) => v)).size, x.choices.length, x.id); A.equal(new Set(x.choices.map(([, s]) => s)).size, x.choices.length, x.id); }
    for (const w of x.with || []) for (const v of w.is) A.ok(PREFS.check(w.id, v).ok, `${x.id}：親の値 ${w.id}`);
  }
  for (const r of PREFS.RULES) A.ok(r.ids.every((id) => PREFS.item(id)) && r.ok((id) => PREFS.item(id).init), `初期値に合わない検査 ${r.ids}`);
  const parts = PREFS.ITEMS.map((x) => `${x.group}/${x.part}`);
  for (const part of new Set(parts)) {
    A.ok(parts.filter((x) => x === part).length <= 15, `${part}：15行まで`);
    A.equal(parts.lastIndexOf(part) - parts.indexOf(part) + 1, parts.filter((x) => x === part).length, `${part}：離れている`);
  }
  A.throws(() => PREFS.get('diag.nai'), /環境設定にない番号/);
});

/* ---- ここから，試験用の行（test/prefs/_types.js）を差し込んだ表で ---- */
const OK = { ok: true, why: '' };
/* [番号, 使える値の並び, 使えない値の並び] */
const VALUES = [
  ['zz.onoff', [true, false], [1, 'true', null, {}, []]],
  ['zz.choice', ['a', 'b'], ['d', null, 0, ['a'], 'toString', '__proto__']],
  ['zz.number', [1, 30, 3.5], ['3', true, {}, [], null, Infinity, -Infinity, NaN, 1e300, -1, 0.5, 30.5, 3.3]],
  ['zz.empty', [null, -180, 0.001, 12.345, 360], [-180.001, 0.0005, '', '自動']],
  ['zz.text', ['a_{date}'], ['', 'um982', 'a/{date}', 'x\n{date}', `${'x'.repeat(20)}{date}`, '\ud800{date}', 3, null]],
  ['zz.color', [null, '#ff8800'], ['#f80', '#FF8800', 'red', '', 0xff8800]],
  ['zz.path', [null, 'C:\\記録'], ['', 'a\nb', 5, 'x'.repeat(1001)]],
  ['zz.order', [['utc'], ['lon', 'utc']], [[], ['lat'], ['utc', 'utc'], ['utc', 'x'], 'utc', { 0: 'utc' }, null]],
  ['zz.list', [[], [{ name: '版', cmd: 'VERSIONA' }]], [[{ name: '版' }], [{ name: '版', cmd: 'A\nB' }], [{ name: ' ', cmd: 'A' }], [{ name: '版', cmd: '日本語' }], [{ name: '版', cmd: 'A', more: 1 }], Array(4).fill({ name: 'a', cmd: 'A' }), [null], 'x', null]],
  ['zz.key', [null, 'F2', 'Space', 'Ctrl+Digit1', 'Alt+KeyB', 'Ctrl+Shift+KeyS', 'Ctrl+Comma'],
    ['', 'KeyA', 'Shift+KeyA', 'F10', 'F12', 'Ctrl+KeyC', 'Ctrl+KeyV', 'Ctrl+KeyZ', 'Ctrl+Alt+KeyA', 'Alt+F4', 'Alt+KeyF', 'Alt+Shift+KeyH', 'Enter', 'Ctrl+Tab', 'Escape', 'Shift+Ctrl+KeyA', 'F13', 'Meta+KeyA', 'Ctrl+toString', 3]],
];
test('9つの型：使える値と，使えない値', () => {
  const P = load();
  A.equal(new Set(VALUES.map(([id]) => P.item(id).type)).size, 9);
  for (const [id, good, bad] of VALUES) {
    for (const v of good) { A.deepEqual(P.check(id, v), OK, `${id} ${JSON.stringify(v)}`); A.deepEqual(P.set(id, v), OK); A.deepEqual(P.get(id), v); }
    const last = P.get(id);
    for (const v of bad) {
      const r = P.set(id, v);
      A.ok(!r.ok && r.why, `${id} ${JSON.stringify(v)}`);
      A.deepEqual(P.get(id), last);
    }
    A.deepEqual(P.reset(id), OK);
    A.deepEqual([P.get(id), P.changed(id)], [P.item(id).init, false]);
  }
  A.deepEqual(P.saved(), {});
  A.equal(P.check('zz.number', 40).why, '1〜30 s');
  A.equal(P.check('zz.number', 3.3).why, '0.5きざみ');
  P.set('zz.empty', 0.1 + 0.2); // 計算の端数は残さない
  A.equal(P.get('zz.empty'), 0.3);
});

test('知らせ：変わったときだけ，まとめて変えたときは1回', () => {
  const P = load(), got = [];
  P.on((ids) => got.push(ids));
  P.set('zz.number', 5); P.set('zz.number', 5); P.set('zz.number', 99); P.set('zz.onoff', true);
  A.deepEqual(got.splice(0), [['zz.number'], ['zz.onoff']]);
  A.deepEqual(P.forPython(), { 'zz.number': 5 }); // py の項目だけ
  P.resetAll();
  A.deepEqual(got.splice(0), [['zz.onoff', 'zz.number'].sort((a, b) => P.ITEMS.findIndex((x) => x.id === a) - P.ITEMS.findIndex((x) => x.id === b))]);
  P.resetAll();
  A.deepEqual([got, P.forPython()], [[], {}]);
});

test('項目の間の検査：合わない組にはできない．読んだときは，組ごと直す', () => {
  const P = load();
  A.deepEqual(P.set('zz.lo', 20), { ok: false, why: '下端が上端以上' });
  A.deepEqual(P.fits('zz.hi', 10), { ok: false, why: '下端が上端以上' });
  A.deepEqual(P.set('zz.key', 'F7'), { ok: false, why: 'キー乙と重なり' });
  A.deepEqual(P.set('zz.key2', 'F6'), { ok: false, why: 'キー甲と重なり' });
  P.set('zz.hi', 50); P.set('zz.lo', 40);
  A.deepEqual(P.reset('zz.hi'), { ok: false, why: '下端が上端以上' }); // 上端20，下端40になる
  A.deepEqual(P.resetAll(), OK);

  A.deepEqual(P.load({ 'zz.lo': 60, 'zz.hi': 30, 'zz.number': 5 }), { bad: ['下端', '上端'], unknown: 0 });
  A.deepEqual([P.get('zz.lo'), P.get('zz.hi'), P.get('zz.number')], [10, 20, 5]);
  A.deepEqual(P.saved(), { 'zz.lo': 60, 'zz.hi': 30, 'zz.number': 5 });
  P.load({ 'zz.key': 'F7' }); // もう片方の初期値と重なる：前にある方を生かし，あとの方を「なし」に
  A.deepEqual([P.get('zz.key'), P.get('zz.key2')], ['F7', null]);
  A.deepEqual(P.saved(), { 'zz.key': 'F7' });
  P.load({ 'zz.key': 'F9', 'zz.key2': 'F9' });
  A.deepEqual([P.get('zz.key'), P.get('zz.key2')], ['F9', 'F7']);
  A.deepEqual(P.saved(), { 'zz.key': 'F9', 'zz.key2': 'F9' });
});

/* ---- 壊れた設定 ---- */
test('prefs の形が違う：全部が初期値で動く', () => {
  for (const v of [undefined, null, [], [1, 2], 'x', '', 3, true, {}]) {
    const P = load();
    A.deepEqual(P.load(v), { bad: [], unknown: 0 }, JSON.stringify(v));
    A.deepEqual(P.saved(), {});
    for (const x of P.ITEMS) A.deepEqual(P.get(x.id), x.init);
  }
});
test('使えない値と知らない番号：その項目だけが初期値．生の値は，変えるか戻すまで残る', () => {
  for (const [id, , bad] of VALUES) for (const v of bad.filter((x) => typeof x !== 'number' || Number.isFinite(x))) {
    const P = load(), saved = { [id]: v, 'diag.len': 4 }, name = `${id} ${JSON.stringify(v)}`;
    A.deepEqual(P.load(saved), { bad: [P.item(id).name], unknown: 0 }, name);
    A.deepEqual([P.get(id), P.get('diag.len')], [P.item(id).init, 4], name);
    A.deepEqual(P.saved(), saved, name);
    P.set('diag.len', 5); // ほかを変えても残る
    A.deepEqual(P.saved()[id], v, name);
    A.doesNotMatch(P.exportText('1'), new RegExp(id.replace('.', '\\.')), name);
    P.reset(id);
    A.deepEqual(P.saved(), { 'diag.len': 5 }, name);
  }
  const P = load(), odd = JSON.parse('{"__proto__": {"x": 1}, "constructor": 1, "toString": 2, "new.one": [1], "diag.len": 4}');
  A.deepEqual(P.load(odd), { bad: [], unknown: 4 });
  A.equal(JSON.stringify(P.saved()), '{"diag.len":4,"__proto__":{"x":1},"constructor":1,"toString":2,"new.one":[1]}');
  A.equal({}.x, undefined);
  P.resetAll();
  A.deepEqual(Object.keys(P.saved()).sort(), ['__proto__', 'constructor', 'new.one', 'toString']); // 新しい版の値は，こちらの「全部」に入れない
});

/* ---- 書き出しのファイル ---- */
test('書き出して，読み込むと，同じになる', () => {
  const P = load(), Q = load(), mine = { 'zz.onoff': true, 'zz.number': 5, 'zz.color': '#ff8800', 'zz.order': ['lon', 'utc'], 'zz.list': [{ name: '版', cmd: 'VERSIONA' }], 'zz.key': null, 'diag.len': 4 };
  for (const [id, v] of Object.entries(mine)) A.deepEqual(P.set(id, v), OK);
  P.set('zz.path', 'C:\\Users\\namae'); // このPCだけのもの．書き出さない
  const text = P.exportText('1.2.3');
  A.deepEqual({ ...JSON.parse(text), prefs: 0 }, { kind: 'UM-center 環境設定', form: 1, version: '1.2.3', prefs: 0 });
  A.deepEqual(JSON.parse(text).prefs, mine);
  Q.set('zz.path', 'D:\\'); Q.set('zz.text', 'x{date}');
  const got = [], r = Q.importText(`\ufeff${text}`);
  Q.on((ids) => got.push(ids));
  A.deepEqual([r.ok, r.bad, new Set(r.changes)], [true, [], new Set([...Object.keys(mine), 'zz.text'])]);
  A.equal(Q.get('zz.number'), 3); // まだ変えない
  r.apply();
  A.equal(got.length, 1);
  A.deepEqual(Q.saved(), { ...mine, 'zz.path': 'D:\\' }); // ファイルにない項目は初期値．場所は触らない
});
test('キーの一部だけを書いたファイル：ほかのキーの初期値と重なれば，起動のときの読み込みと同じに直す', () => {
  for (const [file, want] of [[{ 'key.connect': 'F5' }, ['F5', null]], [{ 'key.basic': 'F2' }, ['F2', 'F5']], [{ 'key.basic': 'F2', 'key.connect': 'F5' }, ['F5', 'F2']]]) {
    const P = load(), Q = load(), r = P.importText(JSON.stringify({ kind: 'UM-center 環境設定', form: 1, version: '1', prefs: file })), keys = (X) => X.ITEMS.filter((x) => x.type === 'key').map((x) => [x.id, X.get(x.id)]);
    r.apply();
    Q.load(file);
    A.deepEqual(['key.connect', 'key.basic'].map((id) => P.get(id)), want, JSON.stringify(file));
    A.deepEqual(keys(P), keys(Q));
  }
});
test('書き出しでないファイル：何も変えない．使えない値は数える', () => {
  const P = load(), body = (more) => JSON.stringify({ kind: 'UM-center 環境設定', form: 1, version: '1', prefs: {}, ...more });
  P.set('diag.len', 4);
  for (const s of ['', '{', body().slice(0, -5), 'null', '[]', '3', '{}', body({ kind: 'x' }), body({ prefs: null }), body({ prefs: [] }), '$GNGGA,1*00\r\n', 'GPGGA 0.2\r\nSAVECONFIG\r\n', '\0'.repeat(1e6), '{"a":'.repeat(2e5)]) {
    const r = P.importText(s);
    A.deepEqual([r.ok, r.why, r.changes, r.bad], [false, '環境設定のファイルではない', [], []], s.slice(0, 20));
  }
  A.deepEqual(P.saved(), { 'diag.len': 4 });
  const r = P.importText(body({ form: 2, prefs: { 'zz.number': 99, 'zz.path': 'C:\\', 'new.one': 1, 'diag.bad': 5, 'zz.lo': 90 } }));
  A.deepEqual([r.ok, r.changes, r.bad], [true, ['diag.len', 'diag.bad'].sort((a, b) => P.ITEMS.findIndex((x) => x.id === a) - P.ITEMS.findIndex((x) => x.id === b)), ['数', '場所', '下端', 'new.one']]);
  r.apply();
  A.deepEqual(P.saved(), { 'diag.bad': 5 }); // 使えない値は持ち越さない
  const many = P.importText(body({ prefs: Object.fromEntries(Array.from({ length: 50000 }, (_, i) => [`x.${i}`, i])) }));
  A.deepEqual([many.ok, many.bad.length], [true, 50000]);
});

test('置き場所がほかにある項目：そこを読み書きし，prefs には書かない', () => {
  const P = load(), got = [];
  let place = true;
  P.bind('zz.onoff', { get: () => place, set: (v) => { place = v; } });
  P.on((ids) => got.push(ids));
  A.deepEqual([P.get('zz.onoff'), P.changed('zz.onoff')], [true, true]);
  P.set('zz.onoff', false);
  A.deepEqual([place, got.splice(0), P.saved()], [false, [['zz.onoff']], {}]);
  place = true;
  P.touch(['zz.onoff']);
  A.deepEqual([got.splice(0), JSON.parse(P.exportText('1')).prefs], [[['zz.onoff']], { 'zz.onoff': true }]);
  P.load({ 'zz.onoff': false });
  A.equal(P.get('zz.onoff'), true);
  place = 'x'; // 使えない値なら初期値
  A.equal(P.get('zz.onoff'), false);
  place = true;
  P.resetAll();
  A.equal(place, false);
});

test('表示の字', () => {
  const P = load(), says = (id, v) => { P.set(id, v); return P.text(id); };
  A.deepEqual([says('zz.onoff', true), says('zz.choice', 'b'), says('zz.number', 3.5), says('zz.empty', null), says('zz.empty', 0.25), says('zz.color', null), says('zz.order', ['lon', 'utc']), says('zz.list', [{ name: 'a', cmd: 'A' }]), says('zz.key', 'Ctrl+Comma'), says('zz.key', 'Alt+Digit1'), says('zz.key', null), says('diag.sigma', 2)],
    ['入', '乙', '3.5', '自動', '0.25', '配色に合わせる', '経度，時刻', '1 件', 'Ctrl+,', 'Alt+1', 'なし', '2.0']);
});
