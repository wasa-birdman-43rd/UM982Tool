// 標準の8枠：値，古い値，クリック，受信文字列の中のHTML，1366×768での収まり
const { test, before, after } = require('node:test');
const A = require('node:assert/strict');
const { open, sleep, MOCK } = require('./_page.js');

let ui, p;
before(async () => { ui = await open({ size: [1366, 768], boot: 'window.src = hand(); APP.boot({ source: src });' }); p = ui.page; });
after(() => ui.close());
const cell = (id) => p.locator(`#p-nav [data-help="nav.${id}"] td`).first();
const head = (id) => p.locator(`#p-heading [data-help="heading.${id}"] b`);
const lines = (list, ms) => p.evaluate(([l, m]) => src.lines(l.map((x) => (x[0] === '$' ? UM.nmea(x.slice(1)) : x[0] === '#' ? UM.uni(x.slice(1)) : x)), m), [list, ms]);
const HEAD = '#UNIHEADINGA,89,GPS,FINE,2451,51547000,0,0,18,11;';
const heading = (deg, len = '0.5000', hs = '0.2100') => `${HEAD}SOL_COMPUTED,NARROW_INT,${len},${deg},-3.4200,0.0000,${hs},0.4200,"999",29,25,25,21,3,01,3,f3`;
/* 次の描画を待って，同じ文字になるか見る */
const reads = async (locator, want) => {
  for (let i = 0; i < 20; i++) { if ((await locator.textContent()) === want) return; await sleep(50); }
  A.equal(await locator.textContent(), want);
};

