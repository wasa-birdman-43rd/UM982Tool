/* 数を文字にする所．画面には触らない（Nodeでも動く）．中の値はSIと度のままで，直すのは文字にする直前だけ．
   外から使うものの形は docs/CONTRACT.md */
(function (root) {
'use strict';

const DAY = 86400e3;

/* 0以上360未満の角度．359.96°を360.0と書かない */
const turn = (v, digits) => (+v.toFixed(digits) === 360 ? 0 : v).toFixed(digits);
const plain = (s) => s.replace(/^-(0\.?0*)$/, '$1'); // −0.00 は 0.00

/* 時刻．msは，その日の0時からの長さ */
const clock = (ms) => new Date(ms).toISOString().slice(11, 23);
const hms = (ms) => (ms == null ? '—' : clock(Math.min(Math.round(ms / 100) * 100, DAY - 100)).slice(0, 10)); // 14:18:49.3．届くまでの数msの差で，0.1秒前にならないように丸める

/* CSVの1つの欄 */
const cell = (v, digits) => {
  const s = v == null ? '' : typeof v === 'number' && digits != null ? v.toFixed(digits) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const api = { turn, plain, clock, hms, cell };
if (typeof module !== 'undefined') module.exports = api; else root.UNITS = api;
})(this);
