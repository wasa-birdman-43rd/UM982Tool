/* 記録とCSVを確かめる道具．Windowsのexe（test/windows/）でも，同じものを使う */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* 記録が終わるのを待つ．終わったことは，次に始めるまで，ステータスバーに残る．返すのは欄の字．
   byHandは，F3で止めたか．ほかの終わり方（切断，初期化など）は，注意の色（xの印） */
async function over(ui, byHand = true) {
  const text = await ui.until('記録の終わり', async () => (await ui.status()).rec, (s) => /^記録終了 \d\d:\d\d:\d\d$/.test(s));
  A.equal(await ui.page.locator('#s-rec').evaluate((n) => n.className), byHand ? '' : 'x');
  return text;
}
/* F3で記録し，workの間を残す．返すのは，ファイルの場所 */
async function record(ui, work) {
  await ui.press('F3');
  await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
  const place = await ui.page.evaluate(() => APP.rec.path);
  A.match(path.relative(ui.logs, place), /^um982_\d{8}_\d{6}\.log$/);
  await work();
  const before = Date.now();
  await ui.press('F3');
  const text = await over(ui), now = [];
  for (let t = before; t < Date.now() + 1000; t += 1000) now.push(`記録終了 ${new Date(t).toTimeString().slice(0, 8)}`);
  A.ok(now.includes(text), `${text}．PCの時計は ${now}`);
  await ui.until('保存の知らせ', async () => (await ui.status()).say, `保存　${place}`);
  return place;
}
/* 受けた行数．ステータスバーの値 */
const count = async (ui) => +/^\d+/.exec((await ui.status()).lines)[0];

