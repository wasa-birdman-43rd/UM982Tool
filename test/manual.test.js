// docs/MANUAL.md：web/help.js から作ったものと1文字も違わない，画面の「使い方」と中身，並び，名前が同じ，GitHubで崩れない形
const { test } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { open } = require('./ui/_page.js');
const { make, SCREEN } = require('../tools/manual.js');
const HELP = require('../web/help.js');
const UM = require('../web/core.js');

const ROOT = path.join(__dirname, '..'), MD = fs.readFileSync(path.join(ROOT, 'docs/MANUAL.md'), 'utf8').replace(/\r\n/g, '\n'), LINES = MD.split('\n');

/* ---- 読み取り．作る側（tools/manual.js）とは別に書く ---- */
/* 画面に出る字．バッククォート，リンク，記号の前の \ を外す */
const plain = (s) => s.split(/(`[^`]*`)/).map((x) => (x[0] === '`' ? x.slice(1, -1).replaceAll('\\|', '|') : x.replace(/\[([^\]]*)\]\(#[^)]*\)/g, '$1').replace(/\\([!-/:-@[-`{-~])/g, '$1'))).join('');
/* 見出しごとの [{level, title, text:[段落], rows:[[項目, 説明の行, …]], shown:[項目に添えた，画面の名前]}] */
function sections(lines) {
  const out = [];
  for (const s of lines) {
    const head = /^(#+) (.*)$/.exec(s), now = out.at(-1);
    if (head) out.push({ level: head[1].length, title: head[2], text: [], rows: [], shown: [] });
    else if (s[0] === '|') { const [name, about] = s.split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim()); const [title, ...more] = name.split('<br>').map(plain); now.rows.push([title, ...about.split(/(?<!\\)<br>/).map(plain)]); now.shown.push(...more); }
    else if (s) now.text.push(plain(s));
  }
  for (const s of out) s.rows = s.rows.slice(2); // 列の見出しと，その下の線
  return out;
}
const ALL = sections(LINES), ITEMS = ALL.findIndex((s) => s.title === '画面の項目');

test('web/help.js から作ったものと，1文字も違わない', () => {
  const want = make().split('\n'), n = want.findIndex((s, i) => s !== LINES[i]);
  A.equal(LINES[n], want[n], `docs/MANUAL.md の${n + 1}行目．node tools/manual.js で作り直す`);
  A.equal(MD, make());
});

test('画面の「使い方」と，章と項目の文，並び，名前が同じ', async () => {
  const ui = await open();
  try {
    await ui.page.evaluate(() => APP.act('manual'));
    await ui.page.waitForSelector('#pages section');
    const { list, menus } = await ui.page.evaluate(() => ({
      list: [...document.querySelectorAll('#pages section')].map((n) => ({ title: n.querySelector('h3').textContent, text: [...n.querySelectorAll('p')].map((x) => x.textContent), rows: [...n.querySelectorAll('tr')].map((tr) => [...tr.cells].map((x) => x.textContent)) })),
      menus: [...document.querySelectorAll('#menu > *')].map((n) => n.textContent),
    }));
    const chapters = list.filter((s) => !s.rows.length), panes = list.filter((s) => s.rows.length);
    A.deepEqual([chapters.length, panes.length, panes.reduce((n, s) => n + s.rows.length - 1, 0)], [13, 20, Object.values(HELP).filter((h) => !h.text).length]); // 13章．枠は，ツールバー，メニュー，ステータスバーと16枠と，環境設定
    A.deepEqual(ALL.slice(2, ITEMS).map(({ title, text }) => ({ title, text })), chapters.map(({ title, text }) => ({ title, text })));
    /* 画面の列（目安，変えると，元）の，空でないものだけが，その名前を付けて，順に並ぶ */
    const want = panes.map(({ title, rows: [names, ...rows] }) => ({ title, rows: rows.map((r) => [r[0], r[1], ...[2, 3, 4].filter((i) => r[i]).map((i) => `${names[i]}：${r[i]}`)]) }));
    const got = [];
    for (const s of ALL.slice(ITEMS + 1)) if (s.level === 3) got.push({ title: s.title, rows: [...s.rows] }); else got.at(-1).rows.push(...s.rows);
    A.deepEqual(got, want);
    /* 画面の名前が題と違うものに，その名前を添えている．枠の中の名前は，test/help.test.js が画面と比べる */
    A.deepEqual(ALL.flatMap((s) => s.shown).sort(), Object.values(SCREEN).map((s) => `画面では「${s}」`).sort());
    await ui.page.keyboard.press('Escape');
    await ui.page.locator('#menu > *').first().click();
    A.equal(await ui.page.locator('.pop [data-help="menu.record"] span').textContent(), SCREEN['menu.record']);
    /* 分けた表の名前のうち，画面にあるもの */
    const parts = (title) => ALL.filter((s) => s.level === 4 && s.title.startsWith(`${title}：`)).map((s) => s.title.slice(title.length + 1));
    A.deepEqual(parts('メニュー').slice(0, -1), menus.map((s) => s.replace(/\([A-Z]\)$/, ''))); // 後ろの (F) などは，Altと押すキー
    for (const group of new Set(UM.SETTINGS.map((s) => s.group))) {
      const names = UM.SETTINGS.filter((s) => s.group === group).map((s) => HELP[`config.${s.key.replace('OUT.', '').replace('.', '_')}`].title);
      A.deepEqual(ALL.find((s) => s.title === `設定：${group}`).rows.map(([name]) => name), names);
    }
  } finally { await ui.close(); }
});

test('はじめに，作り方と，確かめていないことと，目次がある', () => {
  const top = ALL[0].text.join('\n');
  A.match(top, /web\/help\.jsから作る．[^．]*node tools\/manual\.jsで作り直す/);
  A.match(top, /偽データだけ[^．]*．本物のUM982[^．]*まだ確かめていない/);
  A.equal(ALL[1].title, '目次');
  const id = Object.keys(HELP).find((k) => new RegExp(`(?<![\\w.])${k.replace('.', '\\.')}(?!\\w)`).test(MD));
  A.equal(id, undefined, 'ヘルプの番号は出さない');
});

test('目次：全部の見出しに1つずつ，順に並び，どのリンクもたどれる', () => {
  /* 番号の付き方：小文字にし，記号を除く．答えは先に決めておく */
  const slug = (s) => s.toLowerCase().replace(/[，：]/g, ''); // 「-」は残る
  A.deepEqual(['記録，再生，CSV', '2点の差：差の表', 'RTCM', 'UM-centerの使い方'].map(slug), ['記録再生csv', '2点の差差の表', 'rtcm', 'um-centerの使い方']);
  const heads = ALL.map((s) => s.title), ids = heads.map(slug);
  for (const s of heads) A.match(s, /^[\p{L}\p{N}，：-]+$/u, s); // ほかの記号を使うなら，上の番号の付き方も直す
  A.equal(new Set(ids).size, ids.length, `見出しの番号の重なり ${ids.filter((x, i) => ids.indexOf(x) !== i)}`);
  const links = (list) => list.flatMap((s) => [...s.matchAll(/\[([^\]]*)\]\(([^)]*)\)/g)].map((m) => m.slice(1))), from = LINES.indexOf('## 目次') + 1, to = LINES.findIndex((s, i) => i > from && s[0] === '#');
  A.deepEqual(links(LINES.slice(from, to)).map((x) => x[1]), ids.slice(2).map((x) => `#${x}`));
  for (const [name, at] of links(LINES)) A.ok(ids.includes(at.slice(1)) && slug(heads[ids.indexOf(at.slice(1))]).endsWith(slug(name)), `${name} ${at}`);
});

