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
/* 診断の補正データの行．[状態, 値] */
const diag = (ui) => async () => [(await ui.states())[5], (await ui.values())[5]];

/* 解と診断の移り変わりを，描くたびに見て残す．戻り値を呼ぶと [[経った秒, 解, 診断の状態], …] */
async function watch(ui) {
  await ui.page.evaluate(() => {
    const past = window.past = [], began = performance.now();
    window.look = () => {
      const now = [document.querySelector('#stages [data-help="corr.fix"]').cells[1].textContent, [...document.querySelectorAll('#diag tr')].at(-1).cells[1].textContent];
      if (!past.length || String(past.at(-1).slice(1)) !== String(now)) past.push([(performance.now() - began) / 1000, ...now]);
    };
    (function each() { look(); requestAnimationFrame(each); })();
  });
  return () => ui.page.evaluate(() => { look(); return past; }); // 今の表示も入れてから返す
}
/* 解だけの移り変わり */
const fixes = (past) => past.map((p) => p[1]).filter((x, i, a) => x !== a[i - 1]);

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

module.exports = { OK, line, fill, to, stages, flow, reason, diag, watch, fixes, frames, part };
