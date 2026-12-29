/* 見た目の物差し．字の切れ，横の送り，はみ出し，字の重なり，ヘルプの大きさを数える．
   Linuxの画面の試験（test/ui/，test/help.test.js．Chromium）と，Windowsのexeの試験（test/windows/look.js．WebView2）が，同じものを使う．

   await page.evaluate(ruler)   画面の中に window.ruler を置く．何度呼んでもよい．下の関数は，合わないものの文の配列を返す（空なら合格）
     look()     今の画面の全部．下の4つと，はみ出しを合わせたもの
     tables()   見えている枠の，表の字の切れと，枠の横の送り．速いので，総当たりに使う
     parts()    窓からのはみ出し，届かない部品，枠の字の切れ
     bands()    時系列の右の欄の，字の切れと重なり
     letters()  見えている字の全部（図の中も）の，切れと重なり．字は，実際に描いた場所で見る
     hints()    ヘルプの全部の文を，窓の四隅と中央に出したときの，幅300 px，7行，窓の端．{bad, most:[一番高い順の [番号, 行数, 高さ]]}
     lack(要素) 字が欄に入りきらない長さ[px]．入っていれば0
   文には，どこの，どの字が，何 px 足りないかを入れる．Windowsでは，これがそのまま注釈に出る

   許しているもの（数えない．理由）
     コンソールの受信文字列         折り返さずに流す字．止めれば横に送れる
     tables() の，設定の表          欄の幅は options() が，選べる値の全部で見る
     tables() と parts() の，配信局の一覧   折り返す表．はみ出しは letters() が見る
     911×512での差し替えの一部      3つの列に要る幅が，窓に入らない組（docs/OPEN.md）

   画面を動かして確かめる場面．中身と期待はLinuxとWindowsで同じ．page は Playwright の Page
     fill       画面の中で動く．hand（_page.js）の受信元につないだあと，全部の枠に値を入れる
     swaps(page, 組)      枠の差し替え．組 [[配置, 元の枠, 先の枠],…] を省くと総当たり．{n, bad, tight}
     widths(page)         表のある枠を，要る幅から1 pxずつ広げる
     widening(page)       枠を足す，差し替えると列が広がり，閉じれば戻る．1440×860で
     options(page)        設定の，選べる値の全部
     crowded(page)        ステータスバーに全部が出たとき
     many(page)           時系列の段を増やしたとき
     manual(page)         使い方の枠
   resize(page, 口, 大きさ, 倍率)，drawn(page)  大きさと倍率を変える，図が描き直されるまで待つ */
'use strict';
const A = require('node:assert/strict');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const LAYOUTS = { std: '標準', head: '方位', corr: '補正', conf: '設定' };
/* 枠が横に送らずに見える幅．枠線2と縦のスクロールバー14に，中の表の一番狭い幅（style.css の min-width）を足した値以上 */
const NEED = { config: 392, static: 348, corr: 306, twopoint: 292, diag: 250, nav: 230, heading: 240, scatter: 230, sky: 200, message: 190, level: 240, series: 240, console: 240, rtcm: 240, fields: 240 };
/* 見る大きさと倍率．大きさは，倍率を掛ける前の長さ（ページの中の px）．1024×600は窓の一番小さい大きさ．
   後ろの2つは，画面が1366×768のPCで，倍率を上げたときに窓が入る大きさ */
const SIZES = [...[[1440, 860], [1366, 768], [1024, 600]].flatMap((size) => [1, 1.25, 1.5].map((scale) => [size, scale])), [[1093, 614], 1.25], [[911, 512], 1.5]];

/* 描画を試験から呼べるようにする（window.frame）．毎回の0.1秒を待たないため．ページのスクリプトより前に動かす */
const frames = () => { const real = window.setInterval; window.setInterval = (f, ms) => { if (ms === 100) window.frame = f; return real(f, ms); }; };

