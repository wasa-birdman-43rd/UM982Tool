/* 数を文字にする所．画面には触らない（Nodeでも動く）．中の値はSIと度のままで，直すのは文字にする直前だけ．
   単位，桁，時刻の形は，環境設定の fmt.* を，使うときに読む．約束は docs/CONTRACT.md の第15節 */
(function (root) {
'use strict';

const PREFS = typeof module !== 'undefined' ? require('./prefs.js') : root.PREFS;
const DAY = 86400e3, JST = 9 * 3600e3;

let still = 0; // 1以上の間は，時刻，単位，高さ，方位を，はじめの形で書く（fixed）
const KINDS = new Set(['fmt.time', 'fmt.latlon', 'fmt.height', 'fmt.heading', 'fmt.speed', 'fmt.length']);
const opt = (id) => (still && KINDS.has(id) ? PREFS.item(id).init : PREFS.get(id));
function fixed(fn) { still++; try { return fn(); } finally { still--; } }
/* CSVを作る間．「UTCとm」を選んでいれば，はじめの形にする */
const forCsv = (fn) => (PREFS.get('fmt.csv') === 'fixed' ? fixed(fn) : fn());

const LENGTH = { m: [0, 'm'], cm: [2, 'cm'], mm: [3, 'mm'] }, SPEED = { ms: [1, 'm/s'], kmh: [3.6, 'km/h'], kt: [3600 / 1852, 'kt'] };

const plain = (s) => s.replace(/^-(0\.?0*)$/, '$1'); // −0.00 は 0.00
const none = (f) => (v, digits) => (v == null ? '—' : plain(f(v, digits)));

/* 0以上360未満の角度．359.96°を360.0と書かない */
const turn = (v, digits) => (+v.toFixed(digits) === 360 ? 0 : v).toFixed(digits);
/* −180より大きく180以下．丸めて−180になるものは180 */
function half(v, digits) {
  const x = ((v % 360) + 360) % 360, s = (x > 180 ? x - 360 : x).toFixed(digits);
  return +s === -180 ? s.slice(1) : s;
}
const heading = none((v, digits = opt('fmt.angleDigits')) => (opt('fmt.heading') === '180' ? half : turn)(v, digits));

/* 文字の小数点を，右へk桁動かす．数に掛けて丸め直すと，元の桁と合わなくなるため */
function move(s, k) {
  const [, sign, a, b = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s), rest = b.slice(k);
  return `${sign}${(a + b.slice(0, k)).replace(/^0+(?=\d)/, '')}${rest && `.${rest}`}`;
}
/* digitsは，mで書くときの小数の桁 */
const meters = (v, digits) => { const [k] = LENGTH[opt('fmt.length')], s = v.toFixed(Math.max(digits, k)); return k && /^-?[\d.]+$/.test(s) ? move(s, k) : s; };
const perSecond = (v, digits) => (v * SPEED[opt('fmt.speed')][0]).toFixed(digits);
const length = none((v, digits = opt('fmt.lengthDigits')) => meters(v, digits)), speed = none((v, digits = opt('fmt.speedDigits')) => perSecond(v, digits));
const height = none((v, digits = opt('fmt.heightDigits')) => v.toFixed(digits)); // いつもm
const pitch = none((v, digits = opt('fmt.angleDigits')) => v.toFixed(digits)), sigma = none((v, digits = opt('fmt.sigmaDigits')) => v.toFixed(digits)); // 角度と，そのσ
const cn = none((v, digits = opt('fmt.cnDigits')) => v.toFixed(digits)); // 受信強度の平均
const signed = (s) => (parseFloat(s) > 0 ? `+${s}` : s); // 差の字に符号を付ける．0には付けない
/* 高さの基準で選ぶ欄の名前．rxとSTATSは，標高（alt）と楕円体高（ell）の両方を持つ */
const heightKey = () => (opt('fmt.height') === 'ell' ? 'ell' : 'alt');

/* 緯度と経度．度分と度分秒は，一番細かい桁の整数に丸めてから分ける（60.0000″ と書かない）．南と西は負．
   digitsは度の小数の桁．分はその2つ下，秒は4つ下まで */
const latlon = none((v, digits = opt('fmt.latlonDigits')) => {
  const form = opt('fmt.latlon');
  if (form === 'deg') return v.toFixed(digits);
  const d = Math.max(0, digits - (form === 'dm' ? 2 : 4)), one = 10 ** d, per = (form === 'dm' ? 60 : 3600) * one, n = Math.round(Math.abs(v) * per), sign = v < 0 && n ? '-' : '';
  const last = (x) => (x / one).toFixed(d).padStart(d ? d + 3 : 2, '0'), rest = n % per, head = `${sign}${Math.floor(n / per)}°`;
  return form === 'dm' ? `${head}${last(rest)}′` : `${head}${String(Math.floor(rest / (60 * one))).padStart(2, '0')}′${last(rest % (60 * one))}″`;
});

/* ---- 時刻．msは，UTCのその日の0時からの長さ ---- */
const clock = (ms) => new Date(ms).toISOString().slice(11, 23);
const local = (ms) => (opt('fmt.time') === 'jst' ? (ms + JST) % DAY : ms);
const tenth = (ms) => Math.min(Math.round(ms / 100) * 100, DAY - 100); // 届くまでの数msの差で，0.1秒前にならないように丸める
const hms = (ms) => (ms == null ? '—' : clock(tenth(ms)).slice(0, 10)); // 14:18:49.3．いつもUTC
const time = (ms, digits = 1) => (ms == null ? '—' : digits === 1 ? clock(local(tenth(ms))).slice(0, 10) : clock(local(ms)).slice(0, digits ? 9 + digits : 8));
/* 受信文字列の hhmmss.ss．届いた桁のまま，時だけを替える */
function shift(s) {
  const m = /^(\d\d)(\d\d)(.*)$/.exec(s || '');
  if (!m || !/^\d\d/.test(m[3])) return '—';
  return `${opt('fmt.time') === 'jst' ? String((+m[1] + 9) % 24).padStart(2, '0') : m[1]}:${m[2]}:${m[3]}`;
}
/* 日付．dayはUTCのその日の0時 */
const date = (day, ms) => new Date(day + (opt('fmt.time') === 'jst' ? ms + JST : 0)).toISOString().slice(0, 10);

/* ---- 名前と単位 ---- */
function unit(kind) {
  if (kind === 'length') return LENGTH[opt('fmt.length')][1];
  if (kind === 'speed') return SPEED[opt('fmt.speed')][1];
  if (kind === 'lat' || kind === 'lon') return opt('fmt.latlon') === 'deg' ? '°' : ''; // 度分は，値の中に記号が入る
  return { heading: '°', height: 'm' }[kind] || '';
}
const name = (kind) => ({ height: () => (opt('fmt.height') === 'ell' ? '楕円体高' : '標高'), time: () => (opt('fmt.time') === 'jst' ? '日本時間' : 'UTC') })[kind]?.() || '';
/* CSVの列名．labelは，はじめの形の列名 */
function column(kind, label) {
  if (kind === 'time' || kind === 'date') return label.replace('UTC', name('time'));
  if (kind === 'height') return label.replace('標高', name('height'));
  if (kind === 'heading') return opt('fmt.heading') === '180' ? label.replace('[°]', '[°，±180]') : label;
  if (kind === 'length') return label.replace('[m]', `[${unit(kind)}]`);
  if (kind === 'speed') return label.replace('[m/s]', `[${unit(kind)}]`);
  return label;
}

/* CSVの1つの値．画面と違い，値がなければ空で，−0.00は直さない */
function value(kind, v, digits) {
  if (v == null) return '';
  if (kind === 'length') return meters(v, digits);
  if (kind === 'speed') return perSecond(v, digits);
  return kind === 'heading' ? heading(v, digits) : v.toFixed(digits);
}
const separator = () => ({ comma: ',', tab: '\t', semi: ';' })[PREFS.get('csv.sep')];
/* CSVの1つの欄．sepは区切り */
const cell = (v, digits, sep = ',') => {
  const s = v == null ? '' : typeof v === 'number' && digits != null ? v.toFixed(digits) : String(v);
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
};

const api = { length, speed, height, heading, lat: latlon, lon: latlon, pitch, sigma, cn, signed, heightKey, time, shift, date, unit, name, column, fixed, forCsv, turn, plain, clock, hms, cell, value, separator };
if (typeof module !== 'undefined') module.exports = api; else root.UNITS = api;
})(this);
