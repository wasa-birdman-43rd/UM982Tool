// 4つの配置：UI.mdの表どおりの並び，2つの大きさで欠けないこと，行と線のそろえ方，項目の番号．使い方（F1，Esc）
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

// 値が入った状態で比べる．監視（RTCM）と統計（STATS）は偽物
const BOOT = `window.src = hand();
RTCM.Monitor = class { constructor() { Object.assign(this, { frames: 317, bad: 0, bytes: 1, last: 0, station: null }); } reset() {} push() {} rate() { return 612; } list() { return [[1005, '基準局の座標', 10], [1074, 'GPS MSM4', 1], [1230, 'GLONASSの符号と搬送波のずれ', 10]].map(([num, title, period]) => ({ num, title, n: 9, bad: 0, period, rate: 1 / period, last: 0 })); } };
STATS.scatter = (pos) => ({ n: pos.length, lat: 35.29519651, lon: 136.2461007, alt: 86.93, pts: pos.map((p, i) => ({ t: p.t, q: [1, 2, 4, 5][i % 4], e: Math.sin(i), n: Math.cos(i * 2), u: 0 })), r50: 0.385, r95: 1.258 });
APP.boot({ source: src }).then(() => { src.feed('ok', 30); APP.act('base', 0.5); });`;
const H = { 'manual.start': { title: 'つなぎ方', text: ['USBでつなぐ．`F2`を押す．', '通信速度は「自動」．'] }, 'manual.pane': { title: '使い方', what: 'この説明．' },
  'tool.base': { title: '基線長 [cm]', what: '巻尺で測った値．', change: 'すぐ効く' }, 'nav.pane': { title: '測位', what: '測位の値．' }, 'nav.jam': { title: '妨害電波', what: '受信機の判定．<b>', guide: 'なし', src: '`FREQJAMSTATUSA`' }, 'config.HEADING_LENGTH': { title: '基線長 [cm]', what: '計算に使う長さ．' } };
let ui, p;
before(async () => { ui = await open({ size: [1440, 860], boot: `for (const k in HELP) delete HELP[k]; ${BOOT}`, hints: H }); // 本物の文は除き，決めた文だけで並びを見る
  p = ui.page; await p.locator('#p-nav').waitFor(); await sleep(300); });
after(() => ui.close());
const VIEWS = { // docs/UI.md の配置の表．左，中央，右．上から
  std: [['message', 'diag'], ['level', 'series', 'console'], ['heading', 'sky', 'nav']],
  head: [['diag', 'nav'], ['series', 'console'], ['heading', 'static']],
  corr: [['corr', 'diag'], ['series', 'rtcm', 'console'], ['scatter', 'nav']],
  conf: [['config'], ['fields', 'console'], ['message', 'diag']],
};
const BANDS = { std: ['hdg', 'pitch', 'len', 'cn'], head: ['hdg', 'pitch', 'hs', 'len'], corr: ['q', 'age', 'sh'], conf: null };

