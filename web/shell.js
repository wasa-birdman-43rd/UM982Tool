/* 画面の骨組み：メニュー，ツールバー，枠の配置，キー，ステータスバー，確認，ヘルプ，受信元の切り替え．
   ほかの部品に見せるものは docs/CONTRACT.md の第6節．

   APP.act の名前
     ファイル   logOpen record csv configOpen configSave quit
     表示       layout(id) layoutReset maximize(id) pane(id) show(id)
     受信元     connect port({device,name,id}) baud(値) base(m) pause play step speed(倍) seek(0〜1) scene(状態)
     基板       basic read store reset factory
     補正，解析 corr corrList corrSetup clear
     ヘルプ     manual(番号) hints home bug copyInfo about console

   枠を作るときに使うもの（担当Eの中だけ）
     APP.pane の mount(el, head)  headは見出しの右側
     APP.el(tag, 属性, …中身)  APP.svg(tag, 属性, …中身)
     APP.popup(項目, 場所の要素か{x,y})  項目は {label,key,help,check,off,run} か null（区切り）
     APP.can(name)     その操作が今できるか
     APP.view          今の配置の保存する値．bands，span（秒）．変えたら APP.keep()
     APP.diag          表示中の診断の6行
     APP.pick          メッセージの木で選んだ名前
     APP.manualAt      「使い方」で最初に見せる番号．見せるたびに layout が来る
     APP.corrConfig    補正データの接続の設定（パスワードを含む．保存しない）．補正データの枠が入れる．null なら，接続は枠を出して知らせるだけ
     APP.saveFile(name, text)  APP.openFile(kind)→{ok,name,path,text}
     APP.saveCsv(種類, text, …出どころ)  名前に日時を付けて保存する．偽の値なら _sim も付ける．出どころ（APP.sourceName() の形）を渡さなければ，今の値のもの
     APP.sourceName()  今の値の出どころの名前．ポート名，ログの名前，偽データ，擬似UM982．書き出すファイルに入れる
     APP.fakeMark(…出どころ)  残っている結果が偽の値で，ステータスバーに偽だと出ていないとき，枠に出す名前．なければ空
     APP.redraw()      表示の一時停止中でも，止めた時点の値で1回描き直す．枠の中で見るものを選んだあとに呼ぶ
     APP.corrAt        表に出す補正データの状態．一時停止中は止めた時点のもの．ボタンの字と使えるかどうかは，今の APP.corr で決める
     APP.sure(題, 文, 押すボタン)  確認．出している間に接続が替わったら，知らせて偽を返す
     APP.risk(命令)    危険な命令の確認．文は，メニューの「基板に保存」などと同じ．送るのは，真が返ったあとの呼んだ側
     APP.values()      今の値の {項目:値}．まだ分からないものは，入っていない
     APP.unsent()      設定の枠にある，まだ送っていない新しい値の数
     APP.call(名前, …引数)  Pythonの関数．例外も {ok:false,error} にする
     APP.order(題, 命令)  APP.run で送り，結果をステータスバーに出す
     APP.num(値, 小数の桁)  nullなら —
     APP.limit(項目, 範囲)  入れた値が範囲外だと知らせる．範囲が空なら，その知らせを消す
     APP.recEnd        最後の記録の終わり．{time:'時:分:秒' PCの時刻, byHand 利用者が止めたか, auto 環境設定の時間で止めた}．記録中と，まだ記録していないときは null
     APP.unsay(頭)     その字で始まる知らせが出ていれば，消す
     APP.clock(t)      補正データの時計の t を，PCの時計の時刻（UTC）の文字にする
     APP.rich(文)      バッククォートの中を等幅にした要素の並び
     APP.folds(文)     「最後に|届いた時刻」のように，折り返してよいところに | を入れた文を，要素の並びにする
     APP.titles()      枠の [id, 題] の並び
     APP.focusTip()    キーで移った先のヘルプを出し直す．フォーカスを動かさずに中の行を選ぶ部品（aria-activedescendant を持つもの）が，選んだあとに呼ぶ
     APP.on の config（設定ファイルを読んだ．{values,ignored}），corr の引数（'state' 'list' 'setup' 欄へ移る 'lack' 足りない欄へ移る），load（保存した設定を読んだ），
       source（値の出どころが別のものになった．前の受信元でためた結果は，ここで捨てる．引数が真なら，つないだあとの最初の版の行で分かった．APP.link.since から後の結果は，今の基板のもの） */
(function (root) {
'use strict';

const FRAME = 100; // 時計を進める間隔[ms]．描く間隔は look.rate
const REPLY = 1000, BACK = 15000; // 返事と，再起動からの戻りを待つ時間[ms]
const BAUDS = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const SCENES = { ok: '正常', weak: '副アンテナが弱い', noslave: '副アンテナが未接続', noant: '主アンテナが未接続', garbage: '文字化け', cut: '5秒の無音', mute: '出力なし', rtk: '補正データあり' };
const CLOSED = { state: 'closed', kind: null, name: '', bytes: 0, sent: 0, rate: 0, age: null, sent_age: null, rtcm: null, error: '' };
const NOREC = { on: false, path: '', bytes: 0 };

/* 配置．大きさは1440×860のときのpx．窓の大きさに合わせて share() が直す */
const LAYOUTS = {
  std: { name: '標準', cols: [264, 824, 336], bands: ['hdg', 'pitch', 'len', 'cn'],
    panes: [[['message', 582], ['diag', 190]], [['level', 222], ['series', 374], ['console', 172]], [['heading', 262], ['sky', 236], ['nav', 270]]] },
  head: { name: '方位', cols: [264, 780, 380], bands: ['hdg', 'pitch', 'hs', 'len'],
    panes: [[['diag', 190], ['nav', 582]], [['series', 600], ['console', 172]], [['heading', 262], ['static', 510]]] },
  corr: { name: '補正', cols: [336, 752, 336], bands: ['q', 'age', 'sh'],
    panes: [[['corr', 582], ['diag', 190]], [['series', 300], ['rtcm', 296], ['console', 172]], [['scatter', 502], ['nav', 270]]] },
  conf: { name: '設定', cols: [500, 660, 264], bands: ['hdg', 'pitch', 'len', 'cn'],
    panes: [[['config', 776]], [['fields', 600], ['console', 172]], [['message', 582], ['diag', 190]]] },
};
const HOME = { corr: 0, config: 0, scatter: 2 }; // 配置にない枠を出す列．ほかは中央
/* 高さ．まず左の値まで縮め，まだ足りなければ右の値まで縮める（右は，中を縦に送って見る枠と，小さくしても読める図） */
const LOW = { level: [150, 110], series: [250, 186], console: [110, 78], heading: [214, 214], sky: [122, 122], nav: [269, 60], diag: [190, 190], message: [150, 80],
  scatter: [330, 256], corr: [380, 120], rtcm: [120, 80], static: [221, 120], twopoint: [220, 120], config: [150, 120], fields: [120, 80] };
/* 横に欠けない幅 */
const WIDE = { message: 190, diag: 250, nav: 230, heading: 240, sky: 200, static: 376, scatter: 230, corr: 306, config: 392, level: 460, series: 460, console: 460, rtcm: 460, fields: 460, twopoint: 460 };
/* 枠を出すのに要る幅．列がこれより狭ければ，広げて出す．図と，狭い幅の形がある表は，WIDEより狭くても使える */
const LEAST = { ...WIDE, level: 240, series: 240, console: 240, rtcm: 240, fields: 240, static: 348, twopoint: 292 };
const GROW = { diag: 0, nav: 0, console: 0, level: 0.25 }; // 余りを受け取る割合
/* 枠の中の，高さが変わる行の数．環境設定で行を19 pxより高くしたときは，この分だけ上の高さに足す．診断は，どれだけ低くしても全部を見せる */
const LINES = { diag: 7, nav: 13, static: 9, twopoint: 9, corr: 13, scatter: 6 };
const GAP = 4, PAD = 4, HARD = 44, NARROW = 120; // HARDとNARROWは，仕切り線で縮められる限度．高さと幅

const events = {}, panes = new Map(), settings = { version: 1, port: null, baud: 'auto', base: null, hints: true, layout: 'std', layouts: {}, corr: {}, prefs: {} };
const APP = {
  rx: null, t: 0, mon: null, tc: 0, src: null, api: null, poller: null,
  link: { kind: null, name: '', state: 'closed', opens: 0, port: null, baud: null, since: null, error: '', dropped: 0, ended: false },
  rec: NOREC, recEnd: null, corr: CLOSED, sim: false, base: null, set: settings, frozen: false,
  corrAt: CLOSED, view: null, diag: [], pick: 'UNIHEADINGA', manualAt: '', corrConfig: null, unsent: () => 0,
};
const DAY = 86400e3;
APP.clock = (t) => UNITS.time((((Date.now() - (APP.tc - t)) % DAY) + DAY) % DAY);
APP.num = (v, digits) => (v == null ? '—' : UNITS.plain(v.toFixed(digits)));
const $ = (id) => document.getElementById(id);
/* 長さの読み替え．枠の中の長さ（CSSの px）で返す．画面を拡大しているときも，ここの2つと PLOT.fit だけで合わせる */
APP.rect = (node) => { // nodeを渡さなければ，窓
  const k = PLOT.scale;
  if (!node) return new DOMRect(0, 0, innerWidth / k, innerHeight / k);
  const r = node.getBoundingClientRect();
  return k === 1 ? r : new DOMRect(r.x / k, r.y / k, r.width / k, r.height / k);
};
APP.at = (e) => ({ x: e.clientX / PLOT.scale, y: e.clientY / PLOT.scale }); // カーソルの場所
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- 小さな道具 ---- */
function fill(node, attrs, kids) {
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return node;
}
APP.el = (tag, attrs, ...kids) => fill(document.createElement(tag), attrs, kids);
APP.svg = (tag, attrs, ...kids) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), attrs, kids);
const el = APP.el;
APP.folds = (s) => s.split('|').flatMap((x, i) => (i ? [el('wbr'), x] : [x]));
APP.text = (node, s) => { if (node.textContent !== s) node.textContent = s; };
const flag = (node, name, on) => { if (node.classList.contains(name) !== !!on) node.classList.toggle(name, !!on); };
const off = (node, yes) => { if (node.disabled !== !!yes) node.disabled = !!yes; };

/* 時系列の幅と段．置き場所は配置の保存（settings.layouts）の1つだけで，環境設定の8項目は，ここを読み書きする */
const fresh = (d) => ({ cols: [...d.cols], panes: d.panes.map((c) => c.map((p) => [...p])), bands: [...d.bands], span: 60 });
const SERIES = Object.keys(LAYOUTS).flatMap((id) => [['span', id], ['bands', id]]), known = {};
const learn = () => { for (const [key, id] of SERIES) known[`${key}.${id}`] = PREFS.text(`graph.${key}.${id}`); };
for (const [key, id] of SERIES) PREFS.bind(`graph.${key}.${id}`, {
  get() { const v = (id === settings.layout && APP.view) || settings.layouts[id]; return !v ? undefined : key === 'span' ? v.span : [...new Set(v.bands)].filter((b) => PREFS.item(`graph.bands.${id}`).choices.some(([k]) => k === b)); }, // 知らない段は飛ばす
  set(v) { const at = settings.layouts[id] || (id === settings.layout && APP.view) || fresh(LAYOUTS[id]); at[key] = v; settings.layouts[id] = at; learn(); },
});
/* 枠やメニューから変わったときに，環境設定へ知らせる */
function noticed() {
  const moved = SERIES.map((x) => x.join('.')).filter((k) => known[k] !== PREFS.text(`graph.${k}`));
  learn();
  PREFS.touch(moved.map((k) => `graph.${k}`));
}

APP.on = (event, fn) => { (events[event] || (events[event] = [])).push(fn); };
function emit(event, ...args) {
  for (const fn of events[event] || []) try { fn(...args); } catch (e) { console.error(event, e); }
}
/* Pythonの関数を呼ぶ．例外も {ok:false,error} にする */
async function call(name, ...args) {
  if (!APP.api) return { ok: false, error: 'ブラウザでは使えない操作' };
  try { return (await APP.api[name](...args)) ?? { ok: false, error: '返事なし' }; } catch (e) { console.error(name, e); return { ok: false, error: 'プログラムの内部で失敗' }; }
}

APP.call = call;

/* ---- 設定の保存 ---- */
const secret = (key, value) => (/pass|pw/i.test(key) ? undefined : value);
let saving = null, writing = Promise.resolve({ ok: true, error: '' }), loaded = false, unsaved = '', told = null; // 読み込む前には書かない．unsavedは，前に知らせた，保存できない理由
const copy = () => JSON.parse(JSON.stringify(settings, secret));
/* 前に読んだか書いた設定（told）も渡す．そこから変わった欄だけが，ファイルに入る．2つ起動しているとき，もう片方で変えた設定を消さないため．
   失敗は知らせる．同じ理由が続く間は，変えるたびには出さない */
async function write() {
  const now = copy(), r = await call('save', now, told), why = r.ok ? '' : r.error;
  if (r.ok) told = now;
  if (why && why !== unsaved) APP.say(why);
  unsaved = why;
  return r;
}
APP.save = () => {
  if (!saving) saving = (async () => {
    await writing;
    await wait(200);
    saving = null;
    if (loaded) writing = write();
    return writing;
  })();
  return saving;
};

