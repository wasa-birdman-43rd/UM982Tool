/* 受信文字列の解析，診断，設定の命令，偽データ．画面には触らない（Nodeでも動く）．
   外から使うものの形は docs/CONTRACT.md の第2節．受信機の書式は docs/UM982.md */
(function (root) {
'use strict';

const node = typeof module !== 'undefined', PREFS = node ? require('./prefs.js') : root.PREFS, UNITS = node ? require('./units.js') : root.UNITS;
const STALE = 3000; // ms．これ以上更新がない値は古い
const SAT_STALE = 4000; // ms．衛星だけ
const MAXLINE = 16384; // 文字．これを超える行は読まない（観測値の行は数千文字になる）
const MAXRAW = 2000, MAXPOS = 3600, MAXREPLY = 200, SERIES_MS = 600e3, WINDOW = 3000; // WINDOWは，読めない行の割合を数えられる行数の上限（環境設定の diag.badLines）
const DAY = 86400e3;
const SLACK = 1000; // ためる配列は，これだけ余分にたまってから，古い分をまとめて捨てる（1つずつ捨てると遅い）

/* ---- 検査の計算 ---- */
const xor = (s, i, end) => {
  let x = 0;
  for (; i < end; i++) x ^= s.charCodeAt(i);
  return x & 255;
};
const nmeaSum = (s) => xor(s, 0, s.length).toString(16).toUpperCase().padStart(2, '0');
const CRC = Uint32Array.from({ length: 256 }, (_, c) => {
  for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  return c >>> 0;
});
const crc32 = (s) => {
  let c = 0;
  for (let i = 0; i < s.length; i++) c = CRC[(c ^ s.charCodeAt(i)) & 255] ^ (c >>> 8);
  return (c >>> 0).toString(16).padStart(8, '0');
};
const nmea = (body) => `$${body}*${nmeaSum(body)}`;
const uni = (body) => `#${body}*${crc32(body)}`;
const reply = (text) => `${text}*${nmeaSum(text)}`; // 命令への返事．先頭の $ や # も含めて数える

/* ---- 名前の表 ---- */
const ST = { ok: '正常', warn: '注意', bad: '異常', off: '—' };
const QUAL = { 0: '測位なし', 1: '単独測位', 2: 'DGNSS', 3: 'PPS', 4: 'RTK Fix', 5: 'RTK Float', 6: '推測航法', 7: '手入力', 8: 'シミュレータ' };
const SYS = [['G', 'GPS'], ['R', 'GLONASS'], ['E', 'Galileo'], ['C', 'BeiDou'], ['J', 'QZSS'], ['I', 'NavIC']];
const TALKER = { GP: 'G', GL: 'R', GA: 'E', GB: 'C', BD: 'C', GQ: 'J', GI: 'I' };
const FIELDS = {
  GGA: ['時刻', '緯度', 'N/S', '経度', 'E/W', '解の種類', '使用衛星', 'HDOP', '標高', '単位', 'ジオイド高', '単位', '補正の古さ s', '基準局ID'],
  RMC: ['時刻', '有効', '緯度', 'N/S', '経度', 'E/W', '速度 kt', '進路 °', '日付', '磁気偏差', 'E/W', '測位モード', '航法の状態'],
  GST: ['時刻', 'RMS', '長軸 σ m', '短軸 σ m', '長軸の向き °', '緯度 σ m', '経度 σ m', '標高 σ m'],
  UNIHEADINGA: ['解の状態', '解の種類', '基線長 m', '方位 °', 'ピッチ °', '予約', '方位のσ °', 'ピッチのσ °', '基準局ID', '追尾衛星', '使用衛星', '仰角内', 'L2あり'],
  AGCA: ['主 L1', '主 L2', '主 L5', '予約', '予約', '副 L1', '副 L2', '副 L5', '予約', '予約'],
  FREQJAMSTATUSA: ['測位の種類', 'L1 強さ', 'L1 判定', 'L2 強さ', 'L2 判定', 'L5 強さ', 'L5 判定'],
  VERSIONA: ['型番', 'ファームの版', '認証', 'シリアル番号', '識別子', 'ビルド日'],
};
FIELDS.VERSION = FIELDS.VERSIONA;
/* 中身の列の名前．fと同じ長さ．分からない列は「n番目」 */
function fieldNames(name, f) {
  if (/GSVH?$/.test(name)) {
    const four = ['番号', '仰角 °', '方位角 °', '受信強度 dB-Hz'];
    return f.map((_, i) => ['組の数', '組の番号', '衛星数'][i] || (i === f.length - 1 && f.length % 4 === 0 ? '信号ID' : `${four[(i - 3) % 4]}（${((i - 3) >> 2) + 1}）`));
  }
  const names = FIELDS[name] || FIELDS[name.slice(2)] || [];
  return f.map((_, i) => names[i] || `${i + 1}番目`);
}

/* ---- 1行を文に分ける ---- */
const NUMBER = /^ *[-+]?(?:\d+\.?\d*|\.\d+) *$/; // 空白だけの欄や0x1fは数ではない
/* 10億以上の値はない．化けた行の検査が偶然合ったもの */
const num = (v, lo = -1e9, hi = 1e9) => {
  if (!v || !NUMBER.test(v)) return null;
  const x = +v;
  return x >= lo && x <= hi ? x : null;
};
const int = (v, lo, hi) => { const x = num(v, lo, hi); return Number.isInteger(x) ? x : null; };
const circle = (v) => { const x = num(v, 0, 360); return x === null ? null : x % 360 + 0; }; // 0以上360未満．360.0000は0

const NAME = /^[A-Z][A-Z0-9]{2,}$/, UNAME = /^[A-Z]\w{2,}$/i; // NMEAの名前は大文字と数字だけ．小文字なら化けている
const LEAST = { GGA: 14, RMC: 9, GST: 8 }; // 欄の数．これより少ない行は，検査が合っても読まない（検査は1文字ぶんなので，壊れた行も256回に1回は合う）
const HEX = (c) => (c >= 48 && c <= 57 ? c - 48 : (c |= 32) >= 97 && c <= 102 ? c - 87 : NaN);
/* s[i]からn文字の16進の値．16進でなければNaN */
function hex(s, i, n) {
  let x = 0;
  for (const end = i + n; i < end; i++) x = x * 16 + HEX(s.charCodeAt(i));
  return x;
}
const unquote = (x) => x.replace(/^"|"$/g, '');

/* s[i] の $ か # から始まる文を1つ読む．検査が合わなければ null */
function sentence(s, i) {
  const n = s.length, unicore = s.charCodeAt(i) === 35;
  let j = i + 1, star = false, x = 0, c = 0, low = 255, high = 0;
  for (; j < n; j++) {
    const k = s.charCodeAt(j);
    if (k === 42) { star = true; break; }
    if (k === 36 || k === 35) break; // 次の文の始まり
    x ^= k;
    if (unicore) c = CRC[(c ^ k) & 255] ^ (c >>> 8);
    if (k < low) low = k;
    if (k > high) high = k;
  }
  if (unicore && !star && /^#UNILOGLIST,[^;]*;/i.test(s.slice(i, Math.min(j, i + 200))))
    return { kind: 'rs', name: 'UNILOGLIST', text: s.slice(i, j).trimEnd(), head: [], f: [] }; // 出力の一覧の1行目．検査の値がないことがある（docs/UM982.md）
  if (!star || low < 32 || high > 255) return null;
  const body = s.slice(i + 1, j), sum = hex(s, j + 1, 2);
  if (!unicore) {
    const rs = /^(command|config|devicename),/i.test(body);
    if (sum !== x && !(rs && sum === (x ^ 36))) return null;
    const f = body.split(','), name = f.shift();
    if (!rs && (high > 126 || !shape(name, f))) return null;
    return { kind: rs ? 'rs' : '', name, f, head: null, text: cut(s, i, j + 3) };
  }
  const rs = /^(MODE|UNILOGLIST),/i.test(body), crc = hex(s, j + 1, 8) === c >>> 0;
  if (!crc && !(rs && (sum === x || sum === (x ^ 35)))) return null;
  const semi = body.indexOf(';'), head = (semi < 0 ? body : body.slice(0, semi)).split(',');
  if (!UNAME.test(head[0]) || head.length < 2) return null;
  let f = semi < 0 ? [] : body.slice(semi + 1).split(',');
  if (body.includes('"')) f = f.map(unquote);
  return { kind: rs ? 'rs' : '', name: head[0], f, head, text: cut(s, i, j + (crc ? 9 : 3)) };
}
const cut = (s, i, j) => (i === 0 && j === s.length ? s : s.slice(i, j));
/* NMEAの文の名前と欄の数がおかしくないか */
function shape(name, f) {
  if (!NAME.test(name) || !f.length) return false;
  const type = name.slice(2);
  if (type === 'GSV' || type === 'GSVH') return f.length >= 3 && (f.length - 3) % 4 < 2;
  if (type === 'GGA' && !/^\d?$/.test(f[5])) return false; // 種類が読めないと，「測位なし」と区別できない
  return !(f.length < LEAST[type]);
}
/* 返事には送ったままの命令が入るので，$RESET*55 のように $，#，* が混じることがある．
   行の終わりまでが1つの返事で，OKか，同じ命令をくり返す断りの文のときだけ読む */
function echoed(s, i) {
  const end = s.length - 3, at = s.indexOf(',response:', i);
  if (at < 0 || s[end] !== '*' || !/^\$command,$/i.test(s.slice(i, i + 9))) return null;
  const cmd = s.slice(i + 9, at).toUpperCase(), text = s.slice(at + 10, end).trim();
  if (!cmd || (text !== 'OK' && !text.endsWith(cmd)) || /[\x00-\x1f]|\$command,/i.test(s.slice(i + 1))) return null; // 切れた返事に，次の返事がくっついたものは除く
  if (cmd.lastIndexOf('$') > 0 || (text !== 'OK' && text.slice(0, -cmd.length).includes('$'))) return null; // $が1つ紛れ込んでも検査は合うので，命令の頭のほかの$は化けとみる
  const sum = hex(s, end + 1, 2), x = xor(s, i + 1, end);
  return sum === x || sum === (x ^ 36) ? { kind: 'rs', name: 'command', f: s.slice(i + 9, end).split(','), head: null, text: s.slice(i) } : null;
}

const blank = (c) => c === 32 || (c >= 9 && c <= 13); // 0xA0などは，文字化けかもしれないので消さない
function trim(s) {
  let i = 0, j = s.length;
  while (i < j && blank(s.charCodeAt(i))) i++;
  while (j > i && blank(s.charCodeAt(j - 1))) j--;
  return cut(s, i, j);
}
/* 読めた文と，読めなかった部分（kind:'er'）を，並んでいる順に返す */
function split(s) {
  const parts = [];
  let from = 0, i = 0;
  const junk = (to) => { const text = trim(s.slice(from, to)); if (text) parts.push({ kind: 'er', text }); };
  while (i < s.length) {
    const c = s.charCodeAt(i), p = c === 36 || c === 35 ? sentence(s, i) || (c === 36 ? echoed(s, i) : null) : null;
    if (!p) { i++; continue; }
    if (from < i) junk(i);
    parts.push(p);
    from = i = i + p.text.length;
  }
  if (from < i) junk(i);
  return parts;
}

/* 文の時刻．その日のUTCでのms．分からなければ null */
function timeOf(p) {
  if (p.head) {
    const h = p.head, ms = h[2] === 'GPS' && h[3] !== 'UNKNOWN' ? int(h[5], 0, 7 * DAY - 1) : null, leap = int(h[8], 0, 99);
    return ms === null || leap === null ? null : (ms - leap * 1000 + DAY) % DAY;
  }
  if (p.kind) return null;
  const type = p.name.slice(2);
  return type === 'GGA' || type === 'RMC' || type === 'GST' ? clockTime(p.f[0]) : null;
}
/* '055234.00' → ms．うるう秒の60秒は，次の日の0秒と同じになる */
function clockTime(v) {
  const m = /^([01]\d|2[0-3])([0-5]\d)([0-5]\d|60)(\.\d+)?$/.exec(v);
  return m && (m[3] !== '60' || v.startsWith('2359')) ? ((m[1] * 3600 + m[2] * 60 + +m[3]) * 1000 + Math.round((m[4] || 0) * 1000)) % DAY : null;
}
function lineTime(line) {
  if (line.length > MAXLINE) return null;
  for (const p of split(line)) if (p.kind !== 'er') { const t = timeOf(p); if (t !== null) return t; }
  return null;
}

/* ---- 設定 ---- */
const HZ = [[0, '出さない'], [1, '1 Hz'], [0.2, '5 Hz'], [0.1, '10 Hz'], [0.05, '20 Hz']];
const OUTPUTS = [['GPGGA', '位置', 0.2], ['GPRMC', '速度，日付', 1], ['GPGST', '位置のσ', 1], ['UNIHEADINGA', '方位，ピッチ', 0.1],
  ['GPGSV', '衛星（主）', 1], ['GPGSVH', '衛星（副）', 1], ['AGCA', '増幅度', 1], ['FREQJAMSTATUSA', '妨害電波', 1]];
const BASIC = OUTPUTS.map(([name, , period]) => `${name} ${period}`); // 「基本の出力を始める」で送る
/* 環境設定の「基本の出力」の番号と，1回に出る長さ[バイト]．擬似UM982の行から数えた目安．衛星の2つは，受けている数で変わる */
const ASK = { GPGGA: ['gga', 85], GPRMC: ['rmc', 47], GPGST: ['gst', 57], UNIHEADINGA: ['heading', 152], GPGSV: ['gsv', 603], GPGSVH: ['gsvh', 613], AGCA: ['agc', 79], FREQJAMSTATUSA: ['jam', 85] };
const hertz = (name) => PREFS.get(`out.${ASK[name][0]}`); // 0は，頼まない
/* 「基本の出力を始める」で送る命令．環境設定の値から．「頼まない」ものは入れず，止める命令も送らない */
const basic = () => OUTPUTS.filter(([name]) => hertz(name)).map(([name]) => `${name} ${1 / hertz(name)}`);
/* その出力の量の目安[バイト/秒]と，一番細かい間隔[秒]（何も頼まなければ null） */
const flow = () => {
  const most = Math.max(...OUTPUTS.map(([name]) => hertz(name)));
  return { bytes: OUTPUTS.reduce((sum, [name]) => sum + hertz(name) * ASK[name][1], 0), gap: most ? 1 / most : null };
};
const READ = ['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST']; // 「今の設定を読む」で送る
const SETTINGS = [
  ...OUTPUTS.map(([name, label]) => ({ key: 'OUT.' + name, group: '出力', label, unit: '', type: 'select', options: name === 'FREQJAMSTATUSA' ? HZ.slice(0, 2) : HZ })),
  { key: 'HEADING.LENGTH', group: '方位', label: '基線長', unit: 'cm', type: 'number', min: 0, max: 10000, step: 0.1 },
  { key: 'HEADING.TOL', group: '方位', label: '基線長の許容差', unit: 'cm', type: 'number', min: 0.1, max: 100, step: 0.1 }, // 0は断られるはず（docs/UM982.md）
  { key: 'HEADING.OFFSET', group: '方位', label: '方位の補正', unit: '°', type: 'number', min: -180, max: 180, step: 0.1 },
  { key: 'HEADING.PITCH', group: '方位', label: 'ピッチの補正', unit: '°', type: 'number', min: -90, max: 90, step: 0.1 },
  { key: 'MODE', group: '動作', label: 'モード', unit: '', type: 'select', options: [['ROVER SURVEY', '移動局（測量）'], ['ROVER UAV', '移動局（無人機）'], ['ROVER AUTOMOTIVE', '移動局（車）'], ['BASE TIME 60', '基準局（60秒の平均）']] },
  { key: 'SIGNALGROUP', group: '動作', label: '信号の組', unit: '', type: 'select', options: [['3 6', '3 6'], ['4 5', '4 5']] },
  ...['COM1', 'COM2', 'COM3'].map((key) => ({ key, group: '通信', label: key + 'の速度', unit: 'bps', type: 'read' })),
];
const BY_KEY = Object.fromEntries(SETTINGS.map((s) => [s.key, s]));
/* 命令1つと，それが決める項目．並びは送る順．
   信号の組は，それだけが自動で保存され，再起動する．先に送ると，あとから送る設定が消えない（docs/UM982.md） */
const COMMANDS = [
  { keys: ['SIGNALGROUP'], make: (v) => `CONFIG SIGNALGROUP ${v}` },
  { keys: ['HEADING.LENGTH', 'HEADING.TOL'], make: (a, b) => `CONFIG HEADING LENGTH ${a} ${b}` },
  { keys: ['HEADING.OFFSET', 'HEADING.PITCH'], make: (a, b) => `CONFIG HEADING OFFSET ${a} ${b}` },
  { keys: ['MODE'], make: (v) => `MODE ${v}` },
  ...OUTPUTS.map(([name]) => ({ keys: ['OUT.' + name], make: (v) => (v ? `${name} ${v}` : `UNLOG ${name}`) })),
];
const outKey = (name) => { // GNGGA も GPGGA と同じ項目
  const n = name.toUpperCase(), key = 'OUT.' + (/^G[A-Z](GGA|RMC|GST|GSVH?)$/.test(n) ? 'GP' + n.slice(2) : n);
  return BY_KEY[key] ? key : null;
};
/* 命令の文を {項目:値} にする．設定に関係なければ null．ポートを書いた出力は port も返す */
function parseCommand(text) {
  const w = text.trim().toUpperCase().split(/\s+/), values = {};
  let port = null;
  if (w[0] === 'CONFIG' && w[1] === 'HEADING' && w[2] === 'LENGTH') [values['HEADING.LENGTH'], values['HEADING.TOL']] = [num(w[3]), num(w[4])];
  else if (w[0] === 'CONFIG' && w[1] === 'HEADING' && w[2] === 'OFFSET') [values['HEADING.OFFSET'], values['HEADING.PITCH']] = [num(w[3]), num(w[4])];
  else if (w[0] === 'CONFIG' && w[1] === 'SIGNALGROUP' && w[2]) values.SIGNALGROUP = w.slice(2).join(' ');
  else if (w[0] === 'CONFIG' && /^COM[123]$/.test(w[1]) && w[2]) values[w[1]] = num(w[2]);
  else if (w[0] === 'MODE' && w[1]) values.MODE = w.slice(1).join(' ');
  else if (w[0] === 'UNLOG') {
    if (/^COM\d$/.test(w[1])) port = w.splice(1, 1)[0];
    if (!w[1]) OUTPUTS.forEach(([name]) => (values['OUT.' + name] = 0));
    else if (outKey(w[1])) values[outKey(w[1])] = 0;
  } else if (outKey(w[0])) {
    if (/^COM\d$/.test(w[1])) port = w.splice(1, 1)[0];
    if (num(w[1], 0.05, 3600) != null) values[outKey(w[0])] = num(w[1]);
  }
  for (const k of Object.keys(values)) if (values[k] == null) delete values[k];
  return Object.keys(values).length ? { values, port } : null;
}
/* その命令で変わる項目．ONCHANGEDやFIXLENGTHのように値を読み取れない書き方でも，基板の設定は変わっている．
   LOGとUNLOGALLは，マニュアルにないが実機が受ける（docs/UM982.md） */
function touched(text) {
  const w = text.trim().toUpperCase().split(/\s+/), p = parseCommand(text), keys = p ? Object.keys(p.values) : [];
  if (w[0] === 'CONFIG' && w[1] === 'HEADING' && w[2] && w[2] !== 'RELIABILITY') keys.push(...(w[2] === 'OFFSET' ? ['HEADING.OFFSET', 'HEADING.PITCH'] : ['HEADING.LENGTH', 'HEADING.TOL']));
  if (w[0] === 'UNLOGALL') keys.push(...OUTPUTS.map(([name]) => 'OUT.' + name));
  const out = outKey((w[0] === 'LOG' ? w[/^COM\d$/.test(w[1]) ? 2 : 1] : w[0]) || '');
  if (out) keys.push(out);
  return keys;
}
const known = (v) => v !== undefined && v !== null && v !== '';
const values = (cfg) => Object.fromEntries(Object.entries(cfg).map(([k, x]) => [k, x.value]));
/* nowからnextへ変える命令．needは，組になる相手の値が分からず命令を作れない項目 */
function commands(now, next) {
  const list = [], need = [];
  for (const { keys, make } of COMMANDS) {
    if (!keys.some((k) => known(next[k]) && next[k] !== now[k])) continue;
    const v = keys.map((k) => (known(next[k]) ? next[k] : now[k]));
    const lack = keys.filter((_, i) => !known(v[i]));
    if (lack.length) need.push(...lack);
    else list.push(make(...v));
  }
  return { list, need };
}
function valid(key, v) {
  const s = BY_KEY[key];
  if (!s || s.type === 'read') return false;
  if (s.type === 'number') return typeof v === 'number' && v >= s.min && v <= s.max;
  if (key.startsWith('OUT.')) return v === 0 || (typeof v === 'number' && v >= 0.05 && v <= 3600);
  if (key === 'SIGNALGROUP') return /^\d+ \d+$/.test(v);
  return /^(ROVER|BASE)\b[\w .+-]*$/.test(v);
}
/* 基板から読めた値として，ありうるか．検査が1文字ぶんなので，115200が11520000に化けても合うことがある */
const sane = (key, v) => {
  const s = BY_KEY[key];
  return s.type === 'number' ? v === 0 || (v >= s.min && v <= s.max) : s.type === 'read' ? v >= 9600 && v <= 921600 : true;
};
const FILE_HEAD = '# UM-center 設定';
function exportConfig(v) {
  return [FILE_HEAD, ...commands({}, v).list].join('\r\n') + '\r\n';
}
function importConfig(text) {
  const out = { values: {}, ignored: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); // 先頭のBOMも消える
    if (!line || line[0] === '#') continue;
    const p = parseCommand(line), all = p && Object.entries(p.values);
    if (p && !p.port && !/^UNLOG$/i.test(line) && all.every(([k, v]) => valid(k, v))) Object.assign(out.values, p.values);
    else out.ignored.push(line);
  }
  return out;
}
const DANGER = [ // 名前，形，再起動するか，何が起きるか
  ['FRESET', /^\$?FRESET\b/, true, '保存した設定と衛星の情報をすべて消し，再起動する．通信速度は115200に戻る'],
  ['RESET', /^\$?RESET\b/, true, '再起動する．保存していない設定が消える'],
  ['SAVECONFIG', /^\$?SAVECONFIG\b/, false, '今の設定の全部を基板に保存する．前に保存した内容は上書きされる'],
  ['CONFIG SIGNALGROUP', /^\$?CONFIG SIGNALGROUP\b/, true, '信号の組を変える．基板は信号の組だけを自動で保存し，再起動する．保存していないほかの設定は消える'],
];
function danger(cmd) {
  for (const one of cmd.toUpperCase().split(/[\r\n]+/)) { // 改行で2つ以上つないであっても見つける
    const s = one.trim().replace(/\s+/g, ' '), hit = DANGER.find(([, re]) => re.test(s));
    if (hit) return { name: hit[0], text: hit[3], restart: hit[2] };
  }
  return null;
}

/* ---- 受信 ---- */
const LAT = [/^(\d\d)(\d\d(?:\.\d*)?)$/, 90, 'N', 'S'], LON = [/^(\d{3})(\d\d(?:\.\d*)?)$/, 180, 'E', 'W'];
/* ddmm.mmmm → 度．南と西は負．桁の数が違うものは読まない（1桁落ちると，別の場所になる） */
function degrees(v, side, [form, max, plus, minus]) {
  const m = form.exec(v);
  if (!m || !(m[2] < 60) || (side !== plus && side !== minus)) return null;
  const d = +m[1] + m[2] / 60;
  return d > max ? null : side === minus && d ? -d : d;
}
const signal = (f) => (f.length % 4 === 0 ? f[f.length - 1] : ''); // GSVの信号ID．古い形の行にはない
const COLUMNS = [ // CSVの列．[rowsの欄, 列名, 小数の桁, 単位を替えられるものの種類（units.js）]
  ['utc', 'UTC', undefined, 'time'], ['q', '解（0なし 1単独 2DGNSS 4Fix 5Float）', 0], ['lat', '緯度 [°]', 9], ['lon', '経度 [°]', 9], ['alt', '標高 [m]', 4, 'height'],
  ['n', '使用衛星 [機]', 0], ['hdop', 'HDOP', 2], ['sn', '緯度σ [m]', 4, 'length'], ['se', '経度σ [m]', 4, 'length'], ['su', '標高σ [m]', 4, 'height'],
  ['v', '対地速度 [m/s]', 3, 'speed'], ['crs', '進路 [°]', 2, 'heading'], ['age', '補正の古さ [s]', 1],
  ['hdg', '方位 [°]', 4, 'heading'], ['pitch', 'ピッチ [°]', 4], ['hs', '方位σ [°]', 4], ['ps', 'ピッチσ [°]', 4], ['len', '基線長 [m]', 4, 'length'], ['type', '方位の解'],
  ['cm', '主 平均受信強度 [dB-Hz]', 1], ['cs', '副 平均受信強度 [dB-Hz]', 1],
  ['date', '日付（UTC）', undefined, 'date'],
];
const LIST_ROW = /^<?\s*([A-Z]\w+)\s+(COM\d)\s+([\d.]+|ON[A-Z]+)$/i, LIST_COUNT = /^<?\s*(\d{1,3})$/; // <とONCHANGEDは推測の形
/* 命令LOGLISTの返事の1行目．今つないでいるポートが入る．検査の値がないので，形が全部そろったものだけを読む */
const LOGLIST = /^<LOGLIST\s+(COM[123])\s+\d+\s+[\d.]+\s+[A-Z]+\s+\d+\s+[\d.]+\s+-?\d+\s+\d+\s+\d+$/;

const period = (a) => (a.length < 2 ? 0 : (a[a.length - 1] - a[0]) / (a.length - 1)); // 平均の周期[ms]
const pause = (ms) => Math.max(STALE, 2.5 * ms); // これだけあいたら，止まったとみなす[ms]
const keep = (a, max) => { if (a.length > max) a.splice(0, a.length - max); return a; }; // 新しい方からmax個だけ残す
/* CSVの1行．はじめから全部の欄を作っておくと，速くて小さい */
const newRow = (utc) => ({ utc, q: undefined, lat: undefined, lon: undefined, alt: undefined, ell: undefined, n: undefined, hdop: undefined, sn: undefined, se: undefined, su: undefined,
  v: undefined, crs: undefined, age: undefined, hdg: undefined, pitch: undefined, hs: undefined, ps: undefined, len: undefined, type: undefined, cm: undefined, cs: undefined, date: undefined });

class Rx {
  constructor({ maxRows = 72000, maxRaw = MAXRAW, maxPos = MAXPOS } = {}) {
    Object.assign(this, { maxRows, maxRaw, maxPos });
    this._seq = 0;
    this.reset();
  }
  reset() {
    Object.assign(this, { last: null, _from: null, gga: null, ell: null, rmc: null, gst: null, hdg: null, agc: null, jam: null, ver: null, port: null,
      msgs: Object.create(null), cfg: {}, replies: [], _raw: [], _rows: [], _rowT: [], _sats: { m: new Map(), s: new Map() }, _list: null, _clocks: [], _types: new Map() });
    this.clear();
  }
  /* 途切れてつなぎ直したとき．別の基板かもしれないので，基板の中身だけを忘れる */
  renew() { Object.assign(this, { last: null, cfg: {}, ver: null, port: null, _list: null }); }
  /* 「統計を消去」．今の値，設定，CSVの行は残す */
  clear() {
    Object.assign(this, { lines: 0, bad: 0, bytes: 0, _pos: [], _ell: [], _first: {}, _series: {}, _win: new Uint8Array(WINDOW) });
  }
  /* 余分にたまった分は，読むときに捨てる */
  get raw() { return keep(this._raw, this.maxRaw); }
  get pos() { return keep(this._pos, this.maxPos); }
  /* posの高さを，key（標高の alt か，楕円体高の ell）で選んだもの．どちらでも alt の名前で返す */
  positions(key) {
    const { pos } = this, d = this._ell.length - pos.length;
    return key === 'ell' ? pos.map((p, i) => ({ ...p, alt: this._ell[d + i] })) : pos;
  }
  /* 「統計を消去」のあとの，はじめの位置．古い点を捨てても変わらない．okは，使う解の種類を選ぶ関数 */
  first(ok = () => true) { return Object.entries(this._first).filter(([q]) => ok(+q)).map(([, p]) => p).sort((a, b) => a.t - b.t)[0] || null; }
  get rows() { this._oldRows(); return this._rows; }
  note(kind, text, t) {
    this._raw.push({ seq: ++this._seq, kind, text, t });
    if (this._raw.length > this.maxRaw + SLACK) keep(this._raw, this.maxRaw);
  }
  feed(line, t) {
    const s = trim(line);
    if (!s) return null;
    this.bytes += line.length + 2;
    let name = null, broken = 0;
    const parts = s.length > MAXLINE ? [{ kind: 'er', text: s.slice(0, MAXLINE) }] : this._listRow(s, t) || split(s);
    for (const p of parts) {
      this.note(p.kind, p.text, t);
      if (p.kind === 'er') { broken = 1; continue; }
      if (this.last === null || t - this.last >= STALE) this._from = t; // 受信が始まった，または途切れて戻った時刻
      this.last = t;
      name = p.name;
      if (p.kind === 'rs') this._reply(p, t);
      else this._message(p, t);
    }
    this._win[this.lines++ % WINDOW] = broken; // 新しい3000行の輪
    this.bad += broken;
    return name;
  }
  badRate() {
    const n = Math.min(this.lines, PREFS.get('diag.badLines'));
    let bad = 0;
    for (let i = this.lines - n; i < this.lines; i++) bad += this._win[i % WINDOW];
    return n ? bad / n : 0;
  }
  fresh(x, t) { return x && t - x.t < STALE ? x : null; }
  rate(name, t) {
    const m = this.msgs[name], ms = m ? period(m.t) : 0;
    return ms > 0 && t - m.last < pause(ms) ? 1000 / ms : 0;
  }
  /* 受信元の時刻tを，その日のUTCのmsに直す．時刻の決まった行がまだなければ null */
  utc(t) {
    const c = this._clocks.findLast((x) => x.t <= t) || this._clocks[0];
    return c ? (((t + c.off) % DAY) + DAY) % DAY : null;
  }
  live(ant, t) {
    const order = (o) => SYS.findIndex(([c]) => c === o.sys) + 1 || 9;
    return [...this._sats[ant]].filter(([, o]) => t - o.t < SAT_STALE && o.cn > 0)
      .sort(([a, x], [b, y]) => order(x) - order(y) || x.id - y.id || (a < b ? -1 : 1));
  }
  avg(ant, t) {
    let n = 0, sum = 0;
    for (const o of this._sats[ant].values()) if (t - o.t < SAT_STALE && o.cn > 0) { n++; sum += o.cn; }
    return n ? sum / n : null;
  }
  series(key) {
    const a = this._series[key];
    return a ? this._drop(a) : [];
  }

  /* ---- ここから下は，外から呼ばない ---- */
  _add(key, t, v) {
    const a = this._series[key] || (this._series[key] = []), last = a[a.length - 1];
    if (last && t - last[0] >= STALE && last[1] != null) a.push([t, null]);
    a.push([t, v]);
    if (t - a[0][0] > SERIES_MS * 1.1) this._drop(a);
  }
  /* 最後の点から600秒より前を捨てる */
  _drop(a) {
    const from = a[a.length - 1][0] - SERIES_MS;
    let i = 0;
    while (a[i][0] < from) i++;
    if (i) a.splice(0, i);
    return a;
  }
  /* 受信元の時計とUTCの差．続いている間は最新の差に直し，1秒を超えて飛んだら新しい区切りにする．0時をまたいでも続き */
  _sync(t, utc) {
    const c = this._clocks[this._clocks.length - 1];
    let d = c ? utc - t - c.off : Infinity;
    if (c) d -= Math.round(d / DAY) * DAY;
    if (Math.abs(d) <= 1000) c.off += d;
    else if (this._clocks.push({ t, off: utc - t }) > 1000) this._clocks.shift();
  }
  /* CSVの，同じUTCの行．なければ足す．900 ms以上前に届いた行は別の行（うるう秒の1秒は，次の日の0秒と同じ時刻になる） */
  _row(utc, t) {
    const a = this._rows, b = this._rowT;
    if (utc === null) return {};
    for (let i = a.length - 1; i >= 0 && t - b[i] < 900; i--) if (a[i].utc === utc) return a[i];
    const row = newRow(utc);
    a.push(row);
    b.push(t);
    if (a.length > this.maxRows + SLACK) this._oldRows();
    return row;
  }
  _oldRows() { for (const a of [this._rows, this._rowT]) keep(a, this.maxRows); }
  _message(p, t) {
    const { name, f, head } = p, m = this.msgs[name] || (this.msgs[name] = { kind: head ? 'uni' : 'nmea', n: 0, t: [], f: [], last: null });
    m.n++;
    m.f = f;
    m.last = t;
    const type = head ? name : name.slice(2), gsv = !head && (type === 'GSV' || type === 'GSVH');
    // GSVは，組の1つ目だけを数える．同じ周期に信号IDごとの組が続いても1回
    let count = !gsv || f[1] === '1';
    if (gsv && count) {
      const sig = signal(f), seen = m.sig || (m.sig = new Set());
      count = !seen.size || seen.has(sig);
      if (count) seen.clear();
      seen.add(sig);
    }
    if (count) {
      if (m.t.length > 1 && t - m.t[m.t.length - 1] >= pause(period(m.t))) m.t = []; // 止まったあとは数え直す
      else if (m.t.length === 2 && m.t[1] - m.t[0] >= pause(t - m.t[1])) m.t.shift(); // 1回だけ届いて止まっていた分
      m.t.push(t);
      while (m.t.length > 12 && (t - m.t[0] > 2000 || m.t.length > 60)) m.t.shift(); // 12回か2秒ぶんの，多い方でならす
    }
    const utc = timeOf(p);
    if (utc !== null) this._sync(t, utc);
    if (gsv) {
      const talker = name.slice(0, 2);
      if (TALKER[talker] || m.n > 1) this._gsv(talker, type === 'GSVH' ? 's' : 'm', f, t); // 知らない衛星系は，続けて届くまで使わない．化けた行の検査が，偶然合うことがある
    } else if (!head) {
      if (type === 'GGA') this._gga(f, t, utc);
      else if (type === 'RMC') this._rmc(f, t, utc);
      else if (type === 'GST') this._gst(f, t, utc);
    } else if (name === 'UNIHEADINGA') this._heading(f, t, utc);
    else if (name === 'AGCA') this.agc = { t, m: [0, 1, 2].map((i) => num(f[i], 0)), s: [5, 6, 7].map((i) => num(f[i], 0)) };
    else if (name === 'FREQJAMSTATUSA') this.jam = { t, r: [1, 3, 5].map((i) => num(f[i], 0, 255)), f: [2, 4, 6].map((i) => num(f[i])) };
    else if (name === 'VERSIONA' || name === 'VERSION') this.ver = { t, model: f[0] || null, fw: f[1] || null, date: f[5] || null, sim: /^SIM/.test(f[1]) };
  }
  _gga(f, t, utc) {
    const q = int(f[5], 0, 8) || 0, is = (v) => (q ? v : null);
    const lat = is(degrees(f[1], f[2], LAT)), lon = is(degrees(f[3], f[4], LON)), n = int(f[6], 0), hdop = is(num(f[7], 0)), alt = is(num(f[8])), geo = is(num(f[10])), age = num(f[12], 0);
    this.gga = { t, utc: utc === null ? null : f[0], lat, lon, q, n, hdop, alt, age, stn: f[13] || null };
    const ell = this.ell = alt === null || geo === null ? null : alt + geo; // このggaの楕円体高．標高＋ジオイド高．どちらかが届かなければ，ない（標高で代わりにしない）
    this._add('alt', t, alt);
    this._add('ell', t, ell);
    this._add('q', t, q);
    this._add('age', t, age);
    if (lat !== null && lon !== null) {
      this._pos.push({ t, lat, lon, alt, q });
      this._first[q] ||= { t, lat, lon }; // 解の種類ごとの，はじめの点
      this._ell.push(ell);
      for (const a of [this._pos, this._ell]) if (a.length > this.maxPos + SLACK) keep(a, this.maxPos);
    }
    const r = this._row(utc, t);
    r.q = q; r.lat = lat; r.lon = lon; r.alt = alt; r.ell = ell; r.n = n; r.hdop = hdop; r.age = age;
  }
  _rmc(f, t, utc) {
    const ok = f[1] === 'A', kt = ok ? num(f[6], 0) : null, ms = kt === null ? null : kt * (1852 / 3600), crs = ok ? circle(f[7]) : null;
    this.rmc = { t, kt, ms, crs, date: /^\d{6}$/.test(f[8]) ? f[8] : null };
    if (!ok) return;
    const r = this._row(utc, t);
    r.v = ms; r.crs = crs;
    r.date = dayOf(f[8], utc < 1000 && f[0].startsWith('2359') ? DAY : 0); // 23:59:60は，次の日の0秒と同じ時刻
  }
  _gst(f, t, utc) {
    const lat = num(f[5], 0), lon = num(f[6], 0), alt = num(f[7], 0), h = lat === null || lon === null ? null : Math.sqrt(lat * lat + lon * lon);
    this.gst = { t, lat, lon, alt, h };
    this._add('sh', t, h);
    if (h === null) return;
    const r = this._row(utc, t);
    r.sn = lat; r.se = lon; r.su = alt;
  }
  _heading(f, t, utc) {
    let len = num(f[2], 0), hdg = circle(f[3]), pitch = num(f[4], -90, 90), hs = num(f[6], 0), ps = num(f[7], 0);
    // 解があっても，読めない欄が1つでもあれば使わない
    const ok = f[0] === 'SOL_COMPUTED' && f[1] !== 'NONE' && hs > 0 && len !== null && hdg !== null && pitch !== null && ps !== null;
    if (!ok) len = hdg = pitch = hs = ps = null;
    const type = this._name(f[1]);
    this.hdg = { t, sol: f[0] || null, type, len, hdg, pitch, hs, ps, stn: f[8] || null, trk: int(f[9], 0), used: int(f[10], 0), ok };
    this._add('hdg', t, hdg);
    this._add('pitch', t, pitch);
    this._add('hs', t, hs);
    this._add('ps', t, ps);
    this._add('len', t, len);
    const r = this._row(utc, t);
    r.type = type; r.hdg = hdg; r.pitch = pitch; r.hs = hs; r.ps = ps; r.len = len;
  }
  /* 同じ文字列を1つにまとめる．行から切り出したままだと，CSVの行ごとに元の行が残る */
  _name(v) {
    if (!v) return null;
    if (!this._types.has(v) && this._types.size < 100) this._types.set(v, v);
    return this._types.get(v) || v;
  }
  _gsv(talker, ant, f, t) {
    const sys = TALKER[talker] || talker, sig = signal(f), sats = this._sats[ant];
    for (let i = 3; i + 4 <= f.length; i += 4) {
      const id = f[i];
      if (!/^\d{1,3}$/.test(id) || !+id) continue;
      const key = sys + id.padStart(2, '0');
      let o = sats.get(key);
      if (!o) sats.set(key, o = { sys, id: +id, el: null, az: null, cn: null, t, sig: new Map() });
      o.el = num(f[i + 1], -90, 90);
      o.az = circle(f[i + 2]);
      o.t = t;
      o.sig.set(sig, { cn: num(f[i + 3], 0, 99), t });
      o.cn = null; // 信号のうち一番強いもの．0は受けていない
      for (const x of o.sig.values()) if (t - x.t < SAT_STALE && x.cn > o.cn) o.cn = x.cn;
    }
    // 1つの周期で何行も届くので，150 ms以内に続けて届いた分は同じ点を書き直す
    const key = ant === 'm' ? 'cm' : 'cs', a = this._series[key], last = a && a[a.length - 1], v = this.avg(ant, t);
    if (last && t - last[0] < 150) last[1] = v;
    else this._add(key, t, v);
    const row = this._rows.length - 1;
    if (row >= 0 && t - this._rowT[row] < STALE) this._rows[row][key] = v;
  }

  /* 出力の一覧（UNILOGLIST）の2行目から先と，LOGLISTの全部の行．検査の値がない */
  _listRow(s, t) {
    const l = this._list, first = LOGLIST.exec(s);
    if (first) return [{ kind: 'rs', name: 'LOGLIST', text: s, head: null, f: [first[1]] }];
    if (!l || t - l.t > 2000 || !(LIST_ROW.test(s) || (l.count === null && LIST_COUNT.test(s)))) return null;
    return [{ kind: 'rs', name: 'UNILOGLIST', text: s, head: null, f: [s] }];
  }
  _set(vals, raw, t) {
    for (const [key, value] of Object.entries(vals)) this.cfg[key] = { value, t, raw };
  }
  _reply(p, t) {
    const name = p.name.toUpperCase();
    if (name === 'COMMAND') {
      const m = /^command,(.*),response:?\s*(.*)$/i.exec(p.text.slice(1, p.text.lastIndexOf('*')));
      if (!m) return;
      const [, cmd, text] = m, ok = /^OK$/i.test(text.trim());
      this.replies.push({ t, cmd, ok, text: text.trim() });
      if (this.replies.length > MAXREPLY) this.replies.shift();
      if (!ok) return;
      // 変わったはずの項目は，読み直すまで分からないことにする
      const d = danger(cmd);
      if (d && d.restart) this.cfg = {};
      else for (const k of touched(cmd.replace(/^\$|\*[0-9A-F]{2}$/gi, ''))) delete this.cfg[k]; // $GPGGA 1*XX の形で送ることもできる
    } else if (name === 'DEVICENAME') {
      this.port = (p.f[0] || '').toUpperCase() || null;
      this.cfg = {};
      this.ver = null; // 別の基板に差し替わったのかもしれない
    } else if (name === 'CONFIG' || name === 'MODE') {
      const text = name === 'MODE' ? p.f[0] : p.f.slice(1).join(','), c = text && parseCommand(text);
      if (text) for (const k of touched(text)) delete this.cfg[k]; // FIXLENGTHのように値のない行と，ありえない値のとき，前の値を残さない
      if (!c) return;
      for (const [k, v] of Object.entries(c.values)) if (!sane(k, v)) delete c.values[k];
      this._set(c.values, p.text, t);
    } else if (name === 'LOGLIST') {
      if (this.port !== p.f[0]) for (const [name] of OUTPUTS) delete this.cfg['OUT.' + name]; // ほかのポートの値だった
      this.port = p.f[0];
      this._list = { t, count: null, rows: [] };
    } else if (name === 'UNILOGLIST') {
      if (p.head) { this._list = { t, count: null, rows: [] }; return; }
      const l = this._list, row = LIST_ROW.exec(p.f[0]);
      if (row) l.rows.push({ key: outKey(row[1]), port: row[2].toUpperCase(), period: num(row[3], 0.01, 3600), raw: p.f[0] });
      else l.count = +LIST_COUNT.exec(p.f[0])[1];
      if (l.count === null || l.rows.length < l.count) return;
      if (l.rows.length === l.count) this._outputs(l.rows, t);
      else for (const [name] of OUTPUTS) delete this.cfg['OUT.' + name]; // 数より多く届いた．数の行が化けている
    }
  }
  /* 数がそろった出力の一覧．どのポートにつないでいるか決められなければ，3つのポートで同じ値のものだけを入れる */
  _outputs(rows, t) {
    const ports = [...new Set(rows.map((r) => r.port))], port = this.port || (ports.length === 1 ? ports[0] : null), sure = port || !rows.length;
    for (const [name] of OUTPUTS) {
      const key = 'OUT.' + name, of = (p) => rows.find((x) => x.key === key && x.port === p), r = of(port || ports[0]);
      const same = sure || (ports.length === 3 && ports.every((p) => of(p)?.period === r?.period));
      if (!same || (r && r.period === null)) delete this.cfg[key]; // 周期が数でないものも入れない
      else this._set({ [key]: r ? r.period : 0 }, r ? r.raw : '', t);
    }
  }
}

/* ---- CSV ---- */
/* 'ddmmyy' → その日の0時．なければ undefined */
function dayOf(v, more) {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(v), at = m ? Date.UTC(2000 + +m[3], m[2] - 1, +m[1]) : NaN;
  return m && new Date(at).getUTCDate() === +m[1] ? at + more : undefined;
}
/* 行ごとの日付（UTCのその日の0時．決められなければ null）．RMCの日付から前と後ろへ広げ，0時をまたいだら1日ずらす．前からと後ろからで違えば，決められない */
function days(rows) {
  const spread = (from, to, by) => {
    const out = [];
    for (let i = from, day = null; i !== to; i += by) {
      if (day !== null) day -= Math.round((rows[i].utc - rows[i - by].utc) / DAY) * DAY;
      out[i] = day = rows[i].date ?? day;
    }
    return out;
  };
  const a = spread(0, rows.length, 1), b = spread(rows.length - 1, -1, -1);
  return rows.map((_, i) => { const day = a[i] ?? b[i]; return day === null || day !== (b[i] ?? day) ? null : day; });
}
const { cell, hms } = UNITS;
/* 先頭のBOMは，Excelで日本語が化けないようにするため */
const csv = (rows) => UNITS.forCsv(() => {
  const sep = UNITS.separator(), columns = PREFS.get('csv.cols').map((id) => COLUMNS.find(([key]) => key === id));
  const lines = [columns.map(([, label, , kind]) => cell(UNITS.column(kind, label), undefined, sep))], date = days(rows), height = UNITS.heightKey();
  for (const [i, r] of rows.entries()) lines.push(columns.map(([key, , digits, kind]) => {
    if (kind === 'time') return UNITS.time(r.utc, 3);
    if (kind === 'date') return date[i] === null ? '' : UNITS.date(date[i], r.utc); // 日本時間の日付は，その行の時刻で決まる
    return kind ? UNITS.value(kind, r[key === 'alt' ? height : key], digits) : cell(r[key], digits, sep);
  }));
  return '\ufeff' + lines.map((a) => a.join(sep)).join('\r\n') + '\r\n';
});

/* ---- 診断．しきい値は仮（docs/SPEC.md） ---- */
/* 単位は，比べる値と同じ（m，割合）．環境設定で変わるので，写しておかずに，使うときに読む */
const TH = {
  get cn() { return PREFS.get('diag.cnMain'); }, get cnSub() { return PREFS.get('diag.cnSub'); }, get sat() { return PREFS.get('diag.satMain'); }, get satSub() { return PREFS.get('diag.satSub'); },
  get hs() { return PREFS.get('diag.sigma'); }, get len() { return Math.round(PREFS.get('diag.len') * 100) / 1e4; }, get bad() { return PREFS.get('diag.bad') / 100; }, get age() { return PREFS.get('diag.age'); } };
const RANK = { 1: 1, 2: 2, 5: 3, 4: 4 }, NEED = { any: 0, dgnss: 2, float: 3, fix: 4 }; // 解の種類の細かさの順．ほかの種類は0
const reach = (q, need) => (RANK[q] || 0) >= NEED[need]; // 解の種類qが，needに届いているか
const USE = { main: 'diag.useMain', fix: 'diag.useFix', sub: 'diag.useSub', heading: 'diag.useHeading', corr: 'diag.useCorr' }; // 通信は外せない．外すと「受信なし」が隠れる
const TITLES = { link: '通信', main: '主アンテナ', fix: '測位', sub: '副アンテナ', heading: '方位', corr: '補正データ' };

/* 基線長の差[m]．受信機の計算値 − ツールバーの値．0.1 mmに丸めてから比べる（小数の誤差で境目がずれるため） */
function baseDiff(h, base) {
  if (!h || !h.ok || h.len == null || base == null) return null;
  const diff = Math.round((h.len - base) * 1e4) / 1e4;
  return { diff, over: Math.abs(diff) > TH.len };
}

/* 届いた補正データが古いか（補正データの枠）．解に使われている補正の古さ（TH.age）とは別．ageは最後に届いてからの秒 */
const lateCorr = (state, age) => { const most = PREFS.get('corr.old'); return most > 0 && state === 'open' && age != null && age > most; };
/* 見ない項目は，全部を計算してから「対象外」に替える．方位の処置が，主アンテナの結果を使うため */
const diagnose = (rx, at) => check(rx, at).map((r) => (USE[r.key] && !PREFS.get(USE[r.key]) ? { ...r, st: 'off', text: '対象外', fix: null, note: null } : r));
function check(rx, { now, state, since = null, base = null, corr = null, ended = false }) {
  const out = [];
  const add = (key, st, text = '', fix = null, note = null) =>
    out.push({ key, title: TITLES[key], st, text, fix, note: note && `${TITLES[key]}：${note}` });
  const rest = (text) => { for (const key of Object.keys(TITLES)) if (!out.some((r) => r.key === key)) add(key, 'off', text); return out; };

  if (state === 'lost') { add('link', 'bad', '切断', 'ケーブル，電源', '切断'); return rest(); }
  if (state === 'opening') { add('link', 'off', '接続中'); return rest(); }
  if (state !== 'open') {
    if (ended) add('link', 'off', '再生終了'); else add('link', 'off', '未接続', 'ポートと通信速度，接続');
    return rest();
  }
  const from = rx.last ?? since;
  if (from === null || now - from >= PREFS.get('diag.silent') * 1000) {
    const { ver } = rx, talks = ver && ver.t >= rx._from && !Object.entries(rx.msgs).some(([name, m]) => m.last >= rx._from && !name.startsWith('VERSION'));
    add('link', 'bad', '受信なし', talks ? '基本の出力' : '出力の設定，通信速度，ケーブル，電源', '受信なし'); // 版の返事だけが届いたなら，通信速度とケーブルは合っている
    return rest();
  }
  if (rx.last === null) { add('link', 'off', '受信待ち'); return rest(); }
  const br = rx.badRate();
  if (br > TH.bad) add('link', 'warn', `文字化け ${(br * 100).toFixed(1)}%`, '通信速度，ケーブル，出力の量', '文字化け');
  else add('link', 'ok', `${rx.bad} / ${rx.lines}`);
  if (now - rx.last >= STALE) return rest('受信待ち'); // 受信なしとみなす時間を3秒より長くしたとき．値はもう古いので，「衛星なし」などを先に出さない

  // 受信が始まったばかりで，まだ届いていない項目は，悪いと言わない
  const soon = (ms) => now - rx._from < ms, wait = (key) => add(key, 'off', '受信待ち');
  const antenna = (key, ant, cmd, least, few) => {
    const n = rx.live(ant, now).length, v = rx.avg(ant, now), name = TITLES[key];
    if (!n && soon(SAT_STALE) && !Object.entries(rx.msgs).some(([m, x]) => m.endsWith(cmd.slice(2)) && x.last >= rx._from)) return wait(key);
    if (!n) return add(key, 'bad', '衛星なし', `${name}の接続，給電，${cmd}の出力`, '衛星なし');
    const text = `${n} 機　${UNITS.cn(v)} dB-Hz`, fix = `${name}の接続，上空の見通し`;
    if (v < least) add(key, 'warn', text, fix, '受信が弱い');
    else if (n < few) add(key, 'warn', text, fix, '衛星が少ない');
    else add(key, 'ok', text);
  };
  antenna('main', 'm', 'GPGSV', TH.cn, TH.sat);
  const g = rx.fresh(rx.gga, now);
  if (!g && soon(STALE)) wait('fix');
  else if (!g) add('fix', 'warn', 'GGAなし', '基本の出力', 'GGAなし');
  else if (!g.q) add('fix', 'bad', '測位なし', '主アンテナの接続，上空の見通し', '測位なし');
  else if (!reach(g.q, PREFS.get('diag.fixLevel'))) add('fix', 'warn', QUAL[g.q], '補正データ，上空の見通し', '解の種類');
  else add('fix', 'ok', QUAL[g.q]);
  antenna('sub', 's', 'GPGSVH', TH.cnSub, TH.satSub);

  const h = rx.fresh(rx.hdg, now), gap = baseDiff(h, base);
  if (!h && soon(STALE)) wait('heading');
  else if (!h) add('heading', 'warn', 'UNIHEADINGAなし', '基本の出力', 'UNIHEADINGAなし');
  else if (!h.ok) add('heading', 'bad', h.sol === 'INSUFFICIENT_OBS' ? '解なし　観測不足' : '解なし', `${TITLES[out[1].st === 'bad' && !(g && g.q) ? 'main' : 'sub']}の接続，上空の見通し`, '解なし');
  else if (gap && gap.over) add('heading', 'warn', `基線長 ${gap.diff > 0 ? '+' : ''}${(gap.diff * 100).toFixed(1)} cm`, '巻尺の値，両アンテナの受信', '基線長の差');
  else if (PREFS.get('diag.headingInt') && !/_INT$/.test(h.type)) add('heading', 'warn', '整数解なし', '両アンテナの受信，基線長の設定', '整数解なし');
  else if (h.hs > TH.hs) add('heading', 'warn', `σ ${UNITS.sigma(h.hs)}°`, '両アンテナの受信，基線長の設定', 'σが大きい');
  else add('heading', 'ok', `${UNITS.heading(h.hdg)}°　σ ${UNITS.sigma(h.hs)}°`);

  const link = corr ? corr.state : 'closed', source = `補正データの接続先${corr && corr.kind === 'ntrip' ? '，位置の送信間隔' : ''}`;
  if (link === 'lost') add('corr', 'bad', '切断', '補正データの接続先，ネット接続', '切断');
  else if (g && [2, 4, 5].includes(g.q)) {
    // 受信機は，補正が止まっても10分ほど解を出し続ける
    const text = g.age == null ? '' : `${g.age.toFixed(1)} s`, age = g.age ?? (link === 'open' ? corr.age : 0);
    if (age > TH.age) add('corr', 'warn', text || '受信待ち', source, '古い');
    else add('corr', 'ok', text);
  } else if (link === 'open' && corr.kind === 'ntrip' && corr.gga && !corr.bytes && !(g && g.q)) add('corr', 'warn', '位置待ち', '測位の処置', '位置待ち'); // 基準点を作る配信局は，位置を1つ受け取るまで流さない
  else if (link === 'open' && (corr.bytes === 0 || corr.rate === 0)) add('corr', 'warn', '受信待ち', source, '受信待ち');
  else if (link === 'open' && corr.rtcm === false) add('corr', 'warn', 'RTCMなし', corr.kind === 'serial' ? '通信速度，データの形式' : 'データの形式', 'RTCMなし');
  else if (link === 'open') add('corr', 'warn', '解に未使用', '基準局との距離，RTCMの種類，上空の見通し', '解に未使用');
  else add('corr', 'off', link === 'connecting' ? '接続中' : '');
  return out;
}

/* ---- デモ．擬似UM982と同じ書式の偽データ ---- */
const SCENARIOS = ['ok', 'weak', 'noslave', 'noant', 'garbage', 'cut', 'mute', 'rtk'];
const FACTORY = { MODE: 'ROVER SURVEY', SIGNALGROUP: '3 6', COM1: 115200, COM2: 115200, COM3: 115200, 'HEADING.OFFSET': 0, 'HEADING.PITCH': 0 };
class Demo {
  constructor({ start = Date.now() } = {}) {
    let s = 7;
    this._r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    this._sat = [];
    for (const [t, ids] of [['GP', [2, 5, 7, 13, 15, 18, 20, 29, 30]], ['GL', [66, 67, 76, 77, 82]], ['GA', [3, 8, 13, 15, 21, 27]], ['GB', [6, 9, 16, 21, 22, 26, 36, 39]], ['GQ', [2, 3, 7]]])
      for (const id of ids) this._sat.push({ t, id, el: t === 'GQ' ? 45 + this._r() * 35 : 12 + 58 * this._r() ** 1.4, az: this._r() * 360, off: this._r() * 5 - 2.5 });
    this._start = Math.floor(start / 1000) * 1000; // 偽データの時刻の始まり．UTCのms
    this._tick = 0; // 50 msを1とする時計
    this._t = 0;
    this._walk = [0, 0, 0];
    this.per = Object.fromEntries(OUTPUTS.map(([name, , period]) => [name, period]));
    this._cfg = { ...FACTORY };
    this._save();
    this._boot = null; // 再起動が終わる時刻[s]．動いている間はnull
    this.scn = 'ok';
  }
  _save() { this._saved = { per: { ...this.per }, cfg: { ...this._cfg } }; }
  _restart() { // 保存したものに戻し，2秒黙る
    this.per = { ...this._saved.per };
    this._cfg = { ...this._saved.cfg };
    this._boot = this._t + 2;
  }
  get scn() { return this._scn; }
  set scn(name) {
    if (!SCENARIOS.includes(name)) throw new RangeError(name);
    this._scn = name;
    this._since = this._t;
  }
  _n() { let a = 0; for (let i = 0; i < 6; i++) a += this._r(); return (a - 3) * 1.41; }
  get _ms() { return this._start + this._tick * 50; }
  _utc() { return new Date(this._ms).toISOString().slice(11, 22).replace(/:/g, ''); }
  _head(name) {
    const ms = this._ms - 315964800e3 + 18e3;
    return `${name},89,GPS,FINE,${Math.floor(ms / 604800e3)},${ms % 604800e3},0,0,18,11;`;
  }
  /* dt秒ぶん進めて，その間に出る行を返す．dtは0.05ずつ渡す */
  step(dt) {
    const from = this._tick, out = [];
    this._t += dt;
    const to = this._tick = Math.round(this._t * 20);
    if (this.scn === 'cut' && this._t - this._since >= 5) this.scn = 'ok';
    if (this._boot !== null) {
      if (this._t < this._boot - 1e-6) return out;
      this._boot = null;
      return [reply('$devicename,COM1')];
    }
    const S = this.scn, g = () => this._n();
    if (S === 'mute' || S === 'cut') return out;
    const due = (name) => { const p = Math.round((this.per[name] || 0) * 20); return p && Math.floor(to / p) > Math.floor(from / p); };
    const q = S === 'noant' ? 0 : S === 'rtk' ? (this._t - this._since < 6 ? 5 : 4) : 1;
    if (due('GPGGA')) out.push(this._gga(q));
    if (due('GPGST') && q) {
      const s = { 4: 0.008, 5: 0.15 }[q] || 0.7;
      out.push(nmea(`GNGST,${this._utc()},0.60,${s},${s},40.1,${s.toFixed(3)},${(s * 0.9).toFixed(3)},${(s * 1.9).toFixed(3)}`));
    }
    if (due('GPRMC')) {
      const d = new Date(this._ms).toISOString(), day = d.slice(8, 10) + d.slice(5, 7) + d.slice(2, 4);
      out.push(nmea(q ? `GNRMC,${this._utc()},A,,,,,${(Math.abs(g()) * 0.02).toFixed(3)},,${day},,,A,V` : `GNRMC,${this._utc()},V,,,,,,,${day},,,N,V`));
    }
    if (due('GPGSV')) out.push(...this._gsv(false));
    if (due('GPGSVH')) out.push(...this._gsv(true));
    if (due('UNIHEADINGA')) out.push(this._heading());
    if (due('AGCA')) {
      const three = (a) => a.map((v) => v + Math.round(g()));
      const m = S === 'noant' ? [-1, -1, -1] : three([41, 39, 44]), s = S === 'noslave' ? [-1, -1, -1] : three(S === 'weak' ? [63, 61, 66] : [42, 40, 44]);
      out.push(uni(this._head('AGCA') + `${m},-1,-1,${s},-1,-1`));
    }
    if (due('FREQJAMSTATUSA')) out.push(uni(this._head('FREQJAMSTATUSA') + `SINGLE,${[22, 18, 25].map((v) => v + Math.round(g() * 2) + ',0')},0,0`));
    return S === 'garbage' ? out.map((l) => this._garble(l)) : out;
  }
  _gga(q) {
    if (!q) return nmea(`GNGGA,${this._utc()},,,,,0,00,9999.0,,,,,,`);
    const sg = { 4: 0.006, 5: 0.12 }[q] || 0.5, al = q === 4 ? 0.6 : 0.985;
    this._walk = this._walk.map((v, i) => v * al + this._n() * sg * (i === 2 ? 1.8 : 1) * Math.sqrt(1 - al * al));
    const dm = (v, p) => String(Math.floor(v)).padStart(p, '0') + ((v % 1) * 60).toFixed(8).padStart(11, '0');
    const lat = dm(35.2952 + this._walk[0] / 111000, 2), lon = dm(136.2461 + this._walk[1] / 90700, 3);
    const corr = q > 1 ? (1 + this._r() * 0.4).toFixed(1) + ',0201' : ',';
    return nmea(`GNGGA,${this._utc()},${lat},N,${lon},E,${q},${q > 1 ? 29 : 27},0.6,${(86.4 + this._walk[2]).toFixed(4)},M,37.1000,M,${corr}`);
  }
  _gsv(sub) {
    const S = this.scn, out = [], weak = sub && S === 'weak', none = sub ? S === 'noslave' : S === 'noant';
    for (const t of ['GP', 'GL', 'GA', 'GB', 'GQ']) {
      const l = none ? [] : this._sat.filter((s) => s.t === t && !(weak && s.el <= 34))
        .map((s) => [s.id, s.el, s.az, 33 + s.el * 0.17 + s.off + this._n() * 0.6 - (sub ? 1 : 0) - (weak ? 13 + s.off : 0)]);
      const n = Math.max(1, Math.ceil(l.length / 4)), pad = (v, p) => String(Math.round(v)).padStart(p, '0');
      for (let i = 0; i < n; i++)
        out.push(nmea(`${t}GSV${sub ? 'H' : ''},${n},${i + 1},${pad(l.length, 2)}${l.slice(i * 4, i * 4 + 4).map(([id, el, az, cn]) => `,${pad(id, 2)},${pad(el, 2)},${pad(az % 359.5, 3)},${pad(cn, 2)}`).join('')},1`));
    }
    return out;
  }
  _heading() {
    const S = this.scn, head = this._head('UNIHEADINGA'), g = () => this._n();
    if (S === 'noslave' || S === 'noant') return uni(head + 'INSUFFICIENT_OBS,NONE,0.0000,0.0000,0.0000,0.0000,0.0000,0.0000,"",0,0,0,0,0,00,0,0');
    const weak = S === 'weak', e = weak ? 1.8 : 0.21, turn = this._cfg['HEADING.OFFSET'], tilt = this._cfg['HEADING.PITCH'];
    const h = (127.4 + turn + 24 * Math.sin(this._t / 9) + g() * e * 0.6 + 720) % 360, p = 2.1 + tilt + 1.6 * Math.sin(this._t / 5) + g() * e;
    const len = (weak ? 0.462 : 0.5) + g() * (weak ? 0.008 : 0.0012), s = e * (1 + g() * 0.05);
    return uni(head + `SOL_COMPUTED,${weak ? 'L1_FLOAT' : 'NARROW_INT'},${len.toFixed(4)},${(h % 359.99995).toFixed(4)},${p.toFixed(4)},0.0000,${s.toFixed(4)},${(s * 2).toFixed(4)},"999",${weak ? '13,9' : '29,25'},25,21,3,01,3,f3`);
  }
  _garble(line) { // 約3%の文字を化けさせる
    return [...line].map((c) => (this._r() < 0.03 ? String.fromCharCode(33 + Math.floor(this._r() * 94)) : c)).join('');
  }
  /* 命令を1つ受けて，返事の行を返す．黙っている間に届いた命令は捨てる */
  command(text) {
    const sent = text.trim(), w = sent.toUpperCase().split(/\s+/), cmd = w.join(' ');
    if (!sent || this._boot !== null || this.scn === 'cut' || (this.scn === 'mute' && cmd !== 'SIM OK')) return [];
    const say = (result) => reply(`$command,${sent},response: ${result}`), out = [say('OK')];
    const p = parseCommand(cmd);
    if (w[0] === 'SIM' && SCENARIOS.includes((w[1] || '').toLowerCase())) this.scn = w[1].toLowerCase();
    else if (/^VERSIONA?$/.test(cmd)) out.push(uni(this._head(cmd) + 'UM982,SIM-DEMO,-,-,-,2026/12/27'));
    else if (cmd === 'CONFIG') out.push(...this._config());
    else if (cmd === 'MODE') out.push(reply('#' + this._head('MODE') + `MODE ${this._cfg.MODE},`));
    else if (cmd === 'UNILOGLIST') {
      const on = Object.entries(this.per).filter(([, v]) => v);
      out.push('#' + this._head('UNILOGLIST'), String(on.length), ...on.map(([k, v]) => `${k} COM1 ${v}`));
    } else if (cmd === 'SAVECONFIG') this._save();
    else if (cmd === 'RESET') this._restart();
    else if (cmd === 'FRESET') {
      this._saved = { per: Object.fromEntries(Object.keys(this.per).map((k) => [k, 0])), cfg: { ...FACTORY } };
      this._restart();
    } else if (p) {
      const group = this._cfg.SIGNALGROUP;
      for (const [k, v] of Object.entries(p.values)) if (k.startsWith('OUT.')) this.per[k.slice(4)] = v; else this._cfg[k] = v;
      if (this._cfg.SIGNALGROUP !== group) { this._saved.cfg.SIGNALGROUP = this._cfg.SIGNALGROUP; this._restart(); } // 自動で保存されるのは，信号の組だけ
    } else if (w[0] !== 'UNLOG') return [say(`PARSING FAILD NO MATCHING FUNC  ${cmd}`)];
    return out;
  }
  _config() { // HEADINGの行の形は推測（docs/UM982.md）
    const c = this._cfg, line = (item, text) => reply(`$CONFIG,${item},CONFIG ${item} ${text}`);
    return [
      ...['COM1', 'COM2', 'COM3'].map((k) => line(k, c[k])),
      line('SIGNALGROUP', c.SIGNALGROUP),
      c['HEADING.LENGTH'] ? line('HEADING', `LENGTH ${c['HEADING.LENGTH']} ${c['HEADING.TOL'] ?? 0}`) : line('HEADING', 'FIXLENGTH'),
      line('HEADING', `OFFSET ${c['HEADING.OFFSET']} ${c['HEADING.PITCH']}`),
    ];
  }
}

const api = { Rx, Demo, diagnose, baseDiff, lateCorr, lineTime, hms, csv, SETTINGS, OUTPUTS, BASIC, basic, flow, READ, values, commands, valid, danger, exportConfig, importConfig,
  fieldNames, FIELDS, COLUMNS, QUAL, reach, SYS, ST, TH, STALE, SAT_STALE, SCENARIOS, nmea, uni, reply, nmeaSum, crc32 };
if (typeof module !== 'undefined') module.exports = api; else root.UM = api;
})(this);
