// 環境設定「起動と接続」の組と決めごと．画面は test/ui/_page.js で開く．自動で送る命令，記録，接続が，オンにした分だけかを見る
const { test } = require('node:test');
const A = require('node:assert/strict');
const { launch, COM3 } = require('./_link.js');
const { sleep } = require('../ui/_page.js');

const BASIC = ['GPGGA 0.2', 'GPRMC 1', 'GPGST 1', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1'];
const with_ = async (options, work) => { const at = await launch(options); try { await work(at); A.deepEqual(at.errors, []); } finally { await at.close(); } };

test('接続の自動の処理の全部の組：送るのは，版の問い合わせと，オンにした基本の出力だけ．記録は，つないだときに1回', async () => with_({}, async ({ ev }) => {
  for (let n = 0; n < 8; n++) {
    const [basic, again, record] = [n & 1, n & 2, n & 4].map(Boolean), say = JSON.stringify({ basic, again, record });
    await ev((set) => { PREFS.resetAll(); for (const [id, v] of Object.entries(set)) PREFS.set(id, v); }, { 'start.basic': basic, 'start.again': again, 'start.record': record });
    const [first, second] = await ev(async () => { const a = [...await rig.join()]; await rig.drop(); rig.log.length = 0; const b = [...await rig.back()]; await APP.act('connect'); return [a, b]; });
    A.deepEqual(first, ['VERSIONA', ...(record ? ['記録', 'VERSIONA'] : []), ...(basic ? BASIC : [])], say);
    A.deepEqual(second, ['VERSIONA', ...(basic && again ? BASIC : [])], say);
  }
}));

test('つないだ直後，つながったと画面に届く前に，オンにしたものは，次の接続から', async () => with_({}, async ({ ev }) => {
  const got = await ev(async () => {
    const open = answers.open;
    answers.open = () => { const r = open(); setTimeout(() => { for (const id of ['start.record', 'start.basic']) PREFS.set(id, true); }); return r; };
    return [[...await rig.join()], [...await rig.join()]];
  });
  A.deepEqual(got, [['VERSIONA'], ['VERSIONA', '記録', 'VERSIONA', ...BASIC]]);
}));

test('版の行が来なければ，基本の出力を送らない．待つ間に切れても，切っても送らない', async () => with_({ prefs: { 'start.basic': true } }, async ({ ev }) => {
  const only = (list) => A.deepEqual([...new Set(list)], ['VERSIONA']);
  only(await ev(async () => { rig.mute = true; const got = [...await rig.join()]; await rig.drop(); rig.mute = false; got.push(...await rig.back()); return got; })); // つなぎ直したあとの版の行は，別の接続のもの
  only(await ev(async () => { rig.mute = true; const got = [...await rig.join()]; await APP.act('connect'); rig.mute = false; await rig.rest(); return got; }));
  await ev(() => { window.real = performance.now.bind(performance); rig.mute = true; return rig.join(); });
  await ev(() => { performance.now = () => real() + 16000; }); // 15秒待つ
  await sleep(200);
  A.equal(await ev(() => document.querySelector('#s-say').textContent), '基本の出力　送信なし　版の応答なし');
  only(await ev(() => rig.log));
}));

test('初期化と再起動のあとは，基本の出力を送らず，記録も始めない', async () => with_({ prefs: { 'start.basic': true, 'start.record': true } }, async ({ ev, page }) => {
  await ev(() => { rig.run(); return rig.join(); });
  for (const [name, cmd] of [['再起動', 'RESET'], ['初期化', 'FRESET']]) {
    await ev(() => { rig.log.length = 0; });
    await ev((c) => { APP.act(c === 'RESET' ? 'reset' : 'factory'); }, cmd);
    await page.locator('#ask').getByText(name, { exact: true }).click();
    await page.waitForFunction((s) => document.querySelector('#s-say').textContent.startsWith(`${s}　`) && !/送信中/.test(document.querySelector('#s-say').textContent), name, { timeout: 20000 });
    const got = await ev(() => rig.log);
    A.equal(got[0], cmd);
    A.deepEqual([...new Set(got.slice(1))].filter((c) => c !== 'LOGLIST').sort(), ['CONFIG', 'MODE', 'UNILOGLIST', 'VERSIONA'], name); // 読み直すだけ．LOGLISTは，つないでいるポートが分からないときに聞く
  }
}));

test('115200のほかの速度で初期化したとき，115200で開き直しても，基本の出力を送らない．そのあとの再接続では送る', async () => with_({ baud: 460800, prefs: { 'start.basic': true, 'start.again': true, 'start.record': true } }, async ({ ev, page, opened }) => {
  A.deepEqual(await ev(() => rig.join()), ['VERSIONA', '記録', 'VERSIONA', ...BASIC]);
  await ev(() => { rig.log.length = 0; rig.run(); APP.act('factory'); });
  await page.locator('#ask').getByText('初期化', { exact: true }).click();
  await page.waitForFunction(() => /^初期化　(?!送信中)/.test(document.querySelector('#s-say').textContent), null, { timeout: 20000 });
  A.deepEqual(await opened(), [['COM3', 460800], ['COM3', 115200]]);
  const sent = await ev(() => rig.log);
  A.deepEqual(sent.filter((c) => BASIC.includes(c) || c === '記録'), []);
  await ev(async () => { await rig.drop(); rig.log.length = 0; await rig.back(); });
  A.deepEqual((await ev(() => rig.log)).filter((c) => BASIC.includes(c)), BASIC); // 線が抜けたときは，選んだとおり
}));

test('一時停止の間につながり直した基板へも，登録した危険な命令は，確認してから送る', async () => with_({ prefs: { 'console.macros': [{ name: '消す', cmd: 'FRESET' }] } }, async ({ ev, page }) => {
  await ev(async () => { await rig.join(); await rig.drop(); });
  await ev(() => APP.act('pause'));
  await sleep(200); // 止めたときの描き直しが済むまで
  await ev(async () => { await rig.back(); rig.log.length = 0; });
  await page.locator('#cmd .macros').click();
  await page.locator('.pop [role=menuitem]', { hasText: '消す' }).click();
  await page.keyboard.press('Enter');
  await sleep(200);
  A.deepEqual([await ev(() => rig.log), await page.locator('#ask').count()], [[], 1]);
  await page.keyboard.press('Enter'); // はじめは「やめる」
  await sleep(200);
  A.deepEqual([await ev(() => rig.log), await page.locator('#cmd button', { hasText: '送信' }).isEnabled()], [[], true]); // つながっていれば，止めている間も押せる
}));

test('記録を始められなかった理由は，基本の出力の知らせで隠れない', async () => with_({ prefs: { 'start.basic': true, 'start.record': true } }, async ({ ev, say }) => {
  A.deepEqual(await ev(() => { rig.full = true; return rig.join(); }), ['VERSIONA', '記録', ...BASIC]);
  A.equal(await say(), '記録できません．空き容量なし');
}));

test('記録を止めたとき，保存先が書き終わっていなければ，保存した知らせの代わりに，そのことを出す', async () => with_({}, async ({ ev, say }) => {
  await ev(async () => { await rig.join(); await APP.act('record'); rig.tell(); });
  await ev(() => { answers.record = () => ({ ok: true, path: 'C:\\a1.log', bytes: 1234, error: '記録の終わりを書き込み中　C:\\a1.log' }); return APP.act('record'); });
  await sleep(150);
  A.deepEqual([await say(), await ev(() => APP.rec.on)], ['記録の終わりを書き込み中　C:\\a1.log', false]);
}));

test('切ったあとも，記録を書き終えるまで「保存」と出さない．長引いたら書き込み中，失敗したら理由．失敗は，次の poll() で消えるまで出し続ける', async () => with_({ prefs: { 'look.say': 3 } }, async ({ ev, say }) => {
  const off = { on: false, path: '', bytes: 0 }, left = 'C:\\a1.log', busy = `記録の終わりを書き込み中　${left}`, lost = `記録の終わりを書けません．空き容量なし　${left}`;
  const see = async (rec, more = {}) => { await ev(([rec, more]) => rig.tell({ state: 'closed', rec, ...more }), [rec, more]); await sleep(150); return say(); };
  const cut = () => ev(async () => { await rig.join(); APP.say(''); await APP.act('record'); rig.tell(); await APP.act('connect'); });
  await cut();
  A.deepEqual([await see({ ...off, left }), await ev(() => APP.rec.on)], ['', false]);
  A.equal(await see({ ...off, left, error: busy }), busy);
  A.equal(await see(off), `保存　${left}`);
  await cut();
  const second = 'C:\\a2.log';
  A.equal(await see({ ...off, left: second }), '');
  A.equal(await see({ ...off, error: lost }), lost);
  await sleep(3200); // 知らせは3秒で消える設定
  A.equal(await see({ ...off, error: lost }), lost);
  A.deepEqual(await ev(() => document.querySelector('#s-port').textContent), '未接続');
  A.equal(await see(off), '');
  await cut(); // 別のポートを開いたあとに届いても
  await ev(() => rig.join());
  A.equal(await see({ ...off, error: lost }, { state: 'open' }), lost);
}));

test('書き終わるまでに基板が切れていても，「保存」と出す．切れた訳は，そのあともステータスバーに出ている', async () => with_({}, async ({ ev, say }) => {
  const off = { on: false, path: '', bytes: 0 }, busy = '記録の終わりを書き込み中　C:\\a1.log', lost = { state: 'lost', error: 'COM3が切れました．再接続待ち' };
  const see = async (rec) => { await ev((p) => rig.tell(p), { ...lost, rec }); await sleep(150); return say(); };
  await ev(async (busy) => { await rig.join(); await APP.act('record'); rig.tell(); const real = answers.record; answers.record = () => ({ ok: true, path: 'C:\\a1.log', bytes: 1, error: busy }); await APP.act('record'); answers.record = real; await rig.drop(); }, busy);
  A.equal(await see({ ...off, left: 'C:\\a1.log', error: busy }), busy);
  A.equal(await see(off), '保存　C:\\a1.log');
  A.match(await ev(() => document.querySelector('#s-port').textContent), /再接続待ち/);
}));

test('止めたあとの残りを書けなかったら，理由を出す．書き込み中のあとに書き終わったら，保存した場所を出す', async () => with_({}, async ({ ev, say }) => {
  const off = { on: false, path: '', bytes: 0 }, stop = async (answer) => { await ev(async (r) => { await rig.join(); await APP.act('record'); rig.tell(); const real = answers.record; answers.record = () => r; await APP.act('record'); answers.record = real; }, answer); await sleep(150); };
  await stop({ ok: true, path: '', bytes: 0, error: '記録の終わりを書けません．空き容量なし　C:\\a1.log' });
  A.equal(await say(), '記録の終わりを書けません．空き容量なし　C:\\a1.log');
  await stop({ ok: true, path: 'C:\\a2.log', bytes: 1, error: '記録の終わりを書き込み中　C:\\a2.log' });
  const see = async (rec) => { await ev((rec) => rig.tell({ rec }), rec); await sleep(150); return say(); };
  A.equal(await see({ ...off, left: 'C:\\a2.log' }), '記録の終わりを書き込み中　C:\\a2.log');
  A.equal(await see(off), '保存　C:\\a2.log');
}));

test('頼む出力が1つもなければ，何も送らない', async () => with_({ prefs: { 'start.basic': true, ...Object.fromEntries(['gga', 'rmc', 'gst', 'heading', 'gsv', 'gsvh', 'agc', 'jam'].map((k) => [`out.${k}`, 0])) } }, async ({ ev, say, page }) => {
  A.deepEqual(await ev(() => rig.join()), ['VERSIONA']);
  A.equal(await say(), '基本の出力　頼む出力なし');
  await page.keyboard.press('F5');
  A.deepEqual(await ev(() => rig.rest()), ['VERSIONA']);
}));

test('自動の接続：つなぐのは前回のポートだけ．なければつながず，知らせる', async () => {
  const other = { device: 'COM9', name: 'ほか', id: 'B' };
  for (const [more, opened, said] of [
    [{ ports: [other] }, [], '前回のポートなし　COM3'], [{ port: null }, [], ''],
    [{ ports: [{ ...COM3, device: 'COM7' }, other], baud: 230400 }, [['COM7', 230400]], ''], // 番号だけが変わった，同じ基板
    [{ ports: [COM3], prefs: {} }, [], ''],
  ]) await with_({ prefs: { 'start.connect': true }, ...more }, async (at) => { await sleep(500); A.deepEqual([await at.opened(), await at.say()], [opened, said], JSON.stringify(more)); });
});

test('自動の接続：名前が変わったポートには，製造番号まで同じときだけ．同じ型の別の物には，つながない', async () => {
  const at = (id, device) => ({ prefs: { 'start.connect': true }, port: { device: 'COM3', id }, ports: [{ device, name: 'CH340', id }] });
  for (const [id, device, opened, said] of [
    ['1A86:7523:', 'COM3', [['COM3', 'auto']], ''], ['1A86:7523:', 'COM7', [], '前回のポートなし　COM3'], ['1A86:7523:5&2F', 'COM7', [['COM7', 'auto']], ''],
  ]) await with_(at(id, device), async (p) => {
    await sleep(500);
    A.deepEqual([await p.opened(), await p.say(), await p.ev(() => document.querySelector('#port').textContent.startsWith(APP.set.port.device) || document.querySelector('#port').textContent)], [opened, said, device === 'COM7' && !opened.length ? 'COM7　CH340' : true], `${id} ${device}`);
  });
  await with_({ ...at('1A86:7523:', 'COM7'), prefs: { 'start.connect': true, 'start.wait': true }, later: [{ device: 'COM3', name: 'CH340', id: '1A86:7523:' }], shows: 900 }, async (p) => { // 待てば，前回の名前のポートにだけ
    await sleep(3000);
    A.deepEqual(await p.opened(), [['COM3', 'auto']]);
  });
});

test('自動の接続：名前が変わったポートを，利用者が「接続」でつないだら，次の起動からはそこへ自動でつなぐ', async () => {
  const id = '1A86:7523:', now = { device: 'COM7', name: 'CH340', id }, prefs = { 'start.connect': true };
  let kept;
  await with_({ prefs, port: { device: 'COM3', id }, ports: [now] }, async (p) => {
    await sleep(500);
    A.deepEqual(await p.opened(), []);
    await p.ev(() => { rig.refuse = true; return APP.act('connect'); }); // つながらなければ，替えない
    A.equal(await p.ev(() => APP.set.port.device), 'COM3');
    await p.ev(() => { rig.refuse = false; return APP.act('connect'); });
    await sleep(700);
    kept = await p.ev(() => calls.filter(([n]) => n === 'save').at(-1)[1].port);
  });
  A.deepEqual(kept, { device: 'COM7', id });
  await with_({ prefs, port: kept, ports: [now] }, async (p) => { await sleep(500); A.deepEqual([await p.opened(), await p.say()], [[['COM7', 'auto']], '']); });
});

test('前回のポートを待つ間：知らせを出し，つながらなければやり直し，利用者が触ったらやめる', async () => {
  const prefs = { 'start.connect': true, 'start.wait': true }, at = (more, work) => with_({ prefs, ports: [], later: [COM3], shows: 700, ...more }, work);
  await at({}, async ({ ev, opened, say }) => {
    await sleep(250);
    A.equal(await say(), '前回のポート待ち　COM3');
    await sleep(2500);
    A.deepEqual([await opened(), await say(), await ev(() => APP.link.state)], [[['COM3', 'auto']], '', 'open']);
    await ev(() => APP.act('connect')); // 切ったあとに，またつながない
    await sleep(1500);
    A.equal((await opened()).length, 1);
  });
  await at({ ports: [COM3], shows: 0, refuse: true }, async ({ ev, opened }) => { // 開けない間は，1秒ごとにやり直す
    await sleep(2600);
    const tries = (await opened()).length;
    A.ok(tries >= 3 && tries <= 4, String(tries));
    await ev(() => { rig.refuse = false; });
    await sleep(1300);
    A.equal(await ev(() => APP.link.state), 'open');
  });
  for (const touch of [() => APP.act('connect'), () => APP.act('port', { device: 'COM9', name: '', id: 'B' }), () => { answers.open_file = () => ({ ok: true, path: 'a.log', text: '$GNGGA\r\n', error: '' }); return APP.act('logOpen'); }]) {
    await at({}, async ({ ev, opened }) => { await ev(touch); await sleep(2200); A.deepEqual(await opened(), [], String(touch)); });
  }
});

test('記録中の切断の確認は，ログを開くときも出る．記録していなければ出ない', async () => with_({ prefs: { 'link.ask': true } }, async ({ ev, page }) => {
  const asks = () => page.locator('#ask').count();
  await ev(() => { answers.open_file = () => ({ ok: true, path: 'a.log', text: '$GNGGA\r\n', error: '' }); return rig.join(); });
  await page.keyboard.press('F2');
  await sleep(200);
  A.deepEqual([await asks(), await ev(() => APP.link.state)], [0, 'closed']);
  await ev(async () => { await rig.join(); await APP.act('record'); rig.tell(); APP.act('logOpen'); });
  await sleep(200);
  A.equal(await asks(), 1);
  await page.keyboard.press('Enter'); // はじめは「やめる」
  await sleep(200);
  A.deepEqual(await ev(() => [APP.link.kind, APP.link.state, APP.rec.on]), ['serial', 'open', true]);
  await ev(() => { APP.act('logOpen'); });
  await page.locator('#ask').getByText('ログを開く', { exact: true }).click();
  await sleep(200);
  A.equal(await ev(() => APP.link.kind), 'log');
}));
