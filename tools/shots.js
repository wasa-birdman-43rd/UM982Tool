/* 画面の撮影．python tools/shots.py から呼ぶ．撮るものは，下の SHOTS の表に1行ずつ書く．

     node tools/shots.js 置き場所 名前,… [細かさ]   名前のものだけを撮る．細かさが2なら，同じ画面を，縦横2倍の画素で撮る
     node tools/shots.js --list                     表を「名前 幅 高さ readme」で出す（readme でなければ -）

   1つの状態の流れ：STATES の状態にする → 受信機の時計を止める → 表の行ごとに，前に出したものを消す，大きさを変える，act，偽の値の表示を確かめる，撮る
   state が同じ行は，1つの画面を使い，表の順に撮る．1行足しても，1秒ほどしか延びない．

   画面，Python，擬似UM982，試験用の配信局は，通し試験（test/e2e/_kit.js）と同じ本物の部品．撮影のためだけに，次の2つをする（下の lapse）
   - 60秒ぶんの波形を待たずに済むように，擬似UM982と配信局をTIMES倍で動かし，画面へ渡す時刻も同じだけ延ばす．周期や古さは，等倍と同じ値になる
   - 接続先の名前を，本物で使うときの長さにするため，socket://127.0.0.1:番号 を COM3 に置き換える．擬似UM982という表示は，そのまま残る */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { Ui, sleep } = require('../test/e2e/_kit.js');
const { fill, to, line, stages, flow } = require('../test/e2e/_corr.js');
const { open, MOCK } = require('../test/ui/_page.js');
const { resize, drawn } = require('../test/ui/_look.js');

const TIMES = 8;
const PORT = 'COM3', NAME = 'USB-SERIAL CH340';
const AT_ONCE = 5; // 同時に動かす状態の数

/* ---- README の番号 ----
   番号は，この並びの1から．README.md の「画面の見方」の表は，これと同じ番号と名前にする（test/readme.test.js が比べる）
   [場所, 名前, x, y]   名前は，枠の見出しと同じ．x と y は，場所の左上から番号の左上まで[px]．字も値もない所を選ぶ
   番号は撮るときだけ重ねる．本体の画面（web/）には入れない．スマホの幅（約390 px）に縮めても読める大きさにする */
const MARKS = [
  ['#tb', 'ツールバー', 800, -4],
  ['#p-message', 'メッセージ', 75, 2],
  ['#p-diag', '診断', 170, 2],
  ['#p-level', '衛星レベル', 75, 2],
  ['#p-series', '時系列', 75, -10], // 図の上の余白（8画素）までに収める．線の山は時刻で動くので，どこに来ても重ならないように
  ['#p-console', 'コンソール', 75, -17],
  ['#p-heading', '方位', 45, 2],
  ['#p-sky', '衛星配置', 75, 2],
  ['#p-nav', '測位', 95, 2],
  ['#sb', 'ステータスバー', 620, -14],
];

/* ---- 撮るものの表 ----
   name    ファイルの名前（.png が付く）
   what    写っているはずのもの
   state   STATES の名前
   size    窓の大きさ．省くと1440×860．scale はWindowsの表示倍率にあたる
   prefs   撮る間だけ変える環境設定 {番号: 値}．次の行の前に，初期値に戻す
   act     (p, ui) 撮る前の操作．p は Playwright の Page．ヘルプ，メニュー，確認，使い方，一時停止は，次の行の前に戻る
   marks   重ねる番号の表
   readme  真なら，python tools/shots.py --readme で docs/images/ にも撮る．右下に「擬似UM982」と出ていなければ，撮らずに失敗する */
