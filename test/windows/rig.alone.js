// 台の窓の操作が，本物のWindowsで効くか．一番前の窓と本物のキーを使うので，これだけで動かす
'use strict';
const A = require('node:assert/strict');
const path = require('node:path');
const { suite, scene, ROOT } = require('./_exe.js');

const main = async (exe) => (await exe.win('windows')).find((one) => one.title === 'UM982Tool');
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
}, 1);