function load(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  if (s.port && typeof s.port.device === 'string') settings.port = { device: s.port.device, id: String(s.port.id || '') };
  if (s.baud === 'auto' || BAUDS.includes(s.baud)) settings.baud = s.baud;
  if (typeof s.base === 'number' && s.base > 0) settings.base = s.base;
  if (typeof s.hints === 'boolean') settings.hints = s.hints;
  if (LAYOUTS[s.layout]) settings.layout = s.layout;
  if (s.layouts && typeof s.layouts === 'object') for (const id of Object.keys(LAYOUTS)) if (sound(s.layouts[id])) settings.layouts[id] = s.layouts[id];
  if (s.corr && typeof s.corr === 'object') settings.corr = { ...settings.corr, ...s.corr };
  APP.base = settings.base;
  const { bad, unknown } = PREFS.load(s.prefs);
  settings.prefs = PREFS.saved();
  dress();
  HELP.fill();
  told = copy();
  const opening = PREFS.get('start.layout');
  if (opening !== 'last') settings.layout = told.layout = opening; // 「前回」として保存してあるものは，利用者が配置を選ぶまで変えない
  const lost = [bad.length && `使えない値 ${bad.length}　${APP.prefs.some(bad)}`, unknown && `新しい版の項目 ${unknown}`].filter(Boolean);
  if (lost.length) APP.say(`環境設定　${lost.join('　')}`);
  if (typeof s.error === 'string' && s.error) APP.say(s.error); // 前の設定を読めなかった
}
/* 環境設定が変わったときの流れは，ここだけ．保存，Pythonへ，ヘルプの文，枠への知らせ，描き直しの順．基板へは何も送らない */
PREFS.on((ids) => {
  settings.prefs = PREFS.saved();
  APP.save();
  if (ids.some((id) => PREFS.item(id).py)) tellPython();
  if (ids.some((id) => PREFS.item(id).group === 'look')) dress();
  HELP.fill();
  emit('prefs', ids);
  APP.redraw();
});
PREFS.bind('look.hints', { get: () => settings.hints, set: (v) => { settings.hints = v; } }); // 「ヘルプ」の「ヒントを出す」と同じ所に持つ

/* ---- 見た目（環境設定の look）．色，書体，拡大，行の高さは，style.css の変数を替えるだけ ---- */
const SMALLEST = [910, 512]; // 4つの配置が崩れない，一番小さい窓．1366×768で18 pxまで（test/prefs/looks.test.js）
/* 今の窓で使える，一番大きい字 */
const largest = () => Math.max(12, Math.floor(12 * Math.min(innerWidth / SMALLEST[0], innerHeight / SMALLEST[1])));
/* 選んだ主と副の色が，今の配色で使えるか．字にも使うので，字の比で見る．見出しの上の副は，標準の色でも4.5に届かない */
function usable(css, pair) {
  const of = (name) => css.getPropertyValue(`--${name}`).trim(), theme = PREFS.get('look.theme'), least = theme === 'high' ? 7 : 4.5, on = (color, grounds, r) => grounds.every((g) => PLOT.contrast(color, of(g)) >= r);
  const good = pair.map((c, i) => (c && on(c, i ? ['pane'] : ['pane', 'warn', 'bad'], least) && on(c, ['cap', 'act'], theme === 'std' ? 3 : least) ? c : null));
  return PLOT.apart(good[0] || of('main'), good[1] || of('slave')) >= 40 ? good : [null, null];
}
let colors = [null, null];
function dress() {
  const page = document.documentElement, { style } = page, put = (name, v) => { if (v == null) style.removeProperty(name); else style.setProperty(name, v); };
  const theme = PREFS.get('look.theme'), row = PREFS.get('look.row'), faces = [['--ui', 'look.font'], ['--mono', 'look.mono']], css = getComputedStyle(page);
  for (const name of ['--main', '--slave', '--ui', '--mono']) put(name, null);
  if (theme === 'std') delete page.dataset.theme; else page.dataset.theme = theme;
  colors = usable(css, [PREFS.get('look.main'), PREFS.get('look.sub')]);
  put('--main', colors[0]);
  put('--slave', colors[1]);
  for (const [name, id] of faces) if (PREFS.changed(id)) put(name, `"${PREFS.get(id)}",${css.getPropertyValue(name)}`);
  put('--row', row === 19 ? null : `${row}px`);
  PLOT.paint();
  if (!PREFS.get('look.hints')) unhint();
  enlarge();
  if (APP.view) place(); // 行の高さで，枠の高さが変わる
}
/* 画面全体の拡大．字だけを大きくすると，決まった幅の列からはみ出す．窓に入りきらない大きさにはしない */
function enlarge() {
  const k = Math.min(PREFS.get('look.text'), largest()) / 12, { style } = document.documentElement;
  if (k === PLOT.scale) return false;
  PLOT.scale = k;
  style.zoom = k === 1 ? '' : k;
  if (k === 1) style.removeProperty('--zoom'); else style.setProperty('--zoom', k);
  return true;
}
root.addEventListener('resize', () => { enlarge(); if (APP.view) place(); }); // 枠の場所の大きさは，拡大と窓が一緒に変わると，前と同じになることがある
/* その書体がPCにあるか．なければ，どの書体を次に書いても，次の書体と同じ幅になる */
const pen = document.createElement('canvas').getContext('2d'), wide = (font) => { pen.font = `40px ${font}`; return pen.measureText('あ設定ABCil10').width; };
const lacks = (id) => PREFS.changed(id) && ['monospace', 'serif'].every((next) => wide(`"${PREFS.get(id)}",${next}`) === wide(next)) && 'PCにない書体．標準の書体で表示';
/* 環境設定の行に出す注意 */
for (const [id, note] of Object.entries({
  'look.text': () => PREFS.get('look.text') > largest() && `今の窓では ${largest()} pxまで`,
  'look.main': () => PREFS.get('look.main') && !colors[0] && 'この配色では使えない色．配色の色で表示',
  'look.sub': () => PREFS.get('look.sub') && !colors[1] && 'この配色では使えない色．配色の色で表示',
  'look.font': () => lacks('look.font'), 'look.mono': () => lacks('look.mono'),
})) PREFS.item(id).note = () => note() || '';
for (const [id, name] of [['look.main', '--main'], ['look.sub', '--slave']]) PREFS.item(id).now = () => getComputedStyle(document.documentElement).getPropertyValue(name).trim(); // 今出ている色．環境設定の見本に使う

let telling = Promise.resolve();
/* 前の返事を待ってから，今の値の全部を渡す */
function tellPython() {
  telling = telling.then(async () => { if (!APP.api) return; const r = await call('prefs', PREFS.forPython()); if (!r.ok) APP.say(`環境設定　${r.error}`); });
  return telling;
}
/* 保存してあった配置が使える形か */
function sound(v) {
  const size = (x) => typeof x === 'number' && x > 0 && x < 1e5;
  if (!v || !Array.isArray(v.cols) || v.cols.length !== 3 || !v.cols.every(size) || !Array.isArray(v.panes) || v.panes.length !== 3) return false;
  const all = v.panes.flat();
  return v.panes.every(Array.isArray) && all.every((p) => Array.isArray(p) && typeof p[0] === 'string' && size(p[1]))
    && new Set(all.map((p) => p[0])).size === all.length && Array.isArray(v.bands) && v.bands.length > 0 && size(v.span) && (v.thin === undefined || Array.isArray(v.thin));
}

/* ---- ファイル．APIがなければブラウザの機能で代える ---- */
APP.saveFile = async (name, text) => {
  if (APP.api) {
    const r = await call('save_file', name, text);
    if (r.ok) APP.say(`保存　${r.path}`); else if (r.error) APP.say(r.error);
    return r;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { ok: true, path: name, text: '', error: '' };
};
APP.openFile = async (kind) => {
  if (APP.api) {
    const r = await call('open_file', kind);
    if (!r.ok && r.error) APP.say(r.error);
    return { ...r, name: String(r.path || '').split(/[\\/]/).pop() };
  }
  return new Promise((done) => {
    const input = el('input', { type: 'file', id: 'file', hidden: true, onchange: async () => {
      const file = input.files[0], bytes = new Uint8Array(await file.arrayBuffer());
      input.remove();
      let text = '';
      if (kind === 'config') text = new TextDecoder().decode(bytes);
      else for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); // 1バイト＝1文字
      done({ ok: true, name: file.name, path: file.name, text, error: '' });
    }, oncancel: () => { input.remove(); done({ ok: false, error: '' }); } });
    document.body.append(input);
    input.click();
  });
};
const isFake = (from) => /^偽データ$|擬似UM982$/.test(from); // fakeText() と APP.sourceName() の形
APP.saveCsv = (kind, text, ...from) => APP.saveFile(`um982_${kind}${stamp()}${(from.length ? from : [fakeText()]).some(isFake) ? '_sim' : ''}.csv`, text); // 偽の値は，名前でも分かるように
const stamp = APP.stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

/* ---- 受信元 ---- */
let session = 0; // 利用者がつなぐか切るたびに増える
let starting = Promise.resolve(), ending = Promise.resolve(), first = false, seenVer = null, lastPerf = performance.now();
let named = false; // 今の接続で，版の行が届いた
let port = null, ports = []; // ツールバーで選んでいるポート．{demo:true} はデモ
let asked = 0, askedAt = 0; // VERSIONA を送り直した回数と時刻
let opens = null; // poll() で最後に見た，開いた回数
let polls = 0; // 最後に来た poll() の結果が，何回目に聞いたものか．返事が遅い間に，前の結果がまた来ても増えない
const nowAsked = () => APP.poller.asked ?? polls + 1; // 今までに聞いた回数．これより後の結果は，今より後に聞いたもの
let logged = '', bare = null; // 版を聞いた記録のファイルと，まだ版の行が入っていないときの，聞いた時刻
const live = () => APP.src && APP.link.state === 'open';
const canSend = APP.canSend = () => !!live() && APP.link.kind !== 'log';
const isLog = () => !!APP.src && APP.link.kind === 'log';
const playing = () => isLog() && APP.src.state.playing && !APP.src.state.ended;

