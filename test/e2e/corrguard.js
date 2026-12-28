// 補正データの経路から，RTCMでない文字列が基板へ届かない．命令も，配信局のエラーの文に入ったパスワードも
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const { suite, scene, sleep } = require('./_kit.js');
const { OK, line, fill, flow, reason, stages, frames, arrived } = require('./_corr.js');

const SECRET = 'Zq7Himitsu9kXw';
const START = ['CONFIG HEADING LENGTH 123 4'];

/* 基板をつなぎ，診断がそろうまで待つ */
async function ready(ui) {
  const board = await ui.board({ first: [...ui.BASIC, ...START] });
  await ui.connect(board);
  await ui.until('診断', ui.states, [...OK, '—']);
  return board;
}
/* 基板は，再起動も，設定の変更も，知らない命令の返事もしていない */
async function untouched(ui, board, commands = ['VERSIONA']) {
  await sleep(1000);
  A.deepEqual(await board.commands(), commands);
  const said = await board.said();
  A.ok(!said.includes('$devicename'), '基板が再起動した');
  A.equal(await ui.page.locator('#ask').count(), 0);
  A.deepEqual((await ui.states()).slice(0, 5), OK);
}
/* どの求めにも同じ返事をする相手 */
async function server(ui, reply) {
  const open = new Set(), s = net.createServer((c) => { open.add(c); c.on('error', () => {}); c.on('close', () => open.delete(c)); c.once('data', () => c.write(reply)); });
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  return { to: { host: '127.0.0.1', port: s.address().port, mount: 'TEST', user: 'wasa', password: SECRET }, close: () => { for (const c of open) c.destroy(); s.close(); } };
}

suite(() => {
  scene('ファイル：命令の入ったテキストと，書き出した設定ファイル', async (ui) => {
    const board = await ready(ui);
    await fill(ui, { kind: 'file', path: ui.file('um982.txt', 'FRESET\r\nSAVECONFIG\r\nCONFIG SIGNALGROUP 4 5\r\n'), rate: 5000, loop: false });
    await line(ui, 'open').click();
    await ui.until('命令のファイル', reason(ui), 'um982.txtにRTCMなし');
    await untouched(ui, board);

    await ui.menu('受信機', '今の設定を読む');
    await ui.until('読み取り', async () => (await ui.status()).say, '設定の読み取り　OK');
    await ui.menu('ファイル', '設定ファイルを保存');
    const [file] = await ui.until('保存', ui.saved, (s) => s.length === 1);
    await ui.until('中身', () => fs.readFileSync(file, 'utf8'), (s) => s.includes('CONFIG SIGNALGROUP') && s.includes('CONFIG HEADING LENGTH 123 4'));
    await fill(ui, { kind: 'file', path: file });
    await line(ui, 'open').click();
    await ui.until('設定ファイル', reason(ui), `${file.split(/[\\/]/).at(-1)}にRTCMなし`);
    await untouched(ui, board, ['VERSIONA', 'VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST']); // 「読む」で送ったものだけ
  });

  scene('配信局：200のあとの命令と，パスワードの入ったエラーの文', async (ui) => {
    const board = await ready(ui), rtcm = await ui.rig('rtcm', 1);
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録/.test(s));
    const bad = `{"error":"user wasa password ${SECRET} is wrong"}\r\nSAVECONFIG\r\nFRESET\r\n`;
    for (const [name, reply, state] of [
      ['ICY 200のあとの命令', 'ICY 200 OK\r\n\r\nFRESET\r\n', '受信中'],
      ['JSON', `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${bad}`, '切断'],
      ['流れ始めてからの文', `ICY 200 OK\r\n\r\n${rtcm}${bad}${rtcm}`, '受信中'],
    ]) {
      const s = await server(ui, Buffer.from(reply, 'latin1'));
      await fill(ui, s.to);
      await line(ui, 'open').click();
      await ui.until(name, async () => (await flow(ui)())[0], state);
      if (name.startsWith('流れ')) await ui.until('前と後ろの枠', async () => +(await stages(ui)).UM982[1], 2 * rtcm.length);
      else await sleep(1000);
      await line(ui, 'open').click();
      await ui.until('やめる', async () => (await flow(ui)())[0], '未接続');
      s.close();
      if (!name.startsWith('流れ')) await untouched(ui, board, ['VERSIONA', 'VERSIONA']); // つないだときと，記録を始めたとき
    }
    await ui.until('基板に届いたもの', arrived(board, { data: () => rtcm + rtcm }), { commands: ['VERSIONA', 'VERSIONA'], frames: 2 * frames(rtcm).length });
    const text = await ui.page.evaluate(() => JSON.stringify(APP.rx.raw) + document.body.innerText);
    A.ok(text.includes('VERSIONA'));
    A.ok(!text.includes(SECRET), 'コンソールにパスワードがある');
    const log = await ui.page.evaluate(() => APP.rec.path);
    await ui.press('F3');
    await ui.until('記録の終わり', async () => (await ui.status()).say, (s) => s.includes(log));
    const saved = fs.readFileSync(log, 'latin1');
    A.ok(saved.includes('$command,VERSIONA') && !saved.includes(SECRET), '記録にパスワードがある');
    A.ok(!(await board.said()).includes('$devicename'), '基板が再起動した');
  });
});
