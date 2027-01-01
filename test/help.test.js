// ヘルプの文：番号の漏れと余り，文の形，ヒントの大きさ，目安の出典
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open } = require('./ui/_page.js');
const { ruler, manual } = require('./ui/_look.js');
const HELP = require('../web/help.js');
const UM = require('../web/core.js');
const { SCREEN } = require('../tools/manual.js');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const isChapter = (id) => !!HELP[id].text;
const ITEMS = Object.keys(HELP).filter((id) => !isChapter(id)), CHAPTERS = Object.keys(HELP).filter(isChapter);

/* 枠の番号．docs/SPEC.md の16枠 */
const PANES = ['message', 'diag', 'level', 'series', 'console', 'heading', 'sky', 'nav', 'corr', 'rtcm', 'static', 'scatter', 'twopoint', 'config', 'fields', 'manual'];
/* 時系列の段．docs/SPEC.md の順 */
const BANDS = ['hdg', 'pitch', 'hs', 'ps', 'len', 'alt', 'sh', 'q', 'age', 'cn'];

/* ---- 目安の出典 ----
   [目安の文, [[ファイル, その中の行], …], [番号, …]]．ここにない目安は書けない．docs/UI.md：目安は出典か docs/SPEC.md にある値だけ */
const SPEC = 'docs/SPEC.md', TITLE = [SPEC, '### 診断のしきい値（仮）'];
const LINK = [SPEC, '| 受信なし | 3秒以上 |'], BAD = [SPEC, '| チェックサムの不一致 | 2%を超える |'], CN = [SPEC, '| 平均受信強度 | 35 dB-Hz未満 |'], SAT = [SPEC, '| 衛星数 | 10機未満 |'];
const HS = [SPEC, '| 方位の推定誤差 | 1.0°を超える |'], LEN = [SPEC, '| 基線長の計算値と設定値の差 | 3 cmを超える |'];
const GUIDES = [
  ['10機以上，平均35 dB-Hz以上（仮）', [TITLE, SAT, CN], ['diag.main', 'diag.sub']],
  ['10機以上（仮）', [TITLE, SAT], ['level.main', 'level.sub']],
  ['平均35 dB-Hz以上（仮）', [TITLE, CN], ['level.unit']],
  ['35 dB-Hz以上（仮）', [TITLE, CN], ['series.cn']],
  ['1.0°まで（仮）', [TITLE, HS], ['series.hs', 'heading.sigma']],
  ['±0.03 mまで（仮）', [TITLE, LEN], ['heading.diff']],
  ['巻尺の値との差は±0.03 mまで（仮）', [TITLE, LEN], ['series.len', 'heading.len']],
  ['σは1.0°まで，差は±3 cmまで（仮）', [TITLE, HS, LEN], ['diag.heading']],
  ['エラーは2%まで，途切れは3秒未満（仮）', [TITLE, BAD, LINK], ['diag.link']],
  ['エラーは，直近300行の2%まで（仮）', [TITLE, BAD, ['web/prefs.js', "'割合を数える行数', '行', 300,"]], ['status.lines']],
  ['3秒以上で「受信なし」（仮）', [TITLE, LINK], ['status.last']],
  ['ふだんは60前後．未接続か断線で110くらい（資料の要約）', [['docs/UM982.md', 'ふだんは60前後．つながっていないか，線が切れていると110くらい，妨害電波があると10くらいになることがある（原文 7.5.7）']], ['message.AGCA', 'nav.agcMain', 'nav.agcSub']],
];

/* ---- 画面 ---- */
const REF = 'D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98'; // RTCM 1005（test/rtcm.test.js）
const BOOT = `
window.nums = new Set(); window.charts = new Map(); window.quick = false;
const tip = APP.tip; APP.tip = (node, fn) => { charts.set(node, fn); tip(node, fn); };
/* 今の画面にある番号を集める．図は，中を細かく見て，値と番号の両方を集める */
window.grab = () => { for (const n of document.querySelectorAll('[data-help]')) nums.add(n.dataset.help);
  for (const [n, fn] of charts) for (let x = -3; x < n.clientWidth; x += 9) for (let y = 0; y < n.clientHeight; y += 9) { const v = fn(x, y); if (v && v.help) nums.add(v.help); else if (v && v.title && v.rows.length) n.dataset.values = 'yes'; } };
/* 要素の番号．画面と同じく，自分，親，列の見出しの順に探す */
window.numOf = (n) => { for (let m = n; m && !m.matches('.p'); m = m.parentElement) { if (m.dataset.help) return m.dataset.help; const top = m.tagName === 'TD' && !m.parentNode.dataset.help && m.closest('table').rows[0].cells[m.cellIndex]; if (top && top.dataset.help) return top.dataset.help; } return ''; };
const ok = { ok: true, error: '' };
window.api = { load: async () => ({}), save: async () => ok, info: async () => ({ version: '1' }), ports: async () => [{ device: 'COM3', name: 'CH340', id: 'A' }], record: async () => ok, corr_open: async () => ok, corr_close: async () => ok, quit: async () => ok,
  corr_list: async () => ({ ok: true, error: '', list: [{ mount: 'TEST', name: '試験', format: 'RTCM 3', nav: 'GPS', lat: 35.3, lon: 136.2 }] }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
SRC.serial = (poller, port) => (window.src = hand('serial', port));
SRC.log = (text, name) => (window.src = Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 9, playing: true, ended: false }, pause() {}, resume() {}, step() {}, seek() {} }));
/* 記録中，取りこぼしあり，補正データの送信に失敗している，の全部が出た状態 */
window.busy = () => APP.poller.onStatus({ ok: true, state: 'open', opens: 1, port: 'COM3', baud: 115200, dropped: 3, now: src.t, error: '', rec: { on: true, path: 'a', bytes: 5 }, corr: { state: 'open', kind: 'ntrip', name: 'TEST', bytes: 1, sent: 1, rate: 1, age: 1, sent_age: 1, error: '試験' } });
APP.boot({ api }).then(async () => {
  await APP.act('port', { device: 'COM3', id: 'A' });
  await APP.act('connect');
  busy();
  const m = new UM.Demo();
  src.feed('ok', 3);
  src.lines([UM.nmea('GNZDA,1'), UM.nmea('GNZDA,1'), ...m.command('VERSIONA')]);
  APP.poller.onRtcm(Uint8Array.from('${REF}'.match(/../g), (x) => parseInt(x, 16)), src.t);
  src.feed('ok', 3);
  window.done = true;
});`;
const LAYOUTS = ['std', 'head', 'corr', 'conf'];
let ui, p, seen;
const ev = (f, a) => p.evaluate(f, a);
const drawn = () => ev(() => new Promise((r) => { requestAnimationFrame(() => setTimeout(r, 120)); })); // 描画の1回ぶん
before(async () => { ui = await open({ size: [1366, 768], boot: BOOT }); p = ui.page; await p.waitForFunction(() => window.done); await p.evaluate(ruler); });
after(() => ui.close());

