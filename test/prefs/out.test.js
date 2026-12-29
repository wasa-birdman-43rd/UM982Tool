// 環境設定「基本の出力」の効き目．画面は test/ui/_page.js で開く．F5で基板に届く命令の全部を，順まで見る
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { effects } = require('./_run.js');
const { launch } = require('./_link.js');
const { sleep } = require('../ui/_page.js');

const READ = ['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST'];
const LIST = { gga: 'GPGGA 0.2', rmc: 'GPRMC 1', gst: 'GPGST 1', heading: 'UNIHEADINGA 0.1', gsv: 'GPGSV 1', gsvh: 'GPGSVH 1', agc: 'AGCA 1', jam: 'FREQJAMSTATUSA 1' };
/* 1つだけ替えた，命令の並び．null は，頼まない */
const but = (key, cmd) => [...Object.entries(LIST).map(([k, c]) => (k === key ? cmd : c)).filter(Boolean), ...READ];
const press = async (ui) => {
  await ui.ev(() => { src.sent.length = 0; src.send = async (text) => { src.sent.push(text); setTimeout(() => src.lines(src.machine.command(text), 1), 1); return { ok: true, error: '' }; }; });
  await ui.page.keyboard.press('F5');
  await ui.page.waitForFunction(() => /^基本の出力　(OK|頼む)/.test(document.querySelector('#s-say').textContent));
  const got = await ui.ev(() => { APP.say(''); return src.sent; });
  await ui.draw();
  return got;
};
const one = (key, value, cmd) => ({ value, was: but(), now: but(key, cmd), see: press });

effects(['out'], {
  'out.gga': one('gga', 20, 'GPGGA 0.05'),
  'out.rmc': one('rmc', 2, 'GPRMC 0.5'),
  'out.gst': one('gst', 0, null),
  'out.heading': one('heading', 0.5, 'UNIHEADINGA 2'),
  'out.gsv': one('gsv', 5, 'GPGSV 0.2'),
  'out.gsvh': one('gsvh', 10, 'GPGSVH 0.1'),
  'out.agc': one('agc', 0, null),
  'out.jam': one('jam', 0, null),
});

let ui;
before(async () => { ui = await launch(); });
after(() => ui.close());
const set = (values) => ui.ev((v) => { PREFS.resetAll(); for (const [k, x] of Object.entries(v)) { const r = PREFS.set(k, x); if (!r.ok) throw new Error(k + r.why); } }, values);
const all = (hz) => Object.fromEntries(Object.keys(LIST).map((k) => [`out.${k}`, k === 'jam' ? Math.min(hz, 1) : hz]));

test('選べる値の全部で，命令の周期が，受信機の受ける書き方になる．止める命令と保存の命令は，1つも作らない', async () => {
  for (const [hz, period] of [[1, '1'], [2, '0.5'], [5, '0.2'], [10, '0.1'], [20, '0.05']]) {
    await set(all(hz));
    A.deepEqual(await ui.ev(() => UM.basic()), Object.entries(LIST).map(([k, c]) => `${c.split(' ')[0]} ${k === 'jam' ? '1' : period}`), hz);
  }
  await set({ ...all(0), 'out.gsv': 0.5 });
  A.deepEqual(await ui.ev(() => UM.basic()), ['GPGSV 2']);
  A.deepEqual(await ui.ev(() => { // どの項目の，どの値でも
    const bad = [];
    for (const x of PREFS.ITEMS.filter((q) => q.group === 'out')) for (const [v] of x.choices) { PREFS.resetAll(); PREFS.set(x.id, v); bad.push(...UM.basic().filter((c) => UM.danger(c) || !/^[A-Z]+ [\d.]+$/.test(c) || /^UN?LOG/.test(c))); }
    return bad;
  }), []);
});

/* 量は，1回に出る長さ（85，47，57，152，603，613，79，85）×回数を，手で足したもの */
test('量の目安：表の下に出て，80%を超えるか，間隔が「受信なしとみなす時間」に近ければ，注意の色', async () => {
  const foot = async (values) => {
    await set(values);
    await sleep(120);
    return ui.ev(() => { const r = document.querySelector('#prefs .foot'); return r && [r.textContent, r.classList.contains('W')]; });
  };
  await ui.ev(() => APP.act('prefs', 'out.gga'));
  A.deepEqual(await foot({}), ['量の目安　3429 B/s　115200 bpsの30%', false]);
  A.deepEqual(await foot({ 'out.gga': 20, 'out.heading': 20 }), ['量の目安　6224 B/s　115200 bpsの54%', false]);
  A.deepEqual(await foot({ 'out.gsv': 5, 'out.gsvh': 5, 'out.heading': 5 }), ['量の目安　7533 B/s　115200 bpsの65%', false]);
  A.deepEqual(await foot({ 'out.gsv': 20, 'out.gsvh': 20 }), ['量の目安　26533 B/s　115200 bpsの230%', true]);
  A.deepEqual(await foot(all(20)), ['量の目安　32805 B/s　115200 bpsの285%', true]);
  A.deepEqual(await foot(all(0)), ['量の目安　0 B/s　115200 bpsの0%', false]);
  A.deepEqual(await foot({ ...all(0), 'out.gga': 0.5 }), ['量の目安　43 B/s　115200 bpsの0%', false]);
  A.deepEqual(await foot({ ...all(0), 'out.gga': 0.5, 'diag.silent': 2.5 }), ['量の目安　43 B/s　115200 bpsの0%　出力の間隔 2 s　受信なしとみなす時間 2.5 s', true]);
  A.equal(await ui.ev(() => { document.querySelector('#prefs nav button[data-group="start"]').click(); return document.querySelector('#prefs .foot'); }), null); // ほかの分類には出さない
  await ui.ev(async () => { await rig.join(); document.querySelector('#prefs nav button[data-group="out"]').click(); rig.tell({ baud: 460800 }); PREFS.resetAll(); });
  await sleep(120);
  A.equal(await ui.ev(() => document.querySelector('#prefs .foot').textContent), '量の目安　3429 B/s　460800 bpsの7%'); // つないでいるときは，その速度で
});
