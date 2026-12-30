/* 画面の試験の土台．web/ を手元の空きポートで配り，Chromiumで開く．

   const ui = await open({ size:[1440,860], zoom:1, hash:'', init:関数, boot:'APP.boot({source:…})', hints:{番号:文} });
   ui.page はPlaywrightのPage．ui.errors は画面の中の例外．最後に await ui.close()

   init は，ページのスクリプトより前に画面の中で動く（偽の window.pywebview などを置く）
   boot は，index.html の最後の APP.boot() と差し替える．hand を使うと，時計と行を試験から渡せる
   zoom は，Windowsの表示倍率と同じ働き（枠線が画面の画素にそろう）．scale は写真の細かさだけを変える．zoom の窓の大きさは，あとから変えられない

   await sleep(ms) は，ms 待つ．100 ms以上なら，その終わりの描画（0.1秒ごと）が済むまで待つ．開いている全部の画面で．
   試験の側の時計だけで待つと，混んだPCで画面が止まっていたときに，描き直す前の値を読む．画面の時計を止めたあとは使えない

   (await pixels(ui.page, PNG)).at(x, y) は，その画素の [赤,緑,青] */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const WEB = path.join(__dirname, '../../web');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

/* 手で動かす受信元．試験は feed(状態, 秒) で擬似の受信機を進める */
const HAND = `
window.hand = (kind = 'demo', name = 'デモ') => {
  const machine = new UM.Demo({ start: Date.UTC(2026, 11, 27, 14, 17, 45) });
  const s = { kind, name, sim: kind === 'demo', machine, t: 10000, sent: [], onLines() {},
    async start() { s.on = true; return { ok: true, error: '' }; }, async stop() { s.on = false; },
    async send(text) { s.sent.push(text); s.more = [...(s.more || []), ...machine.command(text)]; return { ok: true, error: '' }; },
    lines(list, ms = 50) { s.t += ms; s.onLines(list, s.t); },
    feed(scn, sec) { machine.scn = scn; for (let i = 0; i < sec * 20; i++) { const m = s.more || []; s.more = []; s.lines([...m, ...machine.step(0.05)]); } } };
  return s;
};`;

function serve(boot, swap = {}) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1) || 'index.html', file = path.join(WEB, name);
    if (!file.startsWith(WEB) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
    let body = fs.readFileSync(file);
    if (swap[name]) body = swap[name](body.toString());
    if (name === 'index.html' && boot) {
      const html = body.toString(), out = html.replace('<script>APP.boot();</script>', `<script>${HAND}\n${boot}</script>`);
      if (out === html) throw new Error('index.html の APP.boot() が見つからない');
      body = out;
    }
    res.writeHead(200, { 'content-type': `${TYPES[path.extname(name)] || 'application/octet-stream'}; charset=utf-8` });
    res.end(body);
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done(server)));
}
/* 画面の中で動く．終わった描画（shell.js の frame）のうち，一番新しいものを始めた時刻を残す */
const DRAW = 100;
function mark(DRAW) {
  const real = window.setInterval;
  window.drew = 0;
  window.setInterval = (fn, ms, ...rest) => real(ms === DRAW ? () => { const at = performance.now(); try { fn(); } finally { window.drew = at; } } : fn, ms, ...rest);
}
const pages = new Set(); // 開いている画面
async function open({ size = [1440, 860], scale = 1, zoom = 0, hash = '', init, arg, boot = '', hints, swap } = {}) {
  // スクロールバーは隠さない．実際の窓では幅を取るので，隠すと字の切れを見落とす
  // 液晶向けの色つきの字は切る．SVGの字にだけ付き，canvasの字には付かないので，見本（SVG）と画素で比べられない
  const server = await serve(boot, swap), browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--disable-lcd-text', ...(zoom ? [`--force-device-scale-factor=${zoom}`, `--window-size=${size}`] : [])] }), errors = [];
  const page = await browser.newPage(zoom ? { viewport: null } : { viewport: { width: size[0], height: size[1] }, deviceScaleFactor: scale });
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(mark, DRAW);
  if (init) await page.addInitScript(init, arg);
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html${hash}`);
  if (hints) await page.evaluate((h) => Object.assign(HELP, h), hints);
  pages.add(page);
  return { page, errors, browser, async close() { pages.delete(page); await browser.close(); await new Promise((r) => { server.close(r); server.closeAllConnections(); }); } };
}
/* 見本と同じ条件：正常41秒のあと，副アンテナが弱い23秒．時計はそこで止まる */
const MOCK = `window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 41); src.feed('weak', 23); APP.act('base', 0.5); });`;
async function pixels(page, png) {
  const [w, h, raw] = await page.evaluate(async (data) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob()), g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode(...d.subarray(i, i + 32768));
    return [bmp.width, bmp.height, btoa(s)];
  }, png.toString('base64'));
  const d = Buffer.from(raw, 'base64');
  return { w, h, at: (x, y) => { const i = 4 * (y * w + x); return [d[i], d[i + 1], d[i + 2]]; } };
}
const sleep = (ms) => Promise.all([new Promise((r) => setTimeout(r, ms)), ...(ms < DRAW ? [] : [...pages].map((page) => page.evaluate((ms) => new Promise((done, fail) => {
  const from = performance.now() + ms;
  (function look() { if (drew >= from) done(); else if (performance.now() > from + 10000) fail(new Error('10秒たっても描き直さない')); else setTimeout(look, 10); })();
}), ms - DRAW)))]);

module.exports = { open, sleep, pixels, HAND, MOCK };
