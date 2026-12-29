// 環境設定「キー」の効き目．画面は test/ui/_page.js で開く．番号ごとに，本当にキーを押し，前のキーで働かず，新しいキーで働くことを見る
const { effects } = require('./_run.js');
const { sleep } = require('../ui/_page.js');
const PREFS = require('../../web/prefs.js');

const press = (ui, key) => ui.page.keyboard.press(key.replace('Ctrl', 'Control'));
const count = (ui, name) => ui.calls(name).then((a) => a.length);
/* 呼ばれた回数が増えたか */
const called = (name, first) => async (ui, key) => {
  const n = () => ui.ev(([f, a]) => calls.filter(([x, y]) => x === f && (a === undefined || String(y).startsWith(a))).length, [name, first]), was = await n();
  await press(ui, key);
  await ui.draw();
  return (await n()) > was;
};
/* 基板へ，はじめに cmd が届いたか．続きの命令も，終わりまで返事をする */
const sends = (cmd) => async (ui, key) => {
  const from = await ui.ev(() => { APP.say(''); return src.sent.length; });
  await ui.draw();
  await press(ui, key);
  return ui.ev(async ([n, c]) => {
    for (let i = 0; i < 80; i++) {
      src.feed('ok', 0.1);
      await new Promise((r) => { setTimeout(r, 25); });
      if (src.sent.length === n ? i > 8 : /　OK$/.test(document.querySelector('#s-say').textContent)) break; // 届かないか，終わりまで済んだ
    }
    return src.sent[n] === c;
  }, [from, cmd]);
};
const seen = (ui, sel) => ui.page.locator(sel).isVisible();
/* つないだあとの受信元を，試験の物にする */
const wired = (ui) => ui.ev(async () => { SRC.serial = () => (window.src = hand('serial', 'COM3')); if (APP.link.state !== 'open') await APP.act('connect'); });
const layout = (name, start) => ({
  before: (ui) => ui.ev((id) => { document.activeElement.blur(); APP.act('layout', id); }, start),
  try: async (ui, key) => { const now = () => ui.text('#layout'), was = await now(); await press(ui, key); await ui.draw(); const got = await now(); await ui.ev((id) => APP.act('layout', id), start); return got === name && was !== name; },
});
const TRY = {
  manual: { try: async (ui, key) => { await press(ui, key); const got = await seen(ui, '#p-manual'); if (got) await press(ui, 'Escape'); return got; } },
  connect: { before: wired, try: async (ui, key) => {
    await ui.ev(() => { if (APP.link.state !== 'open') throw new Error('つながっていない'); });
    await press(ui, key);
    await ui.draw();
    const got = (await ui.text('#s-port')) === '未接続';
    await ui.ev(async () => { if (APP.link.state !== 'open') { await APP.act('port', { device: 'COM3', id: 'A' }); await APP.act('connect'); src.feed('ok', 1); src.lines(src.machine.command('VERSIONA')); } });
    return got;
  } },
  record: { try: called('record') },
  basic: { try: sends('GPGGA 0.2') },
  pause: { try: async (ui, key) => { await ui.ev(() => document.activeElement.blur()); await press(ui, key); await ui.draw(); const got = (await ui.text('#s-paused')) === '一時停止'; if (got) await ui.ev(() => APP.act('play')); return got; } },
  layout1: layout('標準', 'head'), layout2: layout('方位', 'std'), layout3: layout('補正', 'std'), layout4: layout('設定', 'std'),
  console: { before: (ui) => ui.ev(() => APP.act('layout', 'std')), try: async (ui, key) => { await ui.ev(() => document.activeElement.blur()); await press(ui, key); await ui.draw(); return ui.ev(() => document.activeElement === document.querySelector('#cmd input')); } },
  prefs: { try: async (ui, key) => { await press(ui, key); const got = await ui.page.locator('#prefs').count() === 1; if (got) await press(ui, 'Escape'); return got; } },
  logOpen: { try: called('open_file', 'log') },
  csv: { before: (ui) => ui.feed('ok', 1), try: called('save_file', 'um982_2') },
  configOpen: { try: called('open_file', 'config') },
  configSave: { before: (ui) => ui.ev(() => src.lines(src.machine.command('CONFIG'))), try: called('save_file', 'um982_config_') },
  read: { try: sends('VERSIONA') },
  maximize: { before: (ui) => ui.ev(() => APP.act('layout', 'std')), try: async (ui, key) => { const n = () => ui.page.locator('#w > .p:not([hidden])').count(); await press(ui, key); const got = await n(); if (got === 1) await press(ui, key); return got === 1 && await n() === 8; } },
  layoutReset: { before: (ui) => ui.ev(() => { APP.act('layout', 'std'); APP.act('layoutReset'); }), try: async (ui, key) => { await ui.ev(() => APP.act('pane', 'sky')); await press(ui, key); const got = await seen(ui, '#p-sky'); await ui.ev(() => APP.act('layoutReset')); return got; } },
  clear: { try: async (ui, key) => { await ui.feed('ok', 1); await press(ui, key); await ui.draw(); return (await ui.text('#s-lines')).startsWith('0 行'); } },
  step: { try: async (ui, key) => { // ログを開いてから押し，つなぎ直す
    await ui.ev(async () => {
      window.steps = 0;
      SRC.log = (text, name) => Object.assign(hand('log', name), { speed: 1, state: { pos: 0, total: 9, playing: false, ended: false }, pause() {}, resume() {}, step() { steps++; }, seek() {} });
      const open = APP.openFile;
      APP.openFile = async () => ({ ok: true, text: '', name: 'a.log' });
      await APP.act('logOpen');
      APP.openFile = open;
    });
    await press(ui, key);
    const got = await ui.ev(() => steps);
    await ui.ev(async () => { SRC.serial = () => (window.src = hand('serial', 'COM3')); await APP.act('connect'); await APP.act('port', { device: 'COM3', id: 'A' }); await APP.act('connect'); src.feed('ok', 1); src.lines(src.machine.command('VERSIONA')); });
    return got === 1;
  } },
  corr: { before: (ui) => ui.ev(() => { APP.act('layout', 'std'); APP.corrConfig = { kind: 'file', path: 'a' }; }), try: async (ui, key) => { const n = await count(ui, 'corr_open'); await press(ui, key); await ui.draw(); return (await count(ui, 'corr_open')) === n + 1; } },
};
const NEW = { manual: 'Ctrl+Shift+KeyH', connect: 'Alt+Digit9', record: 'F9', basic: 'Ctrl+KeyB', pause: 'F7', layout1: 'Ctrl+Digit6', layout2: 'Ctrl+Digit7', layout3: 'Ctrl+Shift+Digit3', layout4: 'Alt+Digit4', console: 'Alt+KeyL', prefs: 'F8',
  logOpen: 'Ctrl+KeyO', csv: 'Ctrl+KeyE', configOpen: 'Ctrl+Shift+KeyO', configSave: 'Ctrl+KeyS', read: 'Shift+F5', maximize: 'F11', layoutReset: 'Ctrl+Digit0', clear: 'Ctrl+Shift+KeyK', step: 'Ctrl+Period', corr: 'F4' };

effects(['key'], Object.fromEntries(Object.keys(TRY).map((name) => {
  const id = `key.${name}`, old = PREFS.item(id).init, both = [old, NEW[name]].filter(Boolean);
  return [id, { value: NEW[name], before: TRY[name].before, see: async (ui) => { const out = []; for (const k of both) { out.push([k, await TRY[name].try(ui, k)]); await sleep(20); } return out; },
    was: both.map((k) => [k, k === old]), now: both.map((k) => [k, k !== old]) }];
})));