/* 値の出どころ．ログは名前まで，基板は擬似かどうかまで見る（つなぎ直しでポートの名前は変わることがある） */
let origin = null;
function comeFrom(kind, name, sim, late = false) {
  const o = origin;
  origin = { kind, name, sim: sim ?? (o && o.kind === kind && o.name === name ? o.sim : null) };
  if (!o) return;
  if (o.kind !== kind || o.name !== name || (o.sim !== null && o.sim !== origin.sim)) emit('source', late);
  else if (o.sim === null && origin.sim) emit('source', 'sim'); // 種類の分からなかった基板が，擬似だと分かった．前に測った結果は，捨てずに，名前だけを替える
}
function wipe(at) { APP.rx.reset(); seenVer = null; emit('reset', at); } // atは，ログの位置を移す先（0〜1）
function setLink(change) {
  const before = APP.link.state;
  Object.assign(APP.link, change);
  if (!change.state || change.state === before) return;
  if (saidLink && /^open/.test(change.state)) APP.say(''); // つながったのに「未接続」や送信の失敗を残さない
  emit('status');
}
/* 受信元を1つ動かす．返すのは start() の結果 */
async function begin(src, state = 'opening') {
  APP.src = src;
  first = src.kind !== 'serial';
  comeFrom(src.kind, src.kind === 'log' ? src.name : '', src.kind === 'serial' ? null : src.sim);
  setLink({ kind: src.kind, name: src.name, state, since: APP.t, error: '', dropped: 0, ended: false, port: src.kind === 'serial' ? src.name : null, baud: null });
  src.onLines = (lines, t) => { if (APP.src === src) receive(lines, t); };
  let r;
  starting = (async () => { try { r = await src.start(); } catch (e) { console.error(e); r = { ok: false, error: '開始に失敗' }; } })();
  await starting;
  return r || { ok: false, error: '開始に失敗' };
}
/* 今の受信元を止める．先に始まった停止と，判定中の start() が戻るのも待つ */
function halt() {
  const src = APP.src, before = ending, began = starting;
  APP.src = null;
  if (src) ending = (async () => {
    await before;
    try { const r = await src.stop(); if (r && !r.ok && r.error) APP.say(r.error); } catch (e) { console.error(e); } // 閉じられなかった
    await began;
  })();
  return ending;
}
async function connect(make) {
  const my = ++session;
  chosen = { record: PREFS.get('start.record'), basic: PREFS.get('start.basic') };
  APP.sim = false;
  setLink({ state: 'closed', ended: false });
  await halt();
  if (my !== session) return;
  APP.frozen = false;
  frozenAt = null;
  wipe();
  const src = make(), r = await begin(src);
  if (my !== session) return;
  if (!r.ok) { APP.src = null; setLink({ state: 'closed', error: r.error || '' }); return; }
  if (src.kind === 'serial') { opened(r.baud); return; }
  setLink({ state: 'open', opens: APP.link.opens + 1 });
  asked = 0;
  if (src.kind === 'demo') hello();
}
/* 開けたという返事が，次の poll() より先に来た．「受信なし」までの3秒に，速度を判定していた時間を入れない */
function opened(baud) { if (APP.link.state === 'opening') setLink({ state: 'open', baud: baud ?? APP.link.baud, since: APP.t }); }
async function disconnect() {
  ++session;
  APP.sim = false;
  setLink({ state: 'closed', error: '', ended: false });
  await halt();
}
/* 終わったログは，故障と紛れないように，つないでいないのと同じに扱う．位置を戻せば，また open */
function settle() {
  if (!isLog() || APP.link.state === 'opening') return;
  const ended = !!APP.src.state.ended;
  setLink({ ended, state: ended ? 'closed' : 'open' });
}
/* 記録中に切るとき，環境設定で選んでいれば確認する．聞かなくてよければ，待たずに真 */
const mayCut = (yes) => !PREFS.get('link.ask') || !APP.rec.on || APP.ask(`記録中　${size(APP.rec.bytes)}\n切断すると，記録も終わる`, yes);
function toggleLink() {
  awaiting = false;
  if (APP.src || APP.link.state === 'opening') { const go = mayCut('切断'); return go === true ? disconnect() : go.then((ok) => (ok ? disconnect() : undefined)); }
  if (!APP.api || (port && port.demo)) return connect(() => SRC.demo());
  if (!port) return choosePort();
  return join();
}
/* 選んでいるポートへつなぐ．つながったら，次の起動で「前回のポート」にする．製造番号のない変換ICは，名前が変わると，利用者がつなぐまで，前の名前のまま */
async function join() {
  const mine = port, baud = settings.baud;
  await connect(() => SRC.serial(APP.poller, mine.device, baud));
  if (port !== mine || !serialOpen() || settings.port?.device === mine.device) return;
  settings.port = { device: mine.device, id: mine.id };
  APP.save();
}
/* 起動のときに，前回のポートへつなぐ．待つときは，現れるまで1秒ごとに見て，つながらなければやり直す．利用者がポート，接続，ログに触ったらやめる */
let awaiting = false;
async function rejoin() {
  const saved = settings.port;
  if (!saved) return;
  let my = session, mine = port;
  const free = () => awaiting && my === session && closed() && port === mine, waits = `前回のポート待ち　${saved.device}`;
  /* 自分でつなぐのは，同じ物と分かるときだけ．idの終わりの製造番号がなければ，名前が変わったポートは，同じ型の別の物かもしれない．ツールバーに出して，利用者が押すのを待つ */
  const sure = () => port && port.id === saved.id && (port.device === saved.device || (!!saved.id && !saved.id.endsWith(':')));
  awaiting = true;
  await until(() => polls > 0, REPLY); // 初めの poll() より前に開くと，開いたことを見落とす
  while (free()) {
    if (sure()) {
      const job = join();
      my = session;
      await job;
    } else if (!PREFS.get('start.wait')) APP.say(`前回のポートなし　${saved.device}`);
    else if (!said || said === waits) APP.say(waits); // 6秒で消えるので，待つ間は出し直す．ほかの知らせは隠さない
    if (!PREFS.get('start.wait')) break;
    await wait(1000);
    if (!free()) break;
    await findPorts();
    if (free()) port = mine = findPort(settings.port);
  }
  awaiting = false;
  unsay('前回のポート待ち');
}
function hello() { askedAt = performance.now(); APP.send('VERSIONA'); }
/* 記録のファイルが始まるたびに，版を聞く．版の行がないと，開いたときに，擬似UM982の記録だと分からない．来るまで，frame() が聞き直す */
function sign(path) { if (path === logged) return; logged = path; bare = APP.tc; asked = 0; if (serialOpen()) hello(); }
/* 記録の始まりと終わり．終わったことは，次に始めるまで，ステータスバーに出し続ける．byHandは，利用者が「記録停止」で止めたか．偽なら注意の色にする */
let halting = false; // 「止める」をPythonに渡して，返事を待っている間
let finished = []; // 最後に終わった記録のファイル
let keeping = '', recNote = ''; // 終わったが，まだ「保存」と出していない記録のファイル．最後に見た，閉じた接続の記録の知らせ
let begun = null; // 始めたあと，まだ poll() で記録中と聞いていない記録．{path, at: 始めたときの nowAsked()}．返事より先に聞いていれば null
function startRec(path) { most = PREFS.get('rec.limit'); stopAt = most ? performance.now() + most * 60000 : null; APP.recEnd = null; finished = []; begun = path && !APP.rec.on ? { path, at: nowAsked() } : null; }
function endRec(byHand, ...files) { finished.push(...files); stopAt = null; APP.recEnd ||= { time: new Date().toTimeString().slice(0, 8), byHand: byHand && !timeUp, ...(byHand && timeUp && { auto: true }) }; }
let stopAt = null, most = 0, timeUp = false; // 自動で止める時刻，始めたときの環境設定の長さ[分]，自動で止めている間
const receiving = () => APP.rx.last !== null && APP.t - APP.rx.last < UM.STALE;

function receive(lines, t) {
  APP.t = t;
  if (first) { first = false; APP.link.since = t; }
  for (const line of lines) {
    const name = APP.rx.feed(line, t);
    if (name === 'devicename') asked = 0; // 基板が起動し直した．版を聞く回数も，数え直す
    if (name) emit('line', name, t);
  }
  if (APP.rx.ver && APP.rx.ver !== seenVer) {
    seenVer = APP.rx.ver;
    if (seenVer.t > bare) bare = null;
    APP.sim = seenVer.sim;
    if (APP.src && APP.src.kind === 'serial') comeFrom('serial', '', APP.sim, !named); // 2つ目からの版の行で変わったら，つないだまま基板だけが替わった
    named = true;
  }
}
const CORR = '補正データ　'; // 補正データの知らせの始まり
/* poller から毎回来る poll() の結果 */
function onStatus(p) {
  APP.tc = p.now;
  polls = p.asked ?? polls + 1;
  if (p.rec) {
    const rec = p.rec.on && finished.includes(p.rec.path) ? NOREC : p.rec; // 止める前に聞いた結果が，止めたあとに届くことがある
    const was = APP.rec.on ? APP.rec.path : begun && polls > begun.at ? begun.path : ''; // 始める前に聞いた結果では，まだ決めない
    if (was && !rec.on) {
      endRec(halting, was);
      begun = null;
      keeping = was;
    }
    const note = rec.error || ''; // 閉じた接続の記録を，書き終わらなかったか，書けなかった．次につなぐか記録するまで届き続けるので，消えたら出し直す．ほかの知らせは隠さない
    if (note && (note !== recNote || !said)) APP.say(note); else if (!note && recNote) unsay(recNote);
    recNote = note;
    if (rec.left) keeping = rec.left;
    else if (keeping && rec === p.rec) { // 止める前に聞いた結果では，まだ決めない
      if (!note && (!p.error || p.state === 'lost')) APP.say(`保存　${keeping}`); // 切断などで終わったときも，置き場所を知らせる．書き終わるまでは出さない．切れている間のp.errorは，切れた訳．書けなかったことは，noteで届く
      keeping = '';
    }
    if (rec.on && !APP.rec.on) startRec();
    APP.rec = rec;
    if (rec.on) sign(rec.path); // 次のファイルに分かれた
  }
  if (p.corr && !corrBusy) { // 頼んでいる間に届くのは，頼む前の状態．前の失敗を，また出さない
    const { state: before, error: had } = APP.corr, kept = p.corr.state === 'closed' && !p.corr.error ? APP.corr.error : p.corr.error;
    APP.corr = { ...p.corr, error: kept || '' };
    if (p.corr.error && p.corr.error !== had && p.corr.state !== 'open') APP.say(`${CORR}${p.corr.error}`); // 枠が隠れていても，つながらない理由が分かるように
    if (p.corr.state === 'open' && before !== 'open') unsay(CORR);
    if (p.corr.state !== before) emit('corr', 'state');
  }
  const link = APP.link, again = p.state === 'open' && opens !== null && p.opens !== opens;
  if (opens === null || p.state === 'open') opens = p.opens;
  if (!APP.src || link.kind !== 'serial') return;
  if (p.state === 'closed') return; // 開く前と，閉じたあと．理由は start() の返り値
  if (p.state === 'open' && p.port && port && !port.demo && p.port !== port.device) moved(p.port);
  setLink({ state: p.state, port: p.port ?? link.port, baud: p.baud ?? link.baud, dropped: p.dropped || 0, error: p.error || '', opens: p.opens });
  if (again) { APP.rx.renew(); seenVer = null; named = false; link.since = p.t && p.t.length ? p.t[0] : p.now; asked = 0; hello(); if (!wiping) greet(); } // 行は，聞いた時刻より前に届いている
}

/* つながったあとに，環境設定でオンにした分だけ，記録を始め，基本の出力を頼む．つなぎ直しと，初期化のあとの開き直しは，session が変わらないので見分けられる．
   基本の出力は，版の行が届いてから1回だけ．待つ間に切れたら送らない */
let chosen = {}; // つなぎ始めたときに，オンだったもの．そのあとでオンにしたものは，次の接続から
let greeted = 0, expecting = null; // 記録と出力の仕事を済ませた session．版の行を待っている間の opens
async function greet() {
  const my = session, at = APP.link.opens, fresh = greeted !== my, same = () => my === session && at === APP.link.opens && serialOpen();
  greeted = my;
  const before = said;
  if (fresh && chosen.record && PREFS.get('start.record') && !APP.rec.on && APP.can('record')) await ACTS.record.run();
  const failed = said === before ? '' : said; // 記録を始められなかった理由．出力の知らせで隠さない
  if (!same() || !PREFS.get('start.basic') || !(fresh ? chosen.basic : PREFS.get('start.again'))) return;
  expecting = at;
  await until(() => !same() || APP.rx.ver, BACK);
  if (expecting === at) expecting = null;
  if (!same() || !PREFS.get('start.basic')) return; // 待つ間にオフにした
  if (APP.rx.ver) await basic(); else APP.say('基本の出力　送信なし　版の応答なし');
  if (failed) APP.say(failed);
}

/* 抜き差しで，ポートの名前が変わった．ツールバーと，次に使う設定も，新しい名前にする */
async function moved(device) {
  port = { ...port, device, name: '' };
  await findPorts();
  const now = ports.find((x) => x.device === device);
  if (port.device !== device) return;
  if (now) port = now;
  settings.port = { device, id: port.id };
  APP.save();
}
/* 今できない理由．whatは，つないでいてもできない受信元のときの言葉 */
function reason(what = '送れません') {
  if (isLog()) return `再生中は${what}`;
  if (live() && APP.link.kind === 'demo') return `デモは${what}`;
  return { lost: '切断中', opening: '接続中' }[APP.link.state] || '未接続';
}

const sending = new WeakMap(); // 受信元 → 最後の送信．pywebviewは呼び出しごとにスレッドを作るので，1つずつ渡さないと順が入れ替わる
APP.send = async (text) => {
  if (!canSend()) {
    const error = reason();
    APP.say(error, true);
    return { ok: false, error };
  }
  APP.rx.note('tx', text, APP.t);
  const { src } = APP, before = sending.get(src);
  const mine = (async () => {
    if (before) { await before; if (src !== APP.src) return { ok: false, error: '切断' }; }
    try { return await src.send(text); } catch (e) { console.error(e); return { ok: false, error: '送信に失敗' }; }
  })();
  sending.set(src, mine);
  const r = await mine;
  if (!r.ok && src === APP.src) { APP.rx.note('er', `${text}　${r.error}`, APP.t); APP.say(r.error, true); } // 前の受信元のことは，次のコンソールに出さない
  return r;
};
async function until(get, ms) {
  for (const end = performance.now() + ms; ;) {
    const v = get();
    if (v || performance.now() >= end) return v || null;
    await wait(20);
  }
}
let queue = Promise.resolve();
APP.run = (cmds) => { const my = session, job = queue.then(() => runAll(cmds, my)).finally(() => { if (listing) { listing = false; dirty = true; } }); queue = job.catch(() => {}); return job; };
let listing = false; // 出力の一覧を読んでいる．終わったら，表示の一時停止中でも描き直す
/* 今の値．一覧を読んでいる間，つないでいるポートが分からなければ，出力は入れない．ほかのポートの値かもしれない */
APP.values = () => {
  const v = UM.values(APP.rx.cfg);
  if (listing && !portKnown()) for (const [name] of UM.OUTPUTS) delete v[`OUT.${name}`];
  return v;
};
const portKnown = () => !!APP.rx.port || APP.link.kind !== 'serial'; // デモのポートは1つだけ
/* 印より後に届いた，その命令への返事 */
function answer(same, mark) {
  const list = APP.rx.replies;
  for (let i = list.length - 1; i >= 0 && list[i] !== mark; i--) if (list[i].cmd.trim().toUpperCase() === same) return list[i];
  return null;
}
async function runAll(cmds, my) {
  const out = [];
  for (const cmd of cmds) {
    if (my !== session) { out.push({ cmd, ok: false, text: '切断' }); continue; }
    const same = cmd.trim().toUpperCase(), mark = APP.rx.replies.at(-1);
    if (same === 'UNILOGLIST') listing = true;
    const sent = await APP.send(cmd);
    if (!sent.ok) { out.push({ cmd, ok: false, text: sent.error }); continue; }
    const hit = await until(() => answer(same, mark) || (my !== session && { ok: false, text: '切断' }), REPLY);
    out.push(hit ? { cmd, ok: hit.ok, text: hit.text } : { cmd, ok: false, text: '返事なし' });
    const danger = UM.danger(cmd);
    if (hit && hit.ok && danger && danger.restart && !(await comeBack(danger, my))) {
      out.pop();
      for (const rest of cmds.slice(out.length)) out.push({ cmd: rest, ok: false, text: '応答なし' });
      return out;
    }
    if (hit && hit.ok && same === 'UNILOGLIST') await outputs(my);
  }
  return out;
}
/* 出力の一覧の行は，OKのあとに届く．つないでいるポートが分からなければ，そろっても決まらないので，LOGLISTで聞く（マニュアルにない命令．断られたら，決まらないものは「—」のまま）．
   1つのポートの出力だけが載っているときも聞く．つないでいるのは，出力のない，ほかのポートかもしれない */
