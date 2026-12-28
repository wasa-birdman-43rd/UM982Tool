/* 時計の刻み，poll() の間隔と往復，基板が出してから画面に出るまでの遅れ．10 Hzと20 Hzの行の間隔のばらつきから，「欠落」の誤りを出さないか．
   時間を見るので，これだけで動かす．

   合否を付けるもの（線は，測る前に決めた）：poll() の間隔は99%が250 ms以下，最大が1000 ms未満．欠落は0．周期の表示は，10 Hzが9.5〜10.5，20 Hzが19〜21．
   届いた時刻の刻みは，間隔の値の種類で見る（app/link.py の now_ms）．
   ほかは，測って残すだけ */
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep } = require('./_exe.js');
const { TEN, watch, steady, clocks, sent, summary } = require('./_spy.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const diffs = (list) => list.slice(1).map((x, i) => x - list[i]);

/* 方位の配置でつなぎ，静止試験を何度も始めて終える．どちらも，行の届く時刻とはそろわない */
async function run(exe, first, seconds, [low, high]) {
  await exe.layout('方位');
  const board = await exe.board({ first });
  await exe.connect(board);
  await exe.until('診断', exe.states, OK);
  const spy = await watch(exe);
  await exe.page.evaluate(() => { window.rates = []; setInterval(() => rates.push(['GNGGA', 'UNIHEADINGA'].map((name) => APP.rx.rate(name, APP.t))), 200); });
  await sleep(1000);
  const from = Date.now(), wrong = [];
  let times = 0;
  while (Date.now() < from + seconds * 1000) {
    await exe.page.locator('[data-help="static.start"]').click();
    await sleep(3000 + 37 * times++);
    await exe.page.locator('[data-help="static.stop"]').click();
    wrong.push(...Object.entries(await exe.table('#static')).filter(([name, row]) => name !== '項目' && row[5] !== '0').map(([name, row]) => `${times}回目 ${name} ${row}`));
  }
  const to = Date.now(), { log, all, trip } = await spy.read(from, to), rates = await exe.page.evaluate(() => rates);
  spy.stop();
  const inside = log.arrived.filter(([t]) => t >= from && t <= to), hz = [0, 1].flatMap((k) => [Math.min, Math.max].map((most) => most(...rates.map((r) => r[k]))));
  const note = (title, value) => exe.note(`${1000 / +first[0].split(' ')[1] / 1000} Hz　${title}`, value);
  note('poll() の間隔ms', all);
  note('poll() の往復ms', trip);
  const steps = diffs(inside.map((x) => x[2])), kinds = new Set(steps.map((x) => x.toFixed(2))).size;
  note('GGAの届いた間隔ms', { 最小: Math.min(...steps).toFixed(2), ...summary(steps), 値の種類: kinds });
  note('周期の表示Hz［GGAの最小，最大，方位の最小，最大］', hz.map((x) => x.toFixed(2)).join('，'));
  note('静止試験', `${times}回　欠落の誤り ${wrong.length}件`);
  steady('表示している間', all);
  A.ok(kinds > 20, `届いた時刻の刻みが粗い．間隔の値が${kinds}種類しかない（約16 ms刻みなら，94と109の前後の数種類になる）`);
  A.deepEqual(wrong, [], '欠落の誤り［平均，σ，最大の偏り，単位，点数，欠落］');
  A.ok(times > 5 && hz.every((x) => x >= low && x <= high), `周期の表示 ${hz}．期待 ${low}〜${high} Hz`);
  return { board, log, inside };
}

suite(() => {
  scene('表示したまま30秒．基板から画面までの遅れ', async (exe) => {
    exe.note('Pythonの時計の刻みms［もとの関数，最小，中央，最大］', await exe.rig('ticks'));
    const { board, log, inside } = await run(exe, TEN, 30, [9.5, 10.5]), { add, 誤差 } = await clocks(exe);
    await exe.press('F2');
    await exe.until('切る', async () => (await exe.status()).port, '未接続');
    await sleep(300);
    const out = await sent(board);
    // 基板が出してから：exeの中のPythonが読むまで（同じ時計なので，そのまま引ける），画面が受け取るまで，画面に出るまで
    const drawn = new Map(log.drawn.map(([t, utc]) => [utc, t])), rows = inside.filter(([, utc]) => out[utc] !== undefined);
    A.ok(rows.length > 250, `比べられたGGA ${rows.length}`);
    const read = rows.map(([, utc, t]) => t - out[utc]), got = rows.map(([t, utc]) => t - out[utc] - add), shown = rows.filter(([, utc]) => drawn.has(utc)).map(([, utc]) => drawn.get(utc) - out[utc] - add);
    exe.note('基板が出してからPythonが読むまでms', summary(read));
    exe.note('基板が出してから画面が受け取るまでms', { ...summary(got), 時計合わせの誤差: 誤差 });
    exe.note('基板が出してから画面に出るまでms', summary(shown));
    A.ok(shown.length > 200, `画面に出た時刻が分かるGGA ${shown.length}`);
    A.ok(Math.min(...read) > -1 && Math.min(...got) > -誤差 - 1, `出す前に届いたことになる．時計の合わせ方が違う ${Math.min(...read)} ${Math.min(...got)}`);
  });

  scene('20 Hz', async (exe) => { await run(exe, ['GPGGA 0.05', 'UNIHEADINGA 0.05', ...TEN.slice(2)], 20, [19, 21]); });

  // 間引きが起きたとき，それと分かるか．分からなければ，ほかの合格は当てにならない
  scene('台：poll() が止まったら，線に届かないと分かる', async (exe) => {
    const spy = await watch(exe), from = Date.now();
    await sleep(1000);
    steady('止める前', (await spy.read(from)).all);
    await exe.page.evaluate(() => { for (const end = performance.now() + 1100; performance.now() < end;); });
    const { all } = await spy.read(from);
    A.throws(() => steady('止めたあと', all), /線に届かない/);
    spy.stop();
  });
}, 1);