/* 下に開いた一覧の番号．行の数だけ返す */
const menu = async () => { const r = await p.locator('.pop [role^=menuitem]').evaluateAll((a) => a.map((n) => n.dataset.help || '')); await ev(() => grab()); await p.keyboard.press('Escape'); return r; };

test('画面を動かして番号を集める：付ける範囲の全部に番号がある', async () => {
  const count = (sel) => ev((s) => [...document.querySelectorAll(s)].map((n) => n.dataset.help || ''), sel);
  const all = (list, n, what) => { A.equal(list.length, n, what); A.ok(list.every(Boolean), `${what}：${JSON.stringify(list)}`); };
  const own = (list, n, what) => { all(list, n, what); A.equal(new Set(list).size, n, `${what}：番号が重なっている`); };
  own(await count('#tb button, #tb input'), 11, 'ツールバー'); // docs/SPEC.md：接続，ポート，速度，記録，再生，一時停止，1行送り，倍率，位置，配置，基線長
  A.deepEqual(await count('#tb > span'), ['tool.layout', 'tool.base', 'tool.base'], '字は，隣の欄と同じ番号'); // 「配置」「基線長」「cm」
  own(await count('#sb > span'), 9, 'ステータスバー');
  own(await count('#menu > *'), 7, 'メニューの見出し');
  const rows = { file: 7, view: 6, device: 6, corr: 3, analysis: 3, window: 15, help: 6 };
  for (const [i, [id, n]] of Object.entries(rows).entries()) { await p.locator('#menu span').nth(i).click(); all(await menu(), n, `メニュー ${id}`); }
  for (const id of LAYOUTS) { await ev((l) => APP.act('layout', l), id); await drawn(); await ev(() => grab()); }
  for (const id of PANES) {
    await ev((x) => (x === 'manual' ? APP.act('manual') : APP.act('show', x)), id);
    await drawn();
    await ev(() => grab());
    A.equal(await p.locator(`#p-${id} > h2`).getAttribute('data-help'), `${id}.pane`);
    await p.locator(`#p-${id} > h2`).click({ button: 'right' });
    all(await menu(), id === 'manual' ? 1 : 17, `右クリック ${id}`);
    if (id === 'manual') await p.keyboard.press('Escape');
  }
  // 表の見出しと欄，ボタン，入力欄．使い方の枠の表は，説明そのものなので除く
  const lack = await ev((ids) => ids.flatMap((id) => [...document.querySelectorAll(`#p-${id} :is(th, td, button, input)`)].filter((n) => !numOf(n)).map((n) => `${id} ${n.outerHTML.slice(0, 80)}`)), PANES.filter((x) => x !== 'manual'));
  A.deepEqual(lack, []);
  A.ok(await ev(() => document.querySelectorAll('#w :is(th, td)').length) > 300, '表が空のまま見ていない');
  await ev(() => APP.act('layout', 'std'));
  await drawn();
  await p.locator('#p-series canvas').click({ button: 'right' });
  A.deepEqual(await menu(), BANDS.map((x) => `series.${x}`));
  for (const half of [BANDS.slice(0, 5), BANDS.slice(5)]) {
    await ev((b) => { APP.view.bands = b; APP.keep(); }, half);
    await drawn();
    A.deepEqual(await count('.band'), half.map((x) => `series.${x}`));
  }
  // 環境設定の窓．分類を全部開いて，部品と行の番号を集める
  await p.keyboard.press('Control+Comma');
  for (const n of await p.locator('#prefs nav button').all()) {
    await n.click();
    await ev(() => grab());
    A.deepEqual(await ev(() => [...document.querySelectorAll('#prefs :is(th, td, button, input)')].filter((x) => !numOf(x)).map((x) => x.outerHTML.slice(0, 80))), []);
  }
  await p.keyboard.press('Escape');
  A.deepEqual(await count('#dial circle[fill="#0050b4"], #dial path[fill="#d04000"]').then((a) => a.sort()), ['heading.main', 'heading.sub']);
  A.deepEqual(await count('#diag tr:has(td)'), ['link', 'main', 'fix', 'sub', 'heading', 'corr'].map((x) => `diag.${x}`));
  own(await count('#config tr:has(td):not(.g)'), UM.SETTINGS.length, '設定の項目');
  A.equal(UM.SETTINGS.length, 17); // docs/SPEC.md：出力8，方位4，モード，信号の組，通信速度3
  own(await count('.pane-corr > table.fix:first-of-type tr'), 12, '補正データの欄'); // 受け取り方，NTRIP 6，シリアル 2，ファイル 3
  own(await count('#stages tr:has(td)'), 5, '補正データの4行と距離');
  A.deepEqual(await ev(() => [...charts.keys()].map((n) => [n.closest('.p').id, n.dataset.values])), ['level', 'series', 'sky', 'scatter'].map((x) => [`p-${x}`, 'yes']).sort((a, b) => order(a) - order(b)), '図は，乗せた場所の値を出す');
  // ログを開いた状態とデモ
  await ev(() => { APP.openFile = async () => ({ ok: true, text: '', name: 'a.log' }); return APP.act('logOpen'); });
  await ev(() => src.feed('ok', 1));
  await drawn();
  A.equal(await p.locator('#fake').textContent(), '再生');
  await ev(() => grab());
  seen = new Set(await ev(() => [...nums]));
  const demo = await open({ boot: "window.src = hand(); APP.boot({ source: src }).then(() => src.feed('ok', 1));" });
  try {
    await demo.page.locator('#menu span').nth(2).click();
    const list = await demo.page.locator('.pop [role^=menuitem]').evaluateAll((a) => a.map((n) => n.dataset.help || ''));
    A.deepEqual(list.slice(6), Array(8).fill('menu.scene'));
    A.deepEqual(demo.errors, []);
    for (const x of list) seen.add(x);
  } finally { await demo.close(); }
});
const order = ([id]) => ['p-level', 'p-series', 'p-sky', 'p-scatter'].indexOf(id);

