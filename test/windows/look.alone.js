/* キーとマウスの動き：F1，Esc，Ctrl+L，Tab，ヒント，右クリックの差し替え．
   本物のキーとマウスを，一番前の窓に送る．WebView2が先に取ってしまう（F5で読み直す，Ctrl+Lでアドレス欄，右クリックで自分のメニュー）ことがないかを見るため．
   手元のLinuxでは，窓の操作がないので，ブラウザの口から送る．確かめられるのは，場面の中身だけ */
'use strict';
const A = require('node:assert/strict');
const { suite, scene, sleep, WINDOWS } = require('./_exe.js');

const NAMES = { Esc: 'Escape', 'Ctrl+L': 'Control+KeyL', 'Ctrl+1': 'Control+Digit1', 'Ctrl+2': 'Control+Digit2', 'Shift+Tab': 'Shift+Tab' };
function hands(exe) {
  const { page } = exe, spot = async (sel, x) => { const b = await page.locator(sel).first().boundingBox(), d = await page.evaluate(() => devicePixelRatio); return [(b.x + (x ?? b.width / 2)) * d, (b.y + b.height / 2) * d].map(Math.round); };
  return {
    key: (name) => (WINDOWS ? exe.win('press', name) : page.keyboard.press(NAMES[name] || name)),
    write: (text) => (WINDOWS ? exe.win('write', text) : page.keyboard.type(text)),
    /* 場所は，要素の真ん中か，左の端から x の所 */
    async over(sel, x) {
      const at = await spot(sel, x);
      if (WINDOWS) await exe.win('move', ...at); else await page.mouse.move(...at);
      await exe.until(`${sel}に乗る`, () => page.locator(sel).first().evaluate((n) => n.matches(':hover')), true); // 続けて動かすと，ブラウザが1つにまとめ，途中の場所が画面に届かない
    },
    async click(sel, x, right = false) { const at = await spot(sel, x); if (WINDOWS) await exe.win('click', ...at, null, right); else await page.mouse.click(...at, { button: right ? 'right' : 'left' }); },
  };
}
/* 窓を一番前に出し，フォーカスのまねを切る */
async function front(exe) {
  if (!WINDOWS) return;
  await exe.win('activate');
  await exe.until('一番前に出る', async () => (await exe.win('front') || {}).title, 'UM982Tool');
  await exe.focus(false);
}