async function outputs(my) {
  const got = () => UM.OUTPUTS.map(([name]) => APP.rx.cfg['OUT.' + name]), all = () => got().every(Boolean);
  await until(() => my !== session || all(), 1000);
  if (my !== session || (all() && (portKnown() || got().every((x) => !x.value)))) return;
  const mark = APP.rx.replies.at(-1), refused = () => { const r = answer('LOGLIST', mark); return !!r && !r.ok; };
  if ((await APP.send('LOGLIST')).ok) await until(() => my !== session || refused() || (all() && portKnown()), 1000);
}
/* 再起動した基板が戻るまで待つ．初期化すると115200になるので，ほかの速度なら開き直す．この開き直しは，線が抜けたときのつなぎ直しではない */
let wiping = false;
async function comeBack(danger, my) {
  wiping = danger.name === 'FRESET' && APP.link.kind === 'serial' && APP.link.baud !== 115200;
  try { return await returned(my); } finally { wiping = false; }
}
async function returned(my) {
  const end = performance.now() + BACK;
  if (wiping) {
    const device = APP.link.port;
    await halt();
    if (my !== session) return false;
    if (settings.baud !== 'auto') { settings.baud = 115200; APP.save(); }
    const r = await begin(SRC.serial(APP.poller, device, 115200));
    if (my !== session) return false;
    if (!r.ok) { APP.src = null; setLink({ state: 'closed', error: r.error || '' }); return false; }
    opened(115200);
  }
  const before = APP.rx.ver;
  await wait(1000);
  while (my === session && performance.now() < end) {
    await APP.send('VERSIONA');
    if (await until(() => my !== session || (APP.rx.ver && APP.rx.ver !== before), 1000)) return my === session;
  }
  return false;
}
/* 命令をまとめて送り，結果をステータスバーに出す */
async function order(name, cmds) {
  APP.say(`${name}　送信中`);
  const r = await APP.run(cmds), bad = r.filter((x) => !x.ok);
  APP.say(bad.length ? `${name}　${bad.length}件失敗　${bad[0].cmd}：${bad[0].text}` : `${name}　OK`);
  return r;
}
APP.order = order;
/* 基本の出力．moreは，続けて送る命令．頼むものがなければ，何も送らない */
function basic(more = []) {
  const cmds = UM.basic();
  if (!cmds.length) { APP.say('基本の出力　頼む出力なし'); return []; }
  return order('基本の出力', [...cmds, ...more]);
}
/* 確認．出している間に別の基板へ替わっていたら（自動のつなぎ直しでも），押しても送らせない */
APP.sure = async (name, text, yes) => {
  const my = session, { opens: was } = APP.link;
  if (!(await APP.ask(text, yes))) return false;
  if (my === session && was === APP.link.opens) return true;
  APP.say(`${name}　送信なし　接続の変化`);
  return false;
};
/* 危険な命令の確認．文は，どの入口でも同じ．cmd は UM.danger に当たるもの */
const RISKY = { SAVECONFIG: '基板に保存', RESET: '再起動', FRESET: '初期化' };
APP.risk = (cmd) => {
  const { name, text } = UM.danger(cmd), label = RISKY[name], n = name === 'SAVECONFIG' ? APP.unsent() : 0;
  return APP.sure(label || '設定', text + (n ? `\n送っていない新しい値 ${n}件は入らない` : ''), label || '送る');
};
async function risky(cmd, after = []) { if (await APP.risk(cmd)) await order(RISKY[cmd], [cmd, ...after]); }

/* ---- 操作 ---- */
const has = (id) => panes.has(id);
const serialOpen = () => !!APP.api && APP.link.kind === 'serial' && APP.link.state === 'open';
const corrOn = () => APP.corr.state !== 'closed';
let corrBusy = false;
let stopping = false; // 記録を止める前の，待ちの間．もう1度の「止める」が，次に始めた記録を止めないように，その間は受け付けない
const closed = () => !APP.src && APP.link.state !== 'opening';
/* 名前：{label 文か関数, can できるか, check 印, run}．環境設定の key.名前 があれば，そのキーで動き，メニューの右に字が出る */
const ACTS = {
  logOpen: { label: 'ログを開く', run: async () => { const f = await APP.openFile('log'); if (f.ok && (await mayCut('ログを開く'))) await connect(() => Object.assign(SRC.log(f.text, f.name), { speed: PREFS.get('link.play') })); } },
  record: { label: () => (APP.rec.on ? '記録停止' : '記録開始'), can: () => !stopping && (serialOpen() || (!!APP.api && APP.rec.on)), run: async () => {
    const on = !APP.rec.on, seen = nowAsked();
    if (!on) {
      stopping = true;
      await until(() => polls > seen, 200); // 押してから聞いた結果まで待つ．たった今，次のファイルに分かれたかもしれない
      if (canSend() && bare !== null && receiving() && performance.now() - askedAt >= 500) hello(); // frame() が聞き直すのは3秒おき．順番を待つと，次の1秒に間に合わない
      await until(() => bare === null || !receiving(), 1000); // 版の行が入る前に終えない
    }
    halting = !on;
    const r = await call('record', on);
    halting = false;
    if (!on) { stopping = false; if (r.ok) { endRec(!!r.path, APP.rec.path, r.path); APP.rec = NOREC; if (r.error) keeping = r.path; } } // 次の poll() を待たない．待つ間に押した「記録」が，また「止める」になる．pathが空なら，止める前に終わっていた
    if (!r.ok) APP.say(r.error); else if (on) { startRec(r.path); sign(r.path); if (r.error) APP.say(r.error); } else if (r.path || r.error) APP.say(r.error ? r.error : timeUp ? `記録　自動停止　${most} 分　保存　${r.path}` : `保存　${r.path}`); // 始めたときの error は，保存先が使えず，ほかの場所に書いている知らせ
  } },
  csv: { label: 'CSVで書き出す', can: () => isLog() || APP.rx.rows.length > 0, run: async () => {
    const name = isLog() && APP.src.name, sim = isFake(fakeText()), rows = name ? await APP.src.rows() : APP.rx.rows;
    if (!rows.length) APP.say('書き出す値なし');
    else if (name) await APP.saveFile(`${name.replace(/\.[^.]*$/, '')}${sim ? '_sim' : ''}.csv`, UM.csv(rows)); // いつのデータか分かるように，ログと同じ名前．simは，まとめる前に見る．その間に，ほかへ替わることがある
    else await APP.saveCsv('', UM.csv(rows));
  } },
  configOpen: { label: '設定ファイルを開く', can: () => has('config'), run: async () => {
    const f = await APP.openFile('config');
    if (f.ok) { show('config'); emit('config', UM.importConfig(f.text)); }
  } },
  configSave: { label: '設定ファイルを保存', can: () => APP.link.state === 'open' && !listing && Object.keys(APP.rx.cfg).length > 0, run: async () => { // 一覧を読んでいる間は，出力の値がそろわない
    const text = UM.exportConfig(APP.values()), r = await APP.saveFile(`um982_config_${stamp()}.txt`, text);
    const lack = UM.SETTINGS.filter((s) => s.type !== 'read').length - Object.keys(UM.importConfig(text).values).length; // 基板から読めていない項目は，ファイルに入らない
    if (r.ok) APP.say(`保存　${r.path}${lack ? `　—の項目 ${lack}` : ''}`);
  } },
  prefs: { label: '環境設定', run: (id) => { if (maxed === 'manual') closeManual(); APP.prefs.open(id); } }, // 使い方の間は，窓が隠れている．先に閉じる
  quit: { label: '終了', can: () => !!APP.api, run: async () => { await APP.save(); call('quit'); } },

  layout: { check: (id) => settings.layout === id, run: (id) => { if (LAYOUTS[id]) { settings.layout = id; useLayout(); APP.save(); } } },
  layoutReset: { label: '配置を初期状態に戻す', run: () => { delete settings.layouts[settings.layout]; useLayout(); APP.save(); noticed(); } },
  maximize: { label: '最大化', check: () => !!maxed, run: (id) => { maxed = maxed ? null : has(id) ? id : inView(active) ? active : shownIds[0]; peek = null; place(); } },
  pane: { can: has, check: (id) => inView(id), run: (id) => (inView(id) ? hide(id) : show(id)) },
  show: { can: has, run: (id) => show(id) },

  connect: { label: () => (closed() ? '接続' : '切断'), run: toggleLink },
  port: { can: () => !!APP.api && closed(), run: (p) => { port = p; if (!p.demo) { settings.port = { device: p.device, id: p.id }; APP.save(); } } },
  baud: { can: () => !!APP.api && closed(), run: (v) => { settings.baud = v; APP.save(); } },
  base: { run: (m) => { APP.base = settings.base = m; if (tools.base !== document.activeElement) tools.base.value = showBase(); dirty = true; APP.save(); } },
  pause: { can: () => !!APP.src || APP.frozen, run: () => { if (isLog()) playing() ? APP.src.pause() : resume(); else freeze(!APP.frozen); } },
  play: { can: () => !!APP.src || APP.frozen, run: () => { if (isLog()) resume(); else freeze(false); } },
  step: { can: isLog, run: () => { APP.src.pause(); APP.src.step(); } },
  speed: { can: isLog, check: (n) => isLog() && APP.src.speed === n, run: (n) => { APP.src.speed = n; } },
  seek: { can: isLog, run: rewind },
  scene: { can: () => !!APP.src && !!APP.src.machine, check: (s) => !!APP.src && !!APP.src.machine && APP.src.machine.scn === s, run: (s) => { APP.src.machine.scn = s; } },

  basic: { label: '基本の出力を始める', can: canSend, run: () => basic(UM.READ) },
  read: { label: '今の設定を読む', can: canSend, run: () => order('設定の読み取り', UM.READ) },
  store: { label: '基板に保存', can: canSend, run: () => risky('SAVECONFIG') },
  reset: { label: '再起動', can: canSend, run: () => risky('RESET', UM.READ) },
  factory: { label: '初期化', can: canSend, run: () => risky('FRESET', UM.READ) },

  corr: { label: () => (corrOn() ? '切断' : '接続'), can: () => !!APP.api && has('corr') && !corrBusy, run: async () => {
    if (!corrOn() && !APP.corrConfig) show('corr'); // 枠が出ると，前回の設定が入る
    if (!corrOn() && !APP.corrConfig) { emit('corr', 'lack'); return; }
    corrBusy = true; // 開くと閉じるを，前の返事が来てから呼ぶ
    try {
      if (corrOn()) { const r = await call('corr_close'); if (!r.ok) APP.say(r.error); return; }
      APP.corr = { ...APP.corr, error: '' };
      unsay(CORR);
      APP.mon.reset(); // 返事より先に届いた枠を消さないように，呼ぶ前に
      const r = await call('corr_open', APP.corrConfig);
      if (!r.ok) { APP.corr = { ...APP.corr, error: r.error }; APP.say(`${CORR}${r.error}`); } else if (APP.frozen) APP.say('補正データの表示　一時停止中'); // ボタンだけが替わり，表は止めたときのまま
    } finally { corrBusy = false; emit('corr', 'state'); }
  } },
  corrList: { label: '配信局の一覧', can: () => !!APP.api && has('corr') && !(corrOn() && APP.corr.kind !== 'ntrip'), run: () => { show('corr'); emit('corr', 'list'); } },
  corrSetup: { label: '受け取り方', can: () => has('corr'), run: () => { show('corr'); emit('corr', 'setup'); } },
  clear: { label: '統計を消去', run: () => APP.rx.clear() },

  manual: { label: '使い方', can: () => has('manual'), run: (at) => { APP.manualAt = at || ''; if (maxed !== 'manual') peek = { back: maxed }; maxed = 'manual'; place(); } },
  hints: { label: 'ヒントを出す', check: () => settings.hints, run: () => PREFS.set('look.hints', !settings.hints) },
  home: { label: '配布ページ', run: () => browse('home') },
  bug: { label: '不具合の報告', run: () => browse('report') },
  copyInfo: { label: '報告用の情報をコピー', run: async () => APP.say((await copyText(await report())) ? '報告用の情報　コピー済み' : 'コピーできません') },
  about: { label: '版の情報', run: async () => { const r = APP.api ? await call('info') : {}; if (await dialog('版の情報', `UM-center　${r.version || '—'}\n作者　WASA 43代 鳥人間電装班\n© 2026 WASA 43代 鳥人間電装班\nライセンス　MIT\nWASA電装班の自作ソフト．u-blox，Unicoreとは関係ありません`, ['閉じる', 'ライセンス']) === 1) await showLicenses(); } },
  console: { can: () => has('console'), run: () => { show('console'); requestAnimationFrame(() => { const i = document.querySelector('#cmd input'); if (i) i.focus(); }); } },
};
const label = (a) => (typeof a.label === 'function' ? a.label() : a.label);
APP.can = (name, ...args) => { const a = ACTS[name]; return !!a && (!a.can || !!a.can(...args)); };
APP.act = (name, ...args) => (APP.can(name, ...args) ? ACTS[name].run(...args) : undefined);
/* 決まったページを，ふだんのブラウザで開く．Pythonには名前だけを渡す（api.py の PAGES）．外へ出るのは，利用者がメニューで選んだときだけ */
const PAGES = { home: 'https://github.com/wasa-birdman-43rd/UM982Tool', report: 'https://github.com/wasa-birdman-43rd/UM982Tool/issues/new?template=bug_report.md' };
async function browse(name) {
  if (!APP.api) { root.open(PAGES[name], '_blank', 'noopener'); return; }
  const r = await call('browse', name);
  if (!r.ok) APP.say(r.error);
}
/* 報告に貼る文．落とすものは report.js にまとめてある */
async function report() {
  const [info, pc] = APP.api ? await Promise.all([call('info'), call('machine')]) : [{}, { os: 'ブラウザ' }], { rx, link, corr } = APP, own = settings.corr || {}, file = (s) => String(s || '').split(/[\\/]/).pop();
  const now = new Date().toTimeString().slice(0, 8), errors = [link.error, corr.error].filter((s) => s && !heard.some((x) => x.text.includes(s))).map((text) => ({ time: now, text }));
  return REPORT.text({ version: info.version, os: pc.os, webview2: pc.webview2, board: [rx.ver && rx.ver.model, rx.ver && rx.ver.fw].filter(Boolean).join(' '),
    from: { 偽データ: '偽データ（デモ）', 擬似UM982: '偽データ（擬似UM982）', '再生　擬似UM982': '偽データ（擬似UM982のログの再生）', 再生: 'ログの再生' }[fakeText()] || (link.kind === 'serial' ? '基板' : '—'),
    diag: judge(rx, APP.t, link, corr), said: [...heard, ...errors].slice(-5),
    known: [...REPORT.mine(), own.host, own.mount, own.user, own.path, ...Object.entries(APP.corrConfig || {}).filter(([k]) => ['host', 'mount', 'user', 'password', 'path'].includes(k)).map(([, v]) => v), corr.name, file(own.path), link.kind === 'log' && link.name, APP.rec.path, file(APP.rec.path)] });
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 使えない窓では，下の古いやり方で */ }
  const box = el('textarea', { style: 'position:fixed;left:-999px' }), back = document.activeElement;
  box.value = text;
  document.body.append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  if (back) back.focus();
  return ok;
}
function resume() { if (APP.src.state.ended) rewind(0); APP.src.resume(); }
/* ログの位置を移す．移した先の最初の行を待つ間は，つないだ直後と同じ扱い */
function rewind(at) { wipe(at); first = true; APP.link.since = APP.t; APP.src.seek(at); settle(); }