/* 記録のファイルの行．再生と同じく，途中から始まる最初の行は除く */
const rowsOf = (text) => text.split('\r\n').slice(/^[$#]/.test(text) ? 0 : 1, -1);

/* 画面のUTCが，実時間の何倍で進むか．文字が変わった瞬間どうしで測る */
const pace = (ui, ms) => ui.page.evaluate((ms) => new Promise((done) => {
  const node = document.querySelector('#nav td'), read = () => { const [h, m, s] = node.textContent.split(':'); return h * 3600 + m * 60 + +s; };
  let old = node.textContent, first = null;
  const begin = performance.now();
  (function look() {
    const at = performance.now();
    if (node.textContent !== old) {
      old = node.textContent;
      if (Number.isNaN(read())) first = null; // つまみを動かした直後の「—」
      else if (!first) first = [at, read()];
      else if (at - first[0] >= ms) return done((read() - first[1]) / ((at - first[0]) / 1000));
    }
    if (at - begin > ms + 5000) return done(null);
    requestAnimationFrame(look);
  })();
}), ms);

/* CSVの見出し．単位まで（docs/CONTRACT.md 第2節の列） */
const HEAD = 'UTC,解（0なし 1単独 2DGNSS 4Fix 5Float）,緯度 [°],経度 [°],標高 [m],使用衛星 [機],HDOP,緯度σ [m],経度σ [m],標高σ [m],対地速度 [m/s],進路 [°],補正の古さ [s],方位 [°],ピッチ [°],方位σ [°],ピッチσ [°],基線長 [m],方位の解,主 平均受信強度 [dB-Hz],副 平均受信強度 [dB-Hz],日付（UTC）';
const DIGITS = [null, 0, 9, 9, 4, 0, 2, 4, 4, 4, 3, 2, 1, 4, 4, 4, 4, 4, null, 1, 1, null];
/* 受信文字列の行から，CSVにあるはずの値を作る．core.js は使わない．1行は [UTC, …数か文字かnull] */
function expected(lines) {
  const rows = new Map(), sats = { GSV: new Map(), GSVH: new Map() };
  let last = null, base = null, nights = 0; // baseは，はじめのRMCの日付から，そこまでに越えた0時の数を引いたもの
  const row = (ms) => { if (!rows.has(ms)) { if (last && last[0] - ms > 43200e3) nights++; rows.set(ms, last = [ms, ...Array(20).fill(null), nights]); } return rows.get(ms); };
  const put = (ms, at, values) => values.forEach((v, i) => { row(ms)[at + i] = v; });
  const num = (s) => (s === '' || s === undefined ? null : +s), day = (s) => Math.round((s.slice(0, 2) * 3600 + s.slice(2, 4) * 60 + +s.slice(4)) * 1000);
  const deg = (s, whole, side) => (s ? (+s.slice(0, whole) + s.slice(whole) / 60) * (/[SW]/.test(side) ? -1 : 1) : null);
  for (const line of lines) {
    const body = line.slice(1, line.lastIndexOf('*'));
    if (/^\$..GGA/.test(line)) {
      const f = body.split(',');
      put(day(f[1]), 1, f[6] === '0' ? [0, null, null, null, num(f[7]), null] : [+f[6], deg(f[2], 2, f[3]), deg(f[4], 3, f[5]), num(f[9]), num(f[7]), num(f[8])]);
      put(day(f[1]), 12, [num(f[13])]);
    } else if (/^\$..RMC/.test(line)) {
      const f = body.split(','), d = f[9];
      if (base === null && d) { row(day(f[1])); base = Date.parse(`20${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}T00:00:00Z`) - nights * 86400e3; }
      if (f[2] === 'A') put(day(f[1]), 10, [num(f[7]) === null ? null : (f[7] * 1852) / 3600, num(f[8])]);
    } else if (/^\$..GST/.test(line)) {
      const f = body.split(',');
      if (f[6]) put(day(f[1]), 7, [+f[6], +f[7], +f[8]]);
    } else if (/^\$..GSVH?,/.test(line)) {
      const f = body.split(','), seen = sats[f[0].slice(2)];
      for (let i = 4; i + 4 < f.length; i += 4) seen.set(f[0].slice(0, 2) + f[i], [last[0], +f[i + 3]]);
      const now = [...seen.values()].filter(([ms]) => last[0] - ms < 4000).map((x) => x[1]); // 4秒前までに届いた衛星
      last[f[0].endsWith('H') ? 20 : 19] = now.length ? now.reduce((a, b) => a + b) / now.length : null;
    } else if (line.startsWith('#UNIHEADINGA,')) {
      const [head, data] = body.split(';'), f = data.split(','), ms = (+head.split(',')[5] - 18000) % 86400e3;
      put(ms, 13, f[0] === 'SOL_COMPUTED' ? [+f[3], +f[4], +f[6], +f[7], +f[2]] : Array(5).fill(null));
      put(ms, 18, [f[1]]);
    }
  }
  return [...rows.values()].map((r) => [...r.slice(0, 21), base === null ? null : new Date(base + r[21] * 86400e3).toISOString().slice(0, 10)]);
}
/* CSVを読む．先頭のBOM，改行，見出しも確かめる */
function parse(place) {
  const bytes = fs.readFileSync(place);
  A.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM');
  const text = bytes.toString('utf8').slice(1), lines = text.split('\r\n');
  A.equal(text.replaceAll('\r\n', '').includes('\n'), false);
  A.equal(lines.pop(), '');
  A.equal(lines.shift(), HEAD);
  return lines.map((line) => line.split(','));
}
const clock = (ms) => new Date(ms).toISOString().slice(11, 23);
function agree(cells, want, what) {
  A.equal(cells.length, 22, what);
  want.forEach((v, i) => {
    const cell = cells[i], where = `${what} ${HEAD.split(',')[i]}　CSV ${cell}　行 ${v}`;
    if (i === 0) A.equal(cell, clock(v), where);
    else if (v === null) A.equal(cell, '', where);
    else if (typeof v === 'string') A.equal(cell, v, where);
    else {
      A.match(cell, DIGITS[i] ? new RegExp(`^-?\\d+\\.\\d{${DIGITS[i]}}$`) : /^\d+$/, where);
      A.ok(Math.abs(cell - v) <= 0.51 * 10 ** -DIGITS[i], where);
    }
  });
}

module.exports = { over, record, count, rowsOf, pace, HEAD, expected, parse, clock, agree };
