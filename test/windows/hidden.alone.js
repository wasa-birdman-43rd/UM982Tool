/* 最小化したまま，別の窓に完全に隠れたままで，poll() が呼ばれ続け，10 Hzの行が1つも欠けないか．戻したら，すぐ今の値が出るか．
   隠れてから5分で，ブラウザの間引きがもう一段強くなる（1分に1回）．それを超える6分を測る．2つのexeで同時に動かす

   外から動かす口は，つながっているだけで間引きをゆるめることがあるので，隠れている間は切っておく．
   合否は時間で決まるので，ほかの場面とは重ねない．
   短く試すときは，環境変数 UM982_HIDDEN に秒数を入れる．Linuxには窓を隠す手段がないので，出たままで，間隔と行だけを見る */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const { suite, scene, sleep, WINDOWS } = require('./_exe.js');
const { TEN, watch, steady } = require('./_spy.js');

const SECONDS = Number(process.env.UM982_HIDDEN || 360);
const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const FLAGS = ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', 'CalculateNativeWinOcclusion']; // app/main.py の BROWSER
const clock = (utc) => (+utc.slice(0, 2) * 3600 + +utc.slice(2, 4) * 60 + +utc.slice(4)) * 1000;
/* 続くはずのUTC[ms]の列で，100 msずつになっていないところ．[前，後] */
const breaks = (list) => list.slice(1).map((ms, i) => [list[i], ms]).filter(([a, b]) => (Math.round(b - a) + 86400e3) % 86400e3 !== 100);
const gga = (text) => text.split('\r\n').slice(0, -1).filter((line) => line.startsWith('$GNGGA,') && /\*..$/.test(line)).map((line) => clock(line.split(',')[1]));
const press = (exe, id) => exe.page.locator(`[data-help="static.${id}"]`).click();

/* 戻すのは1つずつ．窓はどちらも画面いっぱいなので，同時に戻すと，あとから前に出た窓が，先に戻した窓を隠す */
let last = Promise.resolve();
function turn() {
  const before = last;
  let over;
  last = new Promise((done) => { over = done; });
  return before.then(() => over);
}

