/* 補正データの通し試験で使う道具 */
'use strict';
const A = require('node:assert/strict');

const KINDS = { ntrip: 'NTRIP', serial: '2台目のシリアル', file: 'ファイル' };
const OK = ['正常', '正常', '正常', '正常', '正常'];
const line = (ui, id) => ui.page.locator(`#p-corr [data-help="corr.${id}"]`);

/* 補正の配置を出し，接続の設定を画面から入れる．{kind,host,port,mount,user,password,gga,device,baud,path,rate,loop} */
async function fill(ui, { kind = 'ntrip', ...values }) {
  if (await ui.page.locator('#layout').textContent() !== '補正') await ui.layout('補正');
  const choose = async (id, name) => { await line(ui, id).locator('button').click(); await ui.page.locator('.pop [role^=menuitem]', id === 'device' ? { hasText: name } : { has: ui.page.getByText(String(name), { exact: true }) }).click(); };
  await choose('kind', KINDS[kind]);
  for (const [id, value] of Object.entries(values)) {
    if (id === 'path') { await ui.pick(value); await line(ui, 'browse').click(); await ui.until('ファイルの場所', () => line(ui, 'path').locator('input').inputValue(), value); }
    else if (['gga', 'device', 'baud', 'loop'].includes(id)) await choose(id, id === 'loop' ? (value ? 'あり' : 'なし') : value);
    else await line(ui, id).locator('input').fill(String(value));
  }
}
const to = (c, more = {}) => ({ host: c.host, port: c.port, mount: 'TEST', ...more });

/* 4行の表．{配信局:[状態,量,単位,古さ], PC, UM982, 解, 基準局まで:[km,単位,'']} */
const stages = (ui) => ui.table('#stages');
/* 4行の状態だけ */
const flow = (ui) => async () => { const s = await stages(ui); return [s.配信局[0], s.PC[0], s.UM982[0], s.解[0]]; };
/* 表の下の理由．出ていなければ '' */
const reason = (ui) => async () => (await ui.page.locator('#corrError').isVisible() ? ui.text('#corrError') : '');
/* 理由の移り変わりを，描くたびに見て残す．戻り値を呼ぶと [今の理由, 次, …]．「…が切れました」は，つなぎ直すまでの1秒しか出ないので，試験の側から見に行くと，混んだPCで見逃す */
async function reasons(ui) {
  await ui.page.evaluate(() => {
    const said = window.saidWhy = [], node = document.querySelector('#corrError');
    window.lookWhy = () => { const now = node.getClientRects().length ? node.textContent : ''; if (now !== said.at(-1)) said.push(now); };
    (function each() { lookWhy(); requestAnimationFrame(each); })();
  });
  return () => ui.page.evaluate(() => { lookWhy(); return saidWhy; });
}
/* 診断の補正データの行．[状態, 値] */
const diag = (ui) => async () => [(await ui.states())[5], (await ui.values())[5]];

/* 解と診断の移り変わりを，描くたびに見て残す．戻り値を呼ぶと [[時刻[s], 解, 診断の状態], …]．時刻はツールの時計で，台の時計（came() など）と同じもの */
async function watch(ui) {
  await ui.page.evaluate(() => {
    const past = window.past = [];
    window.look = () => {
      const now = [document.querySelector('#stages [data-help="corr.fix"]').cells[1].textContent, [...document.querySelectorAll('#diag tr')].at(-1).cells[1].textContent];
      if (!past.length || String(past.at(-1).slice(1)) !== String(now)) past.push([APP.t / 1000, ...now]);
    };
    (function each() { look(); requestAnimationFrame(each); })();
  });
  return () => ui.page.evaluate(() => { look(); return past; }); // 今の表示も入れてから返す
}
/* 解だけの移り変わり */
const fixes = (past) => past.map((p) => p[1]).filter((x, i, a) => x !== a[i - 1]);

