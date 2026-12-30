// 小さい窓：Windowsの表示倍率150%（1366×768が911×512になる）と，窓の枠とタスクバーを引いた1366×697．文字が切れない，届かない部品がない
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('./_page.js');
const { ruler, frames, widening, options, crowded, many } = require('./_look.js'); // Windowsのexeの試験（test/windows/look.js）と同じもの

/* 長い名前のポートにつないだ状態．値は擬似の受信機のもの */
const BOOT = `window.src = hand('serial', 'COM13');
window.api = { load: async () => ({ port: { device: 'COM13', id: 'x' } }), save: async () => ({ ok: true, error: '' }), ports: async () => [{ device: 'COM13', name: 'Silicon Labs CP210x USB to UART Bridge (COM13)', id: 'x' }], info: async () => ({ version: '1' }) };
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
APP.boot({ source: src, api }).then(() => { src.feed('ok', 20); src.feed('weak', 10); APP.act('base', 0.5); });`;
let ui, p;
/* 補正データの行．名前と番号は RTCM 3 の一番長いもの */
const RTCM_ROWS = `RTCM.Monitor.prototype.list = () => [[1005, '基準局の座標', 10, 0], [1077, 'GPS MSM7', 1, 0], [1230, 'GLONASSの符号と搬送波のずれ', 10, 12]].map(([num, title, period, bad]) => ({ num, title, n: 120, bad, period, rate: 1 / period, last: APP.tc - 100 }));`;
before(async () => { ui = await open({ size: [911, 512], scale: 1.5, boot: BOOT, init: frames }); p = ui.page; await p.locator('#p-nav').waitFor(); await p.evaluate(RTCM_ROWS); await p.evaluate(ruler); await sleep(300); });
after(() => ui.close());