async function away(exe, name, hide, back, hidden) {
  const board = await exe.board({ first: TEN }), note = (title, value) => exe.note(`${name}　${title}`, value);
  await exe.connect(board);
  await exe.until('診断', exe.states, OK);
  await exe.press('F3');
  await exe.until('記録', () => exe.page.evaluate(() => APP.rec.on), true);
  await exe.layout('方位');
  await press(exe, 'start');
  await exe.layout('標準'); // 測位の枠のUTCで，画面に出た時刻を見る
  const spy = await watch(exe);
  await sleep(2000);

  await exe.focus(false);
  await exe.detach();
  if (WINDOWS) await exe.win(hide);
  await sleep(1000);
  const from = Date.now(), looks = [];
  while (Date.now() < from + SECONDS * 1000) {
    looks.push({ 秒: Math.round((Date.now() - from) / 1000), ...(WINDOWS ? await exe.win('exposure') : {}) });
    await sleep(Math.min(5000, SECONDS * 250));
  }
  const over = await turn(), to = Date.now();
  let shown = {};
  try {
    if (WINDOWS) {
      await exe.win(back);
      for (let i = 0; i < 20 && hidden(shown = await exe.win('exposure')); i++) await sleep(50); // 戻るまで，少しかかることがある
    }
    await sleep(2000);
  } finally { over(); }
  await exe.attach();

  // 測ったもの．落ちても読めるように，先に全部残す
  const { log, all } = await spy.read(from, to);
  spy.stop();
  const born = log.calls[0], seen = log.seen.map(([t, state]) => `${((t - from) / 1000).toFixed(1)}秒 ${state}`).join('，');
  const drawn = log.drawn.filter(([t]) => t >= to).map(([t, utc]) => ({ t, came: (log.arrived.find((a) => a[1] === utc) || [NaN])[0] }));
  const again = drawn[0] && { 戻してから: Math.round(drawn[0].t - to), その値が届いてから: Math.round(drawn[0].t - drawn[0].came) };
  const state = await exe.page.evaluate(() => ({ dropped: APP.link.dropped, opens: APP.link.opens, error: APP.link.error, bad: APP.rx.bad, count: APP.rx.msgs.UNIHEADINGA.n, hdg: APP.rx.series('hdg').map(([, v]) => v), rows: APP.rx.rows.map((r) => r.utc), place: APP.rec.path }));
  const orders = Object.values(await exe.win('commands')).filter((text) => /--type=|--user-data-dir|embedded-browser/.test(text)), missing = FLAGS.filter((flag) => !orders.some((text) => text.includes(flag)));
  note('poll() の間隔ms', all);
  note('1回の poll() で渡った行の最大', Math.max(...log.sizes.filter((n) => n != null)));
  note('visibilityState', seen);
  note('窓の様子', WINDOWS ? { 回数: looks.length, 最小化: looks.filter((x) => x.minimized).length, 見えた割合の最大: Math.max(...looks.map((x) => x.seen)), 戻したあと: shown } : '見ていない');
  note('戻してから今の値が出るまでms', again);
  const flags = !WINDOWS ? '起動の命令は見ていない' : !orders.length ? 'WebView2の起動の命令は読めなかった' : missing.length ? `WebView2の起動の命令に ${missing} がない\n${orders.map((x) => x.slice(0, 300)).join('\n')}` : 'WebView2の起動の命令に，間引きを止める引数がある';
  note('起動引数', flags.split('\n')[0] + (WINDOWS ? `．管理者で動いているか ${await exe.win('admin')}` : ''));
  if (WINDOWS) A.deepEqual(missing, [], flags); // 「隠れ」は，引数がなくても間引かれなかった（段階4の1回目）．引数が消えたことは，ここでしか分からない

  if (WINDOWS) {
    A.deepEqual(looks.filter((x) => !hidden(x)), [], '隠れていなかったときがある');
    A.ok(!hidden(shown), `戻っていない ${JSON.stringify(shown)}`);
  }
  A.ok(born < from && log.calls.at(-1) > to, '仕掛けが，途中で消えている');
  steady(`隠れている間（${flags}．${seen}）`, all);

  // 1行も欠けていない．基板が出した行，画面に届いた行，CSVの行，時系列，記録，静止試験
  const { dropped, opens, error, bad } = state;
  A.deepEqual({ dropped, opens, error, bad }, { dropped: 0, opens: 1, error: '', bad: 0 });
  const arrived = log.arrived.map(([, utc]) => clock(utc)), want = (SECONDS + 2) * 10;
  A.ok(arrived.length > want, `届いたGGA ${arrived.length}．${want}より少ない`);
  A.deepEqual(breaks(arrived), [], '届いたGGAの抜け');
  A.deepEqual(breaks(state.rows.slice(1, -1)), [], 'CSVの行の抜け'); // 始めと終わりの1行は，そろう前のことがある
  A.ok(!state.hdg.includes(null), '時系列の途切れ');
  if (SECONDS < 560) A.ok(state.hdg.length >= state.count, `時系列 ${state.hdg.length}点，届いた方位 ${state.count}`); // 時系列は600秒ぶん
  A.ok(again && again.戻してから < 1000 && again.その値が届いてから < 500, `戻したあとの値 ${JSON.stringify(again)}`); // 線：1秒以内に，0.5秒より新しい値

  await exe.layout('方位');
  await press(exe, 'stop');
  const table = await exe.table('#static');
  note('静止試験', { 点数: table.方位[4], 欠落: table.方位[5] });
  A.ok(+table.方位[4] > want, `静止試験の点数 ${table.方位}`);
  A.deepEqual(Object.entries(table).filter(([name, row]) => name !== '項目' && row[5] !== '0'), [], '静止試験の欠落');

  await exe.press('F3');
  await exe.until('記録の終わり', () => exe.page.evaluate(() => APP.rec.on), false);
  const file = fs.readFileSync(state.place, 'latin1'), said = await board.said(), part = file.slice(-1.5e6);
  A.deepEqual(breaks(gga(file)), [], '記録の抜け');
  A.ok(gga(file).length > want, `記録のGGA ${gga(file).length}`);
  A.ok(said.includes(part), `記録の終わりの${part.length}文字が，基板の出した文字列と違う`);
}

suite(() => {
  const limit = SECONDS * 1000 + 180000;
  scene('最小化したまま', { limit }, (exe) => away(exe, '最小化', 'minimize', 'restore', (x) => x.minimized));
  scene('別の窓に隠れたまま', { limit }, (exe) => away(exe, '隠れ', 'cover', 'uncover', (x) => !x.minimized && x.seen === 0));
}, 2);