test('測位：値と単位（手計算の値）', async () => {
  await lines(['$GNGGA,030001.25,3517.71156800,N,13614.76596200,E,1,27,0.6,86.9300,M,37.1,M,,', '$GNGST,030001.00,0.6,1,1,0,3.0,4.0,5.0', '$GNRMC,030001.00,A,,,,,2.0,,271226,,,A',
    '#AGCA,89,GPS,FINE,2451,51547000,0,0,18,11;41,39,44,-1,-1,-1,-1,-1,-1,-1', '#FREQJAMSTATUSA,89,GPS,FINE,2451,51547000,0,0,18,11;SINGLE,22,0,18,0,25,0,0,0']);
  const want = { utc: '03:00:01.25', fix: '単独測位', lat: '35.29519280', lon: '136.24609937', alt: '86.93', sigma: '5.000', used: '27', hdop: '0.6', speed: '1.03', age: '—', agcMain: '41 / 39 / 44', agcSub: '—', jam: 'なし' };
  for (const [k, v] of Object.entries(want)) await reads(cell(k), v);
  A.deepEqual(await p.locator('#p-nav tr').evaluateAll((a) => a.map((r) => r.children[2].textContent)), ['', '', '°', '°', 'm', 'm', '機', '', 'm/s', 's', '', '', '']);
});
test('測位：使用衛星の欄が空の行は「—」．0機とも「null」とも出さない', async () => {
  await lines(['$GNGGA,030001.50,3517.71156800,N,13614.76596200,E,1,,0.6,86.9300,M,37.1,M,,']);
  await reads(cell('utc'), '03:00:01.50');
  await reads(cell('used'), '—');
  await lines(['$GNGGA,030001.75,,,,,0,00,9999.0,,,,,,']); // 測位なしは，0機と分かっている
  await reads(cell('utc'), '03:00:01.75');
  await reads(cell('used'), '0');
});
test('方位：値，符号，3 cmを超えた差だけ黄色，相対', async () => {
  await p.fill('#base', '50.0');
  await lines([heading('359.5000', '0.4586')]); // 差 −4.14 cm
  await reads(head('hdg'), '359.5');
  await reads(head('pitch'), '-3.4');
  await reads(head('len'), '0.459');
  await reads(head('base'), '0.500');
  await reads(head('diff'), '-0.041');
  A.equal(await p.locator('#hv .W').count(), 1);
  A.equal(await p.locator('#hv .W').getAttribute('data-help'), 'heading.diff');
  await reads(head('rel'), '—');
  await lines([heading('359.5000', '0.4700')]); // ちょうど −3.0 cm は黄色にしない
  await reads(head('diff'), '-0.030');
  A.equal(await p.locator('#hv .W').count(), 0);
  A.match(await p.locator('#dial g[transform]').getAttribute('transform'), /^rotate\(359\.50 /);
});
test('相対：押したときからの差．0°をまたいでも小さい方の角', async () => {
  await p.evaluate(() => { STATS.diffDeg = (a, b) => { const d = (((a - b) % 360) + 360) % 360; return d > 180 ? d - 360 : d; }; });
  await p.click('#zero');
  await reads(head('rel'), '0.0');
  await lines([heading('2.0000', '0.5000')]);
  await reads(head('rel'), '+2.5');
});
test('3秒で，古い値が全部—に戻る．設定の基線長は残る', async () => {
  await lines([], 2900);
  await sleep(150);
  A.notEqual(await head('hdg').textContent(), '—');
  await lines([], 100);
  for (const id of ['hdg', 'sigma', 'pitch', 'pitchSigma', 'len', 'diff', 'rel']) await reads(head(id), '—');
  await reads(head('base'), '0.500');
  for (const id of ['utc', 'fix', 'lat', 'lon', 'alt', 'sigma', 'used', 'hdop', 'speed', 'age', 'agcMain', 'agcSub', 'jam']) await reads(cell(id), '—');
  await reads(p.locator('.band p').first(), '—');
  await lines([], 1000); // 衛星は4秒
  await reads(p.locator('[data-help="level.main"]'), '主 —'); // 衛星の行が来ていないので，0機とは言えない
  await reads(p.locator('[data-help="level.sub"]'), '副 —');
  A.equal(await p.locator('#dial g[visibility=hidden]').count(), 1);
  await reads(p.locator('#diag tr').nth(1).locator('td').nth(1), '異常');
  const old = p.locator('#tree [role=treeitem]');
  A.equal(await old.count(), await p.locator('#tree [role=treeitem].old').count());
  A.deepEqual([...new Set(await old.evaluateAll((a) => a.map((n) => n.lastChild.textContent)))], ['—']);
});
test('配置を変えて戻した瞬間に，隠れる前の古い値を見せない', async () => {
  await lines(['$GNGGA,030002.00,3517.71156800,N,13614.76596200,E,1,27,0.6,86.9300,M,37.1,M,,', heading('12.0000')]);
  await reads(cell('utc'), '03:00:02.00');
  await reads(head('hdg'), '12.0');
  await p.evaluate(() => APP.act('layout', 'conf'));
  await lines([], 4000);
  await sleep(250);
  // 切り替えたその場で読む．次の描画（0.1秒ごと）を待たない
  A.deepEqual(await p.evaluate(() => { APP.act('layout', 'std'); return ['#p-nav [data-help="nav.utc"] td', '#p-heading [data-help="heading.hdg"] b'].map((s) => document.querySelector(s).textContent); }), ['—', '—']);
});
test('衛星レベル：主と副の数，その場所の値', async () => {
  await p.evaluate(() => src.feed('noant', 8));
  await reads(p.locator('#p-level .main'), '主 0');
  await reads(p.locator('#p-level .slave'), '副 31'); // 主が0機でも，副の棒は出す
  await p.evaluate(() => src.feed('noslave', 8));
  await reads(p.locator('#p-level .main'), '主 31');
  await reads(p.locator('#p-level .slave'), '副 0');
  const b = await p.locator('#p-level canvas').boundingBox();
  await p.mouse.move(b.x + 40, b.y + 60);
  await p.locator('#tip').waitFor();
  const got = await p.locator('#tip').innerText(), sat = await p.evaluate(() => { const [k, s] = APP.rx.live('m', APP.t)[0]; return [k, s.cn, s.el, s.az]; });
  A.deepEqual(got.split(/\s*\n\s*|\t/).map((s) => s.trim()), [`GPS ${sat[0].slice(1)}`, '主', `${sat[1]} dB-Hz`, '副', '—', '仰角', `${sat[2]}°`, '方位角', `${sat[3]}°`]);
});
test('時系列：縦線のところの時刻と，全部の段の値', async () => {
  A.deepEqual(ui.errors, []);
  await ui.close();
  ui = await open({ size: [1366, 768], boot: MOCK });
  p = ui.page;
  await sleep(250);
  const b = await p.locator('#p-series canvas').boundingBox(), x0 = 52, x1 = b.width - 92;
  await p.mouse.move(b.x + x1 - (x1 - x0) / 2, b.y + 60); // 30秒前
  await p.locator('#tip').waitFor();
  const rows = await p.locator('#tip tr').evaluateAll((a) => a.map((r) => [...r.children].map((c) => c.textContent)));
  A.deepEqual(rows.map((r) => r[0]), ['方位', 'ピッチ', '基線長', '受信強度　主', '受信強度　副']);
  const want = await p.evaluate(() => { const at = APP.t - 30000, near = (k) => APP.rx.series(k).reduce((a, q) => (Math.abs(q[0] - at) < Math.abs(a[0] - at) ? q : a))[1]; return [near('hdg'), near('len'), UM.hms(APP.rx.utc(at)).slice(0, 7)]; });
  A.ok(Math.abs(parseFloat(rows[0][1]) - want[0]) < 1, `${rows[0][1]} ${want[0]}`);
  A.ok(Math.abs(parseFloat(rows[2][1]) - want[1]) < 0.01, `${rows[2][1]} ${want[1]}`);
  A.match(await p.locator('#tip b').textContent(), new RegExp(`^${want[2]}.*-(29\\.9|30\\.0|30\\.1) s$`));
  A.equal(await p.locator('.cur').isVisible(), true);
});
test('時系列：無出力の間，最後の値を，そのあとの時刻の値として出さない．始まりの前も', async () => {
  const other = await open({ size: [1366, 768], boot: "window.src = hand(); APP.boot({ source: src }).then(() => { src.feed('ok', 30); src.feed('mute', 8); });" });
  try {
    const q = other.page, b = await q.locator('#p-series canvas').boundingBox(), x0 = 52, x1 = b.width - 92;
    await sleep(250);
    const at = async (sec) => { await q.mouse.move(700, 5); await q.mouse.move(b.x + x1 + (sec / 60) * (x1 - x0), b.y + 60); await q.locator('#tip').waitFor(); return q.locator('#tip tr td:last-child').first().textContent(); };
    A.match(await at(-8.2), /°$/); // 値は8秒前まで
    A.equal(await at(-7), '—');
    A.match(await at(-37.5), /°$/); // 始まりは38秒前
    A.equal(await at(-39), '—');
  } finally { await other.close(); }
});
test('1366×768：全部の枠が欠けず，横スクロールがない', async () => {
  await p.mouse.move(5, 5);
  const r = await p.evaluate(() => {
    const w = innerWidth, h = innerHeight, out = { page: [document.documentElement.scrollWidth, document.documentElement.scrollHeight], panes: [], cut: [] };
    for (const s of document.querySelectorAll('.p:not([hidden])')) { const b = s.getBoundingClientRect(); out.panes.push(s.id); if (b.left < 0 || b.top < 0 || b.right > w || b.bottom > h) out.cut.push(s.id); }
    // 中身が枠からはみ出していないか．流れる枠（コンソール）と，縦に送れる木は除く
    for (const sel of ['.pane-nav', '.pane-diag', '.pane-heading']) { const n = document.querySelector(sel); if (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1) out.cut.push(`${sel} ${n.scrollHeight}/${n.clientHeight}`); }
    for (const sel of ['#zero', '#hv [data-help="heading.rel"]', '#p-nav tr:last-child', '#fix', '#cmd']) { const n = document.querySelector(sel).getBoundingClientRect(), b = document.querySelector(sel).closest('.p').getBoundingClientRect(); if (n.bottom > b.bottom || n.right > b.right) out.cut.push(sel); }
    for (const n of [...document.querySelectorAll('#tb > *, #sb > span')]) if (!n.hidden && n.getBoundingClientRect().right > w) out.cut.push(n.id);
    return out;
  });
  A.deepEqual(r.page, [1366, 768]);
  A.deepEqual(r.cut, []);
  A.deepEqual(r.panes.sort(), ['p-console', 'p-diag', 'p-heading', 'p-level', 'p-message', 'p-nav', 'p-series', 'p-sky']);
});
test('押している最中の行は作り直されない：流れている間のクリックが全部効く', async () => {
  await p.evaluate(() => { window.run = setInterval(() => src.feed('ok', 0.1), 20); });
  const box = async (l) => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  for (const name of ['GNGGA', 'AGCA', 'GPGSV', 'GNRMC', 'UNIHEADINGA']) {
    await p.mouse.move(...(await box(p.locator('#tree .mono', { hasText: new RegExp(`^${name}$`) }))));
    await p.mouse.down();
    await sleep(250); // 押したまま，2回以上描き直させる
    await p.mouse.up();
    A.equal(await p.locator('#tree .sel .mono').textContent(), name);
  }
  await p.mouse.move(...(await box(p.locator('#diag tr').nth(4))));
  await p.mouse.down();
  await sleep(250);
  await p.mouse.up();
  A.match(await p.locator('#diag tr').nth(4).getAttribute('class'), /chosen/);
  await p.evaluate(() => clearInterval(run));
});
test('メッセージの木：キーだけで，選ぶ，組を閉じる，開く', async () => {
  const open = () => p.locator('#tree .g').evaluateAll((a) => a.map((n) => n.textContent.trim()[0]));
  await p.evaluate(() => { APP.pick = 'GNGGA'; });
  await p.focus('#tree');
  const before = await open();
  await p.keyboard.press('ArrowLeft');
  A.deepEqual((await open())[0], '▸');
  await p.keyboard.press('ArrowRight');
  A.deepEqual(await open(), before);
  await p.keyboard.press('ArrowDown');
  A.equal(await p.evaluate(() => APP.pick), 'GNGST');
});
test('診断：処置は，一番上の異常か注意．行を選ぶとその処置', async () => {
  await p.locator('#diag tr').nth(4).click(); // 選択を外す
  await p.fill('#base', '60.0'); // 擬似の受信機は約46 cm．いつも3 cmを超えて違うようにする
  await p.evaluate(() => { src.feed('weak', 6); });
  await reads(p.locator('#fix'), '処置　副アンテナの接続，上空の見通し');
  await p.locator('#diag tr').nth(5).click();
  await reads(p.locator('#fix'), '処置　巻尺の値，両アンテナの受信');
  await p.locator('#diag tr').nth(1).click();
  await reads(p.locator('#fix'), '処置　—');
});
test('コンソール：HTMLは文字のまま出て，実行されない．エラーは赤い地', async () => {
  const evil = '<img src=x onerror="window.hacked=1"><script>window.hacked=2</script>';
  await lines([evil, `$GNGGA,<b>x</b>,${evil}`, `$${evil},1`]);
  await reads(p.locator('#raw .er').first(), evil);
  await sleep(150);
  A.equal(await p.evaluate(() => window.hacked), undefined);
  A.equal(await p.locator('#w img, #w script, #raw b').count(), 0);
  const [bg, cls] = await p.locator('#raw .er').first().evaluate((n) => [getComputedStyle(n).backgroundColor, n.className]);
  A.deepEqual([bg, cls], ['rgb(255, 217, 214)', 'er']); // #ffd9d6
  A.equal(await p.locator('#tree').innerHTML().then((h) => /<img|<b>/.test(h)), false);
});
test('コンソール：断られた命令は，赤い地と，ステータスバーに出す．行はすぐ流れて見えなくなるため', async () => {
  const say = p.locator('#s-say'), input = p.locator('#cmd input'), order = async (s) => { await input.fill(s); await input.press('Enter'); await p.evaluate(() => src.feed('ok', 0.2)); };
  await order('foo 1');
  await reads(say, 'foo 1　PARSING FAILD NO MATCHING FUNC  FOO 1');
  const row = p.locator('#raw div', { hasText: '$command,foo 1,' });
  A.equal(await row.getAttribute('class'), 'er');
  await order('MODE');
  await sleep(150);
  A.equal(await p.locator('#raw div', { hasText: '$command,MODE,' }).getAttribute('class'), null);
  A.equal(await say.textContent(), 'foo 1　PARSING FAILD NO MATCHING FUNC  FOO 1');
  // ほかの操作で送った命令の失敗は，その操作が知らせる
  await p.evaluate(() => { APP.say(''); APP.send('BAR'); src.feed('ok', 0.2); });
  await sleep(150);
  A.equal(await say.textContent(), '');
});
test('コンソール：送信，履歴，絞り込み，停止', async () => {
  const input = p.locator('#cmd input');
  await input.fill('MODE');
  await input.press('Enter');
  await input.fill('CONFIG');
  await p.click('#cmd button');
  A.deepEqual((await p.evaluate(() => src.sent)).slice(-2), ['MODE', 'CONFIG']);
  A.equal(await input.inputValue(), '');
  await input.press('ArrowUp');
  A.equal(await input.inputValue(), 'CONFIG');
  await input.press('ArrowUp');
  A.equal(await input.inputValue(), 'MODE');
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  A.equal(await input.inputValue(), '');
  await p.evaluate(() => src.feed('ok', 1));
  await p.click('[data-help="console.filter"]');
  await p.click('.pop >> text=命令と返事');
  await sleep(150);
  const shown = await p.locator('#raw div').allTextContents();
  A.ok(shown.includes('> MODE') && shown.includes('$command,MODE,response: OK*5D'), shown.join('\n'));
  A.ok(shown.every((s) => /^(> |\$command,|\$CONFIG,|#MODE,)/.test(s)), shown.join('\n'));
  await p.click('[data-help="console.filter"]');
  await p.click('.pop >> text=すべて');
  await p.click('[data-help="console.hold"]');
  const n = await p.locator('#raw div').count(), total = await p.evaluate(() => APP.rx.lines);
  await p.evaluate(() => src.feed('ok', 2));
  await sleep(200);
  A.equal(await p.locator('#raw div').count(), n);
  A.ok((await p.evaluate(() => APP.rx.lines)) > total, '受信は続く');
  await p.click('[data-help="console.hold"]');
  await reads(p.locator('#raw div').last(), await p.evaluate(() => APP.rx.raw.at(-1).text));
});
test('メッセージの木：知らない名前は，2回届いてから出す．検査が偶然合った，化けた行を並べない', async () => {
  const names = () => p.locator('#tree [role=treeitem] .mono').allTextContents(), shown = async (n) => (await names()).includes(n);
  await lines(['$HLGSV,1,1,01,66,45,100,40,1', '$GNZDA,1', '$GQGSV,1,1,01,02,45,100,40,1', '#HWSTATUSA,89,GPS,FINE,2451,51547000,0,0,18,11;1']);
  await sleep(250);
  A.deepEqual([await shown('HLGSV'), await shown('GNZDA'), await shown('GQGSV'), await shown('HWSTATUSA')], [false, false, true, true]);
  await lines(['$GNZDA,1']);
  await sleep(250);
  A.deepEqual([await shown('HLGSV'), await shown('GNZDA')], [false, true]);
});
test('メッセージの木：補正データの番号は，1回届いただけでは止まった色にしない', async () => {
  const row = () => p.evaluate(() => { const n = [...document.querySelectorAll('#tree [role=treeitem]')].find((x) => x.textContent.startsWith('1005')); return n && [n.textContent, n.classList.contains('old')]; });
  const push = () => p.evaluate(() => APP.mon.push(Uint8Array.from('D300133ED7D30202980EDEEF34B4BD62AC0941986F33360B98'.match(/../g), (x) => parseInt(x, 16)), APP.tc));
  await push();
  await sleep(250);
  A.deepEqual(await row(), ['1005—', false]);
  await p.evaluate(() => src.lines([], 31000));
  await sleep(250);
  A.deepEqual(await row(), ['1005—', true]);
});
test('衛星レベル：1機だけの衛星系が続いても，見出しが重ならない', async () => {
  const seen = await p.evaluate(async () => {
    const real = CanvasRenderingContext2D.prototype.fillText, out = [];
    CanvasRenderingContext2D.prototype.fillText = function (s, x, y) { if (this.canvas.closest('#p-level') && y === 13) out.push([s, x, x + this.measureText(s).width]); return real.call(this, s, x, y); };
    for (const s of ['GPGSV,2,1,05,01,45,100,40,02,45,100,40,03,45,100,40,04,45,100,40,1', 'GPGSV,2,2,05,05,45,100,40,1', 'GLGSV,1,1,01,66,45,100,40,1', 'GAGSV,1,1,01,08,45,100,40,1', 'GQGSV,1,1,01,02,45,100,40,1']) src.lines([UM.nmea(s)], 1);
    await new Promise((r) => setTimeout(r, 150));
    out.length = 0;
    await new Promise((r) => setTimeout(r, 150));
    CanvasRenderingContext2D.prototype.fillText = real;
    return out.slice(-4);
  });
  A.deepEqual([seen[0][0], seen[1][0], seen[3][0]], ['GPS', 'R', 'QZSS']); // 1機の幅は40 px．GLONASS（約50 px）は入らないので1文字．右端は空いている
  seen.slice(1).forEach((x, i) => A.ok(x[1] >= seen[i][2] + 2, JSON.stringify(seen)));
});
test('画面の中で例外が出ていない', () => A.deepEqual(ui.errors, []));