/* 表示の一時停止．止めた時点の写しを持ち，枠の大きさを変えたときは写しから描き直す */
let frozenAt = null;
function freeze(on) {
  APP.frozen = on;
  frozenAt = null;
  if (!on) return;
  dirty = true; // 写しを取った時点の値で，1回だけ描いておく
  // CSVの行（7万行まで）は枠が使わないので，写さずに同じものを指す
  const own = Object.entries(APP.rx), big = own.filter(([k]) => /^_?row/i.test(k)), rest = own.filter(([k]) => !/^_?row/i.test(k));
  const rx = Object.assign(Object.create(UM.Rx.prototype), structuredClone(Object.fromEntries(rest)), Object.fromEntries(big));
  frozenAt = { t: APP.t, rx, link: { ...APP.link }, corr: APP.corr, tc: APP.tc, mon: Object.assign(Object.create(Object.getPrototypeOf(APP.mon)), structuredClone({ ...APP.mon })) };
}

/* ---- メニューの中身 ---- */
const keyOf = (id) => (PREFS.item(`key.${id}`) && PREFS.get(`key.${id}`) ? PREFS.label(`key.${id}`) : null); // 「なし」なら出さない
const item = (name, arg, text, help) => {
  const a = ACTS[name];
  return { label: text || label(a), key: keyOf(name), help: help || `menu.${name}`, off: !APP.can(name, arg), check: a.check && a.check(arg), run: () => APP.act(name, arg) };
};
const MENUS = [
  ['ファイル', 'F', 'file', () => [item('logOpen'), item('record'), item('csv'), null, item('configOpen'), item('configSave'), null, item('prefs'), null, item('quit')]],
  ['表示', 'V', 'view', () => [...Object.keys(LAYOUTS).map((id, i) => ({ ...item('layout', id, LAYOUTS[id].name, 'menu.layout'), key: keyOf(`layout${i + 1}`) })), null, item('layoutReset'), item('maximize')]],
  ['受信機', 'R', 'device', () => [item('connect'), null, item('basic'), item('read'), item('store'), item('reset'), item('factory'),
    ...(APP.link.kind === 'demo' ? [null, ...Object.entries(SCENES).map(([k, s]) => item('scene', k, `デモ：${s}`))] : [])]],
  ['補正データ', 'C', 'corr', () => [item('corr', undefined, null, 'menu.corrOpen'), item('corrList'), item('corrSetup')]],
  ['解析', 'A', 'analysis', () => [item('show', 'static', '静止試験', 'menu.static'), item('show', 'twopoint', '2点の差', 'menu.twopoint'), item('clear')]],
  ['ウィンドウ', 'W', 'window', () => [...panes.values()].filter((p) => p.id !== 'manual').map((p) => item('pane', p.id, p.title, 'menu.pane'))],
  ['ヘルプ', 'H', 'help', () => [item('manual'), item('hints'), null, item('home'), item('bug'), item('copyInfo'), null, item('about')]],
];

/* ---- 下に開く一覧 ---- */
let pop = null, byKey = false, skip = null; // skipは，押して閉じた一覧の部品．同じ押し下げで開き直さない
function closePop(back = true) {
  if (!pop) return;
  const p = pop;
  pop = null;
  unhint();
  p.node.remove();
  if (p.done) p.done();
  if (back && p.from && p.from.isConnected) p.from.focus({ preventScroll: true });
}
APP.popup = (items, at, { done, from = document.activeElement } = {}) => {
  if (skip === at) { skip = null; return null; }
  closePop();
  const node = el('div', { class: 'pop', role: 'menu' }, items.map((x) => {
    if (!x) return el('hr');
    const row = el('div', { role: x.check == null ? 'menuitem' : 'menuitemcheckbox', 'aria-checked': x.check == null ? null : String(!!x.check), 'aria-disabled': x.off ? 'true' : null, tabindex: -1, 'data-help': x.help,
      onpointermove: () => { if (document.activeElement !== row) row.focus({ preventScroll: true }); },
      onclick: () => { if (x.off) return; closePop(); x.run(); } },
    el('i', null, x.check ? '✓' : ''), el('span', null, x.label), x.key && el('em', null, x.key));
    return row;
  }));
  document.body.append(node);
  const r = at instanceof Element ? APP.rect(at) : { left: at.x, bottom: at.y, top: at.y }, { width, height } = APP.rect(node), win = APP.rect();
  node.style.left = `${Math.max(2, Math.min(r.left, win.width - width - 2))}px`;
  node.style.top = `${r.bottom + height <= win.height - 2 ? r.bottom : Math.max(2, r.top - height)}px`;
  pop = { node, done, from, at };
  if (byKey) (node.querySelector('[aria-checked=true]') || node.querySelector('[role^=menuitem]')).focus();
  return node;
};
function popKey(e) {
  const rows = [...pop.node.querySelectorAll('[role^=menuitem]')], i = rows.indexOf(document.activeElement);
  const go = (k) => rows[(k + rows.length) % rows.length].focus();
  if (e.key === 'ArrowDown') go(i + 1);
  else if (e.key === 'ArrowUp') go(i < 0 ? rows.length - 1 : i - 1);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(rows.length - 1);
  else if (e.key === 'Enter' || e.key === ' ') { if (i >= 0) rows[i].click(); }
  else if (e.key === 'Escape') { if (tip.node && tip.node.isConnected) unhint(); else closePop(); }
  else if (e.key === 'Tab') closePop();
  else if (pop.bar != null && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) openMenu(pop.bar + (e.key === 'ArrowLeft' ? -1 : 1));
  else return false;
  return true;
}

/* ---- メニューバー ---- */
let bar = [], barFrom = null;
function openMenu(i) {
  const k = (i + bar.length) % bar.length, from = pop && pop.bar != null ? pop.from : barFrom || document.activeElement;
  closePop(false);
  const node = APP.popup(MENUS[k][3](), bar[k], { from, done: () => bar[k].classList.remove('on') });
  pop.bar = k;
  bar[k].classList.add('on');
  if (byKey) node.querySelector('[role^=menuitem]').focus();
}
function buildMenu() {
  bar = MENUS.map(([name, key, id], i) => el('span', { role: 'menuitem', tabindex: -1, 'aria-haspopup': 'menu', 'data-help': `menu.${id}`,
    onpointerdown: (e) => { e.preventDefault(); if (pop && pop.bar === i) closePop(); else openMenu(i); },
    onpointerenter: () => { if (pop && pop.bar != null && pop.bar !== i) openMenu(i); } }, `${name}(${key})`));
  $('menu').setAttribute('role', 'menubar');
  $('menu').append(...bar);
}
function barKey(e) {
  const i = bar.indexOf(document.activeElement);
  if (i < 0) return false;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') bar[(i + bar.length + (e.key === 'ArrowLeft' ? -1 : 1)) % bar.length].focus();
  else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') openMenu(i);
  else if (e.key === 'Escape') leaveBar();
  else return false;
  return true;
}
function leaveBar() { const f = barFrom; barFrom = null; if (f && f.isConnected && f !== document.body) f.focus(); else document.activeElement.blur(); }

/* ---- ツールバー ---- */
const ICONS = {
  connect: '<path d="M2 8h3M11 8h3M5 5h6v6H5z"/>', record: '<circle cx="8" cy="8" r="4.5" stroke="none"/>', play: '<path d="M5 3l8 5-8 5z" class="solid"/>',
  pause: '<path d="M5 3v10M11 3v10" stroke-width="2.5"/>', step: '<path d="M3 3l6 5-6 5zM12 3v10" class="solid"/>',
};
const tools = {};
function icon(name, text) {
  const b = tools[name] = el('button', { class: 'ib', 'aria-label': text, 'data-help': `tool.${name}`, onclick: () => APP.act(name) });
  b.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16">${ICONS[name]}</svg>`; // 決まった絵だけ
  return b;
}
const combo = (name, id, open) => (tools[name] = el('button', { class: 'cb', id, 'aria-haspopup': 'menu', 'data-help': `tool.${name}`, onclick: open }));
const pick = (name, values, names) => (e) => APP.popup(values.map((v, i) => ({ label: names[i], check: v === current[name](), run: () => APP.act(name, v) })), e.currentTarget);
const current = { baud: () => settings.baud, speed: () => (isLog() ? APP.src.speed : 1), layout: () => settings.layout };
const portName = (p) => (!p ? '—' : p.demo ? 'デモ' : [p.device, String(p.name || '').replace(/\s*\(COM\d+\)\s*$/, '')].filter((s, i, a) => s && (!i || s !== a[0])).join('　'));

