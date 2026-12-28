// 設定：読む，変える，送る，保存，再起動，信号の組，初期化，断られた命令，設定ファイル
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const { suite, scene, sleep, UM } = require('./_kit.js');
const { over } = require('./_record.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const READ = ['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST'];
const KEYS = ['GPGGA', 'GPRMC', 'GPGST', 'UNIHEADINGA', 'GPGSV', 'GPGSVH', 'AGCA', 'FREQJAMSTATUSA', 'HEADING_LENGTH', 'HEADING_TOL', 'HEADING_OFFSET', 'HEADING_PITCH', 'MODE', 'SIGNALGROUP', 'COM1', 'COM2', 'COM3'];
const all = (value) => Object.fromEntries(KEYS.map((key) => [key, value]));
/* 「基本の出力」を始めただけの基板．基線長は，工場出荷では決まっていない */
const BASIC = { GPGGA: '5', GPRMC: '1', GPGST: '1', UNIHEADINGA: '10', GPGSV: '1', GPGSVH: '1', AGCA: '1', FREQJAMSTATUSA: '1',
  HEADING_LENGTH: '—', HEADING_TOL: '—', HEADING_OFFSET: '0.0', HEADING_PITCH: '0.0', MODE: '移動局（測量）', SIGNALGROUP: '3 6', COM1: '115200', COM2: '115200', COM3: '115200' };

/* 設定の枠 */
function pane(ui) {
  const row = (key) => ui.page.locator(`#config [data-help="config.${key}"]`), button = (id) => ui.page.locator(`.pane-config .bar [data-help="config.${id}"]`);
  const read = (what) => ui.page.evaluate(([keys, what]) => Object.fromEntries(keys.map((key) => {
    const r = document.querySelector(`#config [data-help="config.${key}"]`), field = r.cells[2].firstElementChild;
    return [key, what === 'now' ? r.cells[1].textContent : field ? field.value || field.textContent : ''];
  })), [KEYS, what]);
  return {
    row, button,
    now: () => read('now'),
    next: async () => Object.fromEntries(Object.entries(await read('next')).filter(([, v]) => v)),
    yellow: () => ui.page.locator('#config tr.W').evaluateAll((a) => a.map((r) => r.dataset.help.slice(7))),
    list: () => ui.page.locator('#cmds tbody tr').evaluateAll((a) => a.map((r) => [...r.cells].map((c) => c.textContent))),
    fill: (key, value) => row(key).locator('input').fill(value),
    async pick(key, name) { await row(key).locator('button').click(); await ui.page.locator('.pop').getByText(name, { exact: true }).click(); },
    said: async () => (await ui.status()).say,
    async read() { await button('read').click(); await ui.until('読む', this.said, '設定の読み取り　OK'); },
    async send(seconds) { await button('send').click(); await ui.until('送る', this.said, '設定　OK', seconds); },
  };
}
/* 基板が出した，終わりのn行の［UTCのms，欄］．ここで別に読む */
async function lines(board, name, n) {
  const said = (await board.said()).split('\r\n').slice(0, -1).filter((x) => x.startsWith(name)).slice(-n);
  return said.map((x) => {
    if (x[0] === '#') { const [head, body] = x.split(';'); return [(+head.split(',')[5] - 18000) % 86400e3, body.split('*')[0].split(',')]; } // GPS時刻は18秒進んでいる
    const f = x.split('*')[0].split(','), [, h, m, s] = /^(..)(..)(.*)$/.exec(f[1]);
    return [Math.round((h * 3600 + m * 60 + +s) * 1000), f.slice(1)];
  });
}
/* 終わりのn行の間隔[s] */
const steps = async (board, name, n) => { const t = (await lines(board, name, n)).map((x) => x[0]); return [...new Set(t.slice(1).map((x, i) => (x - t[i]) / 1000))]; };
/* 方位とピッチの，真値（firmware/fake_um982/fake_um982.h の先頭の式）からのずれの平均．差は±180°に直す */
async function offset(board) {
  const wave = (ms, period) => Math.sin((2 * Math.PI * ms) / 1000 / period), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const got = await lines(board, '#UNIHEADINGA', 5);
  return [mean(got.map(([ms, f]) => (((+f[3] - 20 - 40 * wave(ms, 90)) % 360) + 540) % 360 - 180)), mean(got.map(([ms, f]) => +f[4] - 3 - 5 * wave(ms, 60)))];
}
const near = async (board, hdg, pitch) => { const [h, p] = await offset(board); A.ok(Math.abs(h - hdg) < 0.6 && Math.abs(p - pitch) < 1.2, `方位とピッチのずれ ${h} ${p}　期待 ${hdg} ${pitch}`); };
const quiet = (commands) => commands.filter((c) => c !== 'VERSIONA');

suite(() => {
  scene('読む，変えて送る，保存，再起動，信号の組', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), c = pane(ui);
    await ui.connect(board);
    const steady = await ui.watchFake();
    await ui.layout('設定');
    await ui.until('診断', ui.states, OK);
    await ui.until('つないだだけでは，読まない', c.now, all('—'));
    A.deepEqual(await board.commands(), ['VERSIONA']);
    A.equal(await c.button('send').isEnabled(), false);
    await near(board, 0, 0);
    A.deepEqual([await steps(board, '$GNGGA', 5), await steps(board, '#UNIHEADINGA', 5)], [[0.2], [0.1]]);

    await c.read();
    A.deepEqual(await c.now(), BASIC);
    let sent = ['VERSIONA', ...READ, 'LOGLIST']; // 出力の一覧だけでは，つないでいるのがCOM1か分からない
    A.deepEqual(await board.commands(), sent);

    // 変える．送るまでは，基板へ何も出ない
    await c.fill('HEADING_LENGTH', '50');
    await c.fill('HEADING_TOL', '2');
    await c.fill('HEADING_OFFSET', '90');
    await c.fill('HEADING_PITCH', '-5');
    await c.pick('GPGGA', '10 Hz');
    await c.pick('GPGST', '出さない');
    await c.pick('UNIHEADINGA', '5 Hz');
    const change = ['CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 90 -5', 'GPGGA 0.1', 'UNLOG GPGST', 'UNIHEADINGA 0.2'];
    A.deepEqual(await c.list(), change.map((x) => [x, '']));
    A.deepEqual(await c.now(), BASIC);
    A.deepEqual(await board.commands(), sent);

    await c.send();
    sent = [...sent, ...change, ...READ];
    A.deepEqual(await board.commands(), sent);
    const changed = { ...BASIC, HEADING_LENGTH: '50.0', HEADING_TOL: '2.0', HEADING_OFFSET: '90.0', HEADING_PITCH: '-5.0', GPGGA: '10', GPGST: '出さない', UNIHEADINGA: '5' };
    A.deepEqual(await c.now(), changed);
    A.deepEqual([await c.next(), await c.yellow()], [{}, []]);
    A.deepEqual(await c.list(), change.map((x) => [x, 'OK']));

    // 基板の出力が，本当に変わっている．画面の周期と方位も変わる
    await sleep(2600);
    A.deepEqual([await steps(board, '$GNGGA', 15), await steps(board, '#UNIHEADINGA', 10)], [[0.1], [0.2]]);
    await near(board, 90, -5);
    await ui.until('画面の周期', async () => { const hz = await ui.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#tree [role=treeitem]')].map((n) => [n.children[0].textContent, n.children[1].textContent]))); return [hz.GNGGA, hz.GNGST, hz.UNIHEADINGA]; },
      ([gga, gst, heading]) => Math.abs(gga - 10) < 0.6 && gst === '—' && Math.abs(heading - 5) < 0.4);
    await ui.layout('標準');
    const shown = await ui.until('方位', ui.heading, (h) => h.方位 !== '—'), last = (await lines(board, '#UNIHEADINGA', 30)).map(([, f]) => [(+f[3]).toFixed(1), (+f[4]).toFixed(1)].join());
    A.ok(last.includes([shown.方位, shown.ピッチ].join()), `${shown.方位} ${shown.ピッチ}　行 ${last}`);
    A.equal((await ui.table('#nav'))['水平 σ'][0], '—'); // GSTを止めた
    await ui.layout('設定');

    // 保存したものだけが，再起動のあとも残る
    await ui.menu('受信機', '基板に保存');
    await ui.answer('基板に保存');
    await ui.until('保存', c.said, '基板に保存　OK');
    await c.fill('HEADING_OFFSET', '45');
    await c.pick('GPGGA', '1 Hz');
    await c.send();
    A.deepEqual(await c.now(), { ...changed, HEADING_OFFSET: '45.0', GPGGA: '1' });
    await ui.menu('受信機', '再起動');
    await ui.answer('再起動');
    await ui.until('再起動の間の今の値', c.now, all('—'));
    await ui.until('再起動', c.said, '再起動　OK');
    A.deepEqual(await c.now(), changed);
    await ui.until('再起動のあとの診断', ui.states, OK);
    await sleep(1000);
    await near(board, 90, -5);
    A.deepEqual(await steps(board, '$GNGGA', 5), [0.1]);

    // 信号の組．基板が自動で保存するのは信号の組だけで，保存していない値は消える
    await c.fill('HEADING_PITCH', '0');
    await c.send();
    await c.pick('SIGNALGROUP', '4 5');
    A.deepEqual(await c.list(), [['CONFIG SIGNALGROUP 4 5', '']]);
    sent = quiet(await board.commands());
    await c.button('send').click();
    await ui.until('確認', ui.asking, UM.danger('CONFIG SIGNALGROUP 4 5').text);
    A.deepEqual(quiet(await board.commands()), sent);
    const began = Date.now(); // 送る前に見る．送ったあとだと，混んだPCで時計を見るのが遅れて，短く出る
    await ui.answer('送る');
    await ui.until('信号の組の返事', c.list, [['CONFIG SIGNALGROUP 4 5', '送信中']]);
    await ui.until('信号の組', c.said, '設定　OK');
    A.ok(Date.now() - began > 2000, `再起動（2秒）を待っていない ${Date.now() - began} ms`);
    A.deepEqual(await c.now(), { ...changed, SIGNALGROUP: '4 5' });
    A.deepEqual(await c.list(), [['CONFIG SIGNALGROUP 4 5', 'OK']]);
    A.deepEqual(quiet(await board.commands()), [...sent, 'CONFIG SIGNALGROUP 4 5', ...READ.slice(1)]);
    await ui.until('信号の組のあとの診断', ui.states, OK);

    // ほかの設定といっしょに送ると，信号の組が先．基板が戻ってから残りを送るので，全部残る
    await c.fill('HEADING_LENGTH', '80');
    await c.pick('GPGGA', '1 Hz');
    await c.pick('SIGNALGROUP', '3 6');
    A.deepEqual((await c.list()).map((x) => x[0]), ['CONFIG SIGNALGROUP 3 6', 'CONFIG HEADING LENGTH 80 2', 'GPGGA 1']);
    await c.button('send').click();
    await ui.answer('送る');
    await ui.until('送信中', c.said, '設定　送信中'); // 前の「設定　OK」が残っている
    await ui.until('いっしょに送る', c.said, '設定　OK');
    A.deepEqual(await c.now(), { ...changed, HEADING_LENGTH: '80.0', GPGGA: '1' });
    A.deepEqual([await c.next(), await c.yellow()], [{}, []]);
    await steady();
  });

  scene('ほかのポートだけに出力がある基板：その値を，今の値と取り違えない．「反映なし」にもしない', async (ui) => {
    const board = await ui.board({ first: ['GPGGA COM2 0.2', 'UNIHEADINGA COM2 0.1', 'GPGST COM2 1'] }), c = pane(ui);
    await ui.connect(board);
    await ui.layout('設定');
    await c.read();
    const none = Object.fromEntries(Object.keys(BASIC).filter((k) => UM.OUTPUTS.some(([name]) => name === k)).map((k) => [k, '出さない']));
    A.deepEqual(await c.now(), { ...BASIC, ...none });
    A.deepEqual(await board.commands(), ['VERSIONA', ...READ, 'LOGLIST']);
    await c.pick('GPGGA', '5 Hz');
    A.deepEqual((await c.list()).map((x) => x[0]), ['GPGGA 0.2']);
    await c.button('send').click();
    await ui.until('送る', c.said, '設定　OK');
    A.equal((await c.now()).GPGGA, '5');
    await ui.until('届き始める', async () => (await lines(board, '$GNGGA', 5)).length, 5);
    A.deepEqual(await steps(board, '$GNGGA', 5), [0.2]);
  });

  scene('いくつものポートに出力がある基板：つないでいるポートを聞いて，出力の今の値を出す', async (ui) => {
    const board = await ui.board({ first: [...ui.BASIC, 'GPGGA COM2 1', 'UNIHEADINGA COM3 0.05'] }), c = pane(ui);
    await ui.connect(board);
    await ui.layout('設定');
    await c.read();
    A.deepEqual(await c.now(), BASIC);
    A.deepEqual(await board.commands(), ['VERSIONA', ...READ, 'LOGLIST']);
    await c.button('read').click(); // 1度分かれば，聞かない
    await ui.until('読み直し', async () => (await board.commands()).length, 10);
    await sleep(1500);
    A.deepEqual(await board.commands(), ['VERSIONA', ...READ, 'LOGLIST', ...READ]);
    A.equal((await ui.status()).lines.includes('エラー 0'), true);
  });

  for (const baud of ['自動', '230400']) scene(`初期化：115200でつなぎ直して続く（速度の選び方 ${baud}）`, async (ui) => {
    const board = await ui.board({ pty: true, first: [...ui.BASIC, 'CONFIG HEADING LENGTH 50 2', 'CONFIG COM1 230400'] }), c = pane(ui), device = await board.device();
    const port = async () => (await ui.status()).port;
    if (baud !== '自動') await ui.baud(baud);
    await ui.choose(board);
    await ui.press('F2');
    await ui.until('つながる', port, `${device} 230400`);
    const steady = await ui.watchFake();
    await ui.layout('設定');
    await ui.until('診断', ui.states, OK);
    await c.read();
    A.deepEqual(await c.now(), { ...BASIC, HEADING_LENGTH: '50.0', HEADING_TOL: '2.0', COM1: '230400' });

    await ui.menu('受信機', '基板に保存'); // 保存してあっても，初期化で消える
    await ui.answer('基板に保存');
    await ui.until('保存', c.said, '基板に保存　OK');
    await ui.press('F3');
    await ui.until('記録', async () => (await ui.status()).rec, (s) => /^記録 \d/.test(s));
    await ui.menu('受信機', '初期化');
    await ui.until('確認', ui.asking, UM.danger('FRESET').text);
    await ui.answer('初期化');
    await ui.until('つなぎ直し', port, `${device} 115200`);
    await ui.until('初期化', c.said, '初期化　OK');
    const ended = await over(ui, false); // つなぎ直すときに，記録は終わる
    A.deepEqual(await c.now(), { ...BASIC, ...Object.fromEntries(KEYS.slice(0, 8).map((key) => [key, '出さない'])) });
    A.equal(await ui.text('#baud'), baud === '自動' ? '自動' : '115200'); // 次につなぐときも，今の速度で
    await ui.until('設定の保存', ui.settings, (x) => x && x.baud === (baud === '自動' ? 'auto' : 115200));

    await ui.press('F5');
    await ui.until('基本の出力', c.said, '基本の出力　OK');
    A.deepEqual(await c.now(), BASIC);
    await ui.until('初期化のあとの診断', ui.states, OK);
    A.equal(await over(ui, false), ended); // 出し続ける
    A.match((await ui.status()).lines, /エラー [0-3]$/); // 速度が合わない間の，化けた行だけ
    await steady();
  });

  scene('断られた命令：コンソールと設定', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), c = pane(ui), refused = 'PARSING FAILD NO MATCHING FUNC  ';
    await ui.connect(board);
    await ui.layout('設定');
    await ui.until('診断', ui.states, OK);
    await ui.type('foo 1');
    await ui.until('ステータスバー', c.said, `foo 1　${refused}FOO 1`); // コンソールの行は，すぐ流れて見えなくなる
    await ui.type('GPGGA 1');
    await sleep(500);
    A.equal(await c.said(), `foo 1　${refused}FOO 1`);
    await ui.page.locator('#p-console .lk').first().click();
    await ui.page.locator('.pop').getByText('命令と返事', { exact: true }).click();
    const rows = await ui.page.locator('#raw > div').evaluateAll((a) => a.map((n) => [n.textContent.replace(/\*..$/, ''), n.className]));
    A.deepEqual(rows.slice(-4), [['> foo 1', ''], [`$command,foo 1,response: ${refused}FOO 1`, 'er'], ['> GPGGA 1', ''], ['$command,GPGGA 1,response: OK', '']]);

    // 設定ファイルから入れた，基板が受けない値
    await c.read();
    A.equal((await c.now()).GPGGA, '1'); // コンソールから変えた分も読める
    await ui.pick(ui.file('odd.txt', 'MODE ROVER A_B\r\nGPGGA 0.2\r\n'));
    await c.button('open').click();
    await ui.until('新しい値', c.next, { GPGGA: '5', MODE: 'ROVER A_B' });
    await c.button('send').click();
    await ui.until('断られた', c.said, `設定　1件失敗　MODE ROVER A_B：${refused}MODE ROVER A_B`);
    A.deepEqual(await c.list(), [['MODE ROVER A_B', `${refused}MODE ROVER A_B`], ['GPGGA 0.2', 'OK']]);
    A.deepEqual([await c.yellow(), await c.now()], [['MODE'], BASIC]);
    await c.button('undo').click();
    A.deepEqual([await c.yellow(), await c.list()], [[], []]);
  });

  scene('設定ファイル：書き出し，読み込み，送る．ほかの基板へも', async (ui) => {
    const board = await ui.board({ first: [...ui.BASIC, 'UNLOG GPGST', 'GPGGA 0.1', 'CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 12.5 0'] }), other = await ui.board({ name: '2台目' }), c = pane(ui);
    const mine = { ...BASIC, GPGST: '出さない', GPGGA: '10', HEADING_LENGTH: '50.0', HEADING_TOL: '2.0', HEADING_OFFSET: '12.5' };
    await ui.connect(board);
    await ui.layout('設定');
    await ui.until('書き出し', () => c.button('save').isEnabled(), false); // 読むまでは，書き出すものがない
    await c.read();
    A.deepEqual(await c.now(), mine);
    await c.button('save').click();
    const [place] = await ui.until('書き出し', ui.saved, (s) => s.length === 1 && fs.existsSync(s[0]));
    await ui.until('保存した場所', c.said, `保存　${place}`);
    const orders = ['CONFIG SIGNALGROUP 3 6', 'CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 12.5 0', 'MODE ROVER SURVEY', 'GPGGA 0.1', 'GPRMC 1', 'UNLOG GPGST', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1'];
    A.equal(fs.readFileSync(place, 'utf8'), ['# UM-center 設定', ...orders, ''].join('\r\n'));

    // 別の値にしてから，読み込んで戻す
    await c.fill('HEADING_OFFSET', '-30');
    await c.fill('HEADING_LENGTH', '80');
    await c.pick('GPGGA', '1 Hz');
    await c.pick('GPGST', '5 Hz');
    await c.send();
    A.deepEqual(await c.now(), { ...mine, HEADING_OFFSET: '-30.0', HEADING_LENGTH: '80.0', GPGGA: '1', GPGST: '5' });
    await c.fill('HEADING_PITCH', '3'); // 書きかけの値は，ファイルの値に替わる
    const sent = await board.commands();
    await ui.pick(place);
    await c.button('open').click();
    await ui.until('新しい値', c.next, { HEADING_OFFSET: '12.5', HEADING_LENGTH: '50.0', GPGGA: '10', GPGST: '出さない' }); // 今と違うものだけ
    await ui.until('知らせ', c.said, '設定ファイル　14項目');
    A.deepEqual(await c.list(), ['CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 12.5 0', 'GPGGA 0.1', 'UNLOG GPGST'].map((x) => [x, '']));
    await sleep(300);
    A.deepEqual(await board.commands(), sent); // 開いただけでは送らない
    await c.send();
    A.deepEqual(await c.now(), mine);

    // 2台目へ．つなぐ前に開いてもよい
    await ui.press('F2');
    await ui.until('切断', async () => (await ui.status()).port, '未接続');
    A.deepEqual(await c.now(), all('—'));
    await ui.menu('ファイル', '設定ファイルを開く');
    await ui.until('全部の値', c.list, orders.map((x) => [x, '']));
    A.equal(await c.button('send').isEnabled(), false);
    await ui.connect(other);
    await c.read();
    A.deepEqual(await c.list(), orders.filter((x) => !/^UNLOG|MODE|SIGNALGROUP/.test(x)).map((x) => [x, '']));
    await c.send();
    A.deepEqual(await c.now(), mine);
    A.deepEqual(quiet(await other.commands()).slice(3, -4), orders.filter((x) => !/^UNLOG|MODE|SIGNALGROUP/.test(x)));
    await ui.until('2台目の診断', ui.states, OK);
  });

  scene('設定ファイル：危険な命令，壊れたもの，関係ないもの', async (ui) => {
    const board = await ui.board({ first: ui.BASIC }), c = pane(ui);
    await ui.connect(board);
    await ui.layout('設定');
    await c.read();
    const sent = await board.commands(), open = async (name, body) => { await ui.pick(name && ui.file(name, body)); await c.button('open').click(); };

    // 信号の組だけは値として入る．送るときに確認を出す
    const bad = ['FRESET', 'reset', 'SaveConfig', '$RESET*2A', 'CONFIG COM1 9600', 'UNLOG', 'UNLOG COM1', 'GPGGA COM2 1', 'GPGGA 0.01', 'CONFIG HEADING OFFSET 200 0', 'SIM MUTE', 'さしすせそ'];
    await open('danger.txt', ['\ufeff# 注釈', ...bad.slice(0, 6), '', 'gpgga  1', ...bad.slice(6), 'CONFIG  SIGNALGROUP 4 5'].join('\n'));
    await ui.until('新しい値', c.next, { GPGGA: '1', SIGNALGROUP: '4 5' });
    A.deepEqual(await c.list(), [['CONFIG SIGNALGROUP 4 5', ''], ['GPGGA 1', ''], ...bad.map((x) => [x, '読まない行'])]);
    await ui.until('知らせ', c.said, `設定ファイル　2項目　読まない行 ${bad.length}`);
    await c.button('send').click();
    await ui.until('確認', ui.asking, UM.danger('CONFIG SIGNALGROUP 4 5').text);
    await ui.press('Escape');
    await sleep(300);
    A.deepEqual(await board.commands(), sent);

    // 読めないファイルと，選ぶのをやめたときは，前のまま
    const before = await c.list();
    await open('sjis.txt', Buffer.from([0x23, 0x90, 0xdd, 0x92, 0xe8, 0x0d, 0x0a, 0x46]));
    await ui.until('UTF-8でない', c.said, 'sjis.txtを開けません．UTF-8でない文字');
    await open('');
    await sleep(300);
    await ui.pick(`${ui.folder}/none.txt`);
    await c.button('open').click();
    await ui.until('ない', c.said, 'none.txtを開けません．ファイルかフォルダなし');
    A.deepEqual([await c.list(), await c.yellow()], [before, ['GPGGA', 'SIGNALGROUP']]);

    // 関係ないファイル．受信文字列の記録を，まちがえて開いた
    await open('empty.txt', '');
    await ui.until('空', c.said, '設定ファイル　0項目');
    A.deepEqual([await c.list(), await c.yellow()], [[], []]);
    const said = await board.said(), rows = said.split('\r\n').filter((x) => x && x[0] !== '#').length;
    await open('record.log', said.repeat(20));
    await ui.until('記録', c.said, `設定ファイル　0項目　読まない行 ${rows * 20}`);
    A.equal(await c.button('send').isEnabled(), false);
    A.ok((await c.list()).length <= 101);
    A.deepEqual((await c.list()).at(-1), [`ほか ${rows * 20 - 100}行`, '読まない行']);
    await ui.until('ほかの枠は動いたまま', ui.states, OK);
    A.deepEqual(await board.commands(), sent);
  });
}, 4);