/* 続けて届いた塊 [[時刻[ms], バイト数], …] のうち，n番目（1から）のバイトの時刻[s] */
const moment = (chunks, n) => chunks.find(([, size]) => (n -= size) <= 0)[0] / 1000;
/* 補正データの，はじめのバイトが基板に届いた時刻[s]．その前に届いている命令は，版の問い合わせ1つだけのとき */
const fed = async (board) => moment(await board.came(), 'VERSIONA\r\n'.length + 1);
/* 基板が，その解（GGAの6番目）のGGAを，はじめて出し終えた時刻[s]．まだ約2 MBを出していないとき */
async function turned(board, quality) {
  const said = await board.said(), gga = new RegExp(`\\$GNGGA,([^,\r\n]*,){5}${quality},.*\r\n`).exec(said);
  A.ok(gga, `解が${quality}のGGAがない`);
  return moment(await board.when(), gga.index + gga[0].length);
}

/* 画面に出ている量と，送ったものとの差．[枠, バイト]．source は ui.caster() か ui.feeder() の戻り値．流したままだと，続けて読む間に次が来て合わないので，hold(true) にしてから待つ */
const rest = (ui, source) => async () => { const sent = await source.data(), s = await stages(ui); return [+s.PC[1] - frames(sent).length, +s.UM982[1] - sent.length]; };

/* 長さの欄だけを見て，枠に分ける．文字列は1文字＝1バイト */
function frames(data) {
  const out = [];
  for (let i = 0; i < data.length;) {
    A.equal(data.charCodeAt(i), 0xd3, `${i}バイト目が枠の始まりではない`);
    const end = i + 6 + (data.charCodeAt(i + 1) & 3) * 256 + data.charCodeAt(i + 2);
    out.push(data.slice(i, end));
    i = end;
  }
  return out;
}
/* 基板に届いたものから，命令の行と補正データを分ける．命令が枠の途中に割り込んでいれば失敗．
   sent は配信局が送ったもの．届いた補正データは，その先頭からの一部のはず */
function part(heard, sent) {
  const list = frames(sent), commands = [];
  let i = 0, k = 0;
  while (i < heard.length) {
    if (k < list.length && heard.startsWith(list[k], i)) { i += list[k++].length; continue; }
    const m = /^([ -~]*)\r\n/.exec(heard.slice(i, i + 300));
    A.ok(m, `${i}バイト目（${k}枠のあと）が，枠でも命令でもない：${JSON.stringify(heard.slice(i, i + 40))}`);
    commands.push(m[1]);
    i += m[0].length;
  }
  return { commands, frames: k };
}
/* 基板に届いたものを part() で分ける．source は ui.caster() か ui.feeder() の戻り値．画面の数は書いた数で，基板が読むのはそのあとなので，枠の途中までの間は，part() の文を返す．until() で待つ */
const arrived = (board, source) => async () => { const heard = await board.heard(); try { return part(heard, await source.data()); } catch (e) { return e.message; } };

/* 1周期ごとの [配信局が出した時刻, 基板に届き終えた時刻]（台の時計[ms]）．PCに届いたのは，この間のどこか．
   基板に届いている命令は，版の問い合わせ1つだけのとき．まだ届き終えていない周期は入れない */
async function cycles(c, board) {
  const came = await board.came(), out = [];
  let want = 'VERSIONA\r\n'.length, got = 0, i = 0;
  for (const [at, size] of await c.when()) {
    want += size;
    while (got < want && i < came.length) got += came[i++][1];
    if (got < want) break;
    out.push([at, came[i - 1][0]]);
  }
  return out;
}
/* その番号の周期として，画面に出てよい範囲[s]．timesは，その番号の入った周期の cycles()．はじめから数えて2つ目まで，3つ目まで，… を届いた分とした，それぞれの [下, 上]．0.05は，小数1桁に丸めた分 */
const periods = (times) => times.slice(1).map(([sent, came], n) => [(sent - times[0][1]) / (n + 1) / 1000 - 0.05, (came - times[0][0]) / (n + 1) / 1000 + 0.05]);

module.exports = { OK, line, fill, to, stages, flow, reason, reasons, diag, watch, fixes, fed, turned, rest, frames, part, arrived, cycles, periods };
