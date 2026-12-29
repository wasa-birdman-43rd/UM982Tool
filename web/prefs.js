/* 環境設定の表と，検査，保存，書き出し．画面には触らない（Nodeでも動く）．何にも頼らないので，一番先に読む．
   初期値はこの表の1か所にだけ書き，使う側は，使うときに PREFS.get(番号) を読む．約束は docs/CONTRACT.md の第14節

   1行：{ id, group, part, name, type, init, unit, help:{ what, change },
          min, max, step, digits    number．min から step ずつ．digits は，表示で必ず出す小数の桁
          empty: '自動'             number，color，path，key：null（空）を許す．字は，空のときの表示
          choices: [[値, 名前]]     choice，order
          least, must: [値]         order：残す数，外せないもの
          max, pattern, tokens      text：長さ，形（正規表現），必ず入れる語
          cols: [{key,name,max}], most   list：欄と，行の数
          restart: true, when: '次の接続'   すぐには効かないもの
          needs: 'app'              exeでだけ有効
          py: true                  Pythonへ渡す
          local: true               書き出さない
          with: [{ id, is:[値] }]   どれか1つが合えば効く
          note: (get) => ''         行に出す注意 }
   値：onoff は真偽，choice は選ぶものの値，number は数，text は文字，color は '#rrggbb'，path は場所，
       order は出すものだけを出す順に並べた配列，key は 'F2' か 'Ctrl+Digit1'，list は [{name, cmd}] */