/* ---- 番号と，画面の名前 ----
   画面の名前は，見出しの字，表の1列目，ボタンの字．題と同じ（単位は [ ] の中）．違うものは，ここに [画面の名前, 題] で書く */
const outputs = { GPGGA: ['位置', '位置の出力'], GPRMC: ['速度，日付', '速度の出力'], GPGST: ['位置のσ', '位置のσの出力'], UNIHEADINGA: ['方位，ピッチ', '方位の出力'], GPGSV: ['衛星（主）', '主の衛星の出力'], GPGSVH: ['衛星（副）', '副の衛星の出力'], AGCA: ['増幅度', '増幅度の出力'], FREQJAMSTATUSA: ['妨害電波', '妨害電波の出力'] };
const NAMES = {
  'heading.base': ['設定', '基線長の設定'], 'heading.diff': ['差', '基線長の差'], 'heading.rel': ['相対', '相対方位'],
  'nav.utc': ['UTC', '時刻（UTC）'], 'nav.fix': ['解', '解の種類'], 'nav.agcMain': ['増幅度 主', '主の増幅度'], 'nav.agcSub': ['増幅度 副', '副の増幅度'], 'twopoint.quality': ['解', '解の種類'], 'static.quality': ['解', '解の種類'],
  'corr.password': ['パスワード（保存しない）', 'パスワード'], 'corr.open': ['切断', '補正データの接続，切断'], 'config.read': ['読む', '今の設定を読む'], 'config.open': ['ファイルを開く', '設定ファイルを開く'], 'config.save': ['ファイルに保存', '設定ファイルを保存'],
  ...Object.fromEntries(Object.entries(outputs).map(([k, v]) => [`config.${k}`, v])),
  ...Object.fromEntries(['A', 'B'].flatMap((x) => [['start', '開始'], ['stop', '停止']].map(([k, s]) => [`twopoint.${k}${x}`, [`点${x}　${s}`, `点${x}の${s}`]]))),
};
/* 見えている名前と単位．[番号, 名前, 単位]．単位の列がなければ null */
const named = () => {
  const out = [], own = (n) => (n.firstChild && n.firstChild.nodeType === 3 ? n.firstChild : n).textContent.trim();
  /* 行の単位の欄．見出しに「単位」があればその列，なければ3つ目の欄 */
  const unit = (tr) => {
    if (tr.closest('#diag') || (tr.closest('#stages') && tr.dataset.help !== 'corr.distance')) return null; // 診断は値の欄．補正データの4行の単位は，「量」の列のもの
    const at = tr.closest('#stages') ? -1 : [...tr.closest('table').rows[0].cells].findIndex((c) => c.textContent === '単位'), cell = tr.cells[at < 0 ? 2 : at];
    return cell ? own(cell) : null;
  };
  for (const n of document.querySelectorAll('.p:not([hidden]) [data-help]')) {
    const id = n.dataset.help, c = [...n.children];
    if (n.matches('h2')) out.push([id, own(c[0]), null]);
    else if (n.matches('th')) out.push([id, own(n) === '今の値' ? '今の値' : n.textContent, null]); // 「未読」が続く
    else if (n.matches('.btn')) out.push([id, n.getAttribute('aria-label') || n.textContent, null]);
    else if (n.matches('.band')) out.push([id, own(c[0]), null]);
    else if (n.matches('#hv > div')) { // σは，上の値のもの
      const above = n.previousElementSibling, name = own(c[0]);
      out.push([id, name === 'σ' ? `${own(above.children[0])}のσ` : name, own(c[2])]);
    } else if (n.matches('tr') && c.length > 1) out.push([id, own(c[0]), unit(n)]);
  }
  return out;
};
test('番号は，画面に出ている名前と単位のものに付いている', async () => {
  const got = new Map(), part = (s) => /^(.*?)(?: \[(.+)\])?$/.exec(s).slice(1), bad = [];
  await ev(() => { APP.openFile = async () => ({ ok: false }); }); // ここまでの試験が，ログを開いている
  for (const id of LAYOUTS) for (const more of [null, ['twopoint', ['hdg', 'pitch', 'hs', 'ps', 'len']], ['config', ['alt', 'sh', 'q', 'age', 'cn']]]) {
    await ev(([l, x]) => { APP.act('layout', l); if (x) { APP.act('show', x[0]); APP.act('show', 'series'); APP.view.bands = x[1]; APP.keep(); } }, [id, more]);
    await drawn();
    for (const x of await ev(named)) got.set(x[0], x);
    await ev(() => APP.act('layoutReset'));
  }
  for (const [id, name, unit] of got.values()) {
    const [shown, inside] = part(name), [title, of] = part(HELP[id].title.replaceAll('`', '')), [a, b] = NAMES[id] || [title, title];
    if (shown !== a || title !== b) bad.push(`${id}：画面「${shown}」，題「${title}」`);
    if ((unit ?? inside) !== undefined && (unit ?? inside) !== (of || '')) bad.push(`${id}：画面の単位「${unit ?? inside}」，題の単位「${of || ''}」`);
  }
  A.deepEqual(bad, []);
  A.deepEqual(Object.keys(NAMES).filter((id) => !got.has(id)), [], '画面で見ていない名前');
  // 題の中にない名前は，docs/MANUAL.md で，題の下に添える
  const lack = Object.fromEntries([...got.values()].map(([id, name]) => [id, part(name)[0]]).filter(([id, shown]) => !HELP[id].title.replaceAll('`', '').includes(shown)));
  A.deepEqual({ ...lack, 'menu.record': SCREEN['menu.record'] }, SCREEN); // メニューの字は，test/manual.test.js で見る
  for (const [pane, n] of Object.entries({ heading: 9, nav: 14, config: 26, corr: 24, static: 15, twopoint: 23, series: 11, scatter: 7, rtcm: 6 })) A.ok([...got.keys()].filter((id) => id.startsWith(`${pane}.`)).length >= n, `${pane} ${[...got.keys()].filter((id) => id.startsWith(`${pane}.`)).length}`);
});
/* 表の外の部品．[場所, 番号, 題]．番号が隣のものと入れ替わっても，ここで分かる */
const PLACES = [
  ['#tb [aria-label="接続"]', 'tool.connect', '接続，切断'], ['#port', 'tool.port', 'ポート'], ['#baud', 'tool.baud', '通信速度'], ['#tb [aria-label="記録"]', 'tool.record', '記録'], ['#tb [aria-label="再生"]', 'tool.play', '再生'],
  ['#tb [aria-label="一時停止"]', 'tool.pause', '一時停止'], ['#tb [aria-label="1行送り"]', 'tool.step', '1行送り'], ['#speed', 'tool.speed', '再生の倍率'], ['#seek', 'tool.seek', '再生の位置'], ['#layout', 'tool.layout', '配置'], ['#base', 'tool.base', '基線長'],
  ['#s-port', 'status.port', '接続'], ['#s-model', 'status.model', '型番とファームの版'], ['#s-lines', 'status.lines', '行数とエラー'], ['#s-last', 'status.last', '最終受信'], ['#s-diag', 'status.diag', '診断の要点'],
  ['#s-paused', 'status.paused', '一時停止，再生終了'], ['#s-rec', 'status.rec', '記録'], ['#s-say', 'status.say', '知らせ'], ['#fake', 'status.fake', '値の出どころ'],
  ['#dial circle[fill="#0050b4"]', 'heading.main', '主アンテナ'], ['#dial path[fill="#d04000"]', 'heading.sub', '副アンテナ'], ['#p-manual h2 button', 'manual.close', '閉じる'],
];
/* メニューの行のうち，字が題と違うもの．ほかは，題と同じ */
const ROWS = {
  'menu.connect': [/^(接続|切断)$/, '接続，切断'], 'menu.record': [/^記録(開始|停止)$/, '記録'], 'menu.layout': [/^(標準|方位|補正|設定)$/, '配置'], 'menu.corrOpen': [/^(接続|切断)$/, '補正データの接続，切断'],
  'menu.pane': [/./, '枠の表示と非表示'], 'menu.swap': [/./, '枠の差し替え'], 'menu.maximize': [/^(最大化|元の大きさに戻す)$/, '最大化'],
};
test('ツールバー，メニュー，ステータスバー，方位計の印の番号も，その部品のもの', async () => {
  const base = (id) => HELP[id].title.replace(/(（`.*）| \[.*\])$/, ''), bad = [];
  await ev(() => { APP.act('layout', 'std'); APP.act('layoutReset'); APP.act('manual'); }); // 使い方は，「閉じる」のボタンを作るため
  await p.keyboard.press('Escape');
  await drawn();
  for (const [sel, id, name] of PLACES) { const got = await p.locator(sel).evaluateAll((a) => a.map((n) => n.dataset.help || '')); if (got.length !== 1 || got[0] !== id || base(id) !== name) bad.push(`${sel}：${got}，題「${base(id)}」`); }
  const check = async () => { for (const [id, label] of await p.locator('.pop [role^=menuitem]').evaluateAll((a) => a.map((n) => [n.dataset.help, n.children[1].textContent]))) { const [re, name] = ROWS[id] || [null, label]; if ((re && !re.test(label)) || base(id) !== name) bad.push(`${id}：「${label}」，題「${base(id)}」`); } await p.keyboard.press('Escape'); };
  for (let i = 0; i < 7; i++) {
    const n = p.locator('#menu span').nth(i), [id, label] = await n.evaluate((x) => [x.dataset.help, x.textContent.replace(/\(.\)$/, '')]);
    if (base(id) !== label) bad.push(`${id}：「${label}」，題「${base(id)}」`);
    await n.click();
    await check();
  }
  await p.locator('#p-sky > h2').click({ button: 'right' });
  await check();
  A.deepEqual(bad, []);
});
test('番号と文が，過不足なく合う', () => {
  A.deepEqual([...seen].filter((id) => !HELP[id]).sort(), [], '文のない番号');
  A.deepEqual(ITEMS.filter((id) => !seen.has(id)), [], '画面にない番号の文');
  // 動かして集めた番号に漏れがないか，コードの中の番号とも比べる
  const files = ['web/shell.js', ...fs.readdirSync(path.join(__dirname, '../web/panes')).map((f) => `web/panes/${f}`)], re = new RegExp(`['"\`]((?:tool|menu|status|${PANES.join('|')})\\.[a-zA-Z]\\w*)['"\`]`, 'g');
  const written = files.flatMap((f) => [...read(f).replace(/\b(?:PREFS\.\w+|has|get)\('[\w.]+'/g, '').matchAll(re)].map((m) => m[1])); // 環境設定の番号を引くところは，ヘルプの番号ではない
  A.ok(new Set(written).size > 50 && written.includes('message.rtcmRow'), '読み取れていない');
  A.deepEqual(written.filter((id) => !seen.has(id)), [], '集められていない番号');
});

test('コンソールの絞り込みの文は，残す行数と，はじめの絞り込みの，今の値', () => {
  const PREFS = require('../web/prefs.js');
  A.match(HELP['console.filter'].change, /新しい2000行まで.*次の起動では「すべて」に戻る/);
  try {
    A.ok(PREFS.set('console.keep', 500).ok && PREFS.set('console.filter', 'er').ok);
    HELP.fill();
    A.match(HELP['console.filter'].change, /新しい500行まで.*次の起動では「エラー」に戻る/);
  } finally { PREFS.resetAll(); HELP.fill(); }
});

/* ---- 文の形 ---- */
const KEYS = ['title', 'what', 'guide', 'change', 'src'];
test('文の形：項目', () => {
  for (const id of ITEMS) {
    const h = HELP[id];
    A.deepEqual(Object.keys(h), KEYS.filter((k) => k in h), `${id}：欄の名前と順`);
    A.ok(h.title && h.what, `${id}：題と，表すもの`);
    A.ok((h.what.match(/．/g) || []).length <= 3, `${id}：長い`);
    A.match(h.what, /．$/, id);
    if (h.change) A.match(h.change, /．$/, id);
    A.doesNotMatch(h.title, /．/, id);
  }
});
test('文の形：全部', () => {
  for (const id of Object.keys(HELP)) for (const s of [HELP[id].text || KEYS.map((k) => HELP[id][k]).filter((v) => v !== undefined)].flat()) {
    A.ok(typeof s === 'string' && s === s.trim() && s, `${id}：空`);
    A.doesNotMatch(s, /[、。]|ましょう|ください|\*\*|undefined|  /, id);
    A.equal(s.split('`').length % 2, 1, `${id}：バッククォートの対　${s}`);
    A.doesNotMatch(s, /``/, id);
    for (const [a, b] of ['「」', '（）']) A.equal(s.split(a).length, s.split(b).length, `${id}：括弧の対　${s}`);
  }
});
test('使い方の章', () => {
  for (const id of CHAPTERS) {
    A.match(id, /^manual\.\w+$/);
    A.deepEqual(Object.keys(HELP[id]), ['title', 'text']);
    A.ok(HELP[id].title && HELP[id].text.length, id);
    for (const s of HELP[id].text) A.match(s, /．$/, id);
  }
  A.equal(new Set(CHAPTERS.map((id) => HELP[id].title)).size, CHAPTERS.length);
  // 要る章と，必ず入れる注意
  const has = { start: /`F2`/, demo: /擬似UM982/, look: /通信：.*/, sub: /信号の組/, record: /CSV：/, config: /基板に保存/, corr: /2台目のシリアル：/, static: /途中で，出力の周期を変えない/, twopoint: /1 kmあたり約2 cm短く/, trouble: /画面の値を信用しない/, danger: /`FRESET`/ };
  for (const [id, re] of Object.entries(has)) A.match(HELP[`manual.${id}`].text.join('\n'), re, id);
  A.match(HELP['manual.trouble'].text.join('\n'), /COMポートが出ない[^]*使用中[^]*文字化け/);
  // 章が，診断の6行の順と，診断の境目の値に合っている
  const { cn, sat, hs, len, bad } = UM.TH, look = HELP['manual.look'].text;
  A.deepEqual(look.flatMap((s) => (/^\d\. (.+?)：/.exec(s) || []).slice(1)), ['通信', '主アンテナ', '測位', '副アンテナ', '方位', '補正データ']);
  A.ok(look.some((s) => s.includes(`${sat}機以上`) && s.includes(`${cn} dB-Hz以上`)));
  A.ok(look.some((s) => s.includes(`${hs.toFixed(1)}°まで`) && s.includes(`${len * 100} cmまで`)));
  A.ok(HELP['manual.trouble'].text.some((s) => s.includes(`直近300行の${bad * 100}%を超えて`)));
  A.ok(HELP['manual.unsure'].text.some((s) => s.includes(`${sat}機，${cn} dB-Hz，σ ${hs.toFixed(1)}°，基線長の差 ${len * 100} cm，エラー${bad * 100}%`)));
});
/* 直した説明が，動きとずれて戻らないように，先に動きを確かめ，そのうえで文を見る */
test('使い方の文が，動きと合っている', () => {
  const has = (id, ...all) => { for (const re of all) A.match([HELP[id].text || KEYS.map((k) => HELP[id][k]).join('\n')].flat().join('\n'), re, id); };
  const diag = (r, more = {}) => UM.diagnose(r, { now: 6000, state: 'open', since: 0, ...more }).map((x) => x.text);
  // 通信速度が違うと，読めない行だけが届く．「受信なし」になり，F5では直らない
  const bad = new UM.Rx();
  for (let i = 0; i < 20; i++) bad.feed('$GN\ufffdA,1*00', i * 300);
  A.equal(diag(bad)[0], '受信なし');
  has('manual.trouble', /「受信なし」（赤）：`F5`を押す．それでも出なければ，[^．]*「自動」にしてつなぎ直す．[^\n]*「エラー」が増え続けているなら，通信速度の違い/);
  has('manual.start', /動かなければ，「うまくいかないとき」を見る/);
  // 一部の出力だけの基板では，通信は正常で，ほかの項目が，アンテナの異常と同じ字になる
  const part = new UM.Rx();
  for (const t of [0, 1000, 2000, 3000, 4000, 5000]) part.feed(UM.nmea(`GNRMC,03000${t / 1000}.00,A,3523.7100,N,13614.7700,E,0.0,0.0,271226,,,A,V`), t); // 衛星は4秒，ほかは3秒までは「受信待ち」
  const [link, main, fix, sub, hdg] = diag(part);
  A.match(link, /^\d+ \/ \d+$/);
  A.deepEqual([main, fix, sub, hdg], ['衛星なし', 'GGAなし', '衛星なし', 'UNIHEADINGAなし']);
  has('manual.start', /^6\. 5秒ほど待って，診断を見る．「受信なし」「衛星なし」「GGAなし」「UNIHEADINGAなし」のどれかが出ていれば，`F5`/m);
  A.deepEqual(UM.diagnose(part, { now: 5000, state: 'open', since: 0 }).map((x) => x.text).slice(1, 5), [main, fix, sub, hdg]); // 5秒で，「受信待ち」が終わっている
  has('manual.look', /「衛星なし」は，衛星の出力（`GPGSV`）が止まっているときにも出る/);
  has('manual.trouble', /「GGAなし」，「UNIHEADINGAなし」（黄色）：[^\n]*`F5`を押す/);
  // 本物が，アンテナの外れている間も GPGSVH を出すかは分からないので，F5で直らないときも，接続を見る所へ進む
  has('manual.sub', /`GPGSVH`を見る．ないか，灰色で周期が「—」なら，`F5`を押す．[^\n]*周期の数字が出ているときと，`F5`を押しても直らないときは，`ANT2`の接続と/, /本物のUM982が，その間も`GPGSVH`を出すかは，まだ確かめていない/);
  // 補正データの「受信待ち」は，注意．待っても直らない
  A.equal(UM.diagnose(part, { now: 6000, state: 'open', since: 0, corr: { state: 'open', kind: 'ntrip', bytes: 0, rate: 0 } })[5].st, 'warn');
  has('manual.look', /補正データの行に黄色で出る「受信待ち」は[^\n]*待っても直らない[^\n]*「位置待ち」は[^\n]*基板が測位すれば流れ始める/);
  // 位置を送る設定なのに，まだ測位していなければ「位置待ち」．補正データの枠と同じ言葉
  A.equal(UM.diagnose(part, { now: 6000, state: 'open', since: 0, corr: { state: 'open', kind: 'ntrip', bytes: 0, rate: 0, gga: 10 } })[5].text, '位置待ち');
  // 補正の古さ
  for (const [id, re] of [['manual.look', /古さが(\d+)秒までなら正常/], ['diag.corr', /(\d+)秒を超えたら「注意」/], ['manual.unsure', /補正データの古さ (\d+)秒/]]) A.equal(+re.exec([HELP[id].text || HELP[id].what].flat().join('\n'))[1], UM.TH.age, id);
  // 日付の列は最後．中身の名前に「推測」は残っていない
  A.match(UM.COLUMNS.at(-1)[1], /日付（UTC）/);
  has('menu.csv', /最後の列の日付はUTC/);
  has('manual.record', /日付は最後の列/, /90 MBを超えると，次のファイルに分ける/); // 分ける大きさは test/test_link.py
  A.doesNotMatch(Object.values(UM.FIELDS).flat().join(), /推測/);
  // 基板へ送るのはRTCMだけ（動きは test/e2e/corrguard.js）
  has('manual.corr', /RTCM（補正データの形式）の形をした所だけ．ほかの文字は，[^．]*送らずに捨てる/);
  // 基線長と許容差は，組でないと送れない．決めていない基板では「—」で，ファイルにも入らない
  A.deepEqual(UM.commands({}, { 'HEADING.LENGTH': 50 }), { list: [], need: ['HEADING.TOL'] });
  A.doesNotMatch(UM.exportConfig({ 'OUT.GPGGA': 0.2 }), /LENGTH/);
  has('manual.config', /「基線長」と「基線長の許容差」は，まだ決めていない[^．]*ときも「—」．決めてあっても，ファームの版によっては，基板が答えない/, /「OK（今の値は不明）」なら/, /許容差に0より大きい値を入れて送る/, /片方だけでは「送る」を押せない/, /残したときに「—」だった項目は，ファイルに入らない．戻しても，あとから送った値が残る/, /足す向き（正負）は，実機で確かめていない/);
  has('config.HEADING_LENGTH', /許容差と組で送る/);
  // 補正の2つも，組でないと送れない．CONFIGの一覧に出さない基板では「—」
  A.deepEqual(UM.commands({}, { 'HEADING.OFFSET': 10 }), { list: [], need: ['HEADING.PITCH'] });
  A.deepEqual(UM.commands({}, { 'HEADING.OFFSET': 10, 'HEADING.PITCH': 0 }), { list: ['CONFIG HEADING OFFSET 10 0'], need: [] });
  has('manual.config', /「ピッチの補正」が「—」なら，そちらも入れる（傾きを直さないなら0）．この2つも，組で送る/);
  has('manual.unsure', /方位の補正とピッチの補正を足す向きと，画面の方位（`UNIHEADINGA`）に効くか/, /「信号の組」を変えたときに，保存していないほかの設定が残るか/, /もう1台のUM982を基準局にする手順/);
  has('manual.trouble', /「基線長」と「基線長の許容差」だけが「—」なのは[^．]*基板が答えない版[^．]*故障ではない/);
  has('config.HEADING_TOL', /0より大きい値/);
  has('config.now', /基板が答えない版/);
  has('config.reply', /「OK（今の値は不明）」/); // 動きは test/ui/after.test.js
  has('corr.list', /つないでいる間は入らないので，先に切断する/);
  has('manual.record', /補正データの受け取りと，送った命令は，記録に入らない/);
  has('manual.static', /デモ，ログ，基板の間で替えるか，別のログを開くと，結果は消える．基板を別の基板に替えたときは残る/); // 動きは test/ui/measure.test.js
  for (const id of ['static.pane', 'static.stop', 'twopoint.pane']) has(id, /別のログを開く/);
  // 静止試験は，切断とログの終わりで止まり，途切れただけなら続く（動きは test/ui/after.test.js）
  has('manual.static', /「切断」を押すか，ログが終わりまで来ると，そこで止まり[^\n]*線が抜けただけなら続き，その間は「欠落」に数える/);
  for (const id of ['static.pane', 'twopoint.pane']) has(id, /切断か，ログの終わりで止まる/);
  has('static.miss', /線が抜けていた間も入る/);
  // 記録は，切断で終わる．ログからのCSVは，ログと同じ名前
  has('manual.record', /「切断」を押すと，記録も終わる．つなぎ直したら，もう一度`F3`を押す/, /ログと同じ名前/);
  has('manual.start', /ポートの番号が変わっても，同じ基板と分かれば追いかけ/);
  has('manual.twopoint', /楕円体から140 mの高さで/);
  // F5は，前に変えた周期も，決まった値に戻す
  A.deepEqual(['GPGGA', 'UNIHEADINGA', 'GPGST'].map((n) => UM.BASIC.find((x) => x.startsWith(`${n} `))), ['GPGGA 0.2', 'UNIHEADINGA 0.1', 'GPGST 1']);
  A.equal(UM.BASIC.length, 8);
  has('menu.basic', /位置は5 Hz，方位は10 Hz，ほかは1 Hzで，前に変えた周期もこの値になる/);
  // 「基板に保存」には，F5で変えた周期も，送った命令も，全部入る．前の内容は残らない．だから，先に元の設定を残す
  const board = new UM.Demo(), start = () => { board.command('RESET'); for (let i = 0; i < 60; i++) board.step(0.05); return [board.per.GPGGA, board.per.UNIHEADINGA, board.per.GPGST]; };
  for (const c of ['GPGGA 1', 'UNIHEADINGA 0.05', 'UNLOG GPGST', 'SAVECONFIG', ...UM.BASIC]) board.command(c);
  A.deepEqual(start(), [1, 0.05, 0]); // 保存しなければ，元に戻る
  for (const c of [...UM.BASIC, 'CONFIG HEADING LENGTH 80 2', 'SAVECONFIG']) board.command(c);
  A.deepEqual(start(), [0.2, 0.1, 1]);
  for (const id of ['manual.config', 'manual.danger']) has(id, /今の設定の全部[^\n]*`F5`で始めた出力と周期も，コンソールから送った設定も入る/, /「読む」[^]*「ファイルに保存」[^\n]*残/);
  has('menu.store', /今の設定の全部（`F5`で変えた周期も）/);
  has('manual.start', /`F5`を押したり，設定を変えたりする前に，元の設定を残す[^\n]*「読む」，「ファイルに保存」の順[^]*「受信なし」[^\n]*のどれかが出ていれば，`F5`/);
  // F3は，もう一度押すと止まる（動きは test/e2e/record.js）．始めたところで止め，異常のときに押して止めてしまわないようにする
  has('manual.start', /`F3`で記録を始め[^\n]*もう一度`F3`を押して記録を止め/);
  has('manual.config', /^1\. [^\n]*ここで`F3`を押して，記録を始める[^\n]*\n2\. 「読む」を押す[^\n]*\n3\. 「ファイルに保存」を押し[^\n]*もう一度`F3`を押して止める/m); // 「読む」より先に始めないと，返事が記録に入らない
  has('manual.record', /115200以外の通信速度で「初期化」をしたときも，そこで終わる/); // docs/SPEC.md の「確定」
  // 終わったことの表示．動きは test/ui/source.test.js と test/e2e/
  has('manual.record', /終わると「記録終了」と，終わった時刻（PCの時計）に替わり，次に記録を始めるまで残る．自分で止めたのでなく[^．]*黄色になる/);
  has('manual.danger', /記録も終わり，ステータスバーに黄色の「記録終了」と時刻が出続ける/);
  A.match(HELP['status.rec'].what, /「記録終了」と，その時刻（PCの時計）に替わり，次に始めるまで残る．黄色は，自分で止めたのでなく/);
  // 給電と電源は，基板が届いてから班の担当者が確かめる．それまでは，確かめ方を書かない．線を触る前に電源を切る注意は残す
  has('manual.sub', /基板の電源を切ってから（USBを抜く．ほかの電源もあれば切る．USBのほかに電源があるかは，未確認），`ANT1`と`ANT2`の線を入れ替える/, /線を挿し直すときは，先に基板の電源を切る．給電は画面に出ない．給電の測り方と，USBのほかに電源があるかは，未確認．/);
  has('manual.unsure', /給電の測り方と，USBのほかに電源があるかは，未確認．アンテナの線を触る前に，基板の電源を切る/);
  has('manual.record', /おかしいことが起きたら，まず記録する．ステータスバーに「記録」と大きさが出ていなければ，`F3`で始める．出ていれば，もう記録中なので，押さない（押すと止まる）/);
  // 戻すときは，先に読む．読まないと，変えていない「信号の組」まで送る．初期化の前にも残す（保存した設定まで消える）
  const old = UM.importConfig(UM.exportConfig({ SIGNALGROUP: '3 6', 'OUT.GPGGA': 1 })).values;
  A.deepEqual([UM.commands({}, old).list, UM.commands({ SIGNALGROUP: '3 6', 'OUT.GPGGA': 0.2 }, old).list], [['CONFIG SIGNALGROUP 3 6', 'GPGGA 1'], ['GPGGA 1']]);
  for (const name of ['「基板に保存」（`SAVECONFIG`）', '「初期化」（`FRESET`）']) {
    const s = HELP['manual.danger'].text.find((x) => x.startsWith(name));
    A.match(s, /基板からは戻せない．[^]*「読む」と「ファイルに保存」で残しておく．[^]*戻す[^．]*「読む」を押し，残したファイルを「ファイルを開く」で入れ，「送る」，「基板に保存」の順に押す/, name);
  }
  has('manual.config', /「読む」，「ファイルを開く」，「送る」の順に押すと，今と違う項目だけが基板に届く/);
  has('manual.corr', /移動局に戻すには，「読む」を押し，残したファイル/);
  has('menu.factory', /基板からは戻せないので，先に設定をファイルに残す/);
  // デモの「出力なし」は，F5では戻らない
  const mute = new UM.Demo();
  mute.scn = 'mute';
  for (const c of UM.BASIC) A.deepEqual(mute.command(c), []);
  for (let i = 0; i < 40; i++) A.deepEqual(mute.step(0.05), []);
  has('manual.demo', /「出力なし」は，`F5`では戻らない/);
  // 位置が出ないとき，補正データを断られたときの行がある
  has('manual.trouble', /「主アンテナ」が「衛星なし」，「測位」が「測位なし」（赤）：まず`F5`を押す/, /「認証の失敗」と出た[^\n]*自動ではつなぎ直さない/); // 動きは test/e2e/corr.js
  // F5は，前から出ているほかの出力を止めない
  A.equal(UM.BASIC.some((x) => x.startsWith('UNLOG')), false);
  has('manual.trouble', /「メッセージ」に，使わない出力[^\n]*`UNLOG AGRICA`[^\n]*`F5`は，前から出ている出力を止めない/);
  // 引数のないRESETは，再起動だけ．信号の組は，それだけが自動で保存される．判定は0なし，1あり，2強い（docs/UM982.md．公式マニュアルR1.13）
  for (const id of ['menu.reset', 'manual.danger']) A.doesNotMatch([HELP[id].text || HELP[id].what].flat().filter((s) => /`RESET`|再起動する．/.test(s) && !/FRESET/.test(s)).join('\n'), /衛星の情報/, id);
  has('manual.danger', /基板が信号の組だけを自動で保存し，再起動する．保存していないほかの設定は，消える見込み/);
  has('config.SIGNALGROUP', /Build10979以降/, /ほかの設定は，先に保存する/);
  has('manual.config', /「信号の組」（はじめは`4 5`）/);
  has('nav.jam', /1（あり）か2（強い）/);
  // 基準局：位置は再起動のたびに変わり，RTCMを出す命令が別に要る（同じ資料）
  has('config.MODE', /再起動のたびに計算し直す/);
  has('manual.corr', /だけでは，補正データは出ない[^\n]*`RTCM1006 COM2 10`[^\n]*`RTCM1074 COM2 1`[^\n]*再起動のたびに計算し直す/);
  // 擬似UM982の作りものの位置を，本物の配信局へ送らない
  has('manual.corr', /擬似UM982につないでいるときは，作りものの位置が送られるので，本物の配信局では「送らない」にする/);
  has('corr.gga', /作りものの位置も送るので，擬似UM982では「送らない」にする/); // 止めてはいない．test/e2e/corr.js
  // 補正データの「切断」は，つなぎ直しを続けていて，欄を変えられない．抜けるには「切断」を押す（動きは test/ui/corr.test.js）
  has('corr.error', /「切断」の間は，自動でつなぎ直しを続ける．[^．]*先に「切断」ボタンを押す/);
  has('corr.caster', /「切断」は，つながらず，つなぎ直している印/);
  has('diag.corr', /「切断」は，つなぎ直している印/);
  has('manual.trouble', /補正データが「切断」（赤）[^\n]*その間は欄を変えられない．[^\n]*先に「切断」を押す/);
  has('manual.corr', /「PC」が「RTCMなし」か「CRCエラー」で/, /このツールでは，補正データを保存できない/);
  has('heading.zero', /切断してつなぐか，ログの位置を移すと消える．線が抜けて，自動で戻ったときは残る/); // 動きは test/ui/source.test.js
  // 衛星だけは4秒
  const sat = new UM.Rx();
  sat.feed(UM.nmea('GPGSV,1,1,01,01,45,100,40,1'), 0);
  A.deepEqual([sat.live('m', 3999).length, sat.live('m', 4000).length], [1, 0]);
  has('manual.screen', /3秒（衛星は4秒）届かないと「—」/);
  has('manual.demo', /増幅度の値は，実物の目安に合わせていない/);
});
test('変えられる項目には，変えるとどうなるかがある', () => {
  const fields = [...UM.SETTINGS.filter((s) => s.type !== 'read').map((s) => `config.${s.key.replace('OUT.', '').replace('.', '_')}`), ...['kind', 'host', 'port', 'mount', 'user', 'password', 'gga', 'device', 'baud', 'path', 'rate', 'loop'].map((x) => `corr.${x}`),
    'tool.port', 'tool.baud', 'tool.speed', 'tool.seek', 'tool.layout', 'tool.base', 'series.span', 'console.filter', 'menu.hints', 'menu.layout', 'menu.scene'];
  A.deepEqual(fields.filter((id) => !HELP[id].change), []);
  // 設定は，保存しないと消えること．信号の組だけは，自動で保存される
  for (const s of UM.SETTINGS.filter((x) => x.type !== 'read')) A.match(HELP[`config.${s.key.replace('OUT.', '').replace('.', '_')}`].change, s.key === 'SIGNALGROUP' ? /自動で保存し，再起動/ : /「基板に保存」をしないと，電源を切ったときに消える/);
});

/* ---- 目安 ---- */
test('目安は，出典の表にあるものだけ', () => {
  const listed = new Map(GUIDES.flatMap(([guide, , ids]) => ids.map((id) => [id, guide])));
  A.deepEqual(Object.fromEntries(ITEMS.filter((id) => HELP[id].guide).map((id) => [id, HELP[id].guide]).sort()), Object.fromEntries([...listed].sort()));
  for (const [guide, from] of GUIDES) {
    for (const [file, line] of from) A.ok(read(file).split('\n').some((l) => l.includes(line)), `${file} に「${line}」がない`);
    // 目安の数字は，出典の行にある数字だけ．mとcmは読み替える
    const base = from.flatMap(([, line]) => (line.match(/\d+(?:\.\d+)?/g) || []).map(Number));
    for (const n of (guide.match(/\d+(?:\.\d+)?/g) || []).map(Number)) A.ok(base.includes(n) || base.includes(Math.round(n * 100)), `${guide}：${n} の出典がない`);
    if (from.includes(TITLE)) A.match(guide, /（仮）$/); else A.match(guide, /（資料の要約）$/);
  }
});

/* ---- 大きさ ---- */
for (const [w, h] of [[1366, 768], [911, 512]]) test(`ヒントの大きさと場所：${w}×${h}`, async () => {
  await p.setViewportSize({ width: w, height: h });
  await ev(() => { const s = document.activeElement; if (s) s.blur(); });
  await drawn();
  A.deepEqual(await ev(() => ruler.hints().bad), []);
});
test('ヒントの場所：実際の項目', async () => {
  await p.setViewportSize({ width: 1366, height: 768 });
  const bad = [];
  let n = 0;
  for (const id of LAYOUTS) {
    await ev((l) => APP.act('layout', l), id);
    await drawn();
    const r = await ev(() => {
      window.quick = true;
      const out = [], move = (e, x, y) => e.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
      let count = 0;
      for (const e of document.querySelectorAll('[data-help]')) {
        const a = e.getBoundingClientRect();
        if (!a.width || !a.height || a.bottom < 0 || a.top > innerHeight) continue;
        move(document.body, 1, 1);
        move(e, a.left + a.width / 2, a.top + a.height / 2);
        const tip = document.querySelector('#tip');
        if (!tip) { out.push(`${e.dataset.help}：出ない`); continue; }
        count++;
        const r = tip.getBoundingClientRect();
        if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) out.push(`${e.dataset.help}：窓の外`);
        if (r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top) out.push(`${e.dataset.help}：項目に重なる`);
      }
      move(document.body, 1, 1);
      window.quick = false;
      return { out, count };
    });
    n += r.count;
    bad.push(...r.out.map((s) => `${id} ${s}`));
  }
  A.deepEqual(bad, []);
  A.ok(n > 300, String(n));
});
test('使い方：章と項目が並び，字が切れない', async () => {
  for (const [w, h] of [[911, 512], [1366, 768]]) {
    await p.setViewportSize({ width: w, height: h });
    const r = await manual(p);
    A.deepEqual(r.nav.slice(0, CHAPTERS.length), CHAPTERS.map((id) => HELP[id].title));
    // 4つ：ツールバー，メニュー，ステータスバー，環境設定
    A.equal(r.nav.length, CHAPTERS.length + 4 + PANES.length);
    A.equal(r.rows, ITEMS.length);
    A.deepEqual(r.cut, [], `${w}×${h}`);
  }
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
