/* docs/MANUAL.md を web/help.js から作る．

     node tools/manual.js           書き出す
     node tools/manual.js --check   今のファイルと合うかだけを見る．違えば終了コード1

   並びと名前は，画面の「使い方」（web/panes/manual.js）と同じ．はじめに章（manual.*），続けて枠ごとの項目．
   枠の順は web/index.html が読む順，枠の題は web/panes/ のもの．合っているかは test/manual.test.js が，画面と比べて見る */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const HELP = require('../web/help.js');
const PREFS = require('../web/prefs.js');

const FILE = 'docs/MANUAL.md';
const at = (name) => path.join(__dirname, '..', name), read = (name) => fs.readFileSync(at(name), 'utf8');

/* 枠ではないもの．web/panes/manual.js の FRONT と同じ */
const FRONT = [['tool', 'ツールバー'], ['menu', 'メニュー'], ['status', 'ステータスバー'], ['prefs', '環境設定']];
/* 環境設定は，分類と part ごとに分ける．並びは web/prefs.js の表のまま */
function prefsParts() {
  const out = { 'win.pane': '窓の部品', 'win.resetAll': '下と見出しのボタン' };
  let last = null;
  for (const x of PREFS.ITEMS) {
    const name = [PREFS.GROUPS.find(([id]) => id === x.group)[1], x.part].filter(Boolean).join('，');
    if (name !== last) out[x.id] = last = name;
  }
  return out;
}
/* 項目の多いものは，表を分ける．番号の項目から，次の番号の手前までが1つの表 */
const PARTS = {
  prefs: prefsParts(),
  menu: { file: 'ファイル', view: '表示', device: '受信機', corr: '補正データ', analysis: '解析', window: 'ウィンドウ', help: 'ヘルプ', swap: '枠の見出しの右クリック' },
  message: { pane: '枠と分類', GGA: '出力の行' },
  corr: { pane: '枠とボタン', kind: '接続の設定', stage: '経路の表', table: '配信局の一覧' },
  static: { pane: '枠とボタン', item: '列の見出し', hdg: '値の行' },
  twopoint: { pane: '枠とボタン', item: '点ごとの表', diffItem: '差の表' },
  config: { pane: '枠とボタン', item: '列の見出し', GPGGA: '出力', HEADING_LENGTH: '方位', MODE: '動作', COM1: '通信', commands: '送る命令と返事' },
};

/* 画面に出ている字が，題の中にないもの．画面の字で探しても見つかるように，題の下に添える．合っているかは test/help.test.js が，画面と比べて見る */
const SCREEN = {
  'menu.record': '記録開始',
  'nav.agcMain': '増幅度 主', 'nav.agcSub': '増幅度 副', 'corr.password': 'パスワード（保存しない）',
  'twopoint.startA': '点A　開始', 'twopoint.stopA': '点A　停止', 'twopoint.startB': '点B　開始', 'twopoint.stopB': '点B　停止',
  'config.save': 'ファイルに保存', 'config.GPRMC': '速度，日付', 'config.UNIHEADINGA': '方位，ピッチ', 'config.GPGSV': '衛星（主）', 'config.GPGSVH': '衛星（副）',
};

const chapter = (id) => Array.isArray(HELP[id].text);
const CHAPTERS = Object.keys(HELP).filter(chapter).map((id) => HELP[id]);

/* 見出しの番号．GitHubの付き方に合わせる：小文字にし，字，数字，_，- のほかを除き，空白を - にする */
const slug = (title) => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');
const link = (title, name = title) => `[${name}](#${slug(title)})`;
/* マークダウンの記号として読まれる字の前に \ を置く．バッククォートの中は，そのまま出る */
const text = (s) => s.split('`').map((x, i) => (i % 2 ? `\`${x}\`` : x.replace(/[\\*_<~&$]|(?<=\])\(/g, '\\$&'))).join('');
/* 段落．「章の名前」は，その章へのリンクにする */
const paragraph = (s) => CHAPTERS.reduce((out, { title }) => out.replaceAll(`「${title}」`, `「${link(title)}」`), text(s));
const cell = (...lines) => lines.join('<br>').replace(/\|/g, '\\|');