/* ツールバーの，出すものと並び．接続，ポート，通信速度は，いつも左にある．絵のボタンどうしの間には，区切り線を入れない */
const ICON = ['record', 'log', 'pause'], LOGS = ['play', 'step', 'speed', 'seek'], blocks = {};
let lined = '';
function lineup() {
  const chosen = PREFS.get('look.toolbar'), list = isLog() && !chosen.includes('log') ? ['log', ...chosen] : chosen, key = String(list); // ログは，ほかに操作する所がない
  if (key === lined) return;
  lined = key;
  const at = document.activeElement, out = [tools.connect, tools.port, tools.baud];
  list.forEach((id, i) => {
    if (!i || !ICON.includes(id) || !ICON.includes(list[i - 1])) out.push(el('i'));
    if (id === 'log' && list[i + 1] === 'pause') out.push(tools.play, tools.pause, tools.step, tools.speed, tools.seek); // 続いていれば，再生の隣に一時停止
    else if (id !== 'pause' || list[i - 1] !== 'log') out.push(...blocks[id]);
  });
  $('tb').replaceChildren(...out);
  if (at !== document.activeElement && at.isConnected) at.focus({ preventScroll: true });
}
function buildTools() {
  const base = tools.base = el('input', { class: 'fd', id: 'base', 'aria-label': '基線長 cm', inputmode: 'decimal', maxlength: 8, 'data-help': 'tool.base', oninput: () => {
    const s = base.value.normalize('NFKC').trim(), v = +s, good = s === '' || (v >= 0.1 && v <= 10000);
    flag(base, 'bad', !good);
    APP.limit('基線長', !good && '0.1〜10000 cm');
    APP.act('base', s && good ? Math.round(v * 1e3) / 1e5 : null);
  }, onkeydown: (e) => { if (e.key === 'Enter') base.blur(); }, onblur: () => { if (!base.classList.contains('bad')) base.value = showBase(); } });
  tools.seek = el('input', { type: 'range', id: 'seek', min: 0, max: 1000, value: 0, 'aria-label': '再生の位置', 'data-help': 'tool.seek',
    onpointerdown: () => { seeking = true; }, oninput: () => { seeking = true; }, onchange: () => { seeking = false; APP.act('seek', tools.seek.value / 1000); }, onpointerup: () => { seeking = false; }, onpointercancel: () => { seeking = false; } });
  icon('connect', '接続');
  combo('port', 'port', openPorts);
  combo('baud', 'baud', pick('baud', ['auto', ...BAUDS], ['自動', ...BAUDS.map(String)]));
  for (const [name, text] of [['record', '記録'], ['play', '再生'], ['pause', '一時停止'], ['step', '1行送り']]) icon(name, text);
  combo('speed', 'speed', pick('speed', [1, 2, 5, 10], ['×1', '×2', '×5', '×10']));
  Object.assign(blocks, { record: [tools.record], log: LOGS.map((name) => tools[name]), pause: [tools.pause],
    layout: [el('span', { 'data-help': 'tool.layout' }, '配置'), combo('layout', 'layout', pick('layout', Object.keys(LAYOUTS), Object.values(LAYOUTS).map((l) => l.name)))],
    base: [el('span', { 'data-help': 'tool.base' }, '基線長'), base, el('span', { 'data-help': 'tool.base' }, 'cm')] });
  lineup();
  // 押しても入力欄からフォーカスを取らない．Spaceが，直前に押したボタンに効かないように
  $('tb').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
}
const showBase = () => (APP.base == null ? '' : (APP.base * 100).toFixed(1));
let seeking = false;
async function openPorts() {
  await findPorts();
  if (closed()) showPorts(); // 待つ間につないだときは，出さない
}
async function findPorts() { const r = await call('ports'); ports = Array.isArray(r) ? r : []; }
/* ポートを選ばずに「接続」を押した．選ぶ一覧を開く */
async function choosePort() {
  await findPorts();
  if (!closed() || port) return;
  APP.say(ports.length ? 'ポート未選択' : 'ポートなし', true);
  if (ports.length) showPorts();
}
function showPorts() {
  APP.popup([...(ports.length ? ports.map((p) => ({ label: portName(p), check: !!port && port.device === p.device, run: () => APP.act('port', p) })) : [{ label: 'ポートなし', off: true, run() {} }]),
    null, { label: 'デモ', check: !!port && !!port.demo, run: () => APP.act('port', { demo: true }) }], tools.port);
}
/* 前回のポート．名前とidの両方が合うもの．なければ，同じidが1つだけのとき */
function findPort(saved) {
  if (!saved) return null;
  const same = ports.filter((p) => p.id && p.id === saved.id);
  return ports.find((p) => p.device === saved.device && p.id === saved.id) || (same.length === 1 ? same[0] : null);
}
function drawTools() {
  lineup();
  const log = isLog(), on = playing();
  flag(tools.connect, 'on', !closed());
  tools.connect.setAttribute('aria-pressed', String(!closed()));
  flag(tools.record, 'on', APP.rec.on);
  flag(tools.play, 'on', on);
  flag(tools.pause, 'on', log ? !on && !APP.src.state.ended : APP.frozen);
  for (const name of ['record', 'play', 'pause', 'step', 'port', 'baud', 'speed', 'seek']) off(tools[name], !APP.can(name));
  APP.text(tools.port, APP.api ? portName(port) : 'デモ');
  APP.text(tools.baud, settings.baud === 'auto' ? '自動' : String(settings.baud));
  APP.text(tools.speed, `×${current.speed()}`);
  APP.text(tools.layout, LAYOUTS[settings.layout].name);
  if (!seeking) { const s = log && APP.src.state, v = String(s && s.total ? Math.round((1000 * s.pos) / s.total) : 0); if (tools.seek.value !== v) tools.seek.value = v; }
}

/* ---- 枠の配置 ---- */
let active = 'series', maxed = null, peek = null, columns = [], shownIds = [];
const guts = new Map();
const listed = (c, view = APP.view) => view.panes[c].filter(([id]) => has(id));
const inView = (id) => APP.view.panes.some((col) => col.some(([x]) => x === id));

function useLayout() {
  const id = settings.layout, d = LAYOUTS[id];
  APP.view = settings.layouts[id] || fresh(d);
  maxed = peek = null;
  if (!inView(active)) active = has('series') && inView('series') ? 'series' : (APP.view.panes.flat()[0] || ['series'])[0];
  place();
}
function keep() { settings.layouts[settings.layout] = APP.view; dirty = true; APP.save(); noticed(); }
APP.keep = keep;

/* 覚えている大きさ want を，今の幅 total に合わせる．余りは伸びる枠へ．
   不足は，まず伸びる枠から low まで，次に全部から low まで，それでも足りなければ more の順に，その値まで縮める */
function share(want, grow, total, low, ...more) {
  const size = [...want], sum = (a) => a.reduce((x, y) => x + y, 0);
  let left = total - sum(size);
  if (left > 0) {
    const w = sum(grow) ? grow : grow.map(() => 1), all = sum(w);
    size.forEach((_, i) => { size[i] += (left * w[i]) / all; });
  } else {
    for (const [some, to] of [[(i) => grow[i] > 0, low], [() => true, low], ...more.map((to) => [() => true, to])]) {
      const room = size.map((s, i) => (some(i) ? Math.max(0, s - to[i]) : 0)), all = sum(room), cut = Math.min(all, -left);
      if (all) size.forEach((_, i) => { size[i] -= (cut * room[i]) / all; });
      left += cut;
    }
    if (left < 0) { const k = total / sum(size); size.forEach((_, i) => { size[i] *= k; }); }
  }
  let used = 0; // 端数は切り捨て，最後の1つで合わせる
  return size.map((s, i) => { const v = i === size.length - 1 ? total - used : Math.round(s); used += v; return Math.max(0, v); });
}
/* 列 c の枠が全部入る幅 */
const needs = (view, c, of = LEAST) => Math.max(...listed(c, view).map(([id]) => of[id] || 200));
/* 列の幅．cs は枠のある列．枠に要る幅より狭い列は，広げて出す．覚えた幅（cols）は変えないので，その枠を閉じれば元に戻る．
   利用者が仕切り線で，要る幅より狭くした列（thin）は，そのまま出す */
