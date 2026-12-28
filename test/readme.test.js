// README.md：画像，番号の表，処置の文，リンク．画像を撮るところ（tools/shots.js）が，偽の値の印と番号の場所を確かめていること
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { open } = require('./ui/_page.js');
const { SHOTS, MARKS, take } = require('../tools/shots.js');
const UM = require('../web/core.js');

const ROOT = path.join(__dirname, '..'), read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
const MD = read('README.md'), IMAGES = [...MD.matchAll(/!\[([^\]]*)\]\(([^)]*)\)/g)].map((m) => m.slice(1)), ROWS = SHOTS.filter((row) => row.readme);
/* その見出しから，次の見出しまで */
const part = (title) => MD.split(/^(?=#+ )/m).find((s) => s.startsWith(`${title}\n`));

test('画像：READMEにあるもの，docs/images/ にあるもの，撮るものの表が同じ．どれも偽データと書いてある', () => {
  const want = ROWS.map((row) => `${row.name}.png`).sort();
  A.equal(want.length, 5);
  A.deepEqual(IMAGES.map(([, at]) => at).sort(), want.map((name) => `docs/images/${name}`));
  A.deepEqual(fs.readdirSync(path.join(ROOT, 'docs/images')).sort(), want);
  for (const [about, at] of IMAGES) A.match(about, /．擬似UM982の偽データ$/, at);
  for (const { name, size = [1440, 860] } of ROWS) { // 1440×860の画面を，縦横2倍の画素で撮ったもの
    const png = fs.readFileSync(path.join(ROOT, 'docs/images', `${name}.png`));
    A.deepEqual([png.toString('latin1', 1, 4), png.readUInt32BE(16), png.readUInt32BE(20)], ['PNG', size[0] * 2, size[1] * 2], name);
  }
});

test('番号の表：番号と名前が，画像に重ねる番号と同じ．標準の配置の枠が全部ある', async () => {
  const rows = part('## 画面の見方').split('\n').filter((s) => s[0] === '|').slice(2).map((s) => (/^\| (\d+) \| \*\*(.+?)\*\*<br>[^|]+ \|$/.exec(s) || [s, s]).slice(1));
  A.deepEqual(rows, MARKS.map(([, name], i) => [String(i + 1), name]));
  A.equal(ROWS.find((row) => row.name === 'std-marks').marks, MARKS);
  const ui = await open();
  try {
    const panes = await ui.page.evaluate(() => [...document.querySelectorAll('.p:not([hidden])')].map((n) => [`#${n.id}`, n.querySelector('h2 > span').textContent]));
    A.deepEqual(MARKS.filter(([at]) => at.startsWith('#p-')).map((m) => m.slice(0, 2)).sort(), panes.sort());
  } finally { await ui.close(); }
});

test('困ったとき：診断の出方と処置が，web/core.js の答えと同じ', () => {
  const run = (scn, first = () => []) => { // 偽データを15秒流したあとの診断
    const d = new UM.Demo(), rx = new UM.Rx();
    d.scn = scn;
    let t = 1e4;
    for (const line of first(d)) rx.feed(line, t);
    for (let i = 0; i < 300; i++) { t += 50; for (const line of d.step(0.05)) rx.feed(line, t); }
    return UM.diagnose(rx, { now: t, state: 'open', since: 1e4, base: 0.5 });
  };
  const version = (d) => { for (const [name] of UM.OUTPUTS) d.per[name] = 0; return d.command('VERSIONA'); }; // 出力はなく，版だけが届いた
  for (const [title, list, want] of [
    ['### 副アンテナが弱い', run('weak'), [['副アンテナ', 'warn'], ['方位', 'warn']]],
    ['### 副アンテナが未接続', run('noslave'), [['副アンテナ', 'bad', '衛星なし'], ['方位', 'bad', '解なし']]],
    ['### 何も出ない', run('ok', version), [['通信', 'bad', '受信なし']]],
    ['### 何も出ない', run('mute'), [['通信', 'bad', '受信なし']]],
  ]) {
    const text = part(title), bad = list.filter((r) => ['warn', 'bad'].includes(r.st));
    A.deepEqual(bad.map((r) => [r.title, r.st]), want.map((w) => w.slice(0, 2)), title);
    for (const [i, [name, , value]] of want.entries()) {
      A.ok(text.includes(`「${name}」`), `${title} ${name}`);
      if (value) { A.ok(bad[i].text.startsWith(value), bad[i].text); A.ok(text.includes(`「${value}」`), `${title} ${value}`); }
    }
    A.ok(text.includes({ warn: '注意（黄色）', bad: '異常（赤）' }[bad[0].st]), title);
    A.ok(text.includes(`「${bad[0].fix}」`), `${title} 処置　${bad[0].fix}`);
  }
});

test('つなぐ：出力の足りない基板で診断に出る字が，手順6に全部ある．手順5は，始めた記録を止める', () => {
  const texts = new Set(), NAMES = UM.OUTPUTS.map(([name]) => name);
  for (const only of [[], ...NAMES.map((name) => [name])]) { // 何も出さない基板と，1種類だけを出す基板．5秒あとと，F5のあと
    const d = new UM.Demo(), rx = new UM.Rx();
    let t = 1e4;
    const run = () => { for (let i = 0; i < 100; i++) { t += 50; for (const line of d.step(0.05)) rx.feed(line, t); } return UM.diagnose(rx, { now: t, state: 'open', since: 1e4 }).filter((r) => ['warn', 'bad'].includes(r.st)).map((r) => r.text); };
    for (const name of NAMES) d.per[name] = only.includes(name) ? 1 : 0;
    for (const s of run()) texts.add(s);
    for (const c of UM.BASIC) d.command(c);
    A.deepEqual(run(), [], only.join());
  }
  A.deepEqual([...texts].sort(), ['GGAなし', 'UNIHEADINGAなし', '受信なし', '衛星なし']);
  const steps = part('### 2. つなぐ').split('\n'), step = (n) => steps.find((s) => s.startsWith(`${n}. `));
  for (const s of texts) A.ok(step(6).includes(`「${s}」`), s);
  A.match(step(6), /^6\. 5秒ほど待って[^]*出ていれば，`F5`を押します/);
  A.match(step(5), /`F3`で記録を始め[^]*もう一度`F3`を押して記録を止め/);
  A.match(part('### 3. 最初に見るところ'), /「記録」と大きさが出ていなければ，`F3`で始めます．出ていれば，もう記録中なので，押しません（押すと止まります）/);
});

test('気をつける操作：元の設定は，F5より前に残したもの．戻すときは，先に読む', () => {
  const text = part('### 気をつける操作');
  A.match(text, /`F5`を押したり，設定を送ったりしたあとに残したものは，元の設定ではありません．[^\n]*電源を入れ直し，`F5`を押さずに手順5/);
  A.match(text, /\n1\. 「読む」を押します[^\n]*\n2\. 「ファイルを開く」[^\n]*\n3\. 「送る」，「基板に保存」の順に押します/); // 読まないと，全部を送る．動きは test/help.test.js と test/e2e/config.js
  A.match(text, /「—」だった項目[^\n]*戻しても，あとから送った値が残ります/);
});

test('リンク：先のファイルと見出しがある', () => {
  const ids = (md) => [...md.matchAll(/^#+ (.*)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')); // GitHubの番号の付き方
  A.deepEqual(ids('### 1. 受け取る\n## 記録，再生，CSV'), ['1-受け取る', '記録再生csv']);
  const links = [...MD.matchAll(/(?<!!)\[[^\]]*\]\(([^)]*)\)/g)].map((m) => m[1]).filter((at) => !/^https:/.test(at));
  A.ok(links.length > 20);
  for (const at of links) {
    const [file, id] = at.split('#');
    A.ok(fs.existsSync(path.join(ROOT, file || 'README.md')), at);
    if (id) A.ok(ids(read(file || 'README.md')).includes(id), at);
  }
});

test('撮影：右下に「擬似UM982」がなければREADMEの画像を撮らない．番号が字を隠す，枠を外れる，名前が違えば撮らない', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'readme-')), ui = await open({ size: [1440, 860] }); // デモ．右下は「偽データ」
  t.after(async () => { await ui.close(); fs.rmSync(folder, { recursive: true, force: true }); });
  ui.session = await ui.page.context().newCDPSession(ui.page);
  const shoot = (row) => take(ui, [{ name: 'a', what: '', ...row }], folder), moved = (i, ...to) => MARKS.map((m, j) => (j === i ? to : m)), [at, name, , y] = MARKS[2];
  await shoot({ marks: MARKS });
  A.deepEqual(fs.readdirSync(folder), ['a.png']);
  fs.rmSync(path.join(folder, 'a.png'));
  await A.rejects(shoot({ readme: true }), /表示が「偽データ」/);
  await A.rejects(shoot({ marks: moved(2, at, name, 2, y) }), /3：下の字か値を隠している/);
  await A.rejects(shoot({ marks: moved(2, at, name, 170, -30) }), /3：半分より多くが，診断の外にある/);
  await A.rejects(shoot({ marks: moved(2, at, '測位', 170, y) }), /3：画面の見出しは「診断」，番号の表は「測位」/);
  await A.rejects(shoot({ marks: [...MARKS, MARKS[2]] }), /11：ほかの番号と重なっている/);
  A.deepEqual(fs.readdirSync(folder), []);
  await shoot({}); // 番号は，次の画像に残らない
  A.equal(await ui.page.locator('#marks').count(), 0);
});
