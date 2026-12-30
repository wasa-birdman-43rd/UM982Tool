/* 環境設定の窓．表（prefs.js）の行を，型ごとの部品で出す．後ろの画面は動き続け，変えた結果がすぐ見える．
   値を変えるのは PREFS.set だけ．保存と知らせは shell.js が受ける．約束は docs/CONTRACT.md の第16節
   APP.prefs = { open(番号), close(), key(e), has(要素) } を shell.js が使う */
(function () {
'use strict';
const { el, text } = APP;
const WIDTH = 900, HEIGHT = 560, EDGE = 16; // 窓の大きさと，画面との最小の空き（左右の合計）
const FIXED = '変えられないキー　Esc，Enter，Tab，矢印，Alt，Altとメニューの文字（F V R C A W H）';

let win = null, from = null; // from は，開く前にフォーカスのあった所
let find, only, count, side, page, head, group = '', rows = [], opened = null, catching = null;
let pressed = false, late = false, presses = 0; // 行のどこかを押している間と，その間に待たせた書き直し．押した回数
let going = null; // 欄を離れて値を決める間の，フォーカスの移り先
let left = 0, top = 0, focusBack = null;
let folded = false, fold = null; // 見出しだけにしているか．そのボタン
const drafts = new Map(); // 表（list）の，まだ値にできない書きかけ
const origin = new WeakMap(); // 書きかけの行 → 直す前の，値になっていた行

const norm = (s) => String(s).normalize('NFKC').toLowerCase().replaceAll('閾値', 'しきい値');
const title = (x) => PREFS.GROUPS.find(([id]) => id === x.group)[1];
const groups = () => PREFS.GROUPS.filter(([id]) => PREFS.ITEMS.some((x) => x.group === id)); // 項目のない分類は出さない
const say = (x, why) => (!why ? APP.unsay(`${x.name}　`) : x.type === 'number' && why === PREFS.range(x) ? APP.limit(x.name, why) : APP.say(`${x.name}　${why}`));

/* ---- 効く時 ---- */
let start = new Map(); // 起動したときの値．再起動が要るものに，注意を出すため
const remember = () => { start = new Map(PREFS.ITEMS.filter((x) => x.restart).map((x) => [x.id, JSON.stringify(PREFS.get(x.id))])); };
remember();
APP.on('load', remember);
/* 効かない理由．効くなら '' */
function idle(x) {
  if (x.needs === 'app' && !APP.api) return 'exeでだけ有効';
  if (!x.with || x.with.some((w) => w.is.includes(PREFS.get(w.id)))) return '';
  const [{ id }] = x.with;
  return `${PREFS.item(id).name}：${PREFS.text(id)}`;
}
function remark(x) {
  const why = idle(x);
  if (why) return why;
  const later = start.has(x.id) && start.get(x.id) !== JSON.stringify(PREFS.get(x.id)) ? '再起動後に有効' : '';
  return [later, x.note && x.note(PREFS.get)].filter(Boolean).join('　');
}

/* ---- 型ごとの部品．{ node, more, sync(値, 押せないか), focus } を返す．more は，行の下に開く中身 ---- */
/* 数と文字の欄．打っている間は赤くするだけで，Enterか，離れたときに決める */
function field(x, { read, show, cls = '', commit = (v) => PREFS.set(x.id, v), check = (v) => PREFS.fits(x.id, v), ...attrs }) {
  let last = '';
  const judge = () => { const v = read(input.value), r = v === undefined ? { ok: false, why: x.type === 'number' ? PREFS.range(x) : '使えない文字' } : check(v); return { ...r, v }; };
  const mark = (r) => { input.classList.toggle('bad', !r.ok); say(x, r.why); };
  const input = el('input', { class: `fd ${cls}`.trim(), autocomplete: 'off', spellcheck: 'false', 'aria-label': x.name, ...attrs,
    oninput: () => mark(judge()),
    onkeydown: (e) => { if (e.key !== 'Enter' || e.isComposing) return; const r = judge(); if (r.ok) { commit(r.v); input.value = last = show(); } else mark(r); },
    onblur: (e) => {
      if (input.value === last) { input.classList.remove('bad'); return; }
      const r = judge();
      going = e.relatedTarget;
      if (r.ok) commit(r.v); // だめな値は捨てる．理由の知らせは残す
      going = null;
      input.value = last = show();
      input.classList.remove('bad');
    } });
  input.undo = () => { if (input.value === last) return false; input.value = last; input.classList.remove('bad'); say(x, ''); return true; };
  return { node: input, sync() { const s = show(), busy = document.activeElement === input && input.value !== last; last = s; if (!busy) input.value = s; } };
}
const toNumber = (x) => (s) => {
  const t = s.normalize('NFKC').replace(/[−ー]/g, '-').trim();
  if (!t) return x.empty === undefined ? undefined : null;
  return /^[-+]?(\d+\.?\d*|\.\d+)$/.test(t) ? +t : undefined;
};
const button = (name, run, attrs) => el('button', { class: 'btn', onclick: run, ...attrs }, name);
/* 行の下に開く，押すところ．今の値を字で出す */
function folder(x) {
  const b = el('button', { class: 'pick', 'aria-label': x.name, 'aria-expanded': 'false', onclick: () => { opened = opened === x.id ? null : x.id; sync(); } });
  return { node: b, sync(v) { text(b, PREFS.text(x.id, v)); b.title = b.textContent; b.setAttribute('aria-expanded', String(opened === x.id)); } };
}
const MAKE = {
  onoff(x) {
    const node = el('input', { type: 'checkbox', 'aria-label': x.name, onchange: () => PREFS.set(x.id, node.checked) });
    return { node, sync(v) { node.checked = v; } };
  },
  choice(x) {
    const node = el('button', { class: 'pick', 'aria-haspopup': 'menu', 'aria-label': x.name, onclick: () => APP.popup(x.choices.map(([v, name]) => ({ label: name, check: PREFS.get(x.id) === v, run: () => put(x, v) })), node) });
    return { node, sync(v) { text(node, PREFS.text(x.id, v)); } };
  },
  number: (x) => field(x, { read: toNumber(x), show: () => { const v = PREFS.get(x.id); return v === null ? '' : PREFS.text(x.id, v); }, cls: 'r', placeholder: x.empty, inputmode: 'decimal' }),
  text: (x) => field(x, { read: (s) => s.normalize('NFKC').trim(), show: () => PREFS.get(x.id), maxlength: String(x.max) }),
  color(x) {
    const f = field(x, { read: (s) => s.normalize('NFKC').trim().toLowerCase() || (x.empty === undefined ? undefined : null), show: () => PREFS.get(x.id) || '', placeholder: x.empty, cls: 'hex' });
    const chip = el('i', { class: 'chip' }), auto = x.empty !== undefined && button(x.empty, () => put(x, null));
    return { node: [chip, f.node, auto], sync(v) { const now = x.now ? x.now() : v; f.sync(); if (x.now) f.node.placeholder = now; chip.style.background = now || 'transparent'; if (auto) auto.disabled = v === null || auto.dataset.idle === 'y'; } };
  },
  path(x) {
    const shown = el('input', { class: 'fd', readonly: true, 'aria-label': x.name }), pick = button('参照', async () => { const r = await APP.openFile('folder'); if (r.ok && r.path) put(x, r.path); });
    return { node: [shown, pick], sync(v) { shown.value = shown.title = v === null ? x.empty : v; } };
  },
  order(x) {
    const f = folder(x), box = el('div', { class: 'items' });
    const move = (k, by) => { const v = [...PREFS.get(x.id)], i = v.indexOf(k); v.splice(i, 1); v.splice(i + by, 0, k); put(x, v); };
    const turn = (k, on) => { const v = PREFS.get(x.id); put(x, on ? [...v, k] : v.filter((q) => q !== k)); };
    const lines = new Map(x.choices.map(([k, name]) => {
      const box = el('input', { type: 'checkbox', disabled: (x.must || []).includes(k), onchange: () => turn(k, box.checked) });
      const up = button('上へ', () => { move(k, -1); (up.disabled ? down : up).focus(); }, { 'aria-label': `${name}　上へ` }), down = button('下へ', () => { move(k, 1); (down.disabled ? up : down).focus(); }, { 'aria-label': `${name}　下へ` });
      return [k, { box, up, down, node: el('div', null, el('label', null, box, el('span', null, name)), up, down) }];
    }));
    return { node: f.node, more: box, sync(v, stop) {
      f.sync(v);
      const all = [...v, ...x.choices.map(([k]) => k).filter((k) => !v.includes(k))], nodes = all.map((k) => lines.get(k).node), at = document.activeElement;
      if (nodes.some((n, i) => n !== box.children[i])) { box.append(...nodes); if (box.contains(at)) at.focus(); }
      for (const [k, l] of lines) {
        const i = v.indexOf(k);
        l.box.checked = i >= 0;
        l.box.disabled = stop || (x.must || []).includes(k);
        l.up.disabled = stop || i <= 0;
        l.down.disabled = stop || i < 0 || i === v.length - 1;
      }
    } };
  },
  key(x) {
    const node = el('button', { class: 'pick key', 'aria-label': x.name, onclick: () => catchKey(x, node) }), none = x.empty !== undefined && button('なし', () => put(x, null));
    return { node: [node, none], sync(v) { if (!catching || catching.x !== x) text(node, PREFS.text(x.id, v)); if (none) none.disabled = v === null || none.dataset.idle === 'y'; } };
  },
  list(x) {
    const f = folder(x), box = el('div', { class: 'items' }), body = el('table'), blank = () => Object.fromEntries(x.cols.map((c) => [c.key, '']));
    const add = button('追加', () => { const v = now(); drafts.set(x.id, [...v, blank()]); sync(); body.rows[v.length + 1].querySelector('input').focus(); });
    const now = () => drafts.get(x.id) || PREFS.get(x.id);
    /* 全部の行がそろったときだけ，値にする．そろうまでは，書きかけとして持つ */
    const change = (v) => { drafts.set(x.id, v); if (PREFS.fits(x.id, v).ok) { drafts.delete(x.id); PREFS.set(x.id, v); } sync(); };
    const build = (v) => body.replaceChildren(el('tr', null, x.cols.map((c) => el('th', null, c.name)), el('th')), ...v.map((r, i) => el('tr', null, x.cols.map((c) => {
      const input = el('input', { class: 'fd', value: r[c.key], maxlength: String(c.max), autocomplete: 'off', spellcheck: 'false', 'aria-label': `${i + 1}行目　${c.name}`, onkeydown: (e) => { if (e.key === 'Enter' && !e.isComposing) input.blur(); },
        onblur: () => { const s = input.value.normalize('NFKC').trim(); if (now()[i] && s !== now()[i][c.key]) change(now().map((q, k) => { if (k !== i) return q; const to = { ...q, [c.key]: s }, was = origin.get(q) || (PREFS.get(x.id).includes(q) && q); if (was) origin.set(to, was); return to; })); } });
      input.undo = () => { const r = now()[i]; if (!r || input.value === r[c.key]) return false; input.value = r[c.key]; return true; };
      return el('td', null, input);
    }), el('td', null, button('削除', () => change(now().filter((_, k) => k !== i)))))));
    box.append(body, add);
    return { node: f.node, more: box, sync(v, stop) {
      f.sync(v);
      const list = now();
      if (body.rows.length !== list.length + 1) build(list); // 行の数が同じなら作り直さない．Tabで移った先の欄を消さないように
      else list.forEach((r, i) => x.cols.forEach((c, k) => { const n = body.rows[i + 1].cells[k].firstChild; if (n !== document.activeElement) n.value = r[c.key]; }));
      list.forEach((r, i) => { const { why } = PREFS.check(x.id, [r]); x.cols.forEach((c, k) => body.rows[i + 1].cells[k].firstChild.classList.toggle('bad', why.startsWith(`${c.name}　`))); });
      add.disabled = stop || list.length >= x.most;
    } };
  },
};
/* 選んで決めるもの．合わなければ，値は替えずに理由を出す */
function put(x, v) {
  const r = PREFS.set(x.id, v);
  say(x, r.why); // 入ったら，前のだめな理由を消す
  if (!r.ok) sync();
}

/* ---- キー入力待ち ---- */
function catchKey(x, node) {
  const same = catching && catching.node === node;
  release();
  if (same) return;
  catching = { x, node };
  text(node, 'キー入力待ち');
  node.classList.add('wait');
}
document.addEventListener('pointerdown', (e) => { if (catching && !catching.node.contains(e.target)) release(); }, true);
function release() {
  if (!catching) return;
  const { node } = catching;
  catching = null;
  node.classList.remove('wait');
  sync();
}
/* 待っている間のキーは，全部ここで受ける．修飾キーだけでは決めない */
function onCatch(e) {
  if (/^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
  const { x } = catching;
  if (e.key === 'Escape') { release(); return; }
  if (e.repeat) return;
  const v = `${e.ctrlKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.code.replace(/^Numpad(\d)$/, 'Digit$1')}`, r = e.metaKey ? { ok: false, why: 'Windowsが使うキー' } : PREFS.fits(x.id, v);
  if (!r.ok) { say(x, r.why); return; }
  release();
  put(x, v);
}

/* ---- 表 ---- */
/* 初期値の列の字．並びは長いので，はじめの2つ */
const first = (x) => (x.type === 'order' ? `${x.init.slice(0, 2).map((k) => x.choices.find(([c]) => c === k)[1]).join('，')}${x.init.length > 2 ? '，…' : ''}` : PREFS.text(x.id, x.init)) || 'なし';
function row(x) {
  const part = MAKE[x.type](x), note = el('span', { class: 'why' }), back = button('戻す', () => { const r = PREFS.reset(x.id); drafts.delete(x.id); if (!r.ok) say(x, r.why); sync(); tr.querySelector('input,button')?.focus(); }, { 'aria-label': `${x.name}　戻す` });
  const tr = el('tr', { 'data-help': `prefs.${x.id}`, 'data-id': x.id }, el('td', { class: 'n' }, x.name), el('td', { class: 'v' }, el('div', { class: `box ${x.type}` }, part.node), note),
    el('td', null, x.unit || ''), el('td', { class: 'i' }, first(x)), el('td', { class: 'b' }, back));
  const more = part.more && el('tr', { class: 'more', 'data-help': `prefs.${x.id}`, hidden: true }, el('td', { colspan: 5 }, part.more));
  return { x, tr, more, note, back, part, sync() {
    const why = idle(x), v = PREFS.get(x.id), stop = !!why, own = [part.node].flat().filter(Boolean);
    for (const n of own) if (n.tagName === 'BUTTON' || n.tagName === 'INPUT') { n.disabled = stop; n.dataset.idle = stop ? 'y' : ''; }
    part.sync(v, stop);
    const draft = drafts.has(x.id) ? PREFS.fits(x.id, drafts.get(x.id)).why : '';
    text(note, draft || remark(x));
    note.hidden = !note.textContent;
    tr.classList.toggle('W', PREFS.changed(x.id));
    tr.classList.toggle('O', stop);
    back.hidden = !PREFS.changed(x.id) && !drafts.has(x.id);
    if (more) more.hidden = opened !== x.id || stop;
  } };
}
function wanted() {
  const words = norm(find.value).split(/\s+/).filter(Boolean), all = words.length > 0 || only.checked;
  const text = (x) => norm([x.name, x.unit, x.part, title(x), x.also, ...(x.choices || []).map(([, name]) => name), ...['what', 'change'].map((k) => (HELP[`prefs.${x.id}`] || {})[k])].filter(Boolean).join('\n').replaceAll('`', ''));
  return { all, list: PREFS.ITEMS.filter((x) => (all ? (!only.checked || PREFS.changed(x.id) || drafts.has(x.id)) && words.every((w) => text(x).includes(w)) : x.group === group)) };
}
/* 分類の最後に出す1行．[字, 注意か] */
const FEET = {
  /* 頼む出力の量．1バイトは10ビットで送る．80%を超えるか，間隔が「受信なしとみなす時間」に近ければ注意 */
  out: () => {
    const { bytes, gap } = UM.flow(), baud = (APP.link.kind === 'serial' && APP.link.state === 'open' && APP.link.baud) || 115200, share = Math.round((1000 * bytes) / baud), silent = PREFS.get('diag.silent'), sparse = gap !== null && gap * 1.5 > silent;
    return [`量の目安　${Math.round(bytes)} B/s　${baud} bpsの${share}%${sparse ? `　出力の間隔 ${gap} s　${PREFS.item('diag.silent').name} ${silent} s` : ''}`, share > 80 || sparse];
  },
};
const feet = new Map();
const foot = (id) => feet.get(id) || feet.set(id, el('tr', { class: 'foot', 'data-help': `prefs.${id}.flow` }, el('td', { colspan: 5 }))).get(id);
/* 出す行が替わったときだけ，並べ直す．一度作った行は使い回し，消える行だけを外す．Tabで移る先の部品を，なくさないように */
let drawn = '';
const made = new Map(); // 番号 → 行．窓を閉じるまで
function show() {
  const { all, list } = wanted(), key = `${all}|${list.map((x) => x.id)}`;
  if (key !== drawn) {
    const at = going || document.activeElement, was = rows, from = was.findIndex((r) => r.tr.contains(at) || (r.more && r.more.contains(at)));
    drawn = key;
    rows = list.map((x) => made.get(x.id) || made.set(x.id, row(x)).get(x.id));
    let last = null;
    const out = [];
    for (const r of rows) {
      const part = [all && title(r.x), r.x.part].filter(Boolean).join('，');
      if (part !== last && part) out.push(el('tr', { class: 'g', 'data-help': 'prefs.win.group' }, el('td', { colspan: 5 }, part)));
      last = part;
      out.push(r.tr, ...(r.more ? [r.more] : []));
    }
    if (!all && FEET[group]) out.push(foot(group));
    for (const n of [...head.parentNode.children]) if (n !== head && !out.includes(n)) n.remove();
    out.reduce((above, n) => { if (above.nextSibling !== n) above.after(n); return n; }, head);
    // 使っていた行が消えたら，次の行へ．なければ前の行，それもなければ表へ
    if (from >= 0 && !was[from].tr.isConnected) {
      const near = [...was.slice(from + 1), ...was.slice(0, from).reverse()].find((r) => r.tr.isConnected);
      ((near && near.tr.querySelector(':is(input,button):enabled')) || page).focus({ preventScroll: true });
    }
  }
  text(count, `${list.length} / ${PREFS.ITEMS.length}`);
  for (const b of side.children) {
    const n = PREFS.ITEMS.filter((x) => x.group === b.dataset.group && PREFS.changed(x.id)).length;
    text(b.lastChild, n ? String(n) : '');
    b.classList.toggle('on', !all && b.dataset.group === group);
    b.setAttribute('aria-pressed', String(!all && b.dataset.group === group));
  }
}
function sync() {
  if (!win) return;
  if (pressed) { late = true; return; }
  late = false;
  show();
  for (const r of rows) r.sync();
  for (const [id, tr] of feet) { const [s, warn] = FEET[id](); text(tr.cells[0], s); tr.classList.toggle('W', warn); }
}
PREFS.on(sync);
/* 欄に打ったあと，ほかの行を押すと，押し下げで欄の値が決まる．そこで行が消えたり伸びたりすると，離すときには別の所になり，押したことにならない．
   離すまで，表を動かさない */
document.addEventListener('pointerdown', (e) => { presses++; pressed = !!win && page.contains(e.target) && e.target !== page; }, true); // 送りの棒は page 自身．離した知らせが来ないことがある
const unpress = () => { pressed = false; if (late) sync(); };
document.addEventListener('click', (e) => { if (e.target.type === 'checkbox') pressed = false; else unpress(); }, true); // 箱は，もう入れ替わっている．書き直しは，その値を受けたあと
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { const own = presses; setTimeout(() => { if (own === presses || !pressed) unpress(); }); }, true); // clickのあと．clickにならない押し方もある．混んでいると，次に押したあとまで遅れるので，そのときは何もしない

/* ---- 窓 ---- */
/* 置ける所．ステータスバーには重ねない．「偽データ」の字を隠さないため */
const room = () => ({ width: APP.rect().width, height: APP.rect(document.getElementById('sb')).top });
function place() {
  const all = room(), w = Math.min(WIDTH, all.width - EDGE), h = folded ? win.firstChild.offsetHeight + 2 : Math.min(HEIGHT, all.height - EDGE);
  left = Math.max(0, Math.min(left, Math.floor(all.width - w)));
  top = Math.max(0, Math.min(top, Math.floor(all.height - h)));
  Object.assign(win.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${Math.floor(w)}px`, height: `${Math.floor(h)}px` });
}
APP.on('prefs', () => { if (win) place(); }); // 文字の大きさを変えると，画面に入る大きさも変わる
/* 見出しだけにする，戻す */
function turn(on) {
  folded = on;
  release();
  if (on && page.parentNode.parentNode.contains(document.activeElement)) fold.focus();
  win.classList.toggle('fold', on);
  text(fold, on ? '広げる' : '畳む');
  fold.setAttribute('aria-expanded', String(!on));
  place();
}
function drag(e) {
  if (e.button || e.target.closest('button')) return;
  e.preventDefault();
  const bar = e.currentTarget, from = APP.at(e), at = { left, top };
  bar.setPointerCapture(e.pointerId);
  const move = (ev) => { const p = APP.at(ev); left = at.left + p.x - from.x; top = at.top + p.y - from.y; place(); };
  const end = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', end); bar.removeEventListener('pointercancel', end); };
  bar.addEventListener('pointermove', move);
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}
const choose = (id) => { group = id; find.value = ''; only.checked = false; opened = null; sync(); page.scrollTop = 0; };
function build() {
  const col = (id, name, w) => el('th', { 'data-help': `prefs.win.${id}`, style: w ? `width:${w}px` : null }, name);
  find = el('input', { class: 'fd', id: 'prefs-find', 'data-help': 'prefs.win.find', autocomplete: 'off', spellcheck: 'false', oninput: () => { sync(); page.scrollTop = 0; } });
  only = el('input', { type: 'checkbox', onchange: () => { sync(); page.scrollTop = 0; } });
  count = el('span', { class: 'count', 'data-help': 'prefs.win.count' });
  side = el('nav', { 'aria-label': '分類' }, groups().map(([id, name]) => el('button', { 'data-group': id, 'data-help': 'prefs.win.group', onclick: () => choose(id) }, el('span', null, name), el('em'))));
  head = el('tr', null, col('name', '項目', 218), col('value', '値'), col('unit', '単位', 52), col('init', '初期値', 118), col('resetOne', '戻す', 58));
  fold = el('button', { class: 'lk', 'data-help': 'prefs.win.fold', 'aria-expanded': 'true', onclick: () => turn(!folded) }, '畳む');
  page = el('div', { class: 'page', tabindex: -1 }, el('table', { class: 'list' }, el('tbody', null, head)));
  win = el('div', { id: 'prefs', role: 'dialog', 'aria-label': '環境設定' },
    el('h2', { 'data-help': 'prefs.win.pane', onpointerdown: drag, ondblclick: (e) => { if (!e.target.closest('button')) turn(!folded); } }, el('span', null, '環境設定'), fold, el('button', { class: 'lk', 'data-help': 'prefs.win.close', onclick: close }, '閉じる')),
    el('div', { class: 'top' }, el('label', { for: 'prefs-find', 'data-help': 'prefs.win.find' }, '検索'), find, el('label', { 'data-help': 'prefs.win.only' }, only, el('span', null, '変えた項目だけ表示')), count),
    el('div', { class: 'mid' }, side, page),
    el('div', { class: 'fixed', 'data-help': 'prefs.win.fixed' }, FIXED),
    el('footer', null, button('全部を初期値に戻す', resetAll, { 'data-help': 'prefs.win.resetAll' }), button('書き出す', save, { 'data-help': 'prefs.win.export' }), button('読み込む', load, { 'data-help': 'prefs.win.import' }), el('i'), button('閉じる', close, { 'data-help': 'prefs.win.close' })));
}
/* id を渡すと，その項目の分類を開き，行を選ぶ */
function open(id) {
  const x = id && PREFS.item(id);
  if (!win) {
    from = document.activeElement;
    drafts.clear();
    opened = null;
    drawn = '';
    rows = [];
    made.clear();
    pressed = late = folded = false;
    if (!group) [[group]] = groups();
    build();
    const all = room();
    left = Math.max(EDGE, all.width - WIDTH) / 2;
    top = Math.max(EDGE, all.height - HEIGHT) / 2;
    document.body.append(win);
    place();
    sync();
  }
  if (folded) turn(false);
  if (x) { choose(x.group); const r = rows.find((q) => q.x === x); r.tr.scrollIntoView({ block: 'center' }); (r.tr.querySelector('input:enabled,button:enabled') || find).focus({ preventScroll: true }); } else find.focus();
}
/* 書きかけのまま閉じるとき．そろった行だけを値にし，だめな値に直した行は前の値に戻す．字のある行を捨てたら知らせる */
function leave(x, list) {
  const good = (r) => PREFS.check(x.id, [r]).ok, lost = list.filter((r) => !good(r) && Object.values(r).some((s) => s.trim())).length, r = PREFS.set(x.id, list.map((q) => (good(q) ? q : origin.get(q))).filter(Boolean));
  if (lost || !r.ok) APP.say(`${x.name}　書きかけの破棄 ${lost || list.length}行`);
}
function close() {
  if (!win || win.hidden) return false;
  if (win.contains(document.activeElement)) document.activeElement.blur(); // 打ちかけの値を決める
  release();
  for (const [id, list] of drafts) leave(PREFS.item(id), list);
  drafts.clear();
  const node = win;
  win = null;
  node.remove();
  if (from && from.isConnected && from.getClientRects().length) from.focus({ preventScroll: true });
  from = null;
  return true;
}
/* 使い方を開いている間は隠す．閉じたら，元の所へ戻す */
APP.on('layout', () => {
  if (!win) return;
  const away = !!document.querySelector('#p-manual:not([hidden])');
  if (away === win.hidden) return;
  if (away) focusBack = win.contains(document.activeElement) ? document.activeElement : null;
  release();
  win.hidden = away;
  if (!away && focusBack && focusBack.isConnected) focusBack.focus({ preventScroll: true });
});
window.addEventListener('resize', () => { if (win) { place(); sync(); } }); // 文字の大きさの注意は，窓の大きさで変わる

/* ---- 下のボタン ---- */
async function resetAll() {
  const n = PREFS.ITEMS.filter((x) => PREFS.changed(x.id)).length;
  if (!(await APP.ask(`環境設定の全部の項目を初期値に戻す．変えた項目 ${n}`, '初期値に戻す'))) return;
  drafts.clear();
  PREFS.resetAll();
  sync();
}
async function save() {
  const info = APP.api ? await APP.call('info') : {};
  await APP.saveFile(`um-center_prefs_${APP.stamp()}.txt`, PREFS.exportText(info.version || ''));
}
const some = (names) => `${names.slice(0, 3).map((s) => (s.length > 24 ? `${s.slice(0, 24)}…` : s)).join('，')}${names.length > 3 ? '，…' : ''}`;
async function load() {
  const f = await APP.openFile('config');
  if (!f.ok) return;
  const r = PREFS.importText(f.text), lost = r.bad.length ? `使えない項目 ${r.bad.length}（${some(r.bad)}）` : '';
  if (!r.ok) { APP.say(r.why); return; }
  if (!r.changes.length) { APP.say(['環境設定　変わる項目 0', lost].filter(Boolean).join('　')); return; }
  const start = r.changes.filter((id) => PREFS.item(id).auto && !PREFS.get(id)).map((id) => PREFS.item(id).name); // ツールが自分で動くようになるものは，全部の名前を出す
  if (!(await APP.ask([`変わる項目 ${r.changes.length}`, lost].filter(Boolean).join('，') + (start.length ? `\n自動になる項目　${start.join('，')}` : ''), '読み込む'))) return;
  drafts.clear();
  r.apply();
  sync();
}

APP.prefs = {
  open, close, some,
  has: (n) => !!win && win.contains(n),
  /* 一覧とメニューのあと，ほかのキーより先に呼ばれる．受けたら真 */
  key(e) {
    if (!win || win.hidden) return false;
    if (catching) { onCatch(e); return true; }
    const n = document.activeElement;
    return e.key === 'Escape' && !!n.undo && win.contains(n) && n.undo(); // 打ちかけの欄では，前の値に戻すだけ．閉じるのは，もう一度押したとき
  },
};
})();
