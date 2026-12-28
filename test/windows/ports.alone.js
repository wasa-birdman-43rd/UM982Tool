/* 開けない，切れた，戻った．どの間も poll() が続いて画面が固まらないか．本物のポートの一覧．時間を見るので，これだけで動かす．
   runnerに本物のポート（COM1など）があっても，開かない */
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep, WINDOWS } = require('./_exe.js');
const { TEN, watch, steady } = require('./_spy.js');

const ABSENT = WINDOWS ? 'COM99' : '/dev/ttyUM982NONE';
const port = (exe) => async () => (await exe.status()).port;

suite(() => {
  scene('本物のポートの一覧', async (exe) => {
    const listed = await exe.page.evaluate(async () => (await APP.api.ports()).map((p) => [p.device, p.name, p.id])), table = await exe.rig('serial_ports'); // 試験の相手は，まだ足していない
    exe.note('本物のポート', { ツールの一覧: listed, Windowsの表: table });
    A.ok(listed.every((one) => one.every((x) => typeof x === 'string') && one[0]), JSON.stringify(listed));
    if (WINDOWS) A.deepEqual(listed.filter(([device]) => !/^COM\d+$/.test(device)), []);
    A.ok(!listed.some(([device]) => device === ABSENT) && !table.includes(ABSENT), `${ABSENT}がある．ほかの場面で，ないポートとして使えない`);
    await exe.page.locator('#port').click(); // 画面の一覧にも出る
    const texts = () => exe.page.locator('.pop [role^=menuitem]').allTextContents();
    await exe.until('ポートの一覧が開く', async () => (await texts()).some((text) => text.includes('デモ')), true); // 押してからポートを探すので，少しかかる．「デモ」はいつもある
    const shown = await texts();
    for (const [device] of listed) A.ok(shown.some((text) => text.includes(device)), `${device}が，画面の一覧にない ${shown}`);
    await exe.press('Escape');
    A.equal(await port(exe)(), '未接続');
  });

  scene('開けない間，切れた間，戻るときも，poll() が続く', async (exe) => {
    const board = await exe.board({ first: TEN }), dead = `socket://127.0.0.1:${await exe.rig('dead_port')}`, spy = await watch(exe), took = {};
    await exe.rig('ports', [ABSENT, dead].map((device) => ({ device, name: '', id: '' })));
    /* 始めてから，画面に文が出るまで．その間の間隔も見る */
    const until = async (what, act, want, seconds = 15) => {
      const from = Date.now();
      await act();
      await exe.until(what, port(exe), want, seconds);
      took[what] = Date.now() - from;
      await sleep(1000);
      const { all } = await spy.read(from);
      exe.note(`${what}　poll() の間隔ms`, all);
      steady(what, all);
    };
    await exe.choose(ABSENT);
    await until('ないポート', () => exe.press('F2'), `${ABSENT}がありません`);
    await exe.choose(dead);
    await until('相手のいないsocket', () => exe.press('F2'), `${dead}を開けません．相手の応答なし`);
    A.ok(await exe.page.locator('#port').isEnabled(), 'ポートを選び直せない');

    const device = await board.device();
    await exe.choose(board);
    await until('つなぐ', () => exe.press('F2'), `${device} 115200`);
    await exe.until('行', () => exe.page.evaluate(() => APP.rx.lines), (n) => n > 20);
    await until('相手が消える', () => board.drop(4), `${device}が切れました．再接続待ち`);
    await until('戻る', () => {}, `${device} 115200`);
    await exe.until('戻ったあとの診断', exe.states, ['正常', '正常', '正常', '正常', '正常', '—']);
    A.equal(await exe.page.evaluate(() => APP.link.opens), 2);
    exe.note('文が出るまでms', took);
    spy.stop();
  });
}, 1);
