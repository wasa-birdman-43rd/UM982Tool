// 枠の差し替えと幅：どの組でも，横に送らずに全部の列が見え，表の字が切れない．コンソールは，折り返さずに流れる字なので除く
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 描画を試験から呼べるようにする（window.frame）．毎回の0.1秒を待たないため */
const FRAME = () => { const real = window.setInterval; window.setInterval = (f, ms) => { if (ms === 100) window.frame = f; return real(f, ms); }; };
const BOOT = `RTCM.Monitor.prototype.list = () => [[1005, '基準局の座標', 10, 0], [1077, 'GPS MSM7', 1, 0], [1230, 'GLONASSの符号と搬送波のずれ', 10, 12]].map(([num, title, period, bad]) => ({ num, title, n: 120, bad, period, rate: 1 / period, last: APP.tc - 100 }));
window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 20);
  for (const id of ['static', 'twopoint']) APP.act('show', id);
  const press = (id) => document.querySelector('[data-help="' + id + '"]').click(); // 静止試験と2点の差も，値が入った表で見る
  press('static.start'); press('twopoint.startA'); src.feed('ok', 20); press('twopoint.stopA'); press('twopoint.startB'); src.feed('ok', 20); press('twopoint.stopB'); src.feed('weak', 10); APP.act('base', 0.5); for (const [id] of APP.titles()) if (id !== 'manual') { APP.act('show', id); frame(); } APP.act('layoutReset'); });`; // 全部の枠を1度出して，中身を作っておく
/* 枠が横に送らずに見える幅．枠線2と縦のスクロールバー14に，中の表の一番狭い幅（style.css の min-width）を足した値以上 */
const NEED = { config: 392, static: 348, corr: 306, twopoint: 292, diag: 250, nav: 230, heading: 240, scatter: 230, sky: 200, message: 190, level: 240, series: 240, console: 240, rtcm: 240, fields: 240 };
/* 字の切れた升と，横に送る枠．画面の中で動く */
const LOOK = () => {
  const cut = (n) => { if (n.scrollWidth > n.clientWidth) return true; const r = document.createRange(), c = getComputedStyle(n); r.selectNodeContents(n); return r.getBoundingClientRect().width > n.getBoundingClientRect().width - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - parseFloat(c.borderRightWidth) + 0.02; }; // 1画素に満たない不足でも「…」になる
  window.look = () => [...document.querySelectorAll('.p:not([hidden]):not(#p-console)')].flatMap((s) => {
    const b = s.children[1], out = b.scrollWidth > b.clientWidth ? [`${s.id} ${b.scrollWidth}/${b.clientWidth}`] : [];
    return [...out, ...[...b.querySelectorAll('th,td:not(.in)')].filter((n) => n.getClientRects().length && n.textContent && !n.closest('.roll,#config') && cut(n)).map((n) => `${s.id}「${n.textContent}」`)]; // 設定の升は small.test.js が，選べる値の全部で見る
  });
};
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: BOOT, init: FRAME }); p = ui.page; await p.locator('#p-nav').waitFor(); await p.evaluate(LOOK); await sleep(200); });
after(() => ui.close());

// 1024×600は窓の一番小さい大きさ，911×512は1366×768の150%
for (const [w, h] of [[1440, 860], [1366, 768], [1024, 600], [911, 512]]) test(`差し替えの総当たり：${w}×${h}`, async () => {
  await p.setViewportSize({ width: w, height: h });
  await sleep(150);
  const { n, bad, tight } = await p.evaluate((need) => {
    const out = { n: 0, bad: [], tight: 0 }, names = Object.fromEntries(APP.titles()), ids = Object.keys(names).filter((x) => x !== 'manual'), shown = () => [...document.querySelectorAll('.p:not([hidden])')];
    for (const l of ['std', 'head', 'corr', 'conf']) {
      APP.act('layout', l);
      for (const a of shown().map((s) => s.id.slice(2))) for (const b of ids) {
        if (a === b) continue;
        document.querySelector(`#p-${a} h2`).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        [...document.querySelectorAll('.pop [data-help="menu.swap"]')].find((x) => x.children[1].textContent === names[b]).click();
        out.n++;
        let list = look();
        if (list.length) { frame(); list = look(); } // 図は，次の描画で大きさが合う
        const sum = APP.view.panes.reduce((t, c) => t + (c.length ? Math.max(...c.map(([id]) => need[id])) + 4 : 0), 4); // 列の間と両端は4 px
        if (sum > innerWidth) out.tight++; else if (list.length) out.bad.push(`${l} ${a}→${b}：${list}`);
        APP.act('layoutReset');
      }
    }
    return out;
  }, NEED);
  A.equal(n, (8 + 6 + 7 + 5) * 14); // 4つの配置の枠の数と，ほかの14枠
  A.deepEqual(bad, []);
  if (w >= 1024) A.equal(tight, 0); else A.ok(tight < 30, String(tight)); // 911では，3列に要る幅が，どうしても窓に入らない組がある（docs/OPEN.md）
});
test('表のある枠は，要る幅から上のどの幅でも，縦のスクロールバーがあっても，横に送らずに見える', async () => {
  await p.setViewportSize({ width: 1440, height: 860 });
  const bad = await p.evaluate((need) => {
    const out = [];
    for (const id of ['static', 'fields', 'rtcm', 'twopoint', 'corr', 'config', 'diag', 'nav']) for (const tall of [776, 130]) for (let w = Math.max(need[id], tall < 700 ? need.console : 0); w <= 480; w++) {
      APP.set.layouts.std = { cols: [w, 1428 - w, 1], panes: [[[id, tall], ...(tall < 700 ? [['console', 772 - tall]] : [])], [['level', 776]], []], bands: ['hdg'], span: 60 };
      APP.act('layout', 'std');
      const got = document.querySelector(`#p-${id}`).offsetWidth, list = look().filter((x) => x.startsWith(`p-${id}`));
      if (got !== w || list.length) out.push(`${id} ${got}/${w} ${tall}：${list}`);
    }
    APP.act('layoutReset');
    return out;
  }, NEED);
  A.deepEqual(bad, []);
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