const SIZES = [['1440', [1440, 860]], ['1366', [1366, 768]], ['1280', [1280, 720]], ['911', [911, 512]], ['1440x1.5', [1440, 860], 1.5]];
const every = (state, what) => SIZES.map(([name, size, scale]) => ({ name: `${state}-${name}`, what: `${what}　${size.join('×')}${scale ? `の${scale}倍` : ''}`, state, size, scale, readme: state === 'std' && name === '1440' }));
/* 配色．標準の配色は，every() の 名前-1440 で撮っている */
const THEMES = [['high', '高コントラスト'], ['dark', '暗い']];
const themes = (state) => THEMES.map(([theme, name]) => ({ name: `${state}-${theme}`, what: `配色 ${name}`, state, prefs: { 'look.theme': theme } }));
const SHOTS = [
  ...every('std', '標準．正常'),
  { name: 'std-marks', what: '標準．枠の番号つき', state: 'std', marks: MARKS, readme: true },
  { name: 'state-pause', what: '一時停止', state: 'std', act: (p) => p.keyboard.press('Space') },
  { name: 'help-series', what: '時系列の縦線と，その時刻の値', state: 'std', act: (p) => hover(p, '#p-series canvas', { x: 260, y: 120 }) },
  { name: 'help-menu', what: '受信機のメニューと，基板に保存のヘルプ', state: 'std', act: (p) => help(p, '受信機', '基板に保存') },
  { name: 'help-corner', what: '右下の端のヘルプ', state: 'std', act: (p) => hover(p, '#fake') },
  { name: 'menu-pane', what: '枠の見出しの右クリック', state: 'std', act: (p) => p.locator('#p-sky h2').click({ button: 'right' }) },
  { name: 'menu-series', what: '時系列の右クリック', state: 'std', act: (p) => p.locator('#p-series canvas').click({ button: 'right', position: { x: 260, y: 120 } }) },
  { name: 'ask-store', what: '基板に保存の確認', state: 'std', act: (p) => ask(p, '基板に保存') },
  { name: 'ask-factory', what: '初期化の確認', state: 'std', act: (p) => ask(p, '初期化') },
  { name: 'manual', what: '使い方', state: 'std', act: (p) => p.keyboard.press('F1') },
  ...every('head', '方位．静止試験の途中'),
  ...every('corr', '補正．RTK Fix'),
  { name: 'corr-list', what: '配信局の一覧', state: 'corr', act: list },
  { name: 'corr-lost', what: '補正．途中で切れたあと', state: 'corrlost' },
  ...every('conf', '設定．読んだ値と，変えた2つ'),
  ...['std', 'head', 'corr', 'conf'].flatMap(themes),
  ...[['std', '標準'], ...THEMES].map(([theme, name]) => ({ name: `prefs-${theme}`, what: `環境設定の窓．配色 ${name}`, state: 'std', prefs: { 'look.theme': theme }, act: async (p) => { await p.evaluate(() => { APP.act('prefs', 'look.theme'); }); await p.locator('#prefs').waitFor(); } })),
  { name: 'state-weak', what: '副アンテナが弱い', state: 'weak', readme: true },
  { name: 'state-noslave', what: '副アンテナ未接続', state: 'noslave', readme: true },
  { name: 'state-silent', what: '無出力．つないだだけの基板', state: 'silent', readme: true },
  { name: 'state-mute', what: '無出力．途中で止まり，返事もない', state: 'mute' },
  { name: 'state-garbage', what: '文字化け', state: 'garbage' },
  { name: 'state-lost', what: '抜けて，再接続待ち', state: 'lost' },
  { name: 'state-record', what: '記録中', state: 'record' },
  { name: 'state-log', what: 'ログの再生', state: 'log' },
  { name: 'mock', what: 'docs/ui/mock.png と同じ条件', state: 'mock' },
  { name: 'help-diff', what: 'docs/ui/help.png と同じ，差のヘルプ', state: 'mock', act: (p) => hover(p, '[data-help="heading.diff"]') },
];

/* ---- 表の act ---- */
/* ヘルプを出す．窓のある画面（Windowsのexe）では，ほかの窓が上に開いただけで，本物のカーソルが離れた知らせがページに届き，ヘルプが消える．
   そのときだけ，3回までやり直す．返すのは，やり直した回数 */