function across(view, W) {
  const cs = [0, 1, 2].filter((c) => listed(c, view).length), want = cs.map((c) => (view.thin && view.thin[c] ? view.cols[c] : Math.max(view.cols[c], needs(view, c))));
  const low = cs.map((c, k) => Math.min(want[k], needs(view, c, WIDE))), least = cs.map((c, k) => Math.min(want[k], needs(view, c)));
  const last = view.thin && cs.some((c) => view.thin[c]) ? [cs.map((c, k) => (view.thin[c] ? want[k] : NARROW))] : []; // 入りきらないときは，利用者が決めた列より先に，ほかの列を縮める
  return { cs, want, widths: share(want, cs.map((c) => (c === 1 || !cs.includes(1) ? 1 : 0)), W - GAP * (cs.length - 1), low, cs.map((c, k) => (c === 1 ? least : low)[k]), least, ...last) };
}
function box(node, x, y, w, h) { Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` }); }
function place() {
  unhint(); // 項目が動く
  const W = $('w').clientWidth - 2 * PAD, H = $('w').clientHeight - 2 * PAD, shown = new Set(), used = new Set();
  let old = false; // 隠れていた枠を出すか．前の値が残っているので，次の描画を待たずに描き直す
  const put = (id, x, y, w, h) => { const p = panes.get(id); if (p.node && p.node.hidden) old = true; mount(p); box(p.node, x, y, w, h); shown.add(id); };
  const gut = (key, cls, x, y, w, h, drag) => {
    let g = guts.get(key);
    if (!g) { guts.set(key, g = el('div', { class: `gut ${cls}` })); g.addEventListener('pointerdown', (e) => startDrag(e, g)); $('w').append(g); }
    g.drag = drag;
    box(g, x, y, w, h);
    used.add(key);
  };
  columns = [];
  if (maxed) put(maxed, PAD, PAD, W, H);
  else {
    const { cs, want, widths } = across(APP.view, W);
    let x = PAD;
    cs.forEach((c, k) => {
      const list = listed(c), extra = (id) => (LINES[id] || 0) * (PREFS.get('look.row') - 19), first = (id) => (LOW[id] || [120, 80])[0];
      const tall = list.map(([id, s]) => (s < first(id) ? s : Math.max(s, first(id) + extra(id)))); // 行を高くしたら，全部の行が入る高さまで広げる．利用者が縮めた枠は，そのまま
      const low = (k) => list.map(([id], i) => Math.min(tall[i], (LOW[id] || [120, 80])[k] + (k && id !== 'diag' ? 0 : extra(id))));
      const hs = share(tall, list.map(([id]) => GROW[id] ?? 1), H - GAP * (list.length - 1), low(0), low(1));
      let y = PAD;
      list.forEach(([id], i) => {
        put(id, x, y, widths[k], hs[i]);
        y += hs[i];
        if (i < list.length - 1) gut(`${c}-${i}`, 'h', x, y, widths[k], GAP, { axis: 'y', c, i });
        y += GAP;
      });
      columns.push({ c, list, heights: hs, width: widths[k], widened: widths[k] === want[k] && want[k] > APP.view.cols[c] });
      x += widths[k];
      if (k < cs.length - 1) gut(`c${k}`, 'v', x, PAD, GAP, H, { axis: 'x', k });
      x += GAP;
    });
  }
  for (const [key, g] of guts) if (!used.has(key)) { g.remove(); guts.delete(key); }
  for (const p of panes.values()) if (p.node) { p.node.hidden = !shown.has(p.id); flag(p.node, 'a', p.id === active); }
  shownIds = [...shown];
  arrange();
  emit('layout');
  dirty = true;
  if (old) draw();
}
/* Tabキーが見えている順に回るように，要素の並びもそろえる．動かすと消える，送った位置とフォーカスは戻す */
function arrange() {
  const nodes = shownIds.map((id) => panes.get(id).node), now = [...$('w').children].filter((n) => nodes.includes(n));
  if (nodes.every((n, i) => n === now[i])) return;
  const focus = document.activeElement, at = nodes.flatMap((n) => [...n.querySelectorAll('div')]).filter((n) => n.scrollTop || n.scrollLeft).map((n) => [n, n.scrollTop, n.scrollLeft]);
  $('w').append(...nodes);
  for (const [n, top, left] of at) { n.scrollTop = top; n.scrollLeft = left; }
  if (focus !== document.activeElement && focus.getClientRects().length) focus.focus({ preventScroll: true });
}
function startDrag(e, g) {
  if (e.button) return;
  e.preventDefault();
  g.setPointerCapture(e.pointerId);
  g.classList.add('on');
  const { axis, c, i, k } = g.drag, at = APP.at(e)[axis];
  const { view } = APP, wide = (n, w) => { view.cols[n] = w; view.thin[n] = w < needs(view, n); };
  // 動き出したら，今見えている大きさを覚えた値にする．枠のために広げている列は，元の幅を覚えたまま．thin は，両側の列にだけ付ける
  const hold = () => {
    view.thin ||= [false, false, false];
    columns.forEach((q) => { if (axis === 'x' && !q.widened) view.cols[q.c] = q.width; q.list.forEach((p, n) => { p[1] = Math.max(1, q.heights[n]); }); });
  };
  let held = false;
  const col = columns.find((q) => q.c === c), a = axis === 'x' ? columns[k].width : col.heights[i], b = axis === 'x' ? columns[k + 1].width : col.heights[i + 1];
  const left = axis === 'x' ? columns[k].c : null, right = axis === 'x' ? columns[k + 1].c : null, least = axis === 'x' ? NARROW : HARD;
  const move = (ev) => {
    const d = Math.max(Math.min(0, least - a), Math.min(Math.max(0, b - least), APP.at(ev)[axis] - at));
    if (!held && !d) return; // 押しただけ
    if (!held) { held = true; hold(); }
    if (axis === 'x') { wide(left, a + d); wide(right, b - d); } else { col.list[i][1] = a + d; col.list[i + 1][1] = b - d; }
    place();
  };
  const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); g.classList.remove('on'); if (held) keep(); };
  g.addEventListener('pointermove', move);
  g.addEventListener('pointerup', up);
  g.addEventListener('pointercancel', up);
}
function mount(p) {
  if (p.node) return;
  const head = el('em'), body = el('div', { class: `pane-${p.id}` });
  p.node = el('section', { class: 'p', id: `p-${p.id}`, 'aria-label': p.title },
    el('h2', { tabindex: 0, 'data-help': `${p.id}.pane`,
      ondblclick: (e) => { if (!e.target.closest('button')) APP.act('maximize', p.id); },
      oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); const byMouse = e.clientX || e.clientY; paneMenu(p.id, byMouse ? APP.at(e) : e.currentTarget); },
      onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) APP.act('maximize', p.id); } }, el('span', null, p.title), head), body);
  p.node.addEventListener('pointerdown', () => { if (active !== p.id) { active = p.id; for (const q of panes.values()) if (q.node) flag(q.node, 'a', q.id === active); } }, true);
  $('w').append(p.node);
  if (p.id === 'manual') head.append(el('button', { class: 'lk', 'data-help': 'manual.close', onclick: closeManual }, '閉じる'));
  try { p.mount(body, head); } catch (e) { console.error(p.id, e); p.dead = true; APP.say(`${p.title}　表示できません`); }
}
const closeManual = () => { maxed = peek ? peek.back : null; peek = null; place(); };
function paneMenu(id, at) {
  if (id === 'manual') { APP.popup([{ label: '閉じる', help: 'manual.close', run: closeManual }], at); return; }
  APP.popup([...[...panes.values()].filter((q) => q.id !== 'manual').map((q) => ({ label: q.title, check: q.id === id, help: 'menu.swap', run: () => swap(id, q.id) })), null,
    { label: maxed ? '元の大きさに戻す' : '最大化', help: 'menu.maximize', run: () => APP.act('maximize', id) }, { label: '閉じる', help: 'menu.close', run: () => hide(id) }], at);
}
const entry = (id) => APP.view.panes.flat().find((p) => p[0] === id);
/* 中身を差し替える．もう出ている枠なら，場所を入れ替える */
function swap(from, to) {
  const a = entry(from), b = entry(to);
  if (!a || from === to) return;
  if (b) b[0] = from;
  a[0] = to;
  for (const id of [from, to]) loosen(APP.view, id);
  active = to;
  if (maxed) maxed = to;
  place();
  keep();
}
function hide(id) {
  APP.view.panes = APP.view.panes.map((c) => c.filter((p) => p[0] !== id));
  if (maxed === id) maxed = null;
  place();
  keep();
}
/* 枠を入れた列が，その枠に要る幅より狭ければ，利用者が狭くしたものでも，広げて出す */
function loosen(view, id) {
  const c = view.panes.findIndex((col) => col.some((p) => p[0] === id));
  if (c >= 0 && view.thin && view.cols[c] < (LEAST[id] || 200)) view.thin[c] = false;
}
/* 列 c に枠を足した配置 */
function joined(id, c, height, at = Infinity) {
  const v = { ...APP.view, thin: [...(APP.view.thin || [])], panes: APP.view.panes.map((p) => [...p]) };
  v.panes[c].splice(at, 0, [id, height]);
  loosen(v, id);
  return v;
}
/* 今の窓で，足した列 to と中央の列に，中の枠に要る幅があるか */
function roomy(view, to) {
  const { cs, widths } = across(view, $('w').clientWidth - 2 * PAD);
  return cs.every((c, k) => (c !== to && c !== 1) || listed(c, view).every(([id]) => widths[k] >= (LEAST[id] || 200)));
}
function show(id) {
  if (!has(id)) return;
  active = id;
  if (!inView(id)) {
    const d = LAYOUTS[settings.layout].panes, own = d.findIndex((c) => c.some((p) => p[0] === id));
    if (own >= 0) { // はじめからある枠は，元の場所へ
      const order = d[own].map((p) => p[0]), at = APP.view.panes[own].filter((p) => order.includes(p[0]) && order.indexOf(p[0]) < order.indexOf(id)).length;
      APP.view = joined(id, own, d[own][order.indexOf(id)][1], at);
    } else { // 決まった列に幅が足りなければ，足りる列へ
      const to = [HOME[id] ?? 1, 1, 0, 2], tries = to.map((c) => joined(id, c, 220));
      APP.view = tries.find((v, i) => roomy(v, to[i])) || tries[0];
    }
    keep();
  }
  if (maxed && maxed !== id) maxed = null;
  place();
}
APP.pane = (def) => { panes.set(def.id, { ...def }); };
APP.titles = () => [...panes.values()].map((p) => [p.id, p.title]);

/* ---- ステータスバー ---- */
const cells = {};
let said = '', saidAt = 0, saidLink = false;
const heard = []; // 直近の知らせ．報告に使う．うまくいったことの知らせは入れない
APP.say = (text, link = false) => { said = String(text || ''); saidAt = performance.now(); saidLink = link; if (said && !/^保存　|　(?:OK|送信中|コピー済み)$/.test(said) && heard.at(-1)?.text !== said) { heard.push({ time: new Date().toTimeString().slice(0, 8), text: said }); if (heard.length > 5) heard.shift(); } }; // linkは，つながったら消す知らせ
APP.limit = (name, range) => { const head = `${name}　範囲外`; if (range) APP.say(`${head}　${range}`); else unsay(head); };
const unsay = APP.unsay = (head) => { if (said.startsWith(head)) APP.say(''); }; // もう違う知らせを，時間を待たずに消す
function buildStatus() {
  for (const id of ['port', 'model', 'lines', 'last', 'diag', 'paused', 'rec', 'say', 'fake']) cells[id] = el('span', { id: id === 'fake' ? 'fake' : `s-${id}`, 'data-help': `status.${id}` });
  for (const [id, help] of [['fix', 'nav.fix'], ['age', 'nav.age'], ['hdg', 'heading.hdg'], ['clock', 'nav.utc']]) cells[id] = el('span', { id: `s-${id}`, 'data-help': help }); // 枠の値と同じもの
  arrangeStatus();
}
/* 出すものと並び．接続は左端，止まっている印，記録，知らせ，値の出どころは右に，いつもある */
function arrangeStatus() { $('sb').replaceChildren(...['port', ...PREFS.get('look.status'), 'paused', 'rec', 'say', 'fake'].map((id) => cells[id])); }
APP.on('prefs', (ids) => { if (ids.includes('look.status')) arrangeStatus(); });
APP.on('load', arrangeStatus);
const size = (n) => (n < 1e3 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`);
/* 偽データの表示．切ったあとも，画面に残っている値が偽なら出し続ける */
function fakeText() {
  const { kind } = APP.link, sim = APP.sim || !!(APP.rx.ver && APP.rx.ver.sim);
  if (kind === 'demo') return '偽データ';
  if (kind === 'log') return (APP.src && APP.src.sim) || logSim || sim ? '再生　擬似UM982' : '再生';
  return kind === 'serial' && sim ? '擬似UM982' : '';
}
let logSim = false;
/* 今の値の出どころの名前．書き出すファイルに入れる */
APP.sourceName = () => {
  const { kind, name, port } = APP.link, fake = fakeText();
  if (kind === 'log') return fake === '再生' ? name : `${name}　擬似UM982`;
  return fake || port || '';
};
APP.fakeMark = (...from) => (fakeText() ? '' : from.find(isFake) || '');
function judge(rx, t, link, corr) { return UM.diagnose(rx, { now: t, state: link.state, since: link.since, ended: link.ended, base: APP.base, corr: link.kind === 'serial' ? { ...corr, gga: APP.corrConfig ? APP.corrConfig.gga : 0 } : null }); }
/* 診断の知らせ．一時停止中でも，最小化していても，今の値で見る */
const watch = new ALARM.Watch();
let blinking = false;
APP.on('reset', () => watch.clear());
function alarm(now) {
  const [sound, flash, hold, repeat] = ['sound', 'flash', 'hold', 'repeat'].map((k) => PREFS.get(`diag.${k}`));
  blinking = false;
  if (sound === 'off' && flash === 'off') { watch.clear(); return; }
  const it = watch.step(judge(APP.rx, APP.t, APP.link, APP.corr), now, { sound, flash, hold, repeat });
  blinking = it.on && now % 2000 >= 1000; // 1秒おき
  if (it.sound) ALARM.beep(PREFS.get('diag.volume')).then((ok) => { if (!ok) APP.say('知らせの音　鳴らせない'); });
  if (it.flash && APP.api) call('flash');
}
function drawStatus() {
  const { rx, link } = APP, set = (id, s, cls = '') => { const c = cells[id]; APP.text(c, s); c.hidden = !s; if (c.className !== cls) c.className = cls; };
  const place = link.kind === 'demo' ? 'デモ' : link.kind === 'log' ? link.name : [link.port, link.baud].filter(Boolean).join(' ');
  const state = { closed: link.ended ? place : '未接続', opening: `${place}　接続中`, open: place, lost: `${place}　切断` }[link.state];
  set('port', link.error || state, link.error || link.state === 'lost' ? 'bad' : '');
  set('model', (rx.ver && [rx.ver.model, rx.ver.fw].filter(Boolean).join(' ')) || '—');
  set('lines', `${rx.lines} 行　エラー ${rx.bad}${link.dropped ? `　取りこぼし ${link.dropped}` : ''}`);
  set('last', `最終受信 ${rx.last == null ? '—' : `${Math.max(0, (APP.t - rx.last) / 1000).toFixed(1)} s`}`);
  const rows = judge(rx, APP.t, link, APP.corr), hit = rows.find((r) => r.st === 'bad') || rows.find((r) => r.st === 'warn');
  set('diag', hit ? hit.note : '', hit ? (hit.st === 'bad' ? 'bad' : 'x') + (blinking ? ' flip' : '') : '');
  set('paused', isLog() ? (link.ended ? '再生終了' : playing() ? '' : '一時停止') : APP.frozen ? '一時停止' : '');
  const now = frozenAt || APP, seen = (o, f) => { const v = now.rx.fresh(o, now.t); return (v && f(v)) ?? '—'; }; // 枠と同じ値．一時停止中は，止めた時点のもの
  set('fix', `解 ${seen(now.rx.gga, (g) => UM.QUAL[g.q])}`);
  set('age', `補正の古さ ${seen(now.rx.gga, (g) => (g.age == null ? null : `${g.age.toFixed(1)} s`))}`);
  set('hdg', `方位 ${seen(now.rx.hdg, (h) => (h.ok ? `${UNITS.heading(h.hdg)}${UNITS.unit('heading')}` : null))}`);
  set('clock', `${UNITS.name('time')} ${seen(now.rx.gga, (g) => UNITS.shift(g.utc)).slice(0, 8)}`);
  const { rec, recEnd: over } = APP;
  const few = rec.on && rec.free != null && rec.free < PREFS.get('rec.free') * 1e6; // 空き容量の警告．0なら，いつも偽
  set('rec', rec.on ? `記録 ${size(rec.bytes)}${few ? `　空き ${size(rec.free)}` : ''}` : over ? `${over.auto ? '自動停止' : '記録終了'} ${over.time}` : '', few || (!rec.on && over && !over.byHand) ? 'x' : '');
  if (said && performance.now() - saidAt > PREFS.get('look.say') * 1000) said = '';
  set('say', said);
  if (APP.src && APP.src.kind === 'log') logSim = APP.src.sim; else if (link.kind !== 'log') logSim = false;
  set('fake', fakeText());
}

