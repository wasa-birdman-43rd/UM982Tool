/* ポートを選んでつなぎ，出力を始め，診断がPLAN第4節の表のとおりになるまで．
   Linuxの通し試験（connect.js）と，Windowsのexeの試験（test/windows/connect.js）が，同じ場面を動かす．{題:働き} */
'use strict';
const A = require('node:assert/strict');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const last = (said, name, n) => said.split('\r\n').slice(0, -1).filter((line) => line.startsWith(name)).slice(-n);
const degrees = (s, whole) => +s.slice(0, whole) + s.slice(whole) / 60; // ddmm.mmmm
/* 状態を変え，診断がwantになって，1秒続くことを確かめる．返すのは値の欄 */
async function become(ui, name, want) {
  await ui.type(`SIM ${name}`);
  await ui.until(`${name}の診断`, ui.states, want);
  await ui.keep(`${name}の診断`, ui.states, want, 1);
  await ui.photo(name);
  return ui.values();
}

module.exports = {
  '工場出荷の基板につなぎ，基本の出力を始めると，値が出る': async (ui) => {
    const board = await ui.board();
    A.equal((await ui.status()).port, '未接続');
    A.equal(await ui.page.locator('#port').textContent(), '—');
    A.deepEqual(await board.commands(), []);

    await ui.connect(board);
    const steady = await ui.watchFake();
    A.equal((await ui.status()).port, `${await board.device()} 115200`);
    A.equal((await ui.status()).model, 'UM982 SIM-ESP32');
    // 出力のない基板．3秒たったら，受信なし
    await ui.until('出力なし', ui.states, ['異常', '—', '—', '—', '—', '—']);
    A.equal((await ui.values())[0], '受信なし');
    A.equal(await ui.advice(), '処置　基本の出力'); // 版は届いたので，通信速度とケーブルは合っている
    await ui.photo('出力なし');

    await ui.page.locator('#base').fill('50');
    await ui.press('F5');
    await ui.until('基本の出力', async () => (await ui.status()).say, '基本の出力　OK');
    A.deepEqual(await board.commands(), ['VERSIONA', ...ui.BASIC, 'VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST']);
    await ui.until('診断', ui.states, OK);

    // 画面の値が，基板の出した行の値と合う．行はここで別に読む．緯度と経度は度分から直す
    const nav = await ui.table('#nav'), heading = await ui.heading(), said = await board.said();
    const g = last(said, '$GNGGA', 20).map((x) => x.split(',')).find((f) => f[1] === nav.UTC[0].replaceAll(':', ''));
    A.ok(g, `UTC ${nav.UTC[0]} のGGAがない`);
    A.deepEqual([nav.解[0], nav.使用衛星[0]], ['単独測位', String(+g[7])]);
    A.ok(Math.abs(nav.緯度[0] - degrees(g[2], 2)) < 1e-8 && g[3] === 'N', `${nav.緯度[0]} ${g}`);
    A.ok(Math.abs(nav.経度[0] - degrees(g[4], 3)) < 1e-8 && g[5] === 'E', `${nav.経度[0]} ${g}`);
    A.equal(nav.標高[0], (+g[9]).toFixed(2));
    const h = last(said, '#UNIHEADINGA', 40).map((x) => x.split(';')[1].split(',')).find((f) => (+f[3]).toFixed(1) === heading.方位 && (+f[4]).toFixed(1) === heading.ピッチ && (+f[2]).toFixed(3) === heading.基線長);
    A.ok(h, `画面の方位 ${JSON.stringify(heading)} の行がない`);
    A.equal(heading.設定, '0.500');
    A.ok(Math.abs(heading.差) <= 0.03, `差 ${heading.差}`);
    await ui.photo('正常');
    // 差は，受信機の計算値 − 設定．擬似UM982の基線長は50 cmなので，設定を48 cmにすると +0.020 付近
    await ui.page.locator('#base').fill('48');
    await ui.until('差の向き', async () => { const h = await ui.heading(); return [h.設定, /^\+0\.0[12]\d$/.test(h.差), Math.abs(h.差 - (h.基線長 - h.設定)) < 0.0011]; }, ['0.480', true, true]);
    await steady();
  },

  'WEAK，NOSLAVE，NOANT，OK': async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.page.locator('#base').fill('50');
    await ui.connect(board);
    const steady = await ui.watchFake();
    // GPGSVは1秒おき．届くまでの間も，正常な基板を異常や注意と言わない
    await ui.until('はじめの診断', ui.states, (now) => { A.ok(now.every((s) => s === '正常' || s === '—'), String(now)); return now.join() === OK.join(); });

    let v = await become(ui, 'WEAK', ['正常', '正常', '正常', '注意', '注意', '—']);
    A.match(v[3], /^\d+ 機　(?:[12]\d|3[0-4]) dB-Hz$/); // 35未満
    A.match(v[4], /^基線長 [+-]\d+\.\d cm$/);
    A.match(await ui.advice(), /^処置　副アンテナの接続/);
    A.equal((await ui.status()).diag, '副アンテナ：受信が弱い');

    v = await become(ui, 'NOSLAVE', ['正常', '正常', '正常', '異常', '異常', '—']);
    A.deepEqual(v.slice(3, 5), ['衛星なし', '解なし　観測不足']);
    A.deepEqual(Object.values(await ui.heading()).filter((x) => x !== '0.500' && x !== '—'), [], '解がないときの方位の値');
    A.equal((await ui.status()).diag, '副アンテナ：衛星なし');

    v = await become(ui, 'NOANT', ['正常', '異常', '異常', '正常', '異常', '—']);
    A.deepEqual([v[1], v[2]], ['衛星なし', '測位なし']);
    const nav = await ui.table('#nav');
    A.deepEqual([nav.解[0], nav.緯度[0], nav.経度[0], nav.標高[0]], ['測位なし', '—', '—', '—']);
    A.match(await ui.advice(), /^処置　主アンテナの接続/);

    await become(ui, 'OK', OK);
    await steady();
  },

  'GARBAGE，CUT，MUTE，OK': async (ui) => {
    const board = await ui.board({ first: ui.BASIC });
    await ui.connect(board);
    const steady = await ui.watchFake(), link = async () => [(await ui.states())[0], (await ui.values())[0]];
    await ui.until('はじめの診断', ui.states, OK);

    await ui.type('SIM GARBAGE');
    await ui.until('文字化け', link, ([st, v]) => st === '注意' && /^文字化け \d+\.\d%$/.test(v));
    await ui.keep('文字化け', link, ([st]) => st === '注意', 2);
    A.match((await ui.status()).lines, /エラー [1-9]\d*$/);

    await ui.type('SIM OK');
    await ui.until('文字化けのあと', ui.states, OK, 15); // 直近300行から消えるまで
    await ui.page.locator('#cmd input').fill('SIM CUT');
    const began = Date.now(); // 送る前に見る．送ったあとだと，混んだPCで時計を見るのが遅れて，短く出る
    await ui.page.locator('#cmd input').press('Enter');
    await ui.until('無音', link, ['異常', '受信なし']);
    A.ok(Date.now() - began > 2900, `3秒より早い ${Date.now() - began} ms`);
    A.equal((await ui.heading()).方位, '—');
    A.equal((await ui.table('#nav')).緯度[0], '—');
    await ui.until('無音のあと', ui.states, OK);
    A.ok(Date.now() - began > 4900, `5秒より早い ${Date.now() - began} ms`);

    await ui.type('SIM MUTE');
    await ui.until('出力なし', ui.states, ['異常', '—', '—', '—', '—', '—']);
    await ui.type('VERSIONA');
    await ui.keep('出力なし', link, ['異常', '受信なし'], 2);
    await become(ui, 'OK', OK);
    await steady();
  },
};
