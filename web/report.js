/* 不具合の報告に貼る文（「ヘルプ」メニューの「報告用の情報をコピー」）．画面には触らない（Nodeでも動く）．約束は docs/CONTRACT.md の第16節
   公開される場所に貼る文なので，入れてよいものだけを並べる．位置，受信した行，配信局，マウントポイント，ユーザー名，パスワード，
   PCの利用者名の入る場所，記録の保存先，よく使う命令の中身は入れない．環境設定で利用者が書いた字と場所は「変更あり」だけにする */
(function (root) {
'use strict';
const PREFS = typeof module !== 'undefined' ? require('./prefs.js') : root.PREFS;

const DROP = '（省略）';
/* 値を出さない項目．表の行に secret: true を付けても，ここに入る．数でも，地点の緯度，経度，高さは出さない */
const hidden = (x) => !!x.secret || ['text', 'list', 'path'].includes(x.type) || (x.type === 'number' && /[._](lat|lon|alt|height)$/i.test(x.id));

/* ---- 知らせの文から，外に出せないものを落とす ----
   知らせには，ファイルの場所，ログの名前，配信局，送った命令が入る．落とす字を並べるのでなく，残してよい字だけを残す */
const HEADS = ['画面', 'ブラウザ', 'ポート', '補正データ', '設定', '前回の設定', '記録先のフォルダ', 'マウントポイント'];
const TAIL = /^(.*?)((?:を(?:開けません|保存できません|使えません|閉じられません)|が(?:切れました|ありません)|から(?:応答なし|[\d.]+秒データなし)|へ送れません|にRTCMなし).*)$/;
const WORD = /^(?:COM\d{1,3}|OK|UM982|UM-center|NTRIP|RTCM|CRC|GGA|GGAなし|CSV|USB|UTF-8|TLS|Windows|MB|kB|B|s|cm|m|Hz|dB-Hz|bps|%|\+|-|\/|[A-Z][A-Za-z]*(?:Error|Exception))$/;
const COMMANDS = new Set(['VERSIONA', 'MODE', 'CONFIG', 'UNILOGLIST', 'LOGLIST', 'MASK', 'UNMASK', 'LOG', 'UNLOG', 'SAVECONFIG', 'RESET', 'FRESET', 'GPGGA', 'GPGST', 'GPGSV', 'GPGSVH', 'GPRMC', 'UNIHEADINGA', 'AGCA', 'FREQJAMSTATUSA']);
/* 命令．残すのは名前だけ．打ち間違えた命令の数（位置かもしれない）も残さないように，数は，前か後ろの言葉で，何の数か分かるものだけを残す */
const ORDER = /(^|[\s　：])([A-Za-z]+)(?![A-Za-z])([^　：]*)/g, NUMBER = /^-?\d{1,6}(?:\.\d{1,2})?$/, AFTER = /^(?:〜| ?(?:件|秒|分|時間|行|文字|桁|機|点|回|倍|つ|個|項目|きざみ|°|(?:MB|kB|B|ms|s|cm|mm|m|Hz|dB-Hz|bps|px|%)(?![A-Za-z])))/, BEFORE = /(?:\d〜|(?:項目|値|行|エラー|番号|空き) )$/;
const counts = (w, all, at) => NUMBER.test(w) && (AFTER.test(all.slice(at + w.length)) || BEFORE.test(all.slice(0, at)));
/* knownは，そのままの字で落とすもの（つないでいる配信局，利用者が書いた設定の字，ログの名前など） */
function clean(text, known = []) {
  let s = String(text).slice(0, 500);
  for (const k of [...new Set(known)].filter((k) => typeof k === 'string' && k.trim()).sort((a, b) => b.length - a.length)) s = s.replaceAll(k, DROP);
  s = s.replace(/(件失敗　)(.*)$/s, (_, head, rest) => { const word = (/^[A-Z]+/.exec(rest) || [''])[0]; return head + (COMMANDS.has(word) ? word : DROP); }); // 命令には，位置や，利用者が書いた字が入る
  s = s.replace(ORDER, (all, edge, word) => (COMMANDS.has(word.toUpperCase()) ? edge + word.toUpperCase() : all));
  const parts = s.split(/(?<=[．　：])/), far = parts.map((p) => /[\\~@]|\/\S|\w:|[^\s（）]\.[A-Za-z_]|\d\.\d+\.\d/.test(p)); // 場所，アドレス，ファイルの名前
  const from = far.indexOf(true), to = far.lastIndexOf(true);
  s = parts.map((p, i) => {
    const m = TAIL.exec(p.trimEnd()), end = /[．　：]$/.test(p) ? p.at(-1) : '';
    const name = m && !HEADS.includes(m[1]) && !/^COM\d{1,3}$/.test(m[1]); // 「…を開けません」の頭は，ファイルかポートか配信局の名前
    if (m && (name || far[i])) return `${DROP}${m[2]}${m[2].endsWith(end) ? '' : end}`;
    return from >= 0 && i >= from && i <= to ? DROP + end : p; // 場所の途中に，区切りと同じ字が入っていることがある
  }).join('');
  return s.replace(/[!-~]+/g, (w, at, all) => (WORD.test(w) || COMMANDS.has(w) || counts(w, all, at) ? w : DROP)).replace(/(?:（省略）[\s　．：]*){2,}/g, DROP);
}

const STATE = { ok: '正常', warn: '注意', bad: '異常', off: '—' };
const plain = (s) => String(s || '').replace(/[^\w.（）() -]/g, '').slice(0, 60) || '—'; // 基板とPCから届く版の字
/* 変えた項目．番号，名前，値 */
function prefs() {
  return PREFS.ITEMS.filter((x) => PREFS.changed(x.id)).map((x) => `${x.id}　${x.name}：${hidden(x) ? '変更あり' : `${PREFS.text(x.id)}${x.unit && x.type === 'number' && PREFS.get(x.id) !== null ? ` ${x.unit}` : ''}`}`);
}
/* fromは値の出どころ，diagは診断の行，saidは [{time, text}] の知らせ，knownは clean() のもの */
function text({ version, os, webview2, board, from, diag = [], said = [], known = [] }) {
  const list = (title, rows) => [`${title}：${rows.length ? '' : 'なし'}`, ...rows.map((s) => `- ${s}`)];
  return [
    '報告用の情報',
    `UM-center：${plain(version)}`, `Windows：${plain(os)}`, `WebView2：${plain(webview2)}`, `基板のファーム：${plain(board)}`, `値の出どころ：${from}`,
    ...list('診断', diag.map((r) => [r.title, STATE[r.st], r.text].filter((s, i, a) => s && s !== a[i - 1]).join('　'))),
    ...list('直近の知らせ', said.map((x) => `${x.time}　${clean(x.text, known)}`)),
    ...list('変えた環境設定', prefs()),
    '',
  ].join('\n');
}
/* 利用者が書いた字と場所．knownに入れる */
const mine = () => PREFS.ITEMS.filter((x) => hidden(x) && PREFS.changed(x.id)).flatMap((x) => { const v = PREFS.get(x.id); return Array.isArray(v) ? v.flatMap((r) => (typeof r === 'object' && r ? Object.values(r) : [String(r)])) : [String(v)]; });

const api = { clean, text, prefs, mine, hidden, DROP };
if (typeof module !== 'undefined') module.exports = api; else root.REPORT = api;
})(this);
