/* 「起動と接続」の試験の道具．本物の受信元（web/source.js）と shell.js を，偽の api とつなぐ．基板は UM.Demo

   画面の中に window.rig を置く
     await rig.join()       切ってから，COM3につなぎ直す（ツールバーの接続と同じ）．つながったことを poll() の形で知らせる
     rig.tell({…})          poll() の結果を1つ渡す．rig.drop() 切れた．rig.back() 開き直した
     await rig.rest()       送るものがなくなるまで待つ
     rig.log                送った命令と，呼んだ記録の並び．['VERSIONA', '記録', …]
     rig.mute = true        基板が答えない．rig.full = true  記録のファイルを作れない．rig.refuse = true  ポートを開けない
     rig.run()              基板の時計を進める．出力が流れ，再起動から戻る */
'use strict';
const { open } = require('../ui/_page.js');

const RIG = `
window.rig = (() => {
  const machine = new UM.Demo(), rec = { on: false, path: '', bytes: 0 }, was = { ...answers };
  let speed = 115200, at = 'COM3', files = 0, opens = 0, state = 'closed';
  const poller = APP.poller, now = () => performance.now(), log = [];
  Object.assign(poller, { api, opens: 0, sink: null });
  const tell = (more = {}, lines = []) => {
    const t = now(), p = { ok: true, state, opens, port: at, baud: speed, lines, t: lines.map(() => t), now: t, dropped: 0, error: '', rec: { ...rec }, ...more };
    if (p.state === 'open') poller.opens = p.opens;
    poller.onStatus(p);
    if (poller.sink && p.state !== 'closed') poller.sink(p);
  };
  const say = (text) => { const lines = machine.command(text); setTimeout(() => { if (state === 'open' && !me.mute) tell({}, lines); }, 5); };
  answers.open = (port, baud) => { at = port; speed = baud === 'auto' ? 115200 : baud; if (me.refuse) return { ok: false, baud: null, error: 'COM3から応答なし．通信速度，ケーブル，電源' }; opens++; state = 'open'; setTimeout(tell, 5); return { ok: true, baud: speed, error: '' }; };
  answers.close = () => { state = 'closed'; Object.assign(rec, { on: false, path: '', bytes: 0 }); return { ok: true, error: '' }; };
  answers.write = (text) => { if (state !== 'open') return { ok: false, error: '切断中' }; log.push(text); say(text); return { ok: true, error: '' }; };
  answers.record = (on) => { log.push(on ? '記録' : '記録の終わり'); if (!me.full) Object.assign(rec, on ? { on, path: 'C:\\\\a' + (++files) + '.log', bytes: 1234 } : { on, path: '', bytes: 0 }); return me.full ? { ok: false, path: '', error: '記録できません．空き容量なし' } : { ok: true, path: rec.path, error: '' }; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const me = { log, tell, mute: false, full: false, refuse: !!(window.stored && stored.refuse),
    run() { setInterval(() => { const lines = machine.step(0.05); if (state === 'open') tell({}, lines); }, 50); },
    async rest() { for (let n = -1; n !== log.length;) { n = log.length; await wait(150); } return log; },
    async join() {
      if (APP.src) await APP.act('connect');
      state = 'closed';
      tell();
      log.length = 0;
      await APP.act('port', { device: 'COM3', id: 'A' });
      await APP.act('connect');
      await wait(50);
      return me.rest();
    },
    async drop() { state = 'lost'; tell({ error: 'COM3が切れました．再接続待ち' }); await wait(50); },
    async back() { opens++; state = 'open'; tell(); return me.rest(); },
  };
  return me;
})();`;

/* 起動のところから見る画面．受信元を渡さずに boot する．stored は settings.json の中身，ports は一覧（起動したあとに later に替わる） */
const BOOT = `
const ok = { ok: true, error: '' };
window.calls = [];
window.answers = { load: () => window.stored.settings, info: () => ({ version: '1' }), ports: () => (performance.now() > (window.shows || Infinity) ? stored.later : stored.ports), save_file: () => ok };
window.api = new Proxy({}, { get: (_, name) => async (...args) => { calls.push([name, ...structuredClone(args)]); return (answers[name] || (() => ok))(...args); } });
SRC.poller = () => ({ start() { if (stored.shows) window.shows = performance.now() + stored.shows; rig.tell(); }, stop() {}, async tick() {} });
Object.defineProperty(window, 'rig', { configurable: true, get() { delete window.rig; ${RIG} return window.rig; } });
APP.boot({ api }).then(() => { window.done = true; });`;
const COM3 = { device: 'COM3', name: 'CH340', id: 'A' };
async function launch({ prefs = {}, ports = [COM3], later = ports, shows = 0, refuse = false, port = { device: 'COM3', id: 'A' }, ...settings } = {}) {
  const at = await open({ boot: BOOT, init: (s) => { window.stored = s; }, arg: { settings: { version: 1, port, prefs, ...settings }, ports, later, shows, refuse } });
  await at.page.waitForFunction(() => window.done);
  const ev = (f, a) => at.page.evaluate(f, a);
  return { ...at, ev, opened: () => ev(() => calls.filter(([n]) => n === 'open').map((x) => x.slice(1))), say: () => ev(() => document.querySelector('#s-say').textContent) };
}
module.exports = { RIG, launch, COM3 };