for (const [i, id] of Object.keys(VIEWS).entries()) {
  for (const [w, h] of [[1440, 860], [1366, 768]]) {
    test(`${id} ${w}×${h}：表どおりに並び，欠けない`, async () => {
      await p.setViewportSize({ width: w, height: h });
      await p.keyboard.press(`Control+Digit${i + 1}`);
      await p.mouse.move(5, 5);
      await sleep(300);
      const got = await p.evaluate(() => {
        const out = { page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight], panes: [], cut: [], text: [], rows: {}, style: [], bare: [], nums: [] };
        const seen = (n) => n.getClientRects().length > 0;
        for (const s of document.querySelectorAll('.p:not([hidden])')) {
          const b = s.getBoundingClientRect(), body = s.children[1];
          out.panes.push([s.id.slice(2), Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]);
          // 横にはみ出さない．縦に送る枠は，決めたものだけ
          const roll = s.querySelector('.roll');
          if (body.scrollWidth > body.clientWidth + 1) out.cut.push(`${s.id} 横 ${body.scrollWidth}/${body.clientWidth}`);
          if (body.scrollHeight > body.clientHeight + 1 && !['p-message', 'p-fields', 'p-console'].includes(s.id)) out.cut.push(`${s.id} 縦 ${body.scrollHeight}/${body.clientHeight}`);
          for (const n of s.querySelectorAll('button,input')) { if (!seen(n) || (roll && roll.contains(n))) continue; const r = n.getBoundingClientRect(); if (r.right > b.right || r.bottom > b.bottom || r.left < b.left) out.cut.push(`${s.id} ${n.textContent}`); }
          // 途中で切れた文字．本文の表の見出しと，項目名と，値
          for (const n of s.querySelectorAll('th,td,h2 span,.btn')) if (seen(n) && !(roll && roll.contains(n)) && !n.closest('#fields,#rtcm tbody') && n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).display !== 'inline') out.text.push(`${s.id} ${n.textContent}`);
          for (const tr of s.querySelectorAll('tr')) if (seen(tr) && !tr.closest('.roll')) { const y = tr.getBoundingClientRect().height; (out.rows[s.id] = out.rows[s.id] || new Set()).add(Math.round(y * 10) / 10); }
        }
        for (const k in out.rows) out.rows[k] = [...out.rows[k]].sort();
        for (const n of document.querySelectorAll('body *')) {
          if (!seen(n)) continue;
          const c = getComputedStyle(n);
          if (c.borderRadius !== '0px' || c.boxShadow !== 'none' || c.textShadow !== 'none' || /gradient/.test(c.backgroundImage) || c.animationName !== 'none' || c.transitionDuration !== '0s') out.style.push(`${n.tagName} ${n.className}`);
        }
        for (const n of document.querySelectorAll('#menu span,#tb button,#tb input,.p th,.p button,.p input,.p select,.p h2,.band,#sb > span,.p tr:not(.g) > td')) if (seen(n) && !n.closest('[data-help]') && !(n.tagName === 'TD' && n.closest('table').rows[0].cells[n.cellIndex].dataset.help)) out.bare.push(n.outerHTML.slice(0, 90));
        for (const n of document.querySelectorAll('[data-help]')) if (seen(n) && !n.closest('#tree') && !n.matches('#tb > span')) out.nums.push(n.dataset.help); // ツールバーの字は，隣の欄と同じ番号（test/help.test.js）
        return out;
      });
      A.deepEqual(got.page, [w, h]);
      A.deepEqual(got.cut, []);
      A.deepEqual(got.text, []);
      // 左から右，上から下に，隙間4 pxで並ぶ
      const cols = [...new Set(got.panes.map((x) => x[1]))].sort((a, b) => a - b);
      A.deepEqual(cols.map((x) => got.panes.filter((q) => q[1] === x).sort((a, b) => a[2] - b[2]).map((q) => q[0])), VIEWS[id]);
      A.equal(cols[0], 4);
      A.equal(Math.max(...got.panes.map((x) => x[3])), w - 4);
      for (const x of cols) { const c = got.panes.filter((q) => q[1] === x).sort((a, b) => a[2] - b[2]); A.equal(c[0][2], 58); A.equal(c.at(-1)[4], h - 26); c.slice(1).forEach((q, k) => A.equal(q[2] - c[k][4], 4)); }
      // 行の高さ19 px（見本の測位の表と同じ．先頭の行と見出しは線のぶんで20まで）
      for (const [k, v] of Object.entries(got.rows)) A.ok(v.every((y) => y >= 18.5 && y <= 20), `${k} ${v}`);
      A.deepEqual(got.style, []);
      A.deepEqual(got.bare, []);
      A.ok(got.nums.every((x) => /^[a-z]+\.\w+$/i.test(x)), got.nums.filter((x) => !/^[a-z]+\.\w+$/i.test(x)).join());
      A.deepEqual(got.nums.filter((x, k) => got.nums.indexOf(x) !== k), []);
      // 図は，場所ごとに番号を返す．何もない所のF1は，その枠の番号
      for (const c of await p.locator('.p canvas').all()) {
        if (!(await c.isVisible())) continue;
        const b = await c.boundingBox(), own = await c.evaluate((n) => n.closest('.p').id.slice(2));
        await p.mouse.move(b.x + 3, b.y + b.height - 3);
        await p.keyboard.press('F1');
        A.equal(await p.evaluate(() => APP.manualAt.split('.')[0]), own);
        await p.keyboard.press('Escape');
      }
      if (BANDS[id]) A.deepEqual(await p.locator('.band').evaluateAll((a) => a.map((n) => n.dataset.help)), BANDS[id].map((k) => `series.${k}`));
    });
  }
}
test('右寄せと単位の列：数値は右，単位は別の列', async () => {
  for (const [key, sel, right, left] of [['Digit2', '#static tr', [1, 2, 3, 5, 6], [0, 4]], ['Digit3', '#stages tr:not(:last-child)', [2, 4], [0, 1, 3]], ['Digit3', '#rtcm tr', [0, 2, 3, 4], [1]], ['Digit4', '#config tr:not(.g)', [1], [0, 3]]]) {
    await p.keyboard.press(`Control+${key}`);
    await sleep(200);
    const got = await p.locator(sel).evaluateAll((a) => a.map((r) => [...r.children].map((c) => getComputedStyle(c).textAlign)));
    A.ok(got.length > 1, sel);
    for (const r of got) { for (const i of right) A.equal(r[i], 'right', `${sel} ${i}`); for (const i of left) A.notEqual(r[i], 'right', `${sel} ${i}`); }
  }
});
test('入力欄と一覧：線が二重にならない．スクロールバーも角を丸めない', async () => {
  for (const key of ['Digit3', 'Digit4']) {
    await p.keyboard.press(`Control+${key}`);
    await sleep(150);
    // 欄の枠線か，表の線の，どちらか片方だけ
    const twice = await p.locator('td.in input:visible, td.in .pick:visible').evaluateAll((a) => a.filter((n) => { const c = getComputedStyle(n), t = getComputedStyle(n.closest('td')); return parseFloat(c.borderBottomWidth) && parseFloat(t.borderBottomWidth); }).length);
    A.equal(twice, 0);
  }
  const bar = await p.evaluate(() => { const n = document.querySelector('.pane-fields'); return ['::-webkit-scrollbar', '::-webkit-scrollbar-thumb'].map((x) => { const c = getComputedStyle(n, x); return [c.width, c.borderRadius, c.backgroundColor]; }); });
  A.equal(bar[0][0], '14px');
  A.deepEqual(bar.map((b) => b[1]), ['0px', '0px']);
});
test('使い方：章，枠ごとの項目の順．F1でその項目まで送り，Escで元に戻る', async () => {
  await p.keyboard.press('Control+Digit1');
  await p.hover('#p-nav [data-help="nav.jam"]');
  await p.keyboard.press('F1');
  await sleep(150);
  A.deepEqual(await p.locator('.p:not([hidden])').evaluateAll((a) => a.map((n) => n.id)), ['p-manual']);
  A.deepEqual(await p.locator('#p-manual nav div').allTextContents(), ['つなぎ方', 'ツールバー', '測位', '設定', '使い方']);
  A.deepEqual(await p.locator('#pages section').first().locator('p').allTextContents(), ['USBでつなぐ．F2を押す．', '通信速度は「自動」．']);
  A.equal(await p.locator('#pages section').first().locator('code').textContent(), 'F2');
  const sel = p.locator('#pages .sel');
  A.deepEqual(await sel.locator('td').allTextContents(), ['妨害電波', '受信機の判定．<b>', 'なし', '', 'FREQJAMSTATUSA']);
  const see = await sel.evaluate((n) => { const a = n.getBoundingClientRect(), b = document.getElementById('pages').getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom; });
  A.equal(see, true);
  await p.locator('#p-manual nav').getByText('ツールバー').click();
  await p.keyboard.press('Escape');
  await sleep(100);
  A.deepEqual((await p.locator('.p:not([hidden])').evaluateAll((a) => a.map((n) => n.id.slice(2)))).sort(), VIEWS.std.flat().sort());
  // 別の項目で押し直すと，そちらへ．文のない番号は，枠の先頭
  await p.hover('#base');
  await p.keyboard.press('F1');
  await sleep(150);
  A.equal(await p.locator('#pages .sel td').first().textContent(), '基線長 [cm]');
  await p.keyboard.press('Escape');
  await p.locator('#menu span').last().click();
  await p.locator('.pop').getByText('使い方', { exact: true }).click();
  await sleep(100);
  A.equal(await p.locator('#p-manual').isVisible(), true);
  await p.keyboard.press('Escape');
  // 行に番号がない表の中は，その列の見出しの番号
  await p.keyboard.press('Control+Digit4');
  await sleep(150);
  await p.locator('#fields tr').nth(5).locator('td').nth(3).hover();
  await p.keyboard.press('F1');
  A.equal(await p.evaluate(() => APP.manualAt), 'fields.unit');
  await p.keyboard.press('Escape');
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
