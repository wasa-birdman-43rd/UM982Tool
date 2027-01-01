/* 診断：6項目の状態と値．下に処置を1行 */
(function () {
'use strict';
const { el, text } = APP;
const KEYS = [['link', '通信'], ['main', '主アンテナ'], ['fix', '測位'], ['sub', '副アンテナ'], ['heading', '方位'], ['corr', '補正データ']];
const rows = {};
let fix, chosen = null, worst = null; // chosenは，選んだ行．選んでいなければ，一番上の異常か注意．worstは，その行

function choose(key) {
  chosen = chosen === key ? null : key;
  for (const [k] of KEYS) { rows[k].tr.classList.toggle('chosen', k === chosen); rows[k].tr.setAttribute('aria-selected', String(k === chosen)); }
  advise();
}
const first = () => APP.diag.find((x) => x.st === 'bad') || APP.diag.find((x) => x.st === 'warn');
function advise() {
  const r = APP.diag.find((x) => x.key === chosen) || first() || APP.diag.find((x) => x.fix);
  text(fix, `処置　${(r && r.fix) || '—'}`);
}
APP.pane({
  id: 'diag', title: '診断',
  mount(body) {
    fix = el('div', { id: 'fix', 'data-help': 'diag.advice' });
    const table = el('table', { id: 'diag' }, el('tr', null, el('th', { 'data-help': 'diag.item', style: 'width:89px' }, '項目'), el('th', { 'data-help': 'diag.state', style: 'width:45px' }, '状態'), el('th', { 'data-help': 'diag.value' }, '値')));
    for (const [key, title] of KEYS) {
      const st = el('td'), value = el('td'), tr = el('tr', { tabindex: 0, 'data-help': `diag.${key}`, onclick: () => choose(key), onkeydown: (e) => { if (e.key === 'Enter') choose(key); } }, el('td', null, title), st, value);
      rows[key] = { tr, st, value };
      table.append(tr);
    }
    body.append(table, fix);
  },
  draw() {
    for (const r of APP.diag) {
      const { tr, st, value } = rows[r.key];
      text(st, UM.ST[r.st]);
      text(value, r.text);
      st.classList.toggle('G', r.st === 'ok');
      tr.classList.toggle('W', r.st === 'warn');
      tr.classList.toggle('B', r.st === 'bad');
      tr.classList.toggle('O', r.st === 'off');
    }
    // 処置のない行を選んだままのとき，別の行が新しく悪くなったら，選択を外して，その処置を出す
    const top = first(), key = top ? top.key : null, held = APP.diag.find((x) => x.key === chosen);
    if (key && key !== worst && held && !held.fix) choose(chosen); else advise();
    worst = key;
  },
});
})();