test('GitHubで崩れない形', () => {
  let rows = 0;
  LINES.forEach((s, i) => {
    const near = [LINES[i - 1], LINES[i + 1]], where = `${i + 1}行目　${s.slice(0, 40)}`, number = /^(\d+)\. \S/.exec(s), row = s[0] === '|';
    A.equal(s.split('`').length % 2, 1, `閉じていない \` ${where}`);
    A.ok(!s.includes('``'), where);
    const bare = s.replace(/`[^`]*`/g, 'x').replace(/\\[!-/:-@[-`{-~]/g, 'x').replace(/\]\(#[^)]*\)/g, ']'); // 記号として働きうる所だけを残す
    A.doesNotMatch(row ? bare.replaceAll('<br>', '') : bare, /[\\*_<>~&$]|\]\(/, where);
    if (row) {
      A.match(s, /^(\| .+ \| .+ \||\|---\|---\|)$/, where);
      A.equal(s.split(/(?<!\\)\|/).length - 1, 3, `列の数 ${where}`);
      rows = near[0][0] === '|' ? rows + 1 : 0;
      A.equal(rows === 1, s === '|---|---|', `表の2行目だけが線 ${where}`);
      A.ok(rows <= 16, `表が長い（15項目まで） ${where}`);
      A.ok([near[0], near[1]].every((x) => !x || x[0] === '|'), `表の前後の空行 ${where}`);
    } else if (number) A.ok(near[0] === '' ? number[1] === '1' : near[0].startsWith(`${number[1] - 1}. `), `番号の続き ${where}`);
    else if (/^(  )?- \[/.test(s)) A.ok(near[0] === '' || /^(  )?- \[/.test(near[0]), where);
    else if (s) { A.match(s, /^(#{1,4} \S|`?[\p{L}\p{N}「“])/u, `段落の先頭 ${where}`); A.ok(!near[0] && !near[1], `前後の空行 ${where}`); }
  });
  A.ok(MD.endsWith('|\n') && !MD.includes('\n\n\n'));
});

test('道具：1文字の違いに気づく，作り直せば合う，記号は字のまま出る', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-')), at = (name) => path.join(dir, name), run = (...args) => spawnSync(process.execPath, [at('tools/manual.js'), ...args], { encoding: 'utf8' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['tools/manual.js', 'web/help.js', 'web/prefs.js', 'web/units.js', 'web/index.html', 'web/panes', 'docs/MANUAL.md']) fs.cpSync(path.join(ROOT, name), at(name), { recursive: true });
  const swap = (name, a, b) => { const s = fs.readFileSync(at(name), 'utf8'); A.equal(s.split(a).length, 2, a); fs.writeFileSync(at(name), s.replace(a, () => b)); };
  const check = (code, re) => { const r = run('--check'); A.deepEqual([r.status, r.stderr], [code, '']); A.match(r.stdout, re); };
  check(0, /一致/);
  fs.writeFileSync(at('docs/MANUAL.md'), MD.replaceAll('\n', '\r\n')); // Windowsの改行
  check(0, /一致/);
  swap('web/help.js', '真北が0°，時計回り．機首方位にするには', '真北が0°，時計回り．機首方位にするにわ');
  check(1, /不一致　\d+行目から/);
  A.equal(run().status, 0);
  check(0, /一致/);
  swap('web/help.js', "what: '図の中心の緯度．'", "what: '<b>|*_a_*`b|c`[d](e)'");
  A.equal(run().status, 0);
  A.ok(fs.readFileSync(at('docs/MANUAL.md'), 'utf8').includes('| \\<b>\\|\\*\\_a\\_\\*`b\\|c`[d]\\(e) |'));
  swap('web/help.js', "'scatter.lat'", "'nowhere.lat'"); // どの枠にも入らない項目は，黙って落とさない
  A.match(run().stderr, /どの枠のものでもない項目：nowhere\.lat/);
  fs.rmSync(at('docs/MANUAL.md'));
  A.equal(run('--check').status, 1);
});