(function (root) {
'use strict';

const GROUPS = [['start', '起動と接続'], ['out', '基本の出力'], ['look', '見た目'], ['fmt', '単位と書式'], ['graph', 'グラフ'], ['diag', '診断'],
  ['rec', '記録'], ['console', 'コンソール'], ['corr', '補正データ'], ['key', 'キー'], ['test', '試験']];

/* 分類ごとに，表と，項目の間の検査 { ids, ok(get), why, mend(get) }．並びは画面の並び．part ごとに15行まで
   why は，合わない理由（文字か，(get, 番号) => 文字）．mend は，合わない組を読んだときに使う値 {番号:値}．なければ全部を初期値にする */

/* ==== 起動と接続 ==== */
const start = [];
const startRules = [];

/* ==== 基本の出力 ==== */
const out = [];
const outRules = [];

/* ==== 見た目 ==== */
const look = [];
const lookRules = [];

/* ==== 単位と書式 ==== */
const fmt = [];
const fmtRules = [];

/* ==== グラフ ==== */
const graph = [];
const graphRules = [];

/* ==== 診断 ==== */
const diag = [
  { id: 'diag.bad', group: 'diag', part: 'しきい値', name: '読めない行の割合の上限', type: 'number', init: 2, min: 0.5, max: 50, step: 0.5, unit: '%',
    help: { what: '新しい300行のうち，読めない行がこれを超えたら，通信を「注意」にする．', change: '大きくすると，化けた行が増えても気づきにくい' } },
  { id: 'diag.sigma', group: 'diag', part: 'しきい値', name: '方位のσの上限', type: 'number', init: 1, min: 0.05, max: 30, step: 0.05, digits: 1, unit: '°',
    help: { what: '方位のσ（受信機が見積もったばらつき）がこれを超えたら，方位を「注意」にする．', change: '小さくすると，よい受信でも「注意」が出やすい' } },
  { id: 'diag.len', group: 'diag', part: 'しきい値', name: '基線長の差の上限', type: 'number', init: 3, min: 0.1, max: 100, step: 0.1, unit: 'cm',
    help: { what: '計算で出たアンテナの間隔と，巻尺の値の差がこれを超えたら，方位を「注意」にする．方位の枠の「差」も黄色になる．', change: '大きくすると，間違った方位に気づきにくい' } },
  { id: 'diag.age', group: 'diag', part: 'しきい値', name: '解に使う補正の古さの上限', type: 'number', init: 15, min: 1, max: 600, step: 1, unit: 's',
    help: { what: '解に使われている補正データの古さがこれを超えたら，補正データを「注意」にする．', change: '大きくすると，補正データが止まったことに気づくのが遅れる' } },
];
const diagRules = [];

/* ==== 記録 ==== */
const rec = [];
const recRules = [];

/* ==== コンソール ==== */
const consoles = [];
const consoleRules = [];

/* ==== 補正データ ==== */
const corr = [];
const corrRules = [];

/* ==== キー ==== */
const key = [];
const keyRules = [];

/* ==== 試験 ==== */
const test = [];
const testRules = [];

/* ==== 表はここまで ==== */
const ITEMS = [start, out, look, fmt, graph, diag, rec, consoles, corr, key, test].flat();
const RULES = [startRules, outRules, lookRules, fmtRules, graphRules, diagRules, recRules, consoleRules, corrRules, keyRules, testRules].flat();
const table = new Map(ITEMS.map((x) => [x.id, x]));
const item = (id) => table.get(id); // Mapなので，'__proto__' などで，ほかの物を拾わない

/* ---- キー ----
   e.code の名前で持つ．字は，その場所のキーに書いてあるもの */
const CODES = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: ':', BracketLeft: '@', BracketRight: '[', Backslash: ']', Minus: '-', Equal: '^', Backquote: '半角／全角', Space: 'Space', Enter: 'Enter', Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
const keyName = (code) => (Object.hasOwn(CODES, code) ? CODES[code] : /^F([1-9]|1[0-2])$/.test(code) ? code : (/^(?:Key([A-Z])|Digit(\d))$/.exec(code) || []).slice(1).find(Boolean) || '');
const keyText = (v) => (v == null ? 'なし' : v.split('+').map((s, i, a) => (i < a.length - 1 ? s : keyName(s))).join('+'));
/* 使えない理由．使えれば '' */
function badKey(v) {
  const m = /^((?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?)(\w+)$/.exec(v), code = m && m[2], ctrl = m && m[1].includes('Ctrl'), alt = m && m[1].includes('Alt');
  if (!m || !keyName(code)) return '使えないキー';
  if (ctrl && alt) return 'Ctrl+Altは使えない'; // 右のAltの字と重なる
  if (/^F1[02]$/.test(code) || (alt && code === 'F4')) return 'Windowsが使うキー';
  if (ctrl && !alt && /^Key[ACVXYZ]$/.test(code)) return '文字の編集に使うキー';
  if (/^F\d+$/.test(code) || v === 'Space') return '';
  if (/^(Enter|Space|Insert|Delete|Home|End|PageUp|PageDown)$/.test(code)) return '画面の操作に使うキー';
  return ctrl || alt ? '' : 'CtrlかAltが必要';
}

/* ---- 検査．画面の入力，保存した設定，読み込んだファイルが，全部ここを通る ---- */
const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const NG = (why) => ({ ok: false, why }), OK = { ok: true, why: '' };
const places = (v) => { const [a, e] = String(v).split('e-'); return ((a.split('.')[1] || '').length) + (+e || 0); }; // 小数の桁
/* 計算の端数を除いた数（0.1×3 を 0.3 にする） */
const tidy = (x, v) => +(x.min + Math.round((v - x.min) / x.step) * x.step).toFixed(Math.max(places(x.step), places(x.min)));
const range = (x) => `${x.min}〜${x.max}${x.unit ? ` ${x.unit}` : ''}`;
const control = /[\u0000-\u001f\u007f\u2028\u2029]/;
const TYPES = {
  onoff: (x, v) => (typeof v === 'boolean' ? OK : NG('入か切')),
  choice: (x, v) => (x.choices.some(([k]) => k === v) ? OK : NG('選ぶものにない値')),
  number: (x, v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < x.min || v > x.max) return NG(range(x));
    return Math.abs(tidy(x, v) - v) <= 1e-9 ? OK : NG(`${x.step}きざみ`);
  },
  text: (x, v) => {
    if (typeof v !== 'string' || control.test(v) || !v.isWellFormed()) return NG('使えない文字');
    if (v.length > x.max) return NG(`${x.max}文字まで`);
    if (x.pattern && !new RegExp(`^(?:${x.pattern})$`, 'u').test(v)) return NG(x.shape || '使えない文字');
    const lack = (x.tokens || []).find((s) => !v.includes(s));
    return lack ? NG(`${lack} が必要`) : OK;
  },
  color: (x, v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v) ? OK : NG('#と16進の6桁')),
  path: (x, v) => (typeof v === 'string' && v && v.length <= 1000 && !control.test(v) ? OK : NG('使えない場所')),
  order: (x, v) => {
    if (!Array.isArray(v) || v.some((k) => !x.choices.some(([c]) => c === k)) || new Set(v).size !== v.length) return NG('選ぶものにない並び');
    if (v.length < (x.least || 0)) return NG(`${x.least}つ以上`);
    const lack = (x.must || []).find((k) => !v.includes(k));
    return lack === undefined ? OK : NG(`${x.choices.find(([c]) => c === lack)[1]}は外せない`);
  },
  key: (x, v) => { const why = typeof v === 'string' ? badKey(v) : '使えないキー'; return why ? NG(why) : OK; },
  list: (x, v) => {
    if (!Array.isArray(v) || !v.every((r) => plainObject(r) && Object.keys(r).length === x.cols.length)) return NG('表の形が不正');
    if (v.length > x.most) return NG(`${x.most}行まで`);
    for (const r of v) for (const c of x.cols) {
      const s = Object.hasOwn(r, c.key) ? r[c.key] : null;
      if (typeof s !== 'string' || control.test(s) || !s.isWellFormed()) return NG(`${c.name}　使えない文字`);
      if (!s.trim()) return NG(`${c.name}　空`);
      if (s.length > c.max) return NG(`${c.name}　${c.max}文字まで`);
      if (c.pattern && !new RegExp(`^(?:${c.pattern})$`, 'u').test(s)) return NG(`${c.name}　使えない文字`);
    }
    return OK;
  },
};
/* その値だけを見る．項目の間の検査は set がする */
function check(id, v) {
  const x = item(id);
  if (!x) return NG('ない項目');
  return v === null && x.empty !== undefined ? OK : TYPES[x.type](x, v);
}

/* ---- 値 ---- */
let mine = new Map(); // 初期値から変えたもの
let kept = new Map(); // 読めなかった値と，知らない番号．保存するときに，そのまま書き戻す
let forced = new Map(); // 項目の間の検査に合わず，初期値でも利用者の値でもない値で動いているもの
const bound = new Map(), listeners = [];

/* 表にない番号は，書き間違いなので例外 */
function need(id) { const x = item(id); if (!x) throw new Error(`環境設定にない番号：${id}`); return x; }
function value(x) {
  if (bound.has(x.id)) { const v = bound.get(x.id).get(); return v !== undefined && check(x.id, v).ok ? v : x.init; }
  return mine.has(x.id) ? mine.get(x.id) : forced.has(x.id) ? forced.get(x.id) : x.init;
}
const get = (id) => value(need(id)); // 配列は，書き換えない
const changed = (id) => { const x = need(id); return !same(value(x), x.init); };

/* idsの値を next(id) に替えたとき，合わない検査の理由．合えば '' */
function clash(ids, next) {
  for (const r of RULES) {
    const hit = r.ids.find((id) => ids.includes(id));
    if (hit === undefined) continue;
    const look = (id) => (ids.includes(id) ? next(id) : get(id));
    if (!r.ok(look)) return typeof r.why === 'function' ? r.why(look, hit) : r.why;
  }
  return '';
}
function tell(ids) { if (ids.length) for (const f of [...listeners]) f(ids); }
function put(x, v) {
  kept.delete(x.id);
  forced.delete(x.id);
  if (bound.has(x.id)) bound.get(x.id).set(v);
  else if (same(v, x.init)) mine.delete(x.id);
  else mine.set(x.id, v);
}
/* 今，その値にできるか．項目の間の検査も見る */
function fits(id, v) {
  const r = check(need(id).id, v), why = r.ok ? clash([id], () => v) : r.why;
  return why ? NG(why) : OK;
}
function set(id, v) {
  const x = need(id), r = fits(id, v);
  if (!r.ok) return r;
  const to = x.type === 'number' && v !== null ? tidy(x, v) : v !== null && typeof v === 'object' ? structuredClone(v) : v;
  const was = value(x), stale = kept.has(id);
  put(x, to);
  if (!same(was, to) || stale) tell([id]); // 同じ値でも，読めなかった値を捨てたら，保存がいる
  return OK;
}
function back(ids) {
  const why = clash(ids, (id) => item(id).init);
  if (why) return NG(why);
  const moved = ids.filter((id) => changed(id) || kept.has(id));
  for (const id of moved) put(item(id), item(id).init);
  tell(moved);
  return OK;
}
const reset = (id) => back([need(id).id]);
/* 分類を渡さなければ全部．知らない番号の値は，新しい版のものなので残す */
const resetAll = (group) => back(ITEMS.filter((x) => !group || x.group === group).map((x) => x.id));

/* 項目の間の検査に合わない組を直す．mapの中身を書き換え，使わなくなった番号と，代わりの値を返す */
function mend(map) {
  const dropped = new Set(), instead = new Map();
  const now = (id) => (instead.has(id) ? instead.get(id) : bound.has(id) && map === mine ? get(id) : map.has(id) ? map.get(id) : need(id).init);
  for (const r of RULES) {
    if (r.ok(now)) continue;
    const better = r.mend ? r.mend(now) : {};
    for (const id of r.ids) {
      const x = item(id), want = Object.hasOwn(better, id) && check(id, better[id]).ok ? better[id] : r.mend ? now(id) : x.init;
      if (same(now(id), want)) continue;
      if (map.delete(id)) dropped.add(id);
      if (same(want, x.init)) instead.delete(id); else instead.set(id, want);
    }
    if (!r.ok(now)) for (const id of r.ids) { if (map.delete(id)) dropped.add(id); instead.delete(id); } // 直しても合わなければ，全部を初期値に
  }
  return { dropped, instead };
}
/* 番号ごとに見て，使えるものと使えないものに分ける */
function sort(from) {
  const good = new Map(), bad = [], unknown = [];
  for (const id of Object.keys(plainObject(from) ? from : {})) {
    const x = item(id);
    if (!x) unknown.push(id);
    else if (!check(id, from[id]).ok) bad.push(id);
    else if (!same(from[id], x.init)) good.set(id, structuredClone(from[id]));
  }
  return { good, bad, unknown };
}
const nameOf = (id) => item(id)?.name || id;

/* 保存した値を入れる．起動のとき1回．使えない値と知らない番号は，使わずに持ち越す．{bad:[名前], unknown:数} */
function load(saved) {
  const { good, bad, unknown } = sort(saved);
  for (const id of bound.keys()) good.delete(id); // 置き場所がほかにある項目は，ここに書かれていても使わない
  mine = good;
  const raw = new Map([...good, ...bad.map((id) => [id, saved[id]]), ...unknown.map((id) => [id, saved[id]])]), { dropped, instead } = mend(mine);
  forced = instead;
  kept = new Map([...bad.filter((id) => !bound.has(id)), ...dropped, ...unknown].map((id) => [id, raw.get(id)]));
  return { bad: [...bad, ...dropped].map(nameOf), unknown: unknown.length };
}
/* 保存するもの：変えたものと，持ち越しているもの */
const saved = () => Object.fromEntries([...ITEMS.filter((x) => mine.has(x.id)).map((x) => [x.id, structuredClone(mine.get(x.id))]), ...kept]);
/* Pythonへ渡すもの：初期値と違う，使える値だけ */
const forPython = () => Object.fromEntries(ITEMS.filter((x) => x.py && changed(x.id)).map((x) => [x.id, structuredClone(value(x))]));

/* ---- 書き出しと読み込み ---- */
const KIND = 'UM-center 環境設定', FORM = 1;
function exportText(version) {
  const mineOnly = ITEMS.filter((x) => !x.local && !forced.has(x.id) && changed(x.id));
  return `${JSON.stringify({ kind: KIND, form: FORM, version, prefs: Object.fromEntries(mineOnly.map((x) => [x.id, value(x)])) }, null, 1)}\n`;
}
/* 読むだけで，まだ変えない．{ok, why, changes:[番号], bad:[名前], apply()}．apply() で，ファイルにない項目も初期値へ戻す */
function importText(text) {
  let file;
  try { file = JSON.parse(String(text).replace(/^\ufeff/, '')); } catch { file = null; }
  if (!plainObject(file) || file.kind !== KIND || !plainObject(file.prefs)) return { ...NG('環境設定のファイルではない'), changes: [], bad: [] };
  const all = ITEMS.filter((x) => !x.local), { good, bad, unknown } = sort(file.prefs);
  for (const x of ITEMS) if (x.local && good.delete(x.id)) bad.push(x.id); // このPCだけのもの
  const whole = new Map(good);
  for (const x of ITEMS) if (x.local && !same(value(x), x.init)) whole.set(x.id, value(x));
  const { dropped } = mend(whole), to = (x) => (whole.has(x.id) ? whole.get(x.id) : x.init), changes = all.filter((x) => !same(value(x), to(x))).map((x) => x.id);
  return { ok: true, why: '', changes, bad: [...bad, ...[...dropped].filter((id) => good.has(id)), ...unknown].map(nameOf), apply() {
    const moved = all.filter((x) => changes.includes(x.id) || kept.has(x.id));
    for (const x of moved) put(x, to(x));
    tell(moved.map((x) => x.id));
  } };
}

/* ---- 表示の字 ---- */
/* 数は，要る桁だけ出す．digits があれば，それより短くしない */
const number = (x, v) => v.toFixed(Math.max(places(v), x.digits || 0));
function text(id, v = get(id)) {
  const x = need(id), pick = (k) => (x.choices.find(([c]) => c === k) || [0, String(k)])[1];
  if (v === null) return x.empty || '—';
  if (x.type === 'onoff') return v ? '入' : '切';
  if (x.type === 'number') return number(x, v);
  if (x.type === 'choice') return pick(v);
  if (x.type === 'order') return v.map(pick).join('，') || 'なし';
  if (x.type === 'key') return keyText(v);
  if (x.type === 'list') return v.length ? `${v.length} 件` : 'なし';
  return v || 'なし';
}
const label = (id) => keyText(get(id));

const api = { GROUPS, ITEMS, RULES, item, get, check, fits, set, reset, resetAll, changed, load, saved, forPython, exportText, importText, text, label, range, keyText,
  on: (f) => { listeners.push(f); },
  bind: (id, at) => { need(id); bound.set(id, at); }, // 値の置き場所が，ほかにある項目 {get, set}
  touch: (ids) => tell(ids.filter((id) => { need(id); return true; })) }; // bindの項目が，ほかの入口から変わった
if (typeof module !== 'undefined') module.exports = api; else root.PREFS = api;
})(this);
