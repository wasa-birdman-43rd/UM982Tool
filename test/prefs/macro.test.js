// 環境設定「コンソール」の周り：登録した危険な命令の確認，残す行数とCSV，絞り込みとの組，読めない行で止めたあと，小さい窓．画面は test/ui/_page.js で開く
const { test, before, after, beforeEach } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep } = require('../ui/_page.js');

let ui, p;
const ev = (f, a) => p.evaluate(f, a);
const input = () => p.locator('#cmd input'), sent = () => ev(() => src.sent.slice(window.from)), said = async () => { await sleep(120); return p.locator('#s-say').textContent(); };
const register = (...list) => ev((all) => { const r = PREFS.set('console.macros', all.map(([name, cmd]) => ({ name, cmd }))); if (!r.ok) throw new Error(r.why); }, list);
const pick = async (name) => { await p.locator('#cmd .macros').click(); await p.locator('.pop [role=menuitem]', { hasText: name }).click(); };
const ask = async () => { await p.locator('#ask').waitFor(); return p.locator('#ask').evaluate((n) => ({ text: n.innerText.replace(/\s+/g, ' '), buttons: [...n.querySelectorAll('button')].map((b) => b.textContent) })); };
const quiet = async () => { await sleep(120); A.equal(await p.locator('#ask').count(), 0); };
before(async () => {
  ui = await open({ size: [1024, 600], boot: `
const ok = { ok: true, error: '' };
window.api = new Proxy({}, { get: (_, name) => async () => ({ load: null, info: { version: '1' }, ports: [{ device: 'COM3', name: 'CH340', id: 'A' }], poll: { ...ok, state: 'closed' }, save_file: { ...ok, path: 'C:\\\\x.txt', text: '' } }[name] ?? ok) });
SRC.poller = () => ({ start() {}, stop() {}, async tick() {} });
window.src = hand('serial', 'COM3');
APP.boot({ api, source: src }).then(() => { src.feed('ok', 5); src.lines(src.machine.command('VERSIONA')); window.done = true; });` });
  p = ui.page;
  await p.waitForFunction(() => window.done);
});
after(() => ui.close());
beforeEach(async () => { await ev(() => { while (APP.prefs.close()); PREFS.resetAll(); APP.say(''); window.from = src.sent.length; const b = document.querySelector('[data-help="console.hold"]'); if (b.getAttribute('aria-pressed') === 'true') b.click(); }); await input().fill(''); });

test('登録にない命令を直接打ったとき：前と同じで，確認は出ず，1回だけ届く．履歴から呼び出しても同じ', async () => {
  await register(['版', 'VERSIONA']);
  for (const how of [() => input().pressSequentially('SAVECONFIG'), () => input().press('ArrowUp')]) {
    await how();
    await input().press('Enter');
    await quiet();
    A.equal(await input().inputValue(), '');
  }
  A.deepEqual(await sent(), ['SAVECONFIG', 'SAVECONFIG']);
});

const DANGER = [['保存', 'SAVECONFIG', /上書き/, '基板に保存'], ['再起動', 'reset', /再起動/, '再起動'], ['消す', '  Freset ', /消/, '初期化'], ['組', 'CONFIG  SIGNALGROUP 3 6', /再起動/, '送る']];
test('登録した危険な命令：選んだだけでは送らない．Enterと「送信」のどちらでも確認が出て，やめれば送らず，字が残る', async () => {
  await register(...DANGER.map(([name, cmd]) => [name, cmd]));
  for (const [name, cmd, re, yes] of DANGER) for (const go of [() => input().press('Enter'), () => p.locator('[data-help="console.send"]').click()]) {
    await pick(name);
    await quiet();
    A.deepEqual([await sent(), await input().inputValue(), await ev(() => document.activeElement === document.querySelector('#cmd input'))], [[], cmd, true], name);
    await go();
    const { text, buttons } = await ask();
    A.match(text, re, name);
    A.deepEqual(buttons.sort(), ['やめる', yes].sort(), name);
    A.deepEqual(await sent(), [], name);
    await p.locator('#ask button', { hasText: 'やめる' }).click();
    await quiet();
    A.deepEqual([await sent(), await input().inputValue()], [[], cmd], name);
    await input().fill('');
  }
});

