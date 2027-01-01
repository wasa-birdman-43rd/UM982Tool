// 台の窓の操作が，本物のWindowsで効くか．一番前の窓と本物のキーを使うので，これだけで動かす
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, threads, ROOT, WINDOWS } = require('./_exe.js');

const main = async (exe) => (await exe.win('windows')).find((one) => one.title === 'UM-center');
const front = (exe) => async () => (await exe.win('front') || {}).hwnd === (await main(exe)).hwnd;
const manual = (exe) => () => exe.page.locator('#p-manual').isVisible();
/* F1で使い方を出し，Escで戻す．本物のキーで */
async function help(exe) {
  await exe.win('press', 'F1');
  await exe.until('F1で使い方', manual(exe), true);
  await exe.win('press', 'Esc');
  await exe.until('Escで戻る', manual(exe), false);
}

suite(() => {
  scene('起動したあと，どこも押さずにキーが効く', async (exe) => {
    await exe.focus(false); // 本物のフォーカスで確かめる
    const first = await front(exe)();
    exe.note('起動の直後に一番前か', first);
    if (!first) { await exe.win('activate'); await exe.until('一番前に出る', front(exe), true); }
    await help(exe);
  });

  scene('台：窓の操作，キー，マウス', async (exe) => {
    const { hwnd, class: kind, rect, maximized } = await main(exe);
    exe.note('窓', { kind, rect, maximized });
    A.ok((await exe.win('windows', true)).some((one) => one.hwnd === hwnd));
    await exe.win('activate');
    await exe.until('一番前に出る', front(exe), true);
    await exe.focus(false);

    const base = exe.page.locator('#base'), at = await base.boundingBox();
    await exe.win('click', Math.round(at.x + at.width / 2), Math.round(at.y + at.height / 2));
    await exe.win('write', '５0');
    await exe.until('打った文字', () => base.inputValue(), '５0');
    A.equal(await exe.page.evaluate(() => APP.base), 0.5);
    await help(exe);

    const size = await exe.win('picture', path.join(ROOT, 'artifacts/windows/rig-窓.png'));
    A.deepEqual(size, await exe.page.evaluate(() => [innerWidth * devicePixelRatio, innerHeight * devicePixelRatio]));

    await exe.win('minimize');
    await exe.until('最小化', async () => (await main(exe)).minimized, true);
    exe.note('最小化したときの visibilityState', await exe.page.evaluate(() => document.visibilityState));
    await exe.win('restore');
    await exe.until('元に戻る', async () => (await main(exe)).minimized, false);
    await exe.win('maximize');
    await exe.until('最大化', async () => (await main(exe)).maximized, true);
  });

  // 閉じても終わらなかったときに，失敗の文へ入れるもの．そのときに初めて使えないと分かるのでは遅いので，ふだんのexeで見ておく
  scene('台：exeが，全部のスレッドの場所を書く．そのあとも動き続け，閉じられる', async (exe) => {
    await exe.arm(0.1);
    const rows = await exe.until('窓のスレッドの場所', () => threads(fs.readFileSync(exe.stacks, 'utf8')), ([row = '']) => row.startsWith('窓のスレッド　'));
    exe.note('スレッドの場所', rows);
    await exe.until('どこまで閉じたか', () => threads(fs.readFileSync(exe.stacks, 'utf8')).at(-1), `閉じる前の知らせ False　閉じた知らせ False　送り直し ${WINDOWS ? 'True' : 'False'}`); // スレッドの場所の少しあとに書く．終わりは，捨てられる「閉じる」を送り直す仕組みが，窓に付いているか
    if (WINDOWS) {
      const doing = await exe.win('doing');
      exe.note('窓が×を受け取れる様子', doing);
      A.deepEqual([doing.enabled, doing.closable, doing.read, doing.menu, doing.move], [true, true, true, '', '']);
    }
    await exe.connect(await exe.board({ first: exe.BASIC }));
    await exe.until('診断', exe.states, ['正常', '正常', '正常', '正常', '正常', '—']);
  });

  // 前は，題を読むのに窓の返事を0.5秒だけ待っていて，忙しい窓を「ない」と取り違えた（実行52316500732．docs/DECISIONS.md の段階7）
  scene('台：返事をしない窓も見つけ，閉じられる', async (exe) => {
    const before = await main(exe);
    await exe.until('ふだんは，返事をする', () => exe.win('answer'), (ms) => ms !== null);
    await exe.win('freeze');
    A.equal(await exe.win('answer'), null); // 本当に，返事をしない
    A.deepEqual(await main(exe), before);
    A.ok((await exe.win('children', before.hwnd)).some((part) => part.title === null)); // 読めなかったものを，空の文字にしない
    const [ms] = await Promise.all([exe.quit(), sleep(1500).then(() => exe.win('thaw'))]);
    A.ok(ms > 1000, `止めている間に終わった：${ms} ms`);
    // なくなったあとは，見つからない．何があったかが，失敗の文だけで分かる
    await A.rejects(exe.win('close'), (e) => e.message.includes('UM-centerの窓がない\n今ある窓：') && new RegExp(`\\[${exe.pid}, '[^']+', '(?!動いている)`).test(e.message));
  });
}, 1);