for (const [w, h, scale] of [[911, 512, '150%'], [1280, 720, '150%'], [1366, 697, '100%']]) {
  test(`${w}×${h}（${scale}）：4つの配置で，文字が切れず，全部の部品に届く`, async () => {
    await p.setViewportSize({ width: w, height: h });
    const bad = {};
    for (const [i, id] of ['std', 'head', 'corr', 'conf'].entries()) {
      await p.keyboard.press(`Control+Digit${i + 1}`);
      await sleep(250);
      const list = await p.evaluate(() => ruler.parts());
      if (list.length) bad[id] = list;
    }
    A.deepEqual(bad, {});
  });
}
test('どの配置にどの枠を足しても，横に送らずに見える', async () => {
  for (const [w, h] of [[1440, 860], [1366, 768], [1280, 720], [911, 512]]) { // docs/UI.md の3つと，1366×768の150%
    await p.setViewportSize({ width: w, height: h });
    const bad = await p.evaluate(async () => {
      const out = [], wait = () => new Promise((r) => setTimeout(r, 130)), over = () => [...document.querySelectorAll('.p:not([hidden])')].map((s) => [s.id, s.children[1]]).filter(([, b]) => b.scrollWidth > b.clientWidth + 1).map(([id, b]) => `${id} ${b.scrollWidth}/${b.clientWidth}`);
      for (const l of ['std', 'head', 'corr', 'conf']) {
        for (const [id] of APP.titles().filter(([x]) => x !== 'manual')) {
          APP.act('layout', l);
          APP.act('layoutReset');
          if (document.querySelector(`#p-${id}:not([hidden])`)) continue;
          APP.act('show', id);
          await wait();
          const n = document.querySelector(`#p-${id}`).getBoundingClientRect(), list = over();
          if (list.length) out.push(`${l}＋${id}：${list}`);
          if (n.width < 200 || n.right > innerWidth) out.push(`${l}＋${id}：幅 ${n.width}`);
        }
      }
      for (const l of ['std', 'head', 'corr', 'conf']) { APP.act('layout', l); APP.act('layoutReset'); }
      APP.act('layout', 'std');
      return out;
    });
    A.deepEqual(bad, [], `${w}×${h}`);
  }
});
test('枠を足すと，足りない分だけ列が広がる．足した枠を閉じれば，元の幅．差し替えも同じ', async () => {
  await p.setViewportSize({ width: 1440, height: 860 });
  await widening(p);
});
test('3つの列が入りきらない窓：仕切り線を動かしても，触っていない列は，窓を広げれば要る幅に戻る．押しただけでは何も変わらない', async () => {
  const wide = () => p.evaluate(() => ['config', 'level', 'static'].map((id) => document.getElementById(`p-${id}`).getBoundingClientRect().width)), view = () => p.evaluate(() => JSON.stringify(APP.view));
  await p.setViewportSize({ width: 911, height: 512 });
  await p.evaluate(() => { APP.act('layout', 'std'); APP.act('layoutReset'); });
  for (const [from, name] of [['diag', '設定'], ['heading', '静止試験']]) { await p.click(`#p-${from} h2`, { button: 'right' }); await p.locator('.pop').getByText(name, { exact: true }).click(); await sleep(150); }
  const [a, b, c] = await wide(), was = await view(), g = await p.locator('.gut.v').first().boundingBox();
  A.ok(a < 392 && c < 348, `${[a, b, c]}`); // 要る幅は，設定が392，静止試験が348
  await p.mouse.move(g.x + 2, g.y + 100);
  await p.mouse.down();
  await p.mouse.move(g.x + 2, g.y + 110);
  await p.mouse.up();
  A.deepEqual([await wide(), await view()], [[a, b, c], was]);
  await p.mouse.move(g.x + 2, g.y + 100);
  await p.mouse.down();
  await p.mouse.move(g.x + 7, g.y + 100, { steps: 5 });
  await p.mouse.up();
  A.deepEqual(await wide(), [a + 5, b - 5, c]);
  await p.setViewportSize({ width: 1440, height: 860 });
  await sleep(150);
  A.deepEqual(await wide(), [a + 5, 1424 - a - 5 - 348, 348]); // 左は，利用者が決めた幅のまま
  A.deepEqual(await p.evaluate(() => { const n = document.querySelector('.pane-static'); return n.scrollWidth - n.clientWidth; }), 0);
  await p.evaluate(() => APP.act('layoutReset'));
});
test('RTCM：狭い枠でも，5つの列が全部見える．見出しも切れない', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  for (const [l, id] of [['corr', 'rtcm'], ['std', 'rtcm'], ['conf', 'rtcm']]) { // conf では，いちばん狭い（240 px台）
    const got = await p.evaluate(async ([l, id]) => {
      APP.act('layout', l);
      APP.act('show', id);
      await new Promise((r) => setTimeout(r, 300));
      const t = document.querySelector('#rtcm'), b = t.parentElement.getBoundingClientRect(), all = [...t.querySelectorAll('th,td')];
      const out = { head: [...t.querySelectorAll('th')].map((n) => n.textContent), rows: [...t.rows].slice(1).map((r) => r.cells.length), cut: all.filter((n) => { const r = n.getBoundingClientRect(); return r.right > b.right + 1 || n.scrollWidth > n.clientWidth + 1; }).map((n) => n.textContent) };
      APP.act('layoutReset');
      return out;
    }, [l, id]);
    A.deepEqual(got, { head: ['番号', '内容', '周期 [s]', '最後に届いた時刻 [UTC]', 'CRCエラー [回]'], rows: [5, 5, 5], cut: [] }, l);
  }
});
test('RTCM：一番狭い形でも，見出しの升と，下の値の升の，左端と幅がそろう', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  const got = await p.evaluate(async () => {
    APP.act('layout', 'conf');
    APP.act('show', 'rtcm');
    await new Promise((r) => setTimeout(r, 300));
    const t = document.querySelector('#rtcm'), of = (r) => [...r.cells].map((c) => { const b = c.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.width)]; }), out = [t.parentElement.clientWidth, of(t.rows[0]), of(t.rows[1])];
    APP.act('layoutReset');
    return out;
  });
  A.ok(got[0] < 300, String(got[0]));
  A.deepEqual(got[1], got[2]);
});
test('衛星レベル：低い枠でも，目盛りの数字が重ならない', async () => {
  const got = await p.evaluate(async () => {
    const real = CanvasRenderingContext2D.prototype.fillText, out = {};
    let now = [];
    CanvasRenderingContext2D.prototype.fillText = function (s, x, y) { if (this.canvas.closest('#p-level') && x < 30) now.push([s, y]); return real.call(this, s, x, y); };
    for (const [l, w] of [['std', 911], ['std+static', 911], ['std+twopoint', 911]]) {
      APP.act('layout', 'std');
      if (l !== 'std') APP.act('show', l.slice(4));
      frame();
      now = [];
      APP.act('layout', 'std');
      frame();
      out[l] = now.slice(now.findLastIndex(([s]) => s === '0')); // 最後の1回ぶん．0から上へ描く
    }
    CanvasRenderingContext2D.prototype.fillText = real;
    APP.act('layoutReset');
    return out;
  });
  for (const [l, list] of Object.entries(got)) { A.ok(list.length >= 1, l); list.slice(1).forEach(([s, y], i) => A.ok(list[i][1] - y >= 11, `${l}：${list[i][0]}と${s}が${list[i][1] - y} px`)); }
});
test('メッセージの中身：狭い枠では，「_」のあとで折る．語の途中で折れない', async () => {
  await p.setViewportSize({ width: 911, height: 512 });
  const got = await p.evaluate(async () => {
    APP.act('layout', 'conf');
    APP.pick = 'UNIHEADINGA';
    const lines = (n) => { // 見えている行ごとの字
      const out = [], w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT), g = document.createRange();
      while (w.nextNode()) for (let i = 0; i < w.currentNode.length; i++) { g.setStart(w.currentNode, i); g.setEnd(w.currentNode, i + 1); const y = Math.round(g.getBoundingClientRect().top); if (!out.length || out.at(-1)[0] !== y) out.push([y, '']); out.at(-1)[1] += w.currentNode.data[i]; }
      return out.map((x) => x[1]);
    };
    const out = [];
    for (const s of ['noslave', 'ok']) {
      src.feed(s, 1);
      await new Promise((r) => setTimeout(r, 300));
      const cells = [...document.querySelectorAll('#fields td:nth-child(3)')].filter((c) => c.textContent.includes('_'));
      out.push(...cells.map((c) => [c.textContent, ...lines(c)]));
    }
    return out;
  });
  // 受信機が出す一番長い INSUFFICIENT_OBS は折れる．入るものは折らない（名前から「（推測）」を外して，値の欄が広くなった）
  A.deepEqual(got, [['INSUFFICIENT_OBS', 'INSUFFICIENT_', 'OBS'], ['SOL_COMPUTED', 'SOL_COMPUTED'], ['NARROW_INT', 'NARROW_INT']]);
});
test('小さい方位計：針が，どの向きでも方位の字に重ならない', async () => {
  for (const [w, h] of [[911, 512], [1280, 720], [1366, 768], [1440, 860]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.keyboard.press('Control+Digit1');
    await sleep(300);
    const hit = await p.evaluate(() => {
      const dial = document.querySelector('#dial'), needle = dial.querySelectorAll('g')[1], arrow = needle.querySelector('path[fill]'), texts = [...dial.querySelectorAll('text')].map((n) => [n.textContent, n.getBBox()]), keep = needle.getAttribute('transform'), out = [];
      const box = dial.getBoundingClientRect(), root = dial.createSVGPoint();
      for (let a = 0; a < 360; a++) {
        needle.setAttribute('transform', `rotate(${a} ${needle.center})`);
        const m = dial.getScreenCTM().inverse().multiply(arrow.getScreenCTM());
        for (let s = 0; s <= arrow.getTotalLength(); s += 0.5) { // 矢の輪郭
          const q = arrow.getPointAtLength(s);
          Object.assign(root, { x: q.x, y: q.y });
          const { x, y } = root.matrixTransform(m);
          for (const [name, b] of texts) if (x > b.x && x < b.x + b.width && y > b.y + 3 && y < b.y + b.height - 3 && !out.includes(name)) out.push(name); // 字の箱は，上下に3 pxほど余る
        }
      }
      needle.setAttribute('transform', keep);
      for (const [name, b] of texts) if (b.x < 0 || b.y < -3 || b.x + b.width > box.width || b.y + b.height > box.height + 3) out.push(`図の外 ${name}`);
      return out;
    });
    A.deepEqual(hit, [], `${w}×${h}`);
  }
});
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
    A.deepEqual(await many(p), [], `${w}×${h}`);
  }
});
test('設定：選べる値の全部が，今の値と新しい値の欄に切れずに入る', async () => {
  for (const [w, h] of [[1366, 768], [1024, 600], [911, 512]]) { // 後ろの2つでは，一番長い値を2行に折る
    await p.setViewportSize({ width: w, height: h });
    A.deepEqual(await options(p), [], `${w}×${h}`);
  }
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
    await crowded(p);
  }
});
/* 1 pxに満たない分だけ縮んでも，終わりが「…」になる．scrollWidthや，端数を許す比べ方では見つからないので，幅が少しも変わらないことを見る */
test('ステータスバー：記録を止めた直後，「保存　場所」が入りきらなくても，縮むのはそれだけ', async () => {
  await p.evaluate(() => { src.feed('ok', 30); Object.assign(APP.link, { port: 'COM3', baud: 115200 }); Object.assign(APP.rx, { lines: 367200, ver: { model: 'UM982', fw: 'R4.10Build11833', sim: false, t: APP.t } }); APP.recEnd = { time: '23:58:58', byHand: true }; });
  const widths = async (say) => { await p.evaluate((s) => APP.say(s), say); await sleep(200); return p.locator('#sb > span:visible').evaluateAll((a) => a.map((n) => [n.id, n.getBoundingClientRect().width, ruler.lack(n) > 1])); };
  for (const w of [1024, 1093, 1200]) {
    await p.setViewportSize({ width: w, height: 600 });
    const free = await widths(''), full = await widths('保存　C:\\Users\\wasa\\OneDrive\\ドキュメント\\UM-center\\um982_20261229_120000.log'.padEnd(140, '0'));
    A.deepEqual(free.map(([id]) => id), ['s-port', 's-model', 's-lines', 's-last', 's-rec'], JSON.stringify(free));
    A.deepEqual([full.slice(0, -1), full.at(-1)[0], full.at(-1)[2]], [free, 's-say', true], `${w} ${JSON.stringify(full)}`);
  }
  await p.evaluate(() => { APP.recEnd = null; APP.say(''); });
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
