/* 試験用の差し込みの行．9つの型の部品と，項目の間の検査を，表（web/prefs.js）に効かない項目を残さずに確かめる．
   prefs.js の文に差し込んで使う：Nodeでは load()，画面では open({ swap }) */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '../../web/prefs.js'), MARK = '/* ==== 表はここまで ==== */';
/* 分類「試験」の part「部品」「組」へ足す */
const ROWS = `
test.push(
  { id: 'zz.onoff', group: 'test', part: '部品', name: '入と切', type: 'onoff', init: false, help: { what: '試験．' } },
  { id: 'zz.choice', group: 'test', part: '部品', name: '一つ選ぶ', type: 'choice', init: 'a', choices: [['a', '甲'], ['b', '乙'], ['c', '丙']], help: { what: '試験．' } },
  { id: 'zz.number', group: 'test', part: '部品', name: '数', type: 'number', init: 3, min: 1, max: 30, step: 0.5, unit: 's', help: { what: '試験．', change: '大きいと遅い' }, py: true },
  { id: 'zz.empty', group: 'test', part: '部品', name: '空のある数', type: 'number', init: null, empty: '自動', min: -180, max: 360, step: 0.001, unit: '°', help: { what: '試験．' } },
  { id: 'zz.text', group: 'test', part: '部品', name: '文字', type: 'text', init: 'um982_{date}', max: 20, pattern: '[^/:]+', tokens: ['{date}'], help: { what: '試験．' }, when: '次の記録' },
  { id: 'zz.color', group: 'test', part: '部品', name: '色', type: 'color', init: null, empty: '配色に合わせる', help: { what: '試験．' }, note: (get) => (get('zz.color') === '#ffffff' ? 'この配色では標準の色' : '') },
  { id: 'zz.path', group: 'test', part: '部品', name: '場所', type: 'path', init: null, empty: 'ドキュメント', local: true, needs: 'app', help: { what: '試験．' } },
  { id: 'zz.order', group: 'test', part: '部品', name: '並び', type: 'order', init: ['utc', 'lat', 'lon'], choices: [['utc', '時刻'], ['lat', '緯度'], ['lon', '経度'], ['alt', '高さ']], least: 1, must: ['utc'], help: { what: '試験．' } },
  { id: 'zz.list', group: 'test', part: '部品', name: '小さな表', type: 'list', init: [], cols: [{ key: 'name', name: '名前', max: 8 }, { key: 'cmd', name: '命令', max: 30, pattern: '[ -~]+' }], most: 3, help: { what: '試験．' } },
  { id: 'zz.key', group: 'test', part: '部品', name: 'キー甲', type: 'key', init: 'F6', empty: 'なし', help: { what: '試験．' } },
  { id: 'zz.key2', group: 'test', part: '部品', name: 'キー乙', type: 'key', init: 'F7', empty: 'なし', help: { what: '試験．' } },
  { id: 'zz.child', group: 'test', part: '組', name: '親しだい', type: 'number', init: 50, min: 5, max: 100, step: 5, unit: '%', help: { what: '試験．' }, with: [{ id: 'zz.choice', is: ['b', 'c'] }] },
  { id: 'zz.lo', group: 'test', part: '組', name: '下端', type: 'number', init: 10, min: 0, max: 100, step: 1, help: { what: '試験．' } },
  { id: 'zz.hi', group: 'test', part: '組', name: '上端', type: 'number', init: 20, min: 0, max: 100, step: 1, help: { what: '試験．' } },
  { id: 'zz.boot', group: 'test', part: '組', name: '起動', type: 'onoff', init: false, help: { what: '試験．' }, restart: true },
);
testRules.push(
  { ids: ['zz.lo', 'zz.hi'], ok: (get) => get('zz.lo') < get('zz.hi'), why: '下端が上端以上' },
  { ids: ['zz.key', 'zz.key2'], ok: (get) => get('zz.key') === null || get('zz.key') !== get('zz.key2'), why: (get, id) => (id === 'zz.key' ? 'キー乙と重なり' : 'キー甲と重なり'),
    mend: (get) => (get('zz.key') === 'F7' ? { 'zz.key2': null } : { 'zz.key2': 'F7' }) },
);
`;
const swap = (s) => { if (s.split(MARK).length !== 2) throw new Error(`prefs.js に「${MARK}」がない`); return s.replace(MARK, () => `${ROWS}${MARK}`); };
/* 差し込んだ PREFS を，新しく1つ作る．rows が偽なら，本物の表のまま */
function load(rows = true) {
  const module = { exports: {} }, s = fs.readFileSync(FILE, 'utf8');
  new Function('module', rows ? swap(s) : s)(module); // eslint-disable-line no-new-func
  return module.exports;
}
module.exports = { load, swap: { 'prefs.js': swap }, IDS: [...ROWS.matchAll(/ id: '([\w.]+)', group/g)].map((m) => m[1]) };
