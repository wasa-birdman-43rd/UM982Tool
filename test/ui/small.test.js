// 小さい窓：Windowsの表示倍率150%（1366×768が911×512になる）と，窓の枠とタスクバーを引いた1366×697．文字が切れない，届かない部品がない
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');

/* 長い名前のポートにつないだ状態．値は擬似の受信機のもの */
const BOOT = `window.src = hand('serial', 'COM13');
window.api = { load: async () => ({ port: { device: 'COM13', id: 'x' } }), save: async () => ({ ok: true, error: '' }), ports: async () => [{ device: 'COM13', name: 'Silicon Labs CP210x USB to UART Bridge (COM13)', id: 'x' }], info: async () => ({ version: '1' }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
APP.boot({ source: src, api }).then(() => { src.feed('ok', 20); src.feed('weak', 10); APP.act('base', 0.5); });`;
let ui, p;
before(async () => { ui = await open({ size: [911, 512], scale: 1.5, boot: BOOT }); p = ui.page; await p.locator('#p-nav').waitFor(); await sleep(300); });
after(() => ui.close());

/* 見えている部品のうち，切れているものを集める．縦横に送れる枠の中は，送れば見えるので数えない */
const look = () => p.evaluate(() => {
  const out = [], seen = (n) => n.getClientRects().length > 0;
  if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) out.push('窓からはみ出し');
  for (const n of document.querySelectorAll('#tb > *, #menu > *')) { const r = n.getBoundingClientRect(); if (r.right > innerWidth - 2 || r.width < 1) out.push(`窓の外 ${n.id || n.textContent}`); }
  for (const s of document.querySelectorAll('.p:not([hidden])')) {
    const body = s.children[1], c = getComputedStyle(body), b = body.getBoundingClientRect();
    if (!/auto/.test(c.overflowY) && body.scrollHeight > body.clientHeight + 1) out.push(`${s.id} 縦に届かない ${body.scrollHeight}/${body.clientHeight}`);
    if (body.scrollWidth > body.clientWidth + 1 && !(/auto/.test(c.overflowX) && innerWidth < 1000 && /^p-(fields|rtcm)$/.test(s.id))) out.push(`${s.id} 横に切れる ${body.scrollWidth}/${body.clientWidth}`); // 列の多い2つの表は，150%では横に送る
    for (const n of s.querySelectorAll('th,td,h2 span,button,.band,.band div,.band p,#hv b,#hv span')) {
      if (!seen(n) || n.closest('.roll,#fields') || getComputedStyle(n).display === 'inline') continue;
      if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth) out.push(`${s.id} 字が切れる ${n.textContent}`);
      if (n.matches('.band') && n.scrollHeight > n.clientHeight) out.push(`${s.id} 段の字が切れる ${n.textContent}`);
      const r = n.getBoundingClientRect();
      if (r.right > b.right + 1 && !n.closest('h2') && !(innerWidth < 1000 && n.closest('#rtcm'))) out.push(`${s.id} 右に切れる ${n.textContent}`);
    }
    // 診断と方位は，送らなくても全部見える
    if (/diag|heading/.test(s.id) && body.scrollHeight > body.clientHeight + 1) out.push(`${s.id} 1度に見えない ${body.scrollHeight}/${body.clientHeight}`);
  }
  const fix = document.getElementById('fix');
  if (fix && seen(fix)) { const last = [...document.querySelectorAll('#diag tr')].at(-1).getBoundingClientRect(); if (last.bottom > fix.getBoundingClientRect().top + 1) out.push('処置が，診断の表に重なる'); }
  return out;
});
for (const [w, h, scale] of [[911, 512, '150%'], [1280, 720, '150%'], [1366, 697, '100%']]) {
  test(`${w}×${h}（${scale}）：4つの配置で，文字が切れず，全部の部品に届く`, async () => {
    await p.setViewportSize({ width: w, height: h });
    const bad = {};
    for (const [i, id] of ['std', 'head', 'corr', 'conf'].entries()) {
      await p.keyboard.press(`Control+Digit${i + 1}`);
      await sleep(250);
      const list = await look();
      if (list.length) bad[id] = list;
    }
    A.deepEqual(bad, {});
  });
}
test('1366×697：標準の全部の枠が，送らずに見える', async () => {
  await p.setViewportSize({ width: 1366, height: 697 });
  await p.keyboard.press('Control+Digit1');
  await sleep(250);
  A.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.p:not([hidden])')].filter((s) => !/message/.test(s.id) && s.children[1].scrollHeight > s.children[1].clientHeight + 1).map((s) => s.id)), []);
});
test('911×512：衛星配置と方位の図が，読める大きさで残る', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  await p.keyboard.press('Control+Digit1');
  await sleep(250);
  const sky = await p.locator('#p-sky canvas').boundingBox(), dial = await p.locator('#dial circle').first().getAttribute('r');
  A.ok(sky.height >= 100 && sky.width >= 200, JSON.stringify(sky));
  A.ok(+dial >= 40, dial);
});
test('911×512：衛星配置の印が，ほとんど重ならない', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  await p.keyboard.press('Control+Digit1');
  const [n, hit] = await p.evaluate(async () => {
    const at = [], real = CanvasRenderingContext2D.prototype.strokeRect;
    CanvasRenderingContext2D.prototype.strokeRect = function (x, y, w, h) { if (this.canvas.closest('#p-sky')) at.push([x, y, w]); return real.call(this, x, y, w, h); };
    src.lines([]); await new Promise((r) => setTimeout(r, 250));
    CanvasRenderingContext2D.prototype.strokeRect = real;
    const one = at.slice(-new Set(at.map(String)).size); // 最後の1回ぶん
    return [one.length, one.filter((a, i) => one.some((b, j) => i !== j && Math.abs(a[0] - b[0]) < a[2] && Math.abs(a[1] - b[1]) < a[2])).length];
  });
  A.ok(n > 20, `${n}`);
  A.ok(hit <= n / 2, `${n}個のうち${hit}個が重なる`);
});
test('時系列の段を増やしても，段の字が切れたり重なったりしない', async () => {
  for (const [w, h] of [[1366, 768], [911, 512]]) {
    await p.setViewportSize({ width: w, height: h });
    for (const bands of [['hdg', 'pitch', 'len', 'cn', 'sh', 'q'], ['hdg', 'pitch', 'hs', 'ps', 'len', 'alt', 'sh', 'q', 'age', 'cn']]) {
      await p.evaluate((b) => { APP.view.bands = b; APP.keep(); }, bands);
      await sleep(250);
      const bad = await p.locator('.band').evaluateAll((a) => a.flatMap((n) => {
        const b = n.getBoundingClientRect(), kids = [...n.children].map((k) => { const g = document.createRange(); g.selectNodeContents(k); return [k.textContent, g.getBoundingClientRect()]; }), out = [];
        for (const [s, r] of kids) if (r.width && (r.bottom > b.bottom + 1 || r.right > b.right + 1 || r.left < b.left - 1)) out.push(`切れる ${s}`);
        kids.forEach(([s, r], i) => { for (const [t, q] of kids.slice(i + 1)) if (r.right > q.left + 1 && r.left < q.right - 1 && r.bottom > q.top + 3 && r.top < q.bottom - 3) out.push(`重なる ${s} ${t}`); });
        return out;
      }));
      A.deepEqual(bad, [], `${w}×${h} ${bands.length}段`);
    }
  }
  await p.evaluate(() => APP.act('layoutReset'));
});
test('設定：選べる値の全部が，今の値と新しい値の欄に切れずに入る', async () => {
  await p.setViewportSize({ width: 1366, height: 768 });
  await p.keyboard.press('Control+Digit4');
  const bad = await p.evaluate(async () => {
    const out = [], most = Math.max(...UM.SETTINGS.map((s) => (s.options || []).length)), wait = () => new Promise((r) => setTimeout(r, 150));
    const wide = (tr, i) => { const c = tr.children[i], g = document.createRange(); g.selectNodeContents(c.firstElementChild || c); return g.getBoundingClientRect().width + (i === 2 ? 5 + 18 : 10) <= c.getBoundingClientRect().width; }; // 余白と，三角の場所を引く
    for (let k = 0; k < most; k++) {
      const list = UM.SETTINGS.filter((s) => s.options && s.options[k]);
      for (const s of list) APP.rx.cfg[s.key] = { value: s.options[k][0], t: APP.t, raw: '' };
      await wait();
      const rows = Object.fromEntries([...document.querySelectorAll('#config tr[data-help]')].map((r) => [r.dataset.help, r]));
      for (const s of list) if (!wide(rows[`config.${s.key.replace('OUT.', '')}`], 1)) out.push(`今の値 ${s.options[k][1]}`);
      for (const s of list) { const b = rows[`config.${s.key.replace('OUT.', '')}`].querySelector('button'), old = b.textContent; b.textContent = s.options[k][1]; if (!wide(rows[`config.${s.key.replace('OUT.', '')}`], 2)) out.push(`新しい値 ${s.options[k][1]}`); b.textContent = old; }
    }
    APP.rx.cfg = {};
    return out;
  });
  A.deepEqual(bad, []);
});
test('枠を細くしても，表は横に送って全部見える', async () => {
  await p.setViewportSize({ width: 1366, height: 768 });
  for (const [key, col, id, side] of [['Digit4', 'cols', 'config', 0], ['Digit3', 'cols', 'corr', 0], ['Digit2', 'cols', 'static', 2], ['Digit2', 'cols', 'diag', 0]]) {
    await p.keyboard.press(`Control+${key}`);
    await sleep(120);
    const g = await p.locator('.gut.v').nth(side ? 1 : 0).boundingBox();
    await p.mouse.move(g.x + 2, g.y + 300);
    await p.mouse.down();
    await p.mouse.move(side ? 1366 - 160 : 160, g.y + 300, { steps: 3 });
    await p.mouse.up();
    await sleep(200);
    const got = await p.evaluate((id) => { const b = document.querySelector(`#p-${id}`).children[1]; b.scrollLeft = 1e4; const t = b.querySelector('table'), r = b.getBoundingClientRect(); const cut = [...t.rows[0].cells, ...t.rows[2].cells].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent); return { to: Math.round(t.getBoundingClientRect().right - r.left - b.clientWidth), width: r.width, cut, auto: getComputedStyle(b).overflowX }; }, id);
    A.ok(got.width < 200, `${id} ${got.width}`);
    A.deepEqual([id, got.auto, got.cut, Math.abs(got.to) <= 1], [id, 'auto', [], true], JSON.stringify(got));
    await p.evaluate(() => APP.act('layoutReset'));
  }
});
test('ステータスバー：全部が出ても，理由，診断，一時停止，偽データの表示は切れない．知らせと行数から縮む', async () => {
  for (const w of [1366, 911]) {
    await p.setViewportSize({ width: w, height: 512 });
    await p.evaluate(() => { APP.sim = true; APP.act('pause'); APP.link.error = 'COM13を開けません．ほかのソフトが使用中'; APP.link.dropped = 1234; APP.rec = { on: true, path: '', bytes: 12345678 }; APP.say('保存　C:\\Users\\wasa\\Documents\\UM982Tool\\um982_20261227_120000.csv'); });
    await sleep(200);
    const got = await p.locator('#sb > span:visible').evaluateAll((a) => a.map((n) => {
      const r = document.createRange(), b = n.getBoundingClientRect(), c = getComputedStyle(n); // 1画素に満たない不足でも「…」になるので，端数まで比べる
      r.selectNodeContents(n);
      return [n.id, r.getBoundingClientRect().width <= b.width - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) - parseFloat(c.borderRightWidth) + 0.02, b.right <= innerWidth, n.clientWidth];
    }));
    A.deepEqual(got.filter(([id, whole]) => !whole && !/lines|last|say|model/.test(id)), [], `${w}`);
    A.ok(got.every((x) => x[2]), JSON.stringify(got));
    A.ok(got.find((x) => x[0] === 's-say')[3] >= 90, JSON.stringify(got));
    await p.evaluate(() => { APP.sim = false; APP.act('pause'); APP.link.error = ''; APP.link.dropped = 0; APP.rec = { on: false, path: '', bytes: 0 }; APP.say(''); });
  }
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