/* ---- 確認 ---- */
let asking = null, askQueue = Promise.resolve();
/* buttonsの1つ目が既定で，Escと同じ．押した番号を返す．longは，等幅の長い文．矢印，Page Up／Down，Home，End，Spaceで送る */
function dialog(title, text, buttons, long) {
  const job = askQueue.then(() => new Promise((done) => {
    closePop();
    unhint();
    const from = document.activeElement, end = (i) => { asking = null; node.remove(); if (from && from.isConnected) from.focus(); done(i); };
    const bs = buttons.map((b, i) => el('button', { class: 'btn', onclick: () => end(i) }, b));
    const node = el('div', { id: 'ask' }, el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, el('h2', null, title), long ? el('p', { class: 'long', tabindex: 0 }, text) : el('p', null, text), el('footer', null, [...bs].reverse())));
    document.body.append(node);
    asking = { bs, end, long: long && node.querySelector('p') };
    (asking.long || bs[0]).focus();
  }));
  askQueue = job;
  return job;
}
/* 自分のLICENSEと，部品のライセンス．大きいので，選ばれたときに1回だけ読む */
async function showLicenses() {
  if (!root.LICENSES) await new Promise((done) => document.head.append(el('script', { src: 'licenses.js', onload: done, onerror: done })));
  await dialog('ライセンス', root.LICENSES || 'licenses.jsを読めません', ['閉じる'], true);
}
APP.ask = async (text, yes) => (await dialog('確認', text, ['やめる', yes])) === 1;
function askKey(e) {
  const { bs, end, long } = asking, i = bs.indexOf(document.activeElement);
  if (e.key === 'Escape') { end(0); return true; }
  if (long) { // 送るのと写すのは，ブラウザの働きにまかせる
    if (/^(Arrow(Up|Down)|Page(Up|Down)|Home|End)$/.test(e.key) || (e.key === ' ' && i < 0)) { long.focus(); return false; }
    if (e.key === 'Tab') { (i < 0 ? bs[0] : long).focus(); return true; }
    if (e.ctrlKey && e.code === 'KeyC') return false;
  }
  if (['Tab', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { bs[(i + 1) % bs.length].focus(); return true; }
  if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { if (e.repeat) return true; return false; } // ボタンの働きにまかせる．押し続けは無視
  return true;
}

/* ---- 項目のヘルプ ---- */
const places = new WeakMap(), tip = { node: null, at: null, timer: null, open: false, x: 0, y: 0 };
APP.tip = (node, fn) => { places.set(node, fn); };
function find(node) {
  for (let n = node; n && n.nodeType === 1; n = n.parentNode) {
    if (places.has(n)) return { el: n, fn: places.get(n) };
    if (n.dataset && n.dataset.help) return { el: n, help: n.dataset.help };
    // 行に番号がない表では，その列の見出しの番号
    const top = n.tagName === 'TD' && !n.parentNode.dataset.help && n.closest('table').rows[0].cells[n.cellIndex];
    if (top && top.dataset.help) return { el: n, help: top.dataset.help };
  }
  return null;
}
function unhint() { clearTimeout(tip.timer); tip.timer = null; tip.open = false; if (tip.node) tip.node.remove(); }
/* 半角のバッククォートで囲んだところを等幅にする */
const rich = APP.rich = (s) => String(s).split('`').map((x, i) => (i % 2 ? el('code', null, x) : x));
function helpNode(id) {
  const h = HELP[id];
  if (!h || h.text || !settings.hints) return null;
  return [el('b', null, rich(h.title)), h.what && el('div', null, el('p', null, rich(h.what))),
    ...[['目安', h.guide], ['変えると', h.change], ['元', h.src]].map(([n, s]) => s && el('div', null, el('span', null, n), el('p', null, rich(s))))];
}
/* 今の場所のヘルプの中身 */
function content() {
  const { at } = tip;
  if (!at.fn) return helpNode(at.help);
  const r = APP.rect(at.el), v = at.fn(tip.x - r.left, tip.y - r.top);
  if (!v) return null;
  if (v.help) return helpNode(v.help);
  return [el('b', null, v.title), el('table', null, v.rows.map(([a, b]) => el('tr', null, el('td', null, a), el('td', null, b))))];
}
function hint() {
  if (!tip.at || !tip.at.el.isConnected || !tip.at.el.getClientRects().length) return unhint();
  const kids = content();
  if (!kids) { if (tip.node) tip.node.remove(); return; }
  if (!tip.node) tip.node = el('div', { id: 'tip', role: 'tooltip' });
  tip.node.replaceChildren(...kids.filter(Boolean));
  if (!tip.node.isConnected) document.body.append(tip.node);
  const w = tip.node.offsetWidth, h = tip.node.offsetHeight, pointer = { left: tip.x - 6, right: tip.x + 14, top: tip.y - 6, bottom: tip.y + 20 }, win = APP.rect();
  const fits = ([a, b]) => a >= 2 && b >= 2 && a + w <= win.width - 2 && b + h <= win.height - 2;
  const beside = (r, aside) => {
    const x = Math.max(2, Math.min(r.left, win.width - w - 2)), y = Math.max(2, Math.min(r.top, win.height - h - 2));
    const under = [x, r.bottom + 3], over = [x, r.top - h - 3], right = [r.right + 3, y], left = [r.left - w - 3, y];
    return (aside ? [right, left, under, over] : [under, over, right, left]).find(fits);
  };
  // 図の中はカーソルの隣．ほかは項目の隣で，周りに空きがないほど大きい項目では，これもカーソルの隣
  const spot = (!tip.at.fn && beside(APP.rect(tip.at.el), pop && pop.node.contains(tip.at.el))) || beside(pointer, true) || [2, 2];
  tip.node.style.left = `${Math.round(spot[0])}px`;
  tip.node.style.top = `${Math.round(spot[1])}px`;
}
function arm(at) {
  if (tip.at && at && tip.at.el === at.el && tip.at.fn === at.fn) return false;
  unhint();
  tip.at = at;
  if (at) waitTip();
  return true;
}
function waitTip() { tip.timer = setTimeout(() => { tip.timer = null; tip.open = true; hint(); }, PREFS.get('look.delay')); }
/* F1で開く番号．乗せている項目，なければフォーカスのある項目 */
function helpAt() {
  const a = tip.at && tip.at.el.getClientRects().length ? tip.at : find(focused()); // 配置を替えると，乗せていた項目が見えなくなることがある
  if (!a) return '';
  if (!a.fn) return a.help;
  const r = APP.rect(a.el), v = a.fn(tip.x - r.left, tip.y - r.top), section = a.el.closest('.p');
  return (v && v.help) || (section ? `${section.id.slice(2)}.pane` : '');
}
/* キーで選んでいる要素．木では選んでいる行．番号のないもの（送って見る枠の中身など）は，その枠の見出し */
function focused() {
  const n = document.activeElement, id = n && n.getAttribute('aria-activedescendant'), row = id && $(id);
  if (row && row.getClientRects().length) return row;
  const pane = n && !find(n) && n.closest('.p');
  return pane && pane.id !== 'p-manual' ? pane.firstElementChild : n;
}
APP.focusTip = () => {
  if (!byKey || asking) return;
  const node = focused(), at = find(node), section = at && at.fn && at.el.closest('.p'); // キーで移った図には，カーソルの場所の値ではなく，その枠のヘルプ
  ({ left: tip.x, top: tip.y } = APP.rect(node)); // 前にカーソルがあった場所に出さない
  arm(section ? { el: at.el, help: `${section.id.slice(2)}.pane` } : at);
};
function buildTips() {
  document.addEventListener('pointermove', (e) => {
    byKey = false;
    ({ x: tip.x, y: tip.y } = APP.at(e));
    if (arm(asking ? null : find(e.target)) || !tip.at || !tip.at.fn) return;
    if (tip.open) hint(); else if (!tip.timer && !e.buttons) waitTip(); // 図は広いので，押して消えたあとも，中で動けばまた出す
  });
  document.addEventListener('pointerdown', () => { byKey = false; barFrom = null; unhint(); }, true);
  document.addEventListener('wheel', unhint, { passive: true, capture: true });
  document.documentElement.addEventListener('pointerleave', () => arm(null));
  document.addEventListener('focusin', APP.focusTip);
}

/* ---- キー ---- */
const typing = (n) => !!n && (n.isContentEditable || /^(TEXTAREA|SELECT)$/.test(n.tagName) || (n.tagName === 'INPUT' && n.type !== 'range'));
/* キーで選んだ操作．できないときは，押せないボタンの代わりに理由を出す */
const CANT = {
  record: () => (stopping ? '記録　停止中' : reason('記録できません')), csv: () => '書き出す値なし', configSave: () => (live() ? '今の値　未読' : reason()),
  step: () => 'ログなし', corr: () => (APP.api ? '補正データ　処理中' : 'ブラウザでは使えない操作'),
};
const press = (name) => (APP.can(name) ? APP.act(name) : APP.say((CANT[name] || reason)(), true));
/* 環境設定の key.名前 → 働き */
const KEYS = { ...Object.fromEntries(['connect', 'record', 'basic', 'pause', 'logOpen', 'csv', 'configOpen', 'configSave', 'read', 'maximize', 'layoutReset', 'clear', 'step', 'corr'].map((name) => [name, () => press(name)])),
  ...Object.fromEntries(Object.keys(LAYOUTS).map((id, i) => [`layout${i + 1}`, () => APP.act('layout', id)])),
  manual: (at) => APP.act('manual', at), console: () => APP.act('console'), prefs: () => APP.act('prefs') };
/* 押したキー．環境設定と同じ書き方 */
function chord(e) {
  if (e.key === ' ' && (e.ctrlKey ? e.altKey || e.shiftKey : !e.altKey)) return 'Space'; // ShiftやCtrl+Shiftを付けても同じ．Ctrl+SpaceとAlt+Spaceは，Windowsが使う
  const code = /^F\d+$/.test(e.key) ? e.key : e.code.replace(/^Numpad(\d)$/, 'Digit$1');
  return `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${code}`;
}
/* ブラウザの，読み直し，印刷，検索など．割り当てがなくても，いつも止める．読み直すと，デモの値とグラフが消える */
const BROWSER = /^(Ctrl\+)?(Shift\+)?F([1-9]|10)$|^Ctrl\+(Shift\+)?Key[RPF]$/;
function onKey(e) {
  byKey = true;
  skip = null;
  const alt = altOnly;
  altOnly = e.key === 'Alt' && !e.repeat;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (asking) { if (askKey(e)) stop(); return; }
  if (!pop && (e.key === 'Enter' || (typing(e.target) && !/^(Escape|F\d+|Tab|Shift|Control|Alt)$/.test(e.key)))) unhint(); // キーで移った欄のヒントが，打つ字や返事を隠し続けないように
  if (e.isComposing) return;
  if (pop && popKey(e)) return stop();
  if (barKey(e)) return stop();
  if (APP.prefs.key(e)) return stop(); // キー入力待ち
  if (e.key === 'Alt') return e.preventDefault();
  // Spaceは，文字の入力中と，環境設定の窓の中では，キーとして使わない．ほかでは，いつも割り当てた働き（docs/UI.md）．ボタンはEnterで押す
  const keys = chord(e), hit = PREFS.ITEMS.find((x) => x.group === 'key' && PREFS.get(x.id) === keys);
  const free = keys === 'Space' && (typing(e.target) || APP.prefs.has(e.target));
  if (hit && !free) {
    stop();
    if (e.repeat) return;
    const at = helpAt(); // 選んでいる項目は，一覧を閉じる前に見る
    if (keys !== 'Space') { closePop(); unhint(); }
    KEYS[hit.id.slice(4)](at);
    return;
  }
  if (BROWSER.test(keys) || (keys === 'Space' && !free)) return stop(); // Spaceは，外してあっても，ボタンを押さない
  if (e.altKey && !e.ctrlKey) { const i = MENUS.findIndex(([, k]) => e.code === `Key${k}`); if (i >= 0) { stop(); openMenu(i); } return; }
  if (e.key === 'Escape') { if (tip.node && tip.node.isConnected) unhint(); else if (APP.prefs.close()) stop(); else if (maxed === 'manual') closeManual(); return; }
}
let altOnly = false;
function onKeyUp(e) {
  if (e.key !== 'Alt' || asking) return;
  e.preventDefault();
  if (!altOnly) return;
  altOnly = false;
  if (pop) closePop();
  else if (bar.includes(document.activeElement)) leaveBar();
  else { barFrom = document.activeElement; bar[0].focus(); }
}

/* ---- 時計と描画 ---- */
/* 決めた時間がたったので，記録を止める．最小化していても，表示の一時停止中でも */
async function autoStop(now) {
  stopAt = now + 10000; // 止められなかったら，10秒あとに，もう一度
  timeUp = true;
  try { await APP.act('record'); } finally { timeUp = false; }
}
let dirty = false;
APP.redraw = () => { dirty = true; };
function frame() {
  const now = performance.now(), passed = now - lastPerf;
  lastPerf = now;
  settle();
  // 受信元の時計が来ない間は，自分で進める．値を古くするため．終わったログの時計は，受信元が進め続ける
  if (!APP.src || APP.link.state === 'opening') APP.t += passed;
  if (!APP.poller) APP.tc = APP.t;
  if (canSend() && (!APP.rx.ver || (APP.rec.on && bare !== null)) && (receiving() || expecting === APP.link.opens) && asked < 10 && now - askedAt >= 3000) { asked++; hello(); }
  if (stopAt !== null && APP.rec.on && now >= stopAt && APP.can('record')) autoStop(now);
  alarm(now);
  if (document.hidden) return;
  drawTools();
  drawStatus();
  if (dirty || (!APP.frozen && due(now))) draw();
  if (tip.open && tip.at) { if (tip.at.fn || !tip.at.el.isConnected || !tip.at.el.getClientRects().length) hint(); }
}
/* 枠を描き直す時か．frame() は，ログの終わりや時計も見るので，いつも0.1秒ごとに呼び，描く回数だけを減らす．20回のときだけ，間にもう1回呼ぶ */
let drewAt = -Infinity;
const due = (now) => { const gap = 1000 / PREFS.get('look.rate'); return gap <= FRAME || now - drewAt >= gap - FRAME / 2; };
function tick() { frame(); if (PREFS.get('look.rate') === 20) setTimeout(frame, FRAME / 2); }
function draw() {
  dirty = false;
  drewAt = performance.now();
  const { rx, t, link, corr } = frozenAt || APP, now = { mon: APP.mon, tc: APP.tc };
  APP.corrAt = corr;
  APP.diag = judge(rx, t, link, corr);
  if (frozenAt) Object.assign(APP, { mon: frozenAt.mon, tc: frozenAt.tc }); // 補正データの枠も，止めた時点の値で描く
  for (const id of shownIds) {
    const p = panes.get(id);
    if (!p.dead) try { p.draw(rx, t); } catch (e) { if (!p.failed) { p.failed = true; console.error(id, e); APP.say(`${p.title}　表示できません`); } }
  }
  Object.assign(APP, now);
}

/* pywebviewは，関数がそろってから知らせる．先にそろっていれば待たない */
const ready = () => new Promise((done) => {
  const there = () => root.pywebview && root.pywebview.api && typeof root.pywebview.api.poll === 'function' && root.pywebview.api;
  if (there()) done(there()); else root.addEventListener('pywebviewready', () => done(root.pywebview.api), { once: true });
});

APP.boot = async ({ source, api } = {}) => {
  dress();
  APP.rx = new UM.Rx();
  APP.mon = new RTCM.Monitor();
  APP.t = APP.tc = lastPerf = performance.now();
  buildMenu();
  buildTools();
  buildStatus();
  buildTips();
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', onKeyUp, true);
  document.addEventListener('contextmenu', (e) => { if (!typing(e.target)) e.preventDefault(); });
  document.addEventListener('pointerdown', (e) => {
    skip = null;
    if (!pop || pop.node.contains(e.target) || $('menu').contains(e.target)) return;
    if (pop.at instanceof Element && pop.at.contains(e.target)) skip = pop.at;
    closePop(false);
  }, true);
  root.addEventListener('blur', () => { altOnly = false; });
  useLayout();
  learn();
  new ResizeObserver(place).observe($('w'));
  setInterval(tick, FRAME);
  if (!api && location.hash.slice(1).split(/[&,]/).includes('app')) api = await ready();
  if (api) {
    APP.api = api;
    load(await call('load'));
    loaded = true;
    emit('load');
    if (Object.keys(PREFS.forPython()).length) await tellPython(); // 全部が初期値なら呼ばない．受信を始める前に済ませる
    const list = await call('ports');
    ports = Array.isArray(list) ? list : [];
    port = findPort(settings.port);
    APP.poller = SRC.poller(api);
    APP.poller.onStatus = onStatus;
    APP.poller.onRtcm = (bytes, t) => APP.mon.push(bytes, t);
    APP.poller.start();
    useLayout();
    learn();
  }
  tools.base.value = showBase();
  if (source) await connect(() => source); else if (!APP.api) await connect(() => SRC.demo()); else if (PREFS.get('start.connect')) rejoin(); // つながるのを待たない
};

if (typeof module !== 'undefined') module.exports = APP; else root.APP = APP;
})(this);