async function hint(p, node) {
  for (let again = 0; ; again++) {
    await node.hover();
    try { await p.locator('#tip').waitFor({ timeout: 2500 }); return again; } catch (e) { if (process.platform !== 'win32' || again === 3) throw e; }
    await p.mouse.move(800, 5);
  }
}
const hover = (p, selector, position) => hint(p, { hover: () => p.hover(selector, { position }) });
async function menu(p, bar, name) {
  await p.locator('#menu > span', { hasText: bar }).click();
  const item = p.locator('.pop [role^=menuitem]', { has: p.getByText(name, { exact: true }) });
  await item.waitFor();
  return item;
}
const help = async (p, bar, name) => hint(p, await menu(p, bar, name));
async function ask(p, name) { // 出すだけ．命令は，確認で「はい」にあたる方を押すまで送られない
  await (await menu(p, '受信機', name)).click();
  await p.locator('#ask').waitFor();
}
async function list(p, ui) {
  await line(ui, 'list').click();
  await p.locator('#p-corr .roll tbody tr').first().waitFor();
}

/* ---- 状態 ----
   open  画面を開く．省くと，擬似UM982とつなぐ画面を，layout の配置で開く
   reach 状態にする．終わったときには，時計が止まっているか，止めなくても変わらない */
const OK = ['正常', '正常', '正常', '正常', '正常'];
const STATES = {
  std: { reach: async (ui) => { await connect(ui); await run(ui, 62); await hold(ui, ui.states, [...OK, '—']); } },
  head: { layout: 'head', reach: async (ui) => {
    await connect(ui);
    await run(ui, 12);
    await ui.page.locator('[data-help="static.start"]').click();
    await run(ui, 72);
    await hold(ui, ui.states, [...OK, '—']);
  } },
  corr: { layout: 'corr', reach: async (ui) => { await fixed(ui); await run(ui, 62); await hold(ui, flow(ui), ['受信中', '正常', '送信中', 'RTK Fix']); } },
  corrlost: { layout: 'corr', reach: async (ui) => {
    const c = await fixed(ui);
    await run(ui, 45);
    await c.stop();
    await ui.until('単独測位に戻る', async () => (await stages(ui)).解[0], '単独測位', 30);
    await run(ui, 62);
    await hold(ui, async () => [(await flow(ui)())[0], (await ui.states())[5]], ['切断', '異常']);
  } },
  conf: { layout: 'conf', reach: async (ui) => {
    await connect(ui);
    await ui.page.locator('[data-help="config.read"]').click();
    const row = (key) => ui.page.locator(`#config tr[data-help="config.${key}"]`);
    await ui.until('読む', async () => (await ui.status()).say, '設定の読み取り　OK', 30);
    await row('HEADING_OFFSET').locator('input').fill('90');
    await row('GPGGA').locator('button').click();
    await ui.page.locator('.pop').getByText('10 Hz', { exact: true }).click();
    await ui.until('送る命令', () => ui.page.locator('#cmds tbody tr').count(), 2);
    await run(ui, 62);
    await hold(ui, async () => (await ui.status()).say, ''); // 「設定の読み取り　OK」が消えてから
  } },
  weak: scenario('WEAK', 35, ['正常', '正常', '正常', '注意', '注意', '—']),
  noslave: scenario('NOSLAVE', 35, ['正常', '正常', '正常', '異常', '異常', '—']),
  garbage: scenario('GARBAGE', 30, (s) => s[0] === '注意'),
  mute: scenario('MUTE', 45, (s) => s[0] === '異常'),
  silent: { reach: async (ui) => {
    await connect(ui, { first: [] });
    await ui.until('版', async () => (await ui.status()).model, 'UM982 SIM-ESP32');
    await run(ui, 10);
    await hold(ui, ui.states, ['異常', '—', '—', '—', '—', '—']);
  } },
  lost: { reach: async (ui) => {
    const board = await connect(ui);
    await run(ui, 50);
    await board.drop(3600);
    await run(ui, 62);
    await hold(ui, async () => [await ui.page.evaluate(() => APP.link.state), (await ui.states())[0], (await ui.heading()).方位], ['lost', '異常', '—']);
  } },
  record: { reach: async (ui) => {
    await connect(ui);
    await ui.press('F3');
    await run(ui, 62);
    await hold(ui, async () => [/^記録 \d/.test((await ui.status()).rec), ...await ui.states()], [true, ...OK, '—']);
  } },
  log: { reach: async (ui) => { // 記録したものを，そのまま再生する
    await connect(ui);
    await ui.press('F3');
    await run(ui, 80);
    await ui.press('F3');
    const saved = await ui.until('記録', () => fs.readdirSync(ui.logs).map((name) => path.join(ui.logs, name)), (f) => f.length === 1);
    await ui.pick(saved[0]);
    await ui.menu('ファイル', 'ログを開く');
    await ui.until('再生', async () => (await ui.status()).fake, '再生　擬似UM982');
    await ui.page.evaluate(() => APP.act('seek', 0.85));
    await ui.until('移した先', async () => [...await ui.states(), (await ui.status()).say], [...OK, '—', '']);
  } },
  mock: { open: () => open({ boot: MOCK }), reach: async (ui) => { await ui.page.waitForFunction(() => window.APP && APP.base && document.querySelector('#diag tr:nth-child(5)').className === 'W'); } },
};
function scenario(name, before, want) {
  return { reach: async (ui) => {
    await connect(ui);
    await run(ui, before);
    await ui.type(`SIM ${name}`);
    await run(ui, 62);
    await hold(ui, ui.states, want);
  } };
}

