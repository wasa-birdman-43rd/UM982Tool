// 環境設定「見た目」の効き目．組み合わせは looks.test.js，配色と色の比は theme.test.js．画面は test/ui/_page.js で開く
const { effects } = require('./_run.js');
const { sleep } = require('../ui/_page.js');

const std = (ui) => ui.ev(() => APP.act('layout', 'std'));
const css = (sel, name) => (ui) => ui.ev(([s, n]) => getComputedStyle(document.querySelector(s))[n], [sel, name]);
const tall = (sel) => (ui) => ui.ev((s) => Math.round(document.querySelector(s).getBoundingClientRect().height * 10) / 10, sel);
const both = (...list) => async (ui) => { const out = []; for (const f of list) out.push(await f(ui)); return out; };
/* 図（canvas）が，その色をその画素数だけ描いているか */
const painted = (sel, color) => (ui) => ui.ev(([s, c]) => {
  const n = document.querySelector(s), d = n.getContext('2d').getImageData(0, 0, n.width, n.height).data, want = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] === want[0] && d[i + 1] === want[1] && d[i + 2] === want[2]) sum++;
  return sum > 500;
}, [sel, color]);
const dial = css('#dial circle:not([fill=none])', 'fill'), arrow = css('#dial path[fill]:not([fill=none])', 'fill');
/* 図の字の書体．描くときの指定を見る */
const penned = (ui) => ui.ev(() => new Promise((done) => {
  const p = CanvasRenderingContext2D.prototype, real = p.fillText;
  p.fillText = function (...a) { p.fillText = real; done(this.font); return real.apply(this, a); };
  src.feed('ok', 1);
}));
/* ヒントが出るまでの時間．画面の時計で測る．出なければ null */
const wait = async (ui) => {
  await ui.page.mouse.move(700, 5);
  await sleep(150);
  return ui.ev(() => new Promise((done) => {
    const n = document.querySelector('#diag tr[data-help="diag.fix"] td'), r = n.getBoundingClientRect(), from = performance.now();
    const look = setInterval(() => { const tip = !!document.querySelector('#tip'), t = performance.now() - from; if (tip || t > 2500) { clearInterval(look); done(tip ? t : null); } }, 5);
    n.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 5, clientY: r.top + 5 }));
  }));
};
/* 画面の時計を進める．待たずに，時間の境目を見る */
const later = (ui, ms) => ui.ev((d) => { const real = performance.now.bind(performance); performance.now = () => real() + d; }, ms);
const tools = (ui) => ui.ev(() => [...document.querySelectorAll('#tb > *')].map((n) => (n.tagName === 'I' ? '｜' : n.dataset.help?.replace('tool.', '') || n.id)));
const status = (ui) => ui.ev(() => [...document.querySelectorAll('#sb > span')].map((n) => `${n.id} ${n.textContent}`.replace(/\d+/g, '0').trim()));