const ruler = () => {
  if (window.ruler) return;
  const range = document.createRange(), seen = (n) => n.getClientRects().length > 0, all = (root, sel) => [...root.querySelectorAll(sel)];
  const px = (v) => `${Math.ceil(v * 10 - 1e-6) / 10} px`, say = (s) => { const t = String(s).replace(/\s+/g, ' ').trim(); return `「${t.length > 32 ? `${t.slice(0, 32)}（略）` : t}」`; };
  const panes = () => all(document, '.p:not([hidden])'), place = (n) => { const s = n.closest('.p,#tip,.pop,#ask,#menu,#tb,#sb'); return s ? s.id || s.className : n.id || n.tagName; };
  /* 1画素に満たない不足でも「…」になるので，端数まで比べる．0.02は計算の端数 */
  const lack = (n) => {
    range.selectNodeContents(n);
    const c = getComputedStyle(n), over = range.getBoundingClientRect().width - (n.getBoundingClientRect().width - ['paddingLeft', 'paddingRight', 'borderRightWidth'].reduce((s, k) => s + parseFloat(c[k]), 0));
    return Math.max(n.scrollWidth - n.clientWidth, over > 0.02 ? over : 0);
  };
  const cut = (n) => `${place(n)}${say(n.textContent || n.value)} ${px(lack(n))}足りない`;

  /* ---- 図の中の字．最後に描いた1回ぶんを，図ごとに残す ---- */
  const drawn = new WeakMap(), pen = CanvasRenderingContext2D.prototype, { clearRect, fillText } = pen;
  pen.clearRect = function (...a) { drawn.set(this.canvas, []); return clearRect.apply(this, a); }; // PLOT.fit が，描く前に消す
  pen.fillText = function (s, x, y) {
    const m = this.measureText(s);
    if (drawn.has(this.canvas) && String(s).trim()) drawn.get(this.canvas).push({ s, left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight, top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent });
    return fillText.call(this, s, x, y);
  };

  const tables = () => panes().filter((s) => s.id !== 'p-console').flatMap((s) => {
    const b = s.children[1], out = b.scrollWidth > b.clientWidth ? [`${s.id} 横に送る ${px(b.scrollWidth - b.clientWidth)}（中身${b.scrollWidth}，枠${b.clientWidth}）`] : [];
    return [...out, ...all(b, 'th,td:not(.in)').filter((n) => seen(n) && n.textContent && !n.closest('.roll,#config') && lack(n)).map(cut)];
  });

  const parts = () => {
    const out = [], page = document.documentElement;
    if (page.scrollWidth > innerWidth || page.scrollHeight > innerHeight) out.push(`窓からはみ出し ${page.scrollWidth}×${page.scrollHeight}`);
    for (const n of all(document, '#tb > *, #menu > *')) { const r = n.getBoundingClientRect(); if (r.right > innerWidth - 2 || r.width < 1) out.push(`窓の外 ${n.id || say(n.textContent)} ${px(r.right - innerWidth + 2)}`); }
    for (const s of panes()) {
      const body = s.children[1], c = getComputedStyle(body), b = body.getBoundingClientRect(), moves = body.scrollWidth > body.clientWidth + 1;
      if (!/auto/.test(c.overflowY) && body.scrollHeight > body.clientHeight + 1) out.push(`${s.id} 縦に届かない ${px(body.scrollHeight - body.clientHeight)}`);
      if (moves) out.push(`${s.id} 横に送る ${px(body.scrollWidth - body.clientWidth)}（中身${body.scrollWidth}，枠${body.clientWidth}）`);
      for (const n of all(s, 'th,td,h2 span,button,.band,.band div,.band p,#hv b,#hv span')) {
        if (!seen(n) || n.closest('.roll,#fields') || getComputedStyle(n).display === 'inline') continue;
        if (n.scrollWidth > n.clientWidth + 1 && n.clientWidth) out.push(cut(n));
        if (n.matches('.band') && n.scrollHeight > n.clientHeight) out.push(`${s.id} 段の字が切れる ${say(n.textContent)} ${px(n.scrollHeight - n.clientHeight)}`);
        const r = n.getBoundingClientRect();
        if (!moves && r.right > b.right + 1 && !n.closest('h2')) out.push(`${s.id} 右に切れる ${say(n.textContent)} ${px(r.right - b.right)}`);
      }
      // 診断と方位は，送らなくても全部見える
      if (/diag|heading/.test(s.id) && body.scrollHeight > body.clientHeight + 1) out.push(`${s.id} 1度に見えない ${px(body.scrollHeight - body.clientHeight)}`);
    }
    const fix = document.getElementById('fix');
    if (fix && seen(fix)) { const over = all(document, '#diag tr').at(-1).getBoundingClientRect().bottom - fix.getBoundingClientRect().top; if (over > 1) out.push(`処置が，診断の表に重なる ${px(over)}`); }
    return out;
  };

  const bands = () => all(document, '.band').filter(seen).flatMap((n) => {
    const b = n.getBoundingClientRect(), kids = [...n.children].map((k) => { range.selectNodeContents(k); return [k.textContent, range.getBoundingClientRect()]; }), out = [];
    for (const [s, r] of kids) { const over = Math.max(r.bottom - b.bottom, r.right - b.right, b.left - r.left); if (r.width && over > 1) out.push(`時系列の欄 ${say(s)} ${px(over)}切れる`); }
    kids.forEach(([s, r], i) => { for (const [t, q] of kids.slice(i + 1)) if (r.right > q.left + 1 && r.left < q.right - 1 && r.bottom > q.top + 3 && r.top < q.bottom - 3) out.push(`時系列の欄 ${say(s)}と${say(t)}が重なる`); });
    return out;
  });

  /* 見えている字の全部．{s, n, box:[左,上,右,下]}．上下は，字の高さ（書体が持つ余白を除く） */
  const letters = () => {
    const out = [], ink = [], known = new Map(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const meet = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])], none = [-1e6, -1e6, 1e6, 1e6];
    /* n の中身が見える範囲．show は全部，hard は，送っても届かないもの（送れる枠より内側の，はみ出しを隠す箱） */
    const clip = (n) => {
      if (!n || n === document.documentElement) return { show: [0, 0, innerWidth, innerHeight], hard: [0, 0, innerWidth, innerHeight] };
      if (known.has(n)) return known.get(n);
      const c = getComputedStyle(n), up = c.position === 'fixed' ? clip(null) : clip(n.parentElement), r = n.getBoundingClientRect(), way = (v) => (/auto|scroll/.test(v) ? 'move' : v === 'visible' ? '' : 'hide');
      const [x, y] = c.display === 'inline' ? ['', ''] : [way(c.overflowX), way(c.overflowY)], left = r.left + n.clientLeft, top = r.top + n.clientTop, own = [x ? left : -1e6, y ? top : -1e6, x ? left + n.clientWidth : 1e6, y ? top + n.clientHeight : 1e6];
      const free = (way) => (way === 'move' ? none : null), a = free(x), b = free(y), hard = [(a || up.hard)[0], (b || up.hard)[1], (a || up.hard)[2], (b || up.hard)[3]];
      const got = { show: meet(up.show, own), hard: meet(hard, [x === 'hide' ? own[0] : -1e6, y === 'hide' ? own[1] : -1e6, x === 'hide' ? own[2] : 1e6, y === 'hide' ? own[3] : 1e6]) };
      known.set(n, got);
      return got;
    };
    const add = (t, s, n, box, { show, hard }) => {
      window.ruler.count++;
      const over = Math.max(hard[0] - box[0], box[2] - hard[2]), deep = Math.max(hard[1] - box[1], box[3] - hard[3]);
      if (over > 0.5) out.push(`${place(n)}${say(s)} 横に${px(over)}切れる`);
      if (deep > 0.5) out.push(`${place(n)}${say(s)} 縦に${px(deep)}切れる`);
      const at = meet(box, show);
      if (at[2] - at[0] > 1 && at[3] - at[1] > 1) ink.push({ s, n, from: t, box: at, group: n.closest('.pop,#tip,#ask,.p,#menu,#tb,#sb') });
    };
    while (walk.nextNode()) {
      const text = walk.currentNode, n = text.parentElement;
      if (!text.data.trim() || !seen(n) || n.closest('#raw,script') || getComputedStyle(n).visibility === 'hidden') continue;
      const c = getComputedStyle(n), half = parseFloat(c.fontSize) * 0.45, own = n.closest('td,th') || n;
      if ((/hidden|clip/.test(c.overflowX) || own !== n || n.matches('td,th')) && lack(own)) { const s = cut(own); if (!out.includes(s)) out.push(s); }
      range.selectNodeContents(text);
      for (const r of range.getClientRects()) if (r.width) add(text, text.data, n, [r.left, (r.top + r.bottom) / 2 - half, r.right, (r.top + r.bottom) / 2 + half], clip(n));
    }
    for (const n of all(document, 'input:not([type=range])')) if (seen(n) && n.scrollWidth > n.clientWidth) out.push(cut(n));
    for (const n of all(document, 'canvas')) {
      if (!seen(n)) continue;
      const r = n.getBoundingClientRect(), list = drawn.get(n), edge = [r.left, r.top, r.right, r.bottom];
      if (!list) { out.push(`${place(n)} 図の字を読めていない`); continue; }
      for (const t of list) add(t, t.s, n, [r.left + t.left, r.top + t.top, r.left + t.right, r.top + t.bottom], { show: meet(clip(n).show, edge), hard: meet(clip(n).hard, edge) });
    }
    ink.forEach((a, i) => {
      for (const b of ink.slice(i + 1)) {
        if (a.group !== b.group || a.from === b.from) continue; // 「…」になった字は，1つの字が2か所にあることになる
        const [l, t, r, d] = meet(a.box, b.box);
        if (r - l > 1 && d - t > 1) out.push(`${place(a.n)}${say(a.s)}と${say(b.s)}が重なる（横${px(r - l)}，縦${px(d - t)}）`);
      }
    });
    return out;
  };

  /* 500 msの待ちだけを飛ばす．ほかの待ちはそのまま */
  const wait = window.setTimeout;
  window.setTimeout = (f, ms, ...a) => { if (ms !== 500 || !window.quick) return wait(f, ms, ...a); f(...a); return 0; };
  const hints = () => {
    window.quick = true;
    const spot = document.createElement('div'), bad = [], most = [], move = (n, x, y) => n.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
    document.body.append(spot);
    const [W, H] = [innerWidth, innerHeight], w = 40, h = 17;
    for (const id of Object.keys(HELP).filter((k) => !HELP[k].text)) for (const [x, y] of [[0, 0], [W - w, 0], [0, H - h], [W - w, H - h], [W / 2, H / 2]]) {
      spot.style.cssText = `position:fixed;z-index:9;left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
      move(document.body, 1, 1);
      delete spot.dataset.help;
      if (document.querySelector('#tip')) bad.push(`${id}：前のヒントが残っている`);
      spot.dataset.help = id;
      move(spot, x + 2, y + 2);
      const tip = document.querySelector('#tip');
      if (!tip) { bad.push(`${id}：出ない`); continue; }
      const r = tip.getBoundingClientRect(), [b, ...rest] = tip.children, c = getComputedStyle(b), line = parseFloat(getComputedStyle(tip).lineHeight);
      const lines = (b.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom) + rest.reduce((s, n) => s + n.getBoundingClientRect().height, 0)) / line;
      if (b.textContent !== HELP[id].title.replaceAll('`', '')) bad.push(`${id}：違う文 ${b.textContent}`);
      if (r.width > 300) bad.push(`${id}：幅 ${r.width}`);
      if (lines > 7.01 || r.height > 7 * line + 20) bad.push(`${id}：${lines.toFixed(1)}行 ${r.height}px`);
      const wide = [tip, ...all(tip, '*')].filter((n) => n.scrollWidth > n.clientWidth && n.clientWidth);
      if (wide.length) bad.push(`${id}：横にはみ出す ${px(Math.max(...wide.map((n) => n.scrollWidth - n.clientWidth)))}`);
      if (r.left < 0 || r.top < 0 || r.right > W || r.bottom > H) bad.push(`${id}：窓の外 ${px(Math.max(-r.left, -r.top, r.right - W, r.bottom - H))}`);
      if (r.left < x + w && r.right > x && r.top < y + h && r.bottom > y) bad.push(`${id}：項目に重なる`);
      if (!x && !y) most.push([id, Math.round(lines * 10) / 10, Math.round(r.height)]);
    }
    move(document.body, 1, 1);
    spot.remove();
    window.quick = false;
    return { bad, most: most.sort((a, b) => b[1] - a[1] || b[2] - a[2]) };
  };

  window.ruler = { count: 0, lack, tables, parts, bands, letters, hints, look: () => [...new Set([...parts(), ...tables(), ...bands(), ...letters()])] };
};