/* 画面の中で動く．poll() が渡す時刻を times 倍に延ばし，接続先の名前を替える．shots.hold の間は，時計も行も進めない */
function lapse({ times, device, name }) {
  const { poll, ports, open } = APP.api, called = (s) => (s ? String(s).split(device).join(name) : s), long = (s) => (s == null ? s : s * times);
  let from = null, last = null, flow = [];
  const at = (t) => from + (t - from) * times;
  const rate = (t, bytes) => { // 延ばした時刻での，5秒の平均（app/ntrip.py の WINDOW と同じ）
    if (flow.length && bytes < flow.at(-1)[1]) flow = [];
    flow.push([t, bytes]);
    while (flow.length > 1 && flow[1][0] <= t - 5000) flow.shift();
    return (bytes - flow[0][1]) / 5;
  };
  window.shots = { hold: false };
  APP.api.ports = async () => (await ports()).map((p) => ({ ...p, device: called(p.device) }));
  APP.api.open = (where, baud) => open(where === name ? device : where, baud);
  APP.api.poll = async () => {
    if (shots.hold && last) return { ...last, lines: [], t: [], rtcm: [] };
    const p = await poll(), { corr } = p;
    from ??= p.now;
    return last = { ...p, now: at(p.now), t: p.t.map(at), rtcm: p.rtcm.map(([t, data]) => [at(t), data]), port: called(p.port), error: called(p.error),
      corr: { ...corr, rate: rate(at(p.now), corr.bytes), age: long(corr.age), sent_age: long(corr.sent_age) } };
  };
}
async function connect(ui, options) {
  const board = await ui.board({ speed: TIMES, first: ui.BASIC, name: NAME, ...options });
  await ui.page.evaluate(lapse, { times: TIMES, device: await board.device(), name: PORT });
  await ui.connect(PORT);
  return board;
}
async function fixed(ui) {
  await connect(ui);
  const c = await ui.caster({ period: 1 / TIMES });
  await run(ui, 5);
  await fill(ui, to(c, { gga: 10 }));
  await line(ui, 'open').click();
  await ui.until('Fix', async () => (await stages(ui)).解[0], 'RTK Fix', 30);
  return c;
}
/* つないでから，受信機の時計でその秒数がたつまで */
const run = (ui, seconds) => ui.until(`${seconds}秒`, () => ui.page.evaluate(() => (APP.rx.last === null ? 0 : (APP.t - APP.link.since) / 1000)), (s) => s >= seconds, 60); // 1行届くまでは，時計が前の受信元のもの
/* その状態になったところで時計を止める．止めてから描いたものが違っていたら，動かしてやり直す */
async function hold(ui, read, want) {
  const fits = (got) => (typeof want === 'function' ? want(got) : isDeepStrictEqual(got, want));
  for (let i = 0; ; i++) {
    await ui.until('撮る状態', read, want, 30);
    await ui.page.evaluate(() => { shots.hold = true; });
    await sleep(1200); // 毎秒1回の計算（時系列のσ，散らばり，静止試験）が，止めた時刻のものになるまで
    const got = await read();
    if (fits(got)) return;
    if (i === 5) A.deepEqual(got, want, '時計を止めると，状態が変わる');
    await ui.page.evaluate(() => { shots.hold = false; });
  }
}