test('確認の文とボタンは，メニューから送るときと同じ．送っていない新しい値の数も出る', async () => {
  await register(...DANGER);
  await ev(() => { window.was = APP.unsent; APP.unsent = () => 2; });
  try {
    for (const [name, act] of [['保存', 'store'], ['再起動', 'reset'], ['消す', 'factory']]) {
      await ev((a) => { APP.act(a); }, act);
      const menu = await ask();
      await p.keyboard.press('Escape');
      await quiet();
      await pick(name);
      await input().press('Enter');
      A.deepEqual(await ask(), menu, name);
      if (name === '保存') A.match(menu.text, /送っていない新しい値 2件は入らない/);
      await p.keyboard.press('Escape');
      await quiet();
      await input().fill('');
    }
  } finally { await ev(() => { APP.unsent = was; }); }
  A.deepEqual(await sent(), []);
});

test('字を直しても，登録と同じ字を打っても，履歴から呼び出しても，確認が出る．確認で送ると1回だけ届く', async () => {
  await register(['組', 'CONFIG SIGNALGROUP 3 6'], ['版', 'VERSIONA'], ['保存', 'SAVECONFIG']);
  await pick('組');
  await input().press('End');
  await input().press('Backspace');
  await input().pressSequentially('7');
  await input().press('Enter');
  await ask();
  await p.keyboard.press('Escape');
  await quiet();
  await pick('版'); // 安全な登録から入れて，危険な命令に書き替える
  await input().press('Control+A');
  await input().pressSequentially('FRESET');
  await input().press('Enter');
  await ask();
  await p.keyboard.press('Escape');
  await quiet();
  await input().fill('');
  await input().pressSequentially('saveconfig');
  await input().press('Enter');
  await ask();
  await p.keyboard.press('Escape');
  await quiet();
  A.deepEqual(await sent(), []);
  await input().fill('');
  await pick('保存');
  await input().press('Enter');
  await ask();
  await p.locator('#ask button', { hasText: '基板に保存' }).click();
  await quiet();
  A.deepEqual([await sent(), await input().inputValue()], [['SAVECONFIG'], '']);
  await register(); // 登録を消しても，前に登録から送ったものは，履歴で同じ
  A.equal(await p.locator('#cmd .macros').isVisible(), false);
  await input().press('ArrowUp');
  A.equal(await input().inputValue(), 'SAVECONFIG');
  await input().press('Enter');
  await ask();
  await p.keyboard.press('Escape');
  await quiet();
  A.deepEqual(await sent(), ['SAVECONFIG']);
});

test('危険でない登録は，Enterで1回だけ，そのまま届く', async () => {
  await register(['版', 'VERSIONA'], ['高さ', 'MASK 10']);
  await pick('高さ');
  A.deepEqual(await sent(), []);
  await input().press('Enter');
  await quiet();
  A.deepEqual([await sent(), await input().inputValue()], [['MASK 10'], '']);
});

test('環境設定の行：危険な命令があれば，送る前に確認が出ることを書く．名前や命令の空は，断る', async () => {
  await register(['版', 'VERSIONA']);
  await ev(() => APP.act('prefs', 'console.macros'));
  const why = p.locator('#prefs tr[data-id="console.macros"] .why');
  await sleep(100);
  A.equal(await why.isVisible(), false);
  await register(['版', 'VERSIONA'], ['保存', 'SAVECONFIG'], ['消す', 'freset']);
  await sleep(100);
  A.equal(await why.textContent(), '送る前に確認　保存，消す');
  A.deepEqual(await ev(() => [[{ name: '', cmd: 'MODE' }], [{ name: 'a', cmd: '' }], [{ name: 'a', cmd: 'あ' }], [{ name: 'a', cmd: 'x\ny' }], Array(21).fill({ name: 'a', cmd: 'MODE' })].map((v) => PREFS.set('console.macros', v).ok)), [false, false, false, false, false]);
  await p.keyboard.press('Escape');
});