/* ---- 大きさと倍率 ----
   倍率は，CDPの Emulation.setDeviceMetricsOverride の上書き．字の配置は，その倍率の画素で計算し直される．
   Windowsの表示倍率そのものではない（窓の枠，WindowsがアプリへDPIを知らせる道，字をにじませる設定は，100%のまま） */
async function resize(page, session, [width, height], scale = 1) {
  if (page.viewportSize()) await page.setViewportSize({ width, height }); // Playwrightが開いた画面では，Playwrightにも同じ大きさを伝える
  await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await page.waitForFunction(([w, h, s]) => innerWidth === w && innerHeight === h && Math.abs(devicePixelRatio - s) < 1e-3, [width, height, scale]);
}
/* 図が今の大きさで描き直されるまで */
async function drawn(page) {
  await sleep(250); // 描くのは0.1秒ごと
  await page.waitForFunction(() => [...document.querySelectorAll('canvas')].every((c) => { // 大きさの決め方は PLOT.fit と同じ
    const r = c.parentElement.getBoundingClientRect(), at = (v) => Math.floor(v * devicePixelRatio + 0.05);
    return !r.width || (c.width === at(r.right) - at(r.left) && c.height === at(r.bottom) - at(r.top));
  }));
}
const named = ([[w, h], scale]) => `${w}×${h} ${scale * 100}%`;
/* 今の状態のまま，配置と大きさを変えて見る．返すのは [[配置と大きさ, 文], …] と，見た字の数 */
async function every(page, session, layouts = Object.keys(LAYOUTS), sizes = SIZES) {
  await page.evaluate(ruler);
  await sleep(1100); // 位置の散らばりは，中身が変わっても毎秒1回しか描かない．物差しを置いてから1度は描かせる
  const bad = [];
  let count = 0;
  for (const size of sizes) {
    await resize(page, session, ...size);
    for (const id of layouts) {
      await page.evaluate((l) => { APP.act('layout', l); APP.act('layoutReset'); }, id);
      await drawn(page);
      const [list, n] = await page.evaluate(() => { ruler.count = 0; return [ruler.look(), ruler.count]; });
      count += n;
      bad.push(...list.map((s) => [`${LAYOUTS[id]} ${named(size)}`, s]));
    }
  }
  return { bad, count };
}
/* 同じところの同じ字は，1行にまとめる．足りない長さは，大きさごとに書く */
function digest(bad) {
  const groups = new Map();
  for (const [where, s] of bad) {
    const key = s.replace(/[\d.]+ px/g, '◯ px'), lacks = (s.match(/[\d.]+ px/g) || []).join('，');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(`${where}${lacks && `（${lacks}）`}`);
  }
  return [...groups].map(([key, list]) => `${key.replaceAll('◯ px', '')}：${list.join('，')}`);
}
/* 1件もなければ合格．あれば，何がどこでどれだけ，を文にして落とす */
function none(bad, what = '字の切れ，横の送り，はみ出し，重なり') {
  const list = Array.isArray(bad[0]) ? digest(bad) : bad;
  if (list.length) A.fail(`${what}　${list.length}種類\n${list.join('\n')}`);
}

