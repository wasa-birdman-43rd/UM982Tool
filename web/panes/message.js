/* メッセージ：届いた種類の木と周期．選んだものは「メッセージの中身」の枠で見る */
(function () {
'use strict';
const { el, text } = APP;
const NAMED = new Set(['GGA', 'RMC', 'GST', 'GSV', 'GSVH', ...UM.OUTPUTS.map(([n]) => n), 'VERSIONA']);
const kind = (name) => { const s = /^(?:G[ABILNPQ]|BD)(GGA|RMC|GST|GSVH?)$/.exec(name), n = s ? s[1] : name; return NAMED.has(n) ? n : 'other'; };
const help = (name) => `message.${kind(name)}`;
const groups = [
  { id: 'nmea', title: 'NMEA', open: true, list: (rx) => Object.keys(rx.msgs).filter((k) => rx.msgs[k].kind === 'nmea' && (rx.msgs[k].n > 1 || kind(k) !== 'other')) }, // 知らない名前は，2回届いてから．化けた名前を並べない
  { id: 'uni', title: 'Unicore', open: true, list: (rx) => Object.keys(rx.msgs).filter((k) => rx.msgs[k].kind !== 'nmea') },
  { id: 'rtcm', title: 'RTCM（入力）', open: false, list: () => rtcm.map((r) => String(r.num)) },
];
let tree, count, rtcm = [];

function pick(name) {
  APP.pick = name;
  APP.redraw(); // 一時停止中でも，中身の枠を替える
  tree.setAttribute('aria-activedescendant', `tree-${name}`); // キーで選んだ行のヘルプを出すため
  for (const g of groups) for (const [k, r] of g.rows) r.node.classList.toggle('sel', k === name);
}
function toggle(g, open = !g.open) { g.open = open; mark(g); for (const r of g.rows.values()) r.node.hidden = !open; }
const mark = (g) => text(g.arrow, `${g.open ? '▾' : '▸'} ${g.title}`);
function key(e) {
  const all = groups.flatMap((g) => (g.open ? [...g.rows.keys()].sort() : [])), i = all.indexOf(APP.pick), step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  // 左右は，組を閉じる，次の閉じた組を開く
  if (e.key === 'ArrowLeft') { const g = groups.find((x) => x.open && x.rows.has(APP.pick)); if (g) toggle(g, false); return; }
  if (e.key === 'ArrowRight') { const g = groups.find((x) => !x.open); if (g) toggle(g, true); return; }
  if (!step || !all.length) return;
  e.preventDefault();
  const next = all[Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + step))];
  pick(next);
  for (const g of groups) if (g.rows.has(next)) g.rows.get(next).node.scrollIntoView({ block: 'nearest' });
  APP.focusTip();
}
function row(g, name) {
  const value = el('span'), node = el('div', { id: `tree-${name}`, role: 'treeitem', class: name === APP.pick ? 'sel' : null, 'data-help': g.id === 'rtcm' ? 'message.rtcmRow' : help(name), onclick: () => pick(name) }, el('span', { class: 'mono' }, name), value);
  node.hidden = !g.open;
  const r = { node, value }, after = [...g.rows.keys()].sort().find((k) => k > name);
  if (after) g.rows.get(after).node.before(node); else g.end.before(node);
  g.rows.set(name, r);
  return r;
}
APP.pane({
  id: 'message', title: 'メッセージ',
  mount(body, head) {
    count = head;
    tree = el('div', { id: 'tree', role: 'tree', tabindex: 0, 'aria-label': 'メッセージ', 'aria-activedescendant': `tree-${APP.pick}`, onkeydown: key });
    groups.forEach((g, i) => {
      g.rows = new Map();
      g.arrow = el('span');
      g.end = el('i', { hidden: true });
      tree.append(el('div', { class: 'g', 'data-help': `message.${g.id}`, onclick: () => toggle(g) }, g.arrow, i ? el('span') : el('span', { 'data-help': 'message.rate' }, 'Hz')), g.end);
      mark(g);
    });
    body.append(tree);
  },
  draw(rx, t) {
    rtcm = APP.mon.list(APP.tc);
    let n = 0;
    for (const g of groups) {
      const names = g.list(rx), on = new Set(names);
      n += names.length;
      for (const [k, r] of g.rows) if (!on.has(k)) { r.node.remove(); g.rows.delete(k); }
      for (const k of names) {
        const r = g.rows.get(k) || row(g, k), num = g.id === 'rtcm' && rtcm.find((x) => String(x.num) === k), hz = num ? num.rate : rx.rate(k, t);
        text(r.value, hz ? hz.toFixed(hz < 0.1 ? 2 : 1) : '—');
        r.node.classList.toggle('old', num ? RTCM.stopped(num, APP.tc) : !hz);
      }
    }
    text(count, `${n} 種`);
  },
});
})();