test('残す行数を変えても，CSVに入る行と，届いた文字列は同じ．次の行から，その数まで残る', async () => {
  const csv = () => ev(() => JSON.stringify(APP.rx.rows)), text = await csv();
  const lines = await ev(() => APP.rx.lines);
  for (const n of [200, 10000]) {
    await ev((v) => PREFS.set('console.keep', v), n);
    A.deepEqual([await csv(), await ev(() => APP.rx.lines)], [text, lines]);
  }
  const run = () => ev((n) => { PREFS.set('console.keep', n); const rx = APP.rx; rx.clear(); src.feed('ok', 60); return [rx.lines, rx.raw.length, rx.rows.length]; }, 200), [all, raw, rows] = await run();
  A.ok(all > 1000 && rows > 50, `${all} ${rows}`);
  A.equal(raw, 200);
  await ev(() => PREFS.set('console.keep', 1000));
  await ev(() => src.feed('ok', 60));
  A.deepEqual(await ev(() => [APP.rx.raw.length, APP.rx.rows.length > 100]), [1000, true]);
});

test('絞り込みと「出さない出力」：エラー，命令，返事，名前での絞り込みには効かない．枠で選び直したものは残さない', async () => {
  await ev(async () => { PREFS.set('console.hide', 'gsv ST UNIHEADINGA'); await APP.send('MODE'); src.feed('ok', 2); src.lines(['$GP\ufffdSV,1*00']); });
  await sleep(120);
  const only = p.locator('[data-help="console.filter"]'), kinds = () => p.locator('#raw div').allTextContents().then((a) => new Set(a.map((s) => (/^(>|[$#]\w+)/.exec(s) || [s])[0])));
  A.equal(await only.textContent(), 'すべて（3種類なし） ▾');
  const all = await kinds();
  for (const x of ['>', '$command']) A.ok(all.has(x), x);
  for (const x of ['$GPGSV', '$GPGST', '#UNIHEADINGA']) A.ok(!all.has(x), x);
  A.ok(all.has('$GPGSVH')); // 終わりが違う
  A.ok(await p.locator('#raw .er').count() >= 1);
  await only.click();
  await p.locator('.pop [role=menuitemradio],.pop [role=menuitem],.pop [role=menuitemcheckbox]', { hasText: /^✓?GPGSV$/ }).first().click();
  A.deepEqual([await only.textContent(), [...await kinds()]], ['GPGSV ▾', ['$GPGSV']]);
  A.equal(await ev(() => PREFS.get('console.filter')), 'all');
});

test('読めない行で止める：止まっても受信は続き，その行が見える．絞り込みで隠れていても止まる．「停止」で戻すと，また流れる', async () => {
  await ev(() => { PREFS.set('console.stopOnError', true); PREFS.set('console.filter', 'nmea'); src.feed('ok', 3); });
  await sleep(150);
  const hold = p.locator('[data-help="console.hold"]');
  A.equal(await hold.getAttribute('aria-pressed'), 'false');
  await ev(() => { src.lines(['$GP\ufffdSV,1*00']); });
  await p.waitForFunction(() => document.querySelector('[data-help="console.hold"]').getAttribute('aria-pressed') === 'true');
  A.equal(await said(), 'コンソール　読めない行で停止');
  const n = await ev(() => APP.rx.lines);
  await ev(() => src.feed('ok', 2));
  A.ok(await ev(() => APP.rx.lines) > n);
  await hold.click();
  await sleep(150);
  A.equal(await hold.getAttribute('aria-pressed'), 'false');
  await ev(() => { PREFS.set('console.filter', 'all'); src.feed('ok', 2); src.lines(['$GP\ufffdSV,2*00']); src.feed('ok', 1); });
  await sleep(150);
  A.ok(await p.locator('#raw').evaluate((box) => { const b = box.getBoundingClientRect(), r = [...box.querySelectorAll('.er')].at(-1).getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; }));
});

test('時刻：届いた時刻が，単位と書式の「時刻」に合わせて出る．行の字は変えない', async () => {
  await ev(() => { PREFS.set('console.time', 'clock'); src.feed('ok', 1); });
  await sleep(120);
  const read = () => p.locator('#raw div').last().evaluate((n) => [n.querySelector('i').textContent, document.querySelector('#p-console [data-help="prefs.console.time"]').textContent, n.textContent.slice(n.querySelector('i').textContent.length), APP.rx.raw.at(-1).text]);
  const [utc, unit, shown, raw] = await read();
  A.match(utc, /^\d\d:\d\d:\d\d\.\d$/);
  A.equal(unit, '時刻　UTC');
  A.equal(shown, raw);
  await ev(() => PREFS.set('fmt.time', 'jst'));
  const [jst, unit2] = await read();
  A.equal(unit2, '時刻　日本時間');
  A.equal((+jst.slice(0, 2) - +utc.slice(0, 2) + 24) % 24, 9);
});

for (const [width, height] of [[1440, 860], [1024, 600], [911, 512]]) test(`${width}×${height}：全部を効かせても，見出しと入力欄がはみ出さない．命令の一覧が窓に収まる`, async () => {
  await p.setViewportSize({ width, height });
  await register(...Array.from({ length: 20 }, (_, i) => [`とても長い名前の命令のその${i}番`.padEnd(20, 'ん').slice(0, 20), `CONFIG ${'X'.repeat(190)}`]));
  await ev(() => { PREFS.set('console.time', 'clock'); PREFS.set('console.hide', 'GSV GST'); PREFS.set('console.color', 'rs'); src.feed('ok', 2); });
  for (const layout of ['std', 'corr', 'conf']) {
    await ev((id) => { APP.act('layout', id); APP.act('show', 'console'); }, layout);
    await sleep(150);
    const out = await ev(() => {
      const pane = document.querySelector('#p-console').getBoundingClientRect(), bad = [], all = [...document.querySelectorAll('#p-console>h2 em>*,#cmd>*')].filter((n) => n.getClientRects().length);
      for (const n of all) { const r = n.getBoundingClientRect(); if (r.left < pane.left - 1 || r.right > pane.right + 1 || r.bottom > pane.bottom + 1 || (n.tagName !== 'INPUT' && n.dataset.help !== 'console.filter' && n.scrollWidth > n.clientWidth + 1)) bad.push(`${n.textContent} ${r.left}-${r.right}`); }
      for (let i = 1; i < all.length; i++) { const a = all[i - 1].getBoundingClientRect(), b = all[i].getBoundingClientRect(); if (a.top < b.bottom && b.top < a.bottom && a.right > b.left + 1) bad.push(`重なり ${all[i].textContent}`); }
      if (document.querySelector('#cmd input').clientWidth < 80) bad.push(`入力欄 ${document.querySelector('#cmd input').clientWidth}`);
      return bad;
    });
    A.deepEqual(out, [], layout);
    await p.locator('#cmd .macros').click();
    A.deepEqual(await p.locator('.pop').evaluate((n) => { const r = n.getBoundingClientRect(); return [r.left >= 0, r.top >= 0, r.right <= innerWidth, r.bottom <= innerHeight]; }), [true, true, true, true], layout);
    await p.keyboard.press('Escape');
  }
  await ev(() => APP.act('layout', 'std'));
});

test('画面の例外がない', () => A.deepEqual(ui.errors, []));

test('登録から選ぶEnterを押し続けても，入力欄に入るだけで，送らない．直接打った命令も1回だけ', async () => {
  await register(['版', 'VERSIONA']);
  await p.locator('#cmd .macros').focus();
  await p.keyboard.press('Enter');
  await p.keyboard.press('ArrowDown');
  if (!(await p.locator('.pop [role=menuitem]').first().evaluate((n) => n === document.activeElement || n.classList.contains('on')))) await p.keyboard.press('ArrowUp');
  for (let i = 0; i < 4; i++) await p.keyboard.down('Enter');
  await quiet();
  A.deepEqual([await sent(), await input().inputValue()], [[], 'VERSIONA']);
  await p.keyboard.up('Enter');
  for (let i = 0; i < 4; i++) await p.keyboard.down('Enter');
  await p.keyboard.up('Enter');
  await quiet();
  A.deepEqual([await sent(), await input().inputValue()], [['VERSIONA'], '']);
});