suite(() => {
  scene('F1，Esc，Ctrl+L，Tabとヒント', async (exe) => {
    const { page } = exe, { key, write, over, click } = hands(exe);
    const tip = () => page.evaluate(() => { const n = document.getElementById('tip'); return n && n.isConnected ? n.firstChild.textContent : ''; }); // 出ているヒントの題
    const manual = () => page.locator('#p-manual').isVisible(), focus = () => page.evaluate(() => { const n = document.activeElement; return n.id || n.dataset.help || n.parentElement.id; });
    await front(exe);
    await page.evaluate(() => { // 読み直しで消える印と，乗せてから出るまでの時間
      window.mark = 1;
      window.addEventListener('keydown', (e) => { window.typed = [e.key, e.code]; }, true);
      document.addEventListener('pointerover', (e) => { if (e.target.closest('[data-help="nav.alt"]') && !window.came) window.came = performance.now(); });
      new MutationObserver(() => { if (document.getElementById('tip') && !window.shown) window.shown = performance.now(); }).observe(document.body, { childList: true });
    });

    await over('#menu', 700); // 何もないところ
    await over('[data-help="nav.alt"]');
    await exe.until('乗せるとヒント', tip, '標高 [m]');
    const late = await page.evaluate(() => shown - came);
    exe.note('乗せてからヒントが出るまでのms', Math.round(late));
    A.ok(late >= 490 && late < 1500, `${late} ms`);
    await key('F1');
    await exe.until('F1で使い方', manual, true);
    A.equal(await tip(), '');
    const at = await page.evaluate(() => { const n = document.querySelector('#pages .sel'), r = n.getBoundingClientRect(), b = document.getElementById('pages').getBoundingClientRect(); return [n.cells[0].textContent, r.top >= b.top && r.bottom <= b.bottom]; });
    A.deepEqual(at, ['標高 [m]', true]); // 乗せていた項目まで送ってある
    await key('Esc');
    await exe.until('Escで戻る', manual, false);

    await over('#menu', 700);
    await over('[data-help="nav.alt"]');
    await exe.until('もう一度乗せる', tip, '標高 [m]');
    await key('Esc');
    await exe.until('Escでヒントが消える', tip, '');
    await over('#menu', 700);
    await over('[data-help="nav.alt"]');
    await exe.until('離れる前', tip, '標高 [m]');
    await over('#menu', 700);
    await exe.until('離れると消える', tip, '');

    await key('Ctrl+L');
    await exe.until('Ctrl+Lが画面に届く', () => page.evaluate(() => window.typed), ['l', 'KeyL']);
    await exe.until('Ctrl+Lで命令の欄', focus, 'console.input');
    await write('MODE');
    await exe.until('打った文字', () => page.locator('#cmd input').inputValue(), 'MODE');
    await page.locator('#cmd input').fill('');
    await key('Ctrl+2');
    await exe.until('Ctrl+2で配置', () => page.locator('#layout').textContent(), '方位');
    await key('Ctrl+1');
    await exe.until('Ctrl+1で配置', () => page.locator('#layout').textContent(), '標準');

    await click('#base');
    await exe.until('基線長の欄', focus, 'base');
    await sleep(700);
    A.equal(await tip(), '', '押したあとは出ない');
    await key('Tab');
    await exe.until('Tabで次の枠の見出し', focus, 'message.pane');
    await exe.until('Tabで移った先のヒント', tip, 'メッセージ');
    A.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none'); // どこにいるかの点線
    await key('Shift+Tab');
    await exe.until('Shift+Tabで戻る', focus, 'base');
    await exe.until('戻った先のヒント', tip, '基線長 [cm]');
    await write('5');
    await exe.until('打つとヒントが消える', tip, '');
    await key('Esc');

    await key('F5'); // つないでいないので，何も起きない
    await sleep(700);
    A.equal(await page.evaluate(() => window.mark), 1, 'F5でページが読み直された');
  });

  scene('右クリックで枠を差し替えると，列が広がる', async (exe) => {
    const { page } = exe, { key, click } = hands(exe), W = await page.evaluate(() => innerWidth);
    const wide = () => page.evaluate(() => ['message', 'level', 'heading'].map((id) => document.getElementById(`p-${id}`).getBoundingClientRect().width));
    const pick = async (from, name) => {
      await click(`#p-${from} h2`, 20, true);
      await exe.until('枠の一覧', () => page.locator('.pop [role^=menuitem]').count(), 17); // 15枠と，最大化，閉じる
      if (WINDOWS) A.equal((await exe.win('windows')).length, 1, `ブラウザのメニューも出ている ${JSON.stringify(await exe.win('windows'))}`);
      const n = await page.locator('.pop [role^=menuitem]').evaluateAll((a, name) => a.findIndex((x) => x.children[1].textContent === name), name);
      await click(`.pop [role^=menuitem]:nth-child(${n + 1})`); // 枠の名前は，区切りの線より上にある
    };
    await front(exe);
    /* 列の幅の手計算（web/shell.js の LAYOUTS，WIDE，LEAST）．標準は264，824，336．端と隙間は4 pxずつで，合わせて16
       1024：使えるのは1008．設定に要る392まで左を広げる．中央は460まで，右は240まで縮め，まだ足りない84を中央から → 392，376，240
             はじめは，中央が460まで，残り52を，左の余り14（264−250）と右の余り96（336−240）で分ける → 257，460，291
       1440：使えるのは1424．足りない128を中央から → 392，696，336 */
    const want = { 1024: [[257, 460, 291], [392, 376, 240]], 1440: [[264, 824, 336], [392, 696, 336]] }[W], before = await wide();
    if (want) A.deepEqual(before, want[0]);
    await pick('diag', '設定');
    await exe.until('設定が出る', () => page.locator('#p-config').isVisible(), true);
    const after = await wide();
    exe.note('右クリックで，診断を設定に差し替えたときの列の幅', `窓の中 ${W}　${before} → ${after}`);
    if (want) A.deepEqual(after, want[1]);
    A.deepEqual([after[0], after.reduce((a, b) => a + b)], [392, W - 16]);
    await pick('config', '診断');
    await exe.until('元の幅', wide, before);
    await click('#p-diag h2', 20, true);
    await exe.until('枠の一覧', () => page.locator('.pop').count(), 1);
    await key('Esc');
    await exe.until('Escで閉じる', () => page.locator('.pop').count(), 0);
  });
}, 1);