/* ---- 場面 ---- */
/* 全部の枠を1度出し，静止試験と2点の差にも値を入れておく．window.src につないだあとで，画面の中で動く */
const fill = () => {
  RTCM.Monitor.prototype.list = () => [[1005, '基準局の座標', 10, 0], [1077, 'GPS MSM7', 1, 0], [1230, 'GLONASSの符号と搬送波のずれ', 10, 12]].map(([num, title, period, bad]) => ({ num, title, n: 120, bad, period, rate: 1 / period, last: APP.tc - 100 }));
  src.feed('ok', 20);
  for (const id of ['static', 'twopoint']) APP.act('show', id);
  const press = (id) => document.querySelector(`[data-help="${id}"]`).click();
  press('static.start'); press('twopoint.startA'); src.feed('ok', 20); press('twopoint.stopA'); press('twopoint.startB'); src.feed('ok', 20); press('twopoint.stopB');
  src.feed('weak', 10);
  APP.act('base', 0.5);
  for (const [id] of APP.titles()) if (id !== 'manual') { APP.act('show', id); frame(); }
  APP.act('layoutReset');
};

/* 枠の差し替え．組を省くと，4つの配置の枠と，ほかの14枠の総当たり */
function swaps(page, pairs = null) {
  return page.evaluate(({ need, pairs }) => {
    const out = { n: 0, bad: [], tight: 0 }, names = Object.fromEntries(APP.titles()), ids = Object.keys(names).filter((x) => x !== 'manual'), shown = () => [...document.querySelectorAll('.p:not([hidden])')];
    for (const l of ['std', 'head', 'corr', 'conf']) {
      APP.act('layout', l);
      for (const a of shown().map((s) => s.id.slice(2))) for (const b of ids) {
        if (a === b || (pairs && !pairs.some((x) => x[0] === l && x[1] === a && x[2] === b))) continue;
        document.querySelector(`#p-${a} h2`).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
        [...document.querySelectorAll('.pop [data-help="menu.swap"]')].find((x) => x.children[1].textContent === names[b]).click();
        out.n++;
        let list = ruler.tables();
        if (list.length) { frame(); list = ruler.tables(); } // 図は，次の描画で大きさが合う
        const sum = APP.view.panes.reduce((t, c) => t + (c.length ? Math.max(...c.map(([id]) => need[id])) + 4 : 0), 4); // 列の間と両端は4 px
        if (sum > innerWidth) out.tight++; else if (list.length) out.bad.push(`${l} ${a}→${b}：${list}`);
        APP.act('layoutReset');
      }
    }
    return out;
  }, { need: NEED, pairs });
}
/* 表のある枠を，要る幅から480まで1 pxずつ広げる．縦のスクロールバーがないときと，あるとき．1440×860で */
function widths(page) {
  return page.evaluate((need) => {
    const out = [];
    for (const id of ['static', 'fields', 'rtcm', 'twopoint', 'corr', 'config', 'diag', 'nav']) for (const tall of [776, 130]) for (let w = Math.max(need[id], tall < 700 ? need.console : 0); w <= 480; w++) {
      APP.set.layouts.std = { cols: [w, 1428 - w, 1], panes: [[[id, tall], ...(tall < 700 ? [['console', 772 - tall]] : [])], [['level', 776]], []], bands: ['hdg'], span: 60 };
      APP.act('layout', 'std');
      const got = document.querySelector(`#p-${id}`).offsetWidth, list = ruler.tables().filter((x) => x.startsWith(`p-${id}`));
      if (got !== w || list.length) out.push(`${id} ${got}/${w} ${tall}：${list}`);
    }
    APP.act('layoutReset');
    return out;
  }, NEED);
}
/* 枠を足すと，足りない分だけ列が広がる．足した枠を閉じれば，元の幅．差し替えも同じ．1440×860で */
async function widening(page) {
  const wide = () => page.evaluate(() => ['message', 'level', 'heading'].map((id) => document.getElementById(`p-${id}`).getBoundingClientRect().width));
  await page.keyboard.press('Control+Digit1');
  await sleep(150);
  A.deepEqual(await wide(), [264, 824, 336]);
  await page.evaluate(() => APP.act('show', 'config'));
  await sleep(150);
  // 設定の枠に要る幅は392（枠線2，表374，縦のスクロールバー14と，端数2）．足りない128は，中央から
  A.deepEqual(await wide(), [392, 696, 336]);
  await page.evaluate(() => APP.act('pane', 'config'));
  await sleep(150);
  A.deepEqual(await wide(), [264, 824, 336]);
  const swap = async (from, name) => { await page.click(`#p-${from} h2`, { button: 'right' }); await page.locator('.pop').getByText(name, { exact: true }).click(); await sleep(150); };
  const pull = async (n, to) => { const g = await page.locator('.gut.v').nth(n).boundingBox(); await page.mouse.move(g.x + 2, g.y + 300); await page.mouse.down(); await page.mouse.move(g.x + 2 + to, g.y + 300, { steps: 3 }); await page.mouse.up(); };
  await swap('diag', '設定');
  A.deepEqual(await wide(), [392, 696, 336]);
  // 広げている間に，ほかの仕切り線を動かしても，元の幅は覚えている
  await pull(1, -50);
  A.deepEqual(await wide(), [392, 646, 386]);
  await swap('config', '診断');
  A.deepEqual(await wide(), [264, 774, 386]);
  // 利用者が狭くした列は，狭いまま．入らない枠を入れたときだけ，また広がる
  await pull(0, -64);
  A.deepEqual(await wide(), [200, 838, 386]);
  await page.keyboard.press('Control+Digit2');
  await page.keyboard.press('Control+Digit1');
  A.deepEqual(await wide(), [200, 838, 386]);
  await swap('diag', '設定');
  A.deepEqual(await wide(), [392, 646, 386]);
  await page.evaluate(() => APP.act('layoutReset'));
  A.deepEqual(await wide(), [264, 824, 336]);
  // メニューから足したときも同じ
  await pull(0, -40);
  A.deepEqual(await wide(), [224, 864, 336]);
  await page.evaluate(() => APP.act('show', 'config'));
  await sleep(150);
  A.deepEqual(await wide(), [392, 696, 336]);
  await page.evaluate(() => APP.act('layoutReset'));
}
/* 設定：選べる値の全部が，今の値と新しい値の欄に切れずに入る */
async function options(page) {
  await page.keyboard.press('Control+Digit4');
  return page.evaluate(async () => {
    const out = [], most = Math.max(...UM.SETTINGS.map((s) => (s.options || []).length)), wait = () => new Promise((r) => setTimeout(r, 150));
    const room = (tr, i) => { const c = tr.children[i], g = document.createRange(); g.selectNodeContents(c.firstElementChild || c); return c.getBoundingClientRect().width - g.getBoundingClientRect().width - (i === 2 ? 5 + 18 : 10); }; // 余白と，三角の場所を引く
    const look = (tr, i, name) => { const left = room(tr, i); if (!(left >= 0)) out.push(`${name} ${(-left).toFixed(1)} px足りない`); };
    for (let k = 0; k < most; k++) {
      const list = UM.SETTINGS.filter((s) => s.options && s.options[k]);
      for (const s of list) APP.rx.cfg[s.key] = { value: s.options[k][0], t: APP.t, raw: '' };
      await wait();
      const rows = Object.fromEntries([...document.querySelectorAll('#config tr[data-help]')].map((r) => [r.dataset.help, r]));
      for (const s of list) look(rows[`config.${s.key.replace('OUT.', '')}`], 1, `今の値「${s.options[k][1]}」`);
      for (const s of list) { const b = rows[`config.${s.key.replace('OUT.', '')}`].querySelector('button'), old = b.textContent; b.textContent = s.options[k][1]; look(rows[`config.${s.key.replace('OUT.', '')}`], 2, `新しい値「${s.options[k][1]}」`); b.textContent = old; }
    }
    APP.rx.cfg = {};
    return out;
  });
}
/* ステータスバー：全部（9つ）が出ても，理由，診断，一時停止，記録，偽データの表示は切れない．知らせと行数から縮む．記録の欄は，記録中と，終わったあと．
   右端の0.5は，letters() と同じ余裕．ブラウザによって，幅の計算の端数（1/64 px）だけ窓を越える */
