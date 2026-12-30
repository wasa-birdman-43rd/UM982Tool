/* 環境設定の項目が，本当に効くかを確かめる道具．分類ごとに test/prefs/<分類>.test.js を置き，全部の番号を書く．

   effects(['diag'], {
     'diag.sigma': { value: 0.2, was: '正常', now: '注意', before: async (ui) => {…}, see: (ui) => ui.text('…') },
   });

   番号ごとに試験が1つできる．流れ：before → see が was → 値を value に → see が now → 戻す → see が was
     value    変えたあとの値．was と now は，画面の字など，利用者に届くものの期待値．手で書く．同じなら失敗
     see      画面，呼ばれた関数，書いたファイルのどれかを見る．PREFS.get や APP.set だけを見るものは，効いたことにならない
     before   状態を作る．with の親もここで合わせる（ui.set）．省ける
     py       Pythonの側で効き目を見る試験の名前（'test_link.Prefs.test_retry_gap'）．実際にあることは test/prefs.test.js が見る
   ui   { page, ev, text, set, calls, feed, draw, api }
     ev(関数, 値)     画面の中で動かす        text(場所)   その要素の字．なければ null
     set(番号, 値)    ほかの項目を変える      calls(名前)  呼ばれた api の引数の並び．feed(状態, 秒) 受信を進める．draw() 描画を1回待つ
   道具が，どの番号でも見ること：変えたときに基板へ何も送らない，届いた文字列と生のログが変わらない，画面の例外と console.error がない．
   最後に，全部の番号を変えて戻すと，4つの配置の画像が，画素まで元と同じになること

   窓は1つを使い回す．restart の項目だけ，その値を保存した設定で開き直す */
'use strict';
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const PREFS = require('../../web/prefs.js');
const { open, sleep } = require('../ui/_page.js');

const LAYOUTS = ['std', 'head', 'corr', 'conf'];
/* pywebviewの代わり．呼ばれた関数を全部残す */
const BOOT = `
const ok = { ok: true, error: '' };
window.calls = [];
window.answers = { load: () => window.stored, info: () => ({ version: '1' }), ports: () => [{ device: 'COM3', name: 'CH340', id: 'A' }], poll: () => ({ ...ok, state: 'closed' }), record: () => ({ ...ok, path: '' }), save_file: () => ({ ...ok, path: 'C:\\\\x.txt', text: '' }), open_file: () => ({ ok: false, path: '', text: '', error: '' }), corr_list: () => ({ ...ok, list: [] }) };
window.api = new Proxy({}, { get: (_, name) => async (...args) => { calls.push([name, ...structuredClone(args)]); return (answers[name] || (() => ok))(...args); } });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api, source: src }).then(() => { src.feed('ok', 20); src.lines(src.machine.command('VERSIONA')); window.done = true; /* 版の返事がないと，画面が3秒ごとに聞き直す */ });`;

async function start(prefs = {}) {
  const at = await open({ boot: BOOT, init: (stored) => { window.stored = stored; }, arg: { version: 1, prefs } }), { page } = at;
  await page.waitForFunction(() => window.done);
  const ev = (f, a) => page.evaluate(f, a);
  return {
    page, ev, errors: at.errors, close: at.close,
    text: (sel) => ev((s) => { const n = document.querySelector(s); return n && n.textContent; }, sel),
    set: async (id, v) => A.deepEqual(await ev(([k, x]) => PREFS.set(k, x), [id, v]), { ok: true, why: '' }, id),
    calls: (name) => ev((n) => calls.filter(([x]) => x === n).map((x) => x.slice(1)), name),
    feed: (scn, sec) => ev(([s, n]) => src.feed(s, n), [scn, sec]),
    draw: () => sleep(130),
  };
}
/* 基板へ送ったものと，届いた文字列．値を変えても，変わってはいけない */
const kept = (ui) => ui.ev(() => JSON.stringify([calls.filter(([n]) => n === 'write'), src.sent, APP.rx.lines, APP.rx.raw]));

function effects(groups, table) {
  const items = PREFS.ITEMS.filter((x) => groups.includes(x.group));
  let ui;
  before(async () => { ui = await start(); });
  after(() => ui.close());

  test(`${groups.join('，')}：表の全部の番号に，効き目の試験がある`, () => {
    A.ok(items.length);
    A.deepEqual(Object.keys(table).sort(), items.map((x) => x.id).sort());
  });
  for (const x of items) {
    const spec = table[x.id];
    if (!spec) continue; // 上の試験が落ちる
    test(`${x.id}　${x.name}`, async () => {
      A.notDeepEqual(spec.was, spec.now, '変える前と後の期待が同じ');
      A.ok(PREFS.check(x.id, spec.value).ok, '使えない値');
      if (ui.errors.length) { await ui.close(); ui = await start(); } // 前の番号の失敗を持ち込まない
      const change = async (what, act) => {
        const had = await kept(ui);
        A.deepEqual(await act(), { ok: true, why: '' }, what);
        await ui.draw();
        A.equal(await kept(ui), had, `${what}：基板へ送ったか，生のログが変わった`);
        A.deepEqual(ui.errors, []);
        if (!x.restart) return;
        const prefs = await ui.ev(() => PREFS.saved());
        await ui.close();
        ui = await start(prefs);
      };
      const look = async (want, what) => { if (spec.before) await spec.before(ui); await ui.draw(); A.deepEqual(await spec.see(ui), want, what); };
      await look(spec.was, '変える前');
      await change('変える', () => ui.ev(([id, v]) => PREFS.set(id, v), [x.id, spec.value]));
      await look(spec.now, '変えたあと');
      await change('戻す', () => ui.ev((id) => PREFS.reset(id), x.id));
      await look(spec.was, '戻したあと');
      A.deepEqual(ui.errors, []);
      await ui.ev(() => PREFS.resetAll());
    });
  }
  test(`${groups.join('，')}：全部を変えて戻すと，4つの配置の画像が元と同じ`, async () => {
    const shots = async () => {
      const out = [];
      for (const id of LAYOUTS) { await ui.ev((l) => { APP.act('layout', l); document.activeElement.blur(); }, id); await sleep(250); out.push(await ui.page.screenshot()); }
      return out;
    };
    await ui.close();
    ui = await start();
    await ui.ev(() => { Date.now = () => 1.8e12; }); // PCの時計を使う字のため
    const was = await shots();
    for (const x of items) if (table[x.id]) await ui.ev(([id, v]) => PREFS.set(id, v), [x.id, table[x.id].value]); // 組の検査で変えられないものは，そのまま
    await shots();
    A.equal((await ui.ev(() => PREFS.resetAll())).ok, true);
    const again = await shots();
    again.forEach((png, i) => A.ok(png.equals(was[i]), LAYOUTS[i]));
    A.deepEqual([ui.errors, await ui.ev(() => PREFS.saved())], [[], {}]);
  });
}
module.exports = { effects, start };
