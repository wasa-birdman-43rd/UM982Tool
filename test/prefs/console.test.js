// 環境設定「コンソール」の効き目．画面は test/ui/_page.js で開く
const { effects } = require('./_run.js');

const rows = (ui) => ui.page.locator('#raw div').allTextContents();
const head = (ui) => ui.text('#p-console [data-help="console.filter"]');
const held = (ui, on) => ui.ev((want) => { const b = document.querySelector('[data-help="console.hold"]'); if ((b.getAttribute('aria-pressed') === 'true') !== want) b.click(); }, on);
/* 短い行をn行 */
const flood = (n) => async (ui) => { await held(ui, false); await ui.ev((k) => { for (let i = 0; i < k; i++) src.lines([UM.nmea(`GNZDA,${i}`)], 1); }, n); };
const some = (ui) => ui.ev(() => src.lines([UM.nmea('GPGSV,1,1,01,01,45,100,40,1'), UM.nmea('GLGSV,1,1,01,65,45,100,40,1'), UM.nmea('GPGSVH,1,1,01,01,45,100,40,1'), UM.uni('AGCA,89,GPS,FINE,2451,51547000,0,0,18,11;60,60,60,-1,-1,60,60,60,-1,-1')]));
const names = async (ui) => [...new Set((await rows(ui)).slice(-4).map((s) => (/^[$#](\w+)/.exec(s) || [])[1]))];
/* 入力欄で Enter を n 回押し，↑で何個さかのぼれるか */
const typed = (n) => (ui) => ui.ev((k) => {
  const i = document.querySelector('#cmd input'), key = (name) => i.dispatchEvent(new KeyboardEvent('keydown', { key: name, code: name, bubbles: true, cancelable: true }));
  for (let j = 0; j < k; j++) { i.value = `MODE ${j}`; key('Enter'); }
}, n);
const back = (ui) => ui.ev(() => {
  const i = document.querySelector('#cmd input'), got = new Set();
  for (let j = 0; j < 400; j++) { i.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', bubbles: true, cancelable: true })); got.add(i.value); }
  i.value = '';
  return got.size;
});

effects(['console'], {
  'console.keep': { value: 3000, was: [2000, '$GNZDA,3499'], now: [3000, '$GNZDA,3499'], before: flood(3500), see: async (ui) => { await held(ui, true); const all = await rows(ui); await held(ui, false); return [all.length, all.at(-1).split('*')[0]]; } },
  'console.show': { value: 500, was: 200, now: 500, before: flood(1500), see: async (ui) => (await rows(ui)).length },
  'console.time': { value: 'gap', was: [['$GNZDA,1', '$GNZDA,2'], false], now: [['100$GNZDA,1', '250$GNZDA,2'], '間隔　ms'],
    before: async (ui) => { await flood(5)(ui); await ui.ev(() => { src.lines([UM.nmea('GNZDA,1')], 100); src.lines([UM.nmea('GNZDA,2')], 250); }); },
    see: async (ui) => [(await rows(ui)).slice(-2).map((s) => s.split('*')[0]), await ui.ev(() => { const n = document.querySelector('#p-console [data-help="prefs.console.time"]'); return n.getClientRects().length > 0 && n.textContent; })] },
  'console.wrap': { value: true, was: [15, true], now: ['折り返し', false], before: async (ui) => { await flood(5)(ui); await ui.ev(() => src.lines([UM.nmea(`GNTXT,${'x'.repeat(400)}`)])); },
    see: (ui) => ui.ev(() => { const h = document.querySelector('#raw').lastChild.offsetHeight, r = document.querySelector('#raw'); return [h > 15 && h % 15 === 0 ? '折り返し' : h, r.scrollWidth > r.clientWidth]; }) },
  'console.color': { value: 'rs', was: ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], now: ['rgb(207, 224, 243)', 'rgb(207, 224, 243)', 'rgba(0, 0, 0, 0)'],
    before: async (ui) => { await held(ui, false); await ui.ev(async () => { await APP.send('MODE'); src.feed('ok', 0.2); }); },
    see: (ui) => ui.ev(() => { const all = [...document.querySelectorAll('#raw div')], color = (re) => getComputedStyle(all.findLast((n) => re.test(n.textContent))).backgroundColor; return [color(/^> MODE/), color(/^\$command,MODE/), color(/^[$#](GN|UNI)/)]; }) },
  'console.filter': { value: 'uni', was: ['すべて ▾', ['GPGSV', 'GLGSV', 'GPGSVH', 'AGCA']], now: ['Unicore ▾', ['AGCA']], before: async (ui) => { await flood(5)(ui); for (let i = 0; i < 4; i++) await some(ui); }, see: async (ui) => [await head(ui), await names(ui)] },
  'console.hide': { value: 'gsv', was: ['すべて ▾', ['GPGSV', 'GLGSV', 'GPGSVH', 'AGCA']], now: ['すべて（GSVなし） ▾', ['GPGSVH', 'AGCA']], before: async (ui) => { await flood(5)(ui); await some(ui); await some(ui); }, see: async (ui) => [await head(ui), await names(ui)] },
  'console.stopOnError': { value: true, was: ['false', ''], now: ['true', 'コンソール　読めない行で停止'], before: async (ui) => { await flood(20)(ui); await ui.draw(); await ui.ev(() => { APP.say(''); src.lines(['$GN\ufffdA,1*00']); }); },
    see: async (ui) => { await ui.draw(); const got = [await ui.ev(() => document.querySelector('[data-help="console.hold"]').getAttribute('aria-pressed')), await ui.text('#s-say')]; await held(ui, false); return got; } },
  'console.history': { value: 10, was: 100, now: 10, before: typed(120), see: back },
  'console.macros': { value: [{ name: '版', cmd: 'VERSIONA' }], was: [false], now: [true, '版VERSIONA', 'VERSIONA', 0], see: async (ui) => {
    const b = ui.page.locator('#cmd .macros');
    if (!await b.isVisible()) return [false];
    const n = await ui.ev(() => src.sent.length);
    await b.click();
    const row = await ui.page.locator('.pop [role=menuitem]').first().textContent();
    await ui.page.locator('.pop [role=menuitem]').first().click();
    const value = await ui.page.locator('#cmd input').inputValue();
    await ui.page.locator('#cmd input').fill('');
    return [true, row, value, await ui.ev((k) => src.sent.length - k, n)];
  } },
});