async function crowded(page) {
  for (const [rec, recEnd, want] of [[{ on: true, path: '', bytes: 12345678 }, null, '記録 12.3 MB'], [{ on: false, path: '', bytes: 0 }, { time: '23:58:58', byHand: false }, '記録終了 23:58:58']]) {
    await page.evaluate(([rec, recEnd]) => { src.feed('weak', 10); APP.sim = true; APP.act('pause'); APP.link.error = 'COM13を開けません．ほかのソフトが使用中'; APP.link.dropped = 1234; Object.assign(APP, { rec, recEnd }); APP.say('保存　C:\\Users\\wasa\\Documents\\UM-center\\um982_20261227_120000.csv'); }, [rec, recEnd]);
    await sleep(200);
    const got = await page.locator('#sb > span:visible').evaluateAll((a) => a.map((n) => [n.id, ruler.lack(n), n.getBoundingClientRect().right <= innerWidth + 0.5, n.clientWidth, n.textContent]));
    await page.evaluate(() => { APP.sim = false; APP.act('pause'); APP.link.error = ''; APP.link.dropped = 0; APP.rec = { on: false, path: '', bytes: 0 }; APP.recEnd = null; APP.say(''); });
    A.equal(got.length, 9, JSON.stringify(got));
    A.equal(got.find((x) => x[0] === 's-rec')[4], want);
    A.deepEqual(got.filter(([id, lack]) => lack && !/lines|last|say|model/.test(id)), [], 'ステータスバーで，縮まないはずのものが縮んだ［場所，足りない px］');
    A.ok(got.every((x) => x[2]), JSON.stringify(got));
    A.ok(got.find((x) => x[0] === 's-say')[3] >= 90, JSON.stringify(got));
  }
}
/* 時系列の段を増やしても，段の字が切れたり重なったりしない */
async function many(page) {
  const out = [];
  for (const bands of [['hdg', 'pitch', 'len', 'cn', 'sh', 'q'], ['hdg', 'pitch', 'hs', 'ps', 'len', 'alt', 'sh', 'q', 'age', 'cn']]) {
    await page.evaluate((b) => { APP.act('layout', 'std'); APP.view.bands = b; APP.keep(); }, bands);
    await sleep(250);
    out.push(...(await page.evaluate(() => ruler.bands())).map((s) => `${bands.length}段：${s}`));
  }
  await page.evaluate(() => APP.act('layoutReset'));
  return out;
}
/* 使い方：目次の題，項目の数，字の切れ */
async function manual(page) {
  await page.evaluate(() => APP.act('manual'));
  await drawn(page);
  return page.evaluate(() => ({ nav: [...document.querySelectorAll('#p-manual nav div')].map((n) => n.textContent), rows: document.querySelectorAll('#pages tr:has(td)').length,
    cut: [...document.querySelectorAll('#p-manual nav div, #pages, #pages p, #pages td, #pages th')].filter((n) => n.scrollWidth > n.clientWidth).map((n) => `${n.textContent.slice(0, 40)} ${n.scrollWidth - n.clientWidth} px`) }));
}

module.exports = { LAYOUTS, NEED, SIZES, frames, ruler, resize, drawn, named, every, digest, none, fill, swaps, widths, widening, options, crowded, many, manual };