/* 番号のついた段落は，続けて1つの並びにする */
const step = (s) => /^\d+\. /.test(s);
const chapterText = (h) => h.text.map((s, i, all) => (i ? (step(s) && step(all[i - 1]) ? '\n' : '\n\n') : '') + paragraph(s)).join('');
/* 目安，変えると，元は，あるものだけを書く */
function row(id) {
  const h = HELP[id], rest = [['目安', h.guide], ['変えると', h.change], ['元', h.src]].filter(([, s]) => s);
  return `| ${cell(...[h.title, ...(SCREEN[id] ? [`画面では「${SCREEN[id]}」`] : [])].map(text))} | ${cell(...[h.what, ...rest.map(([name, s]) => `${name}：${s}`)].map(text))} |`;
}
const table = (ids) => ['| 項目 | 説明 |', '|---|---|', ...ids.map(row)].join('\n');

/* 枠の [番号, 題]．画面で並ぶ順 */
function panes() {
  return [...read('web/index.html').matchAll(/<script src="(panes\/\w+\.js)">/g)].map(([, name]) => {
    const found = /APP\.pane\(\{\s*id: '(\w+)', title: '([^']+)'/.exec(read(`web/${name}`));
    if (!found) throw new Error(`web/${name} に，枠の題が見つからない`);
    return found.slice(1);
  });
}
/* 項目を枠ごとに分ける．[{title, ids}] か，表を分けるものは [{title, parts:[{title, name, ids}]}] */
function sections() {
  const left = new Set(Object.keys(HELP).filter((id) => !chapter(id))), out = [];
  for (const [pane, title] of [...FRONT, ...panes()]) {
    const ids = [...left].filter((id) => id.startsWith(`${pane}.`)), names = PARTS[pane];
    ids.forEach((id) => left.delete(id));
    if (!ids.length) continue;
    if (!names) { out.push({ title, ids }); continue; }
    const starts = Object.keys(names).map((k) => ids.indexOf(`${pane}.${k}`));
    if (starts[0] !== 0 || starts.some((n, i) => i && n <= starts[i - 1])) throw new Error(`tools/manual.js の PARTS.${pane} が，web/help.js の並びと合わない`);
    out.push({ title, parts: Object.values(names).map((name, i) => ({ title: `${title}：${name}`, name, ids: ids.slice(starts[i], starts[i + 1]) })) });
  }
  if (left.size) throw new Error(`どの枠のものでもない項目：${[...left].join('，')}`);
  return out;
}

function make() {
  const items = sections(), ITEMS = '画面の項目';
  return `${[
    '# UM-centerの使い方',
    '画面の「使い方」（`F1`）と同じ中身．前半は使い方の章，後半は画面の項目の説明．',
    '公開の資料と偽データだけで作り，試したもの．本物のUM982と，本物の配信局では，まだ確かめていない．くわしくは，[確かめていないこと](#確かめていないこと)にある．',
    'このファイルは`web/help.js`から作る．ここは直さず，`web/help.js`を直して，`node tools/manual.js`で作り直す．',
    '数字とキーは初期値．「環境設定」で変えたあとの値は，画面の「使い方」に出る．',
    '## 目次',
    [
      ...CHAPTERS.map(({ title }) => `- ${link(title)}`),
      `- ${link(ITEMS)}`,
      ...items.map(({ title, parts }) => `  - ${link(title)}${parts ? `：${parts.map((p) => link(p.title, p.name)).join('，')}` : ''}`),
    ].join('\n'),
    ...CHAPTERS.flatMap((h) => [`## ${h.title}`, chapterText(h)]),
    `## ${ITEMS}`,
    '画面でカーソルを乗せたときに出る説明と同じもの．「目安」は良し悪しの境目，「変えると」は変えたときに起きること，「元」は使っている出力か，送る命令．画面に出ている名前が違うものには，「画面では」と添えた．',
    ...items.flatMap(({ title, ids, parts }) => [`### ${title}`, ...(parts ? parts.flatMap((p) => [`#### ${p.title}`, table(p.ids)]) : [table(ids)])]),
  ].join('\n\n')}\n`;
}

module.exports = { make, SCREEN };

if (require.main === module) {
  const made = make();
  if (process.argv[2] === '--check') {
    const now = fs.existsSync(at(FILE)) ? read(FILE).replace(/\r\n/g, '\n') : '';
    if (now === made) console.log(`${FILE}　web/help.js と一致`);
    else {
      const a = now.split('\n'), n = made.split('\n').findIndex((s, i) => s !== a[i]);
      console.log(`${FILE}　web/help.js と不一致　${(n < 0 ? made.split('\n').length : n) + 1}行目から．node tools/manual.js で作り直す`);
      process.exitCode = 1;
    }
  } else {
    fs.writeFileSync(at(FILE), made);
    console.log(`${FILE}　${made.split('\n').length - 1}行`);
  }
}
