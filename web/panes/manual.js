/* 使い方：HELPの中身を並べたもの．はじめに章（manual.*），続けて枠ごとの項目．F1で開いたときは，その項目まで送る */
(function () {
'use strict';
const { el, rich } = APP;
const FRONT = [['tool', 'ツールバー'], ['menu', 'メニュー'], ['status', 'ステータスバー'], ['prefs', '環境設定']];
let body, index, pages, count = -1, places = new Map(), shown = null;

const chapter = (id) => HELP[id] && Array.isArray(HELP[id].text);
function row(id) {
  const h = HELP[id], tr = el('tr', null, [h.title || id, h.what, h.guide, h.change, h.src].map((s) => el('td', null, s ? rich(s) : '')));
  places.set(id, tr);
  return tr;
}
function build() {
  const ids = Object.keys(HELP), out = [], list = [];
  count = ids.length;
  places = new Map();
  const part = (key, title, ...kids) => {
    const node = el('section', null, el('h3', null, title), kids);
    places.set(key, node);
    list.push(el('div', { tabindex: 0, role: 'link', onclick: () => node.scrollIntoView(), onkeydown: (e) => { if (e.key === 'Enter') node.scrollIntoView(); } }, title));
    out.push(node);
  };
  for (const id of ids.filter(chapter)) part(id, HELP[id].title, HELP[id].text.map((s) => el('p', null, rich(s))));
  for (const [id, title] of [...FRONT, ...APP.titles()]) {
    const own = ids.filter((k) => k.startsWith(`${id}.`) && !chapter(k));
    if (own.length) part(id, title, el('table', null, el('tr', null, ['項目', '表すもの', '目安', '変えると', '元'].map((s) => el('th', null, s))), own.map(row)));
  }
  index.replaceChildren(...list);
  pages.replaceChildren(...out);
}
/* 番号のところまで送る．文がなければ，その枠の先頭まで */
function go() {
  const id = APP.manualAt, at = places.get(id) || places.get(id.split('.')[0]);
  for (const n of places.values()) n.classList.toggle('sel', n === at && n.tagName === 'TR');
  if (at) at.scrollIntoView({ block: at.tagName === 'TR' ? 'center' : 'start' }); else pages.scrollTop = 0;
}
APP.pane({
  id: 'manual', title: '使い方',
  mount(node) {
    body = node;
    index = el('nav', { 'aria-label': '目次' });
    pages = el('div', { id: 'pages', tabindex: 0 });
    body.append(index, pages);
    APP.on('prefs', () => { count = -1; if (!body.closest('.p').hidden) build(); }); // 文の中の値とキーが替わる
    APP.on('layout', () => {
      if (body.closest('.p').hidden) { shown = null; return; }
      if (count !== Object.keys(HELP).length) build();
      if (shown !== APP.manualAt) { shown = APP.manualAt; go(); }
    });
  },
  draw() {},
});
})();