effects(['look'], {
  'look.theme': { value: 'dark', before: std, was: ['rgb(255, 255, 255)', 'rgb(0, 80, 180)', true, false], now: ['rgb(20, 20, 20)', 'rgb(122, 176, 255)', false, true],
    see: both(css('#p-level', 'backgroundColor'), dial, painted('#p-level canvas', '#0050b4'), painted('#p-level canvas', '#7ab0ff')) },
  'look.main': { value: '#004d40', before: std, was: ['rgb(0, 80, 180)', true, false], now: ['rgb(0, 77, 64)', false, true], see: both(dial, painted('#p-level canvas', '#0050b4'), painted('#p-level canvas', '#004d40')) },
  'look.sub': { value: '#2e7d32', before: std, was: ['rgb(208, 64, 0)', true, false], now: ['rgb(46, 125, 50)', false, true], see: both(arrow, painted('#p-level canvas', '#d04000'), painted('#p-level canvas', '#2e7d32')) },
  'look.text': { value: 18, before: std, was: [19, 32, 1], now: [28.5, 48, 1.5], see: both(tall('#diag tr[data-help="diag.fix"] td'), tall('#tb'), (ui) => ui.ev(() => { const n = document.querySelector('#menu span'), r = document.createRange(); r.selectNodeContents(n); return Math.round(r.getBoundingClientRect().height / 16 * 2) / 2; })) },
  'look.row': { value: 25, before: std, was: [19, 18, 19], now: [25, 24, 25], see: both(tall('#diag tr[data-help="diag.fix"]'), tall('#tree div'), tall('.pane-nav tr')) },
  'look.font': { value: 'MS UI Gothic', was: ['"Yu Gothic UI"', '"Yu Gothic UI"'], now: ['"MS UI Gothic"', '"MS UI Gothic"'], before: std,
    see: async (ui) => [(await css('body', 'fontFamily')(ui)).split(',')[0], (await penned(ui)).replace(/^[\d.]+px /, '').split(',')[0]] },
  'look.mono': { value: 'Courier New', was: ['Consolas', 'Consolas', '"Yu Gothic UI"'], now: ['"Courier New"', '"Courier New"', '"Yu Gothic UI"'], before: std,
    see: async (ui) => Promise.all(['#raw', '#cmd input', 'body'].map(async (s) => (await css(s, 'fontFamily')(ui)).split(',')[0])) },
  'look.toolbar': { value: ['base', 'pause'], see: tools,
    was: ['connect', 'port', 'baud', '｜', 'record', 'play', 'pause', 'step', 'speed', 'seek', '｜', 'layout', 'layout', '｜', 'base', 'base', 'base'], now: ['connect', 'port', 'baud', '｜', 'base', 'base', 'base', '｜', 'pause'] },
  'look.status': { value: ['clock', 'hdg', 'fix', 'age', 'diag'], see: status, before: (ui) => ui.ev(() => APP.say('')),
    was: ['s-port COM0', 's-model UM0 SIM-DEMO', 's-lines 0 行　エラー 0', 's-last 最終受信 0.0 s', 's-diag', 's-paused', 's-rec', 's-say', 'fake 擬似UM0'],
    now: ['s-port COM0', 's-clock UTC 0:0:0', 's-hdg 方位 0.0°', 's-fix 解 単独測位', 's-age 補正の古さ —', 's-diag', 's-paused', 's-rec', 's-say', 'fake 擬似UM0'] },
  'look.rate': { value: 2, was: '毎回', now: '間引く', before: std, see: (ui) => ui.ev(() => new Promise((done) => { // 0.1秒ごとの刻み20回のうち，図を消して描き直した回数
    const c = document.querySelector('#p-level canvas'), g = c.getContext('2d'), real = g.clearRect; let n = 0, seen = drew, ticks = 0;
    g.clearRect = function (...a) { n++; return real.apply(this, a); };
    (function look() { if (drew !== seen) { seen = drew; ticks++; src.feed('ok', 0.05); } if (ticks < 20) return void setTimeout(look, 5); delete g.clearRect; done(n >= 15 ? '毎回' : n >= 2 && n <= 10 ? '間引く' : n); })();
  })) },
  'look.hints': { value: false, was: true, now: false, before: std, see: async (ui) => (await wait(ui)) !== null },
  'look.delay': { value: 1500, was: '1秒まで', now: '1.5秒から', before: std, see: async (ui) => { const t = await wait(ui); return t >= 500 && t < 1000 ? '1秒まで' : t >= 1500 ? '1.5秒から' : t; } },
  'look.say': { value: 20, before: (ui) => ui.ev(() => APP.say('知らせの試験')), was: ['知らせの試験', ''], now: ['知らせの試験', '知らせの試験'],
    see: async (ui) => { const out = [await ui.text('#s-say')]; await later(ui, 10000); await ui.draw(); return [...out, await ui.text('#s-say')]; } },
});