/* ---- 撮る ---- */
/* 画面の中で動く．番号を重ねる．plain は，重ねる前の画像．返すのは，番号の場所の，合わないところ（空なら合格） */
async function mark([marks, plain]) {
  const layer = document.createElement('div'), boxes = [], bad = [];
  layer.id = 'marks';
  layer.style.cssText = 'position:fixed;inset:0;z-index:50;pointer-events:none';
  document.body.append(layer);
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${plain}`)).blob()), k = image.width / innerWidth;
  const g = new OffscreenCanvas(image.width, image.height).getContext('2d');
  g.drawImage(image, 0, 0);
  for (const [i, [at, name, x, y]] of marks.entries()) {
    const a = document.querySelector(at).getBoundingClientRect(), title = document.querySelector(`${at} > h2 > span`), n = document.createElement('b');
    n.className = '番号';
    n.textContent = i + 1;
    n.style.cssText = `position:absolute;left:${a.left + x}px;top:${a.top + y}px;min-width:36px;height:36px;padding:0 5px;background:#000;border:1px solid #fff;color:#fff;font:700 30px/33px sans-serif;text-align:center`;
    layer.append(n);
    const b = n.getBoundingClientRect(), side = (p, q, r, s) => Math.max(0, Math.min(q, s) - Math.max(p, r)), over = (c) => side(b.left, b.right, c.left, c.right) * side(b.top, b.bottom, c.top, c.bottom);
    if (title && title.textContent !== name) bad.push(`${i + 1}：画面の見出しは「${title.textContent}」，番号の表は「${name}」`);
    if (b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight) bad.push(`${i + 1}：画面からはみ出している`);
    if (over(a) < b.width * b.height / 2) bad.push(`${i + 1}：半分より多くが，${name}の外にある`);
    if (boxes.some((c) => over(c))) bad.push(`${i + 1}：ほかの番号と重なっている`);
    boxes.push(b);
    // 地と線（一番濃い線で #a8a8a8）より濃い画素があれば，字か値か図を隠している
    const { data } = g.getImageData(Math.floor(b.left * k), Math.floor(b.top * k), Math.ceil(b.width * k), Math.ceil(b.height * k));
    let dark = 0;
    for (let j = 0; j < data.length; j += 4) if (Math.min(data[j], data[j + 1], data[j + 2]) < 0xa0) dark++;
    if (dark) bad.push(`${i + 1}：下の字か値を隠している（${dark}画素）`);
  }
  return bad;
}
/* 偽の値だと分かる表示が，全部見えているか．見えていなければ，その理由．README の画像では，右下の「擬似UM982」だけを認める */
const hidden = (readme) => {
  const n = document.getElementById('fake'), a = n.getBoundingClientRect();
  if (!/擬似UM982|偽データ/.test(n.textContent) || (readme && n.textContent !== '擬似UM982')) return `表示が「${n.textContent}」`;
  if (!a.width || a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight || n.scrollWidth > n.clientWidth) return '画面からはみ出している';
  if (readme && (a.right < innerWidth - 20 || a.bottom < innerHeight - 5)) return '右下にない';
  for (const q of document.querySelectorAll('#tip, .pop, #ask > div, #marks > *')) {
    const b = q.getBoundingClientRect();
    if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) return `${q.id || q.className || 'ask'}に隠れている`;
  }
  return '';
};
/* 前の行や，状態にするまでに出したものを消す */
async function clear(p) {
  await p.evaluate(() => { // 最後のマウスの動き．ヘルプが消えたときに，理由を見る
    if (!window.pointed) for (const type of ['pointermove', 'pointerleave', 'pointerdown', 'wheel', 'focusin', 'keydown']) document.documentElement.addEventListener(type, (e) => { (window.pointed ||= []).push([Math.round(performance.now()), type, e.clientX, e.clientY]); }, { capture: true, passive: true });
    window.pointed = [];
    document.getElementById('marks')?.remove();
    APP.prefs.close();
    for (const id of window.dressed || []) PREFS.reset(id);
  });
  await p.mouse.move(1, 5); // メニューの左の端の，何もないところ．倍率を変えた直後は，半分や2倍の場所にあることになるので，そこにも何もない所を選ぶ
  for (let i = 0; i < 5 && await p.locator('.pop, #ask, #p-manual:not([hidden])').count(); i++) await p.keyboard.press('Escape');
  await p.evaluate(() => { document.activeElement.blur(); if (APP.frozen) APP.act('pause'); });
}
/* 今の状態で，表の行を順に撮る．ui.session は，CDPを直接使う口．返すのは，ヘルプを出し直した回数 */
async function take(ui, rows, folder, fine = 1) {
  const p = ui.page, photo = async () => (await ui.session.send('Page.captureScreenshot', { format: 'png' })).data; // p.screenshot() は，あとから変えた表示倍率を使わない
  let again = 0;
  for (const row of rows) try {
    await clear(p);
    await resize(p, ui.session, row.size || [1440, 860], (row.scale || 1) * fine);
    if (row.prefs) await p.evaluate((all) => { window.dressed = Object.keys(all); for (const [id, v] of Object.entries(all)) { const r = PREFS.set(id, v); if (!r.ok) throw new Error(`${id} ${r.why}`); } }, row.prefs);
    if (row.act) again += await row.act(p, ui) || 0;
    await drawn(p);
    if (row.marks) A.deepEqual(await p.evaluate(mark, [row.marks, await photo()]), [], '番号の場所');
    A.equal(await p.evaluate(hidden, row.readme), '', '偽の値だと分かる表示');
    const data = await photo();
    if (/^(look-)?help-/.test(row.name)) A.ok(await p.locator('#tip').isVisible(), `撮る前に，ヘルプが消えた．${JSON.stringify(await p.evaluate(() => window.pointed.slice(-8)))}`);
    fs.writeFileSync(path.join(folder, `${row.name}.png`), data, 'base64');
    A.deepEqual(ui.errors, [], '画面の中の例外');
    console.log(`${row.name}　${row.what}`);
  } catch (error) { throw Object.assign(error, { row: row.name }); }
  return again;
}
/* 1つの状態と，その行を全部 */
async function shoot(state, rows, folder, fine) {
  const { layout = 'std', open: start = () => Ui.open({ settings: { version: 1, base: 0.5, layout } }), reach } = STATES[state], ui = await start();
  try {
    await reach(ui);
    ui.session = await ui.page.context().newCDPSession(ui.page);
    await take(ui, rows, folder, fine);
    A.equal(ui.stderr || '', '', '台のエラー出力');
  } catch (error) {
    const now = error.row || state;
    error.message = `${now}：${error.message}`;
    if (ui.leave) await ui.leave(path.join(folder, `failed-${now}`), error);
    throw error;
  } finally { await ui.close(); }
}

async function main([folder, only, fine = 1]) {
  if (folder === '--list') {
    for (const { name, size = [1440, 860], scale = 1, readme } of SHOTS) console.log(name, size[0] * scale, size[1] * scale, readme ? 'readme' : '-');
    return;
  }
  const names = only.split(','), states = Object.keys(STATES).map((s) => [s, SHOTS.filter((x) => x.state === s && names.includes(x.name))]).filter(([, rows]) => rows.length);
  let failed = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next; (next = states.shift());) await shoot(...next, folder, +fine).catch((e) => { failed++; console.error(e.stack); });
  }));
  process.exit(failed ? 1 : 0); // 開いたままのブラウザも，ここで終わる
}
if (require.main === module) main(process.argv.slice(2)); else module.exports = { SHOTS, STATES, MARKS, take }; // Windowsの exe の撮影（test/windows/look.js）も使う
