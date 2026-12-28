/* 設定：今の値（基板から読めたものだけ）と新しい値．変えた行だけ黄色．下に，送る命令をそのまま出す */
(function () {
'use strict';
const { el, text } = APP;
const rows = {}, next = {}, wrong = new Set(); // nextは変えた分だけ．{項目:値}．wrongは，送れない値が入っている項目
const MOST = 100; // 出す「読まない行」の数．関係のない大きいファイルを開いたときに，画面が止まらないように
let body, head, list, buttons, now = {}, done = null, ignored = [], busy = false, drawn = '', told = null; // toldは，doneを出したときの，基板の設定の入れ物

const isOut = (s) => s.key.startsWith('OUT.');
const help = (key) => `config.${key.replace('OUT.', '').replace('.', '_')}`;
const known = (v) => v !== undefined && v !== null;
const digits = (v) => Math.max(1, (String(v).split('.')[1] || '').length);
function face(s, v) {
  if (!known(v)) return '—';
  if (isOut(s)) return v ? String(+(1 / v).toFixed(2)) : '出さない';
  if (s.type === 'select') return (s.options.find(([x]) => x === v) || [0, String(v)])[1];
  return s.type === 'number' ? v.toFixed(digits(v)) : String(v);
}
const plan = () => UM.commands(now, next);
const editable = () => !busy && !(APP.src && APP.link.kind === 'log');

function drop(key) {
  const { s, input } = rows[key];
  delete next[key];
  if (s.type === 'number' && document.activeElement !== input) input.value = '';
}
/* 値を1つ変える．今と同じ値と，nullは，変えないの意味 */
function set(key, v) {
  if (known(v) && v !== now[key]) next[key] = v; else delete next[key];
  done = null;
  update();
}
function choose(s) {
  const at = next[s.key];
  APP.popup([{ label: '変えない', check: !known(at), run: () => set(s.key, null) }, null, ...s.options.map(([v, name]) => ({ label: name, check: v === at, run: () => set(s.key, v) }))], rows[s.key].input);
}
function typed(s, input) {
  const str = input.value.normalize('NFKC').trim(), v = +str, good = !str || UM.valid(s.key, v);
  input.classList.toggle('bad', !good);
  if (good) wrong.delete(s.key); else wrong.add(s.key);
  set(s.key, str && good ? v : null);
}
function field(s) {
  if (s.type === 'read') return null;
  if (s.type === 'select') return el('button', { class: 'pick', 'aria-haspopup': 'menu', 'aria-label': `${s.label}　新しい値`, onclick: () => choose(s) });
  const input = el('input', { inputmode: 'decimal', maxlength: 9, 'aria-label': `${s.label}　新しい値`, oninput: () => typed(s, input), onkeydown: (e) => { if (e.key === 'Enter') input.blur(); },
    onblur: () => { if (!known(next[s.key]) && !wrong.has(s.key)) input.value = ''; } });
  return input;
}
function undo() {
  for (const k of Object.keys(next)) delete next[k];
  wrong.clear();
  for (const r of Object.values(rows)) if (r.s.type === 'number') { r.input.value = ''; r.input.classList.remove('bad'); }
  done = null;
  ignored = [];
  update();
}
/* 今つないでいる基板の設定の入れ物．切ったとき，つなぎ直したとき，基板が起動し直したときに，別のものになる */
const board = () => (APP.src && APP.link.state === 'open' ? APP.rx.cfg : null);
/* 出力の一覧は，OKのあとに届く．少し遅れても待つ */
async function listed(keys) {
  for (let i = 0; i < 30 && APP.link.state === 'open' && keys.some((k) => isOut({ key: k }) && !known(UM.values(APP.rx.cfg)[k])); i++) await new Promise((r) => setTimeout(r, 50));
}
/* 送って，読み直す．OKが返ったものは，新しい値から消す．読み直した値が違っていたら残す */
async function send() {
  const { list: cmds, need } = plan();
  if (!cmds.length || need.length || wrong.size || busy) return;
  busy = true;
  update();
  try {
    for (const c of cmds) { const d = UM.danger(c); if (d && !(await APP.sure('設定', d.text, '送る'))) return; }
    done = cmds.map((c) => [c, '送信中', true]);
    const want = { ...next }, result = await APP.order('設定', [...cmds, ...UM.READ]), keysOf = (r) => Object.keys(UM.importConfig(r.cmd).values);
    await listed(result.slice(0, cmds.length).filter((r) => r.ok).flatMap(keysOf));
    now = UM.values(APP.rx.cfg);
    done = [];
    ignored = [];
    result.forEach((r, i) => {
      const keys = i < cmds.length ? keysOf(r) : [], miss = r.ok && keys.some((k) => known(now[k]) && known(want[k]) && now[k] !== want[k]);
      const blank = r.ok && !miss && keys.some((k) => !known(now[k])); // OKでも，今の値を教えない基板がある
      if (i < cmds.length || !r.ok) done.push([r.cmd, miss ? '反映なし' : blank ? `${r.text}（今の値は不明）` : r.text, r.ok && !miss]);
      if (r.ok && !miss) for (const k of keys) if (next[k] === want[k]) drop(k);
    });
    const bad = done.filter((r) => !r[2]);
    if (bad.length && bad.every((r) => r[1] === '反映なし')) APP.say(`設定　${bad.length}件反映なし`);
  } finally { busy = false; told = board(); update(); }
}
function load({ values, ignored: rest }) {
  undo();
  Object.assign(next, values);
  for (const r of Object.values(rows)) if (r.s.type === 'number' && known(next[r.s.key])) r.input.value = face(r.s, next[r.s.key]);
  ignored = rest.slice(0, MOST).map((l) => l.slice(0, 200));
  if (rest.length > MOST) ignored.push(`ほか ${rest.length - MOST}行`);
  APP.say(`設定ファイル　${Object.keys(values).length}項目${rest.length ? `　読まない行 ${rest.length}` : ''}`);
  update();
}
function update() {
  if (!busy && told !== board()) { told = board(); done = null; } // 前の接続の返事を，今の基板のもののように見せない
  now = APP.src && APP.link.state === 'open' ? UM.values(APP.rx.cfg) : {};
  for (const k of Object.keys(next)) if (next[k] === now[k]) drop(k); // 今と同じになったものは，変えないの意味
  text(head, APP.can('read') && !Object.keys(now).length ? '今の値　未読' : '今の値'); // 読んでいないので—なのか，読んでも分からないので—なのかを分ける
  for (const { s, tr, cur, input } of Object.values(rows)) {
    text(cur, face(s, now[s.key]));
    const v = next[s.key];
    tr.classList.toggle('W', known(v));
    if (!input) continue;
    if (s.type === 'select') text(input, known(v) ? face(s, v) : '');
    if (input.disabled !== !editable()) input.disabled = !editable();
  }
  const { list: cmds, need } = plan(), label = (k) => rows[k].s.label;
  const lines = [...(done || cmds.map((c) => [c, '', true])), ...need.filter((k) => !wrong.has(k)).map((k) => [label(k), '新しい値なし', false]), ...[...wrong].map((k) => [label(k), `範囲外　${rows[k].s.min}〜${rows[k].s.max}`, false]), ...ignored.map((l) => [l, '読まない行', false])];
  const key = JSON.stringify(lines);
  if (key !== drawn) { drawn = key; list.replaceChildren(...lines.map(([c, r, ok]) => el('tr', { class: ok ? null : 'B' }, el('td', { class: 'mono' }, c), el('td', null, r)))); }
  const can = APP.can('read') && !busy, set = (b, on) => { if (b.disabled !== !on) b.disabled = !on; };
  set(buttons.read, can);
  set(buttons.send, can && cmds.length > 0 && !need.length && !wrong.size);
  set(buttons.undo, !busy && (Object.keys(next).length > 0 || wrong.size > 0 || !!done || ignored.length > 0));
  set(buttons.store, can);
  set(buttons.open, !busy && editable());
  set(buttons.save, !busy && APP.can('configSave')); // 送っている間は，読み直しが済むまで—の項目がある
}
APP.pane({
  id: 'config', title: '設定',
  mount(node) {
    body = node;
    const b = (id, label, run) => el('button', { class: 'btn', 'data-help': `config.${id}`, onclick: run }, label);
    buttons = { read: b('read', '読む', () => APP.act('read')), send: b('send', '送る', send), undo: b('undo', '取り消し', undo), store: b('store', '基板に保存', () => APP.act('store')), open: b('open', 'ファイルを開く', () => APP.act('configOpen')), save: b('save', 'ファイルに保存', () => APP.act('configSave')) };
    const table = el('table', { id: 'config', class: 'fix' }, el('tr', null, el('th', { 'data-help': 'config.item' }, '項目'), (head = el('th', { class: 'r now', 'data-help': 'config.now' }, '今の値')), el('th', { class: 'r new', 'data-help': 'config.new' }, '新しい値'), el('th', { style: 'width:35px', 'data-help': 'config.unit' }, '単位')));
    let group = '';
    for (const s of UM.SETTINGS) {
      if (s.group !== group) table.append(el('tr', { class: 'g' }, el('td', { colspan: 4 }, group = s.group)));
      const cur = el('td', { class: 'r' }), input = field(s), tr = el('tr', { 'data-help': help(s.key) }, el('td', null, s.label, isOut(s) && el('span', { class: 'mono' }, s.key.slice(4))), cur, el('td', { class: input ? 'in' : null }, input), el('td', null, isOut(s) ? 'Hz' : s.unit));
      rows[s.key] = { s, tr, cur, input };
      table.append(tr);
    }
    list = el('tbody');
    body.append(el('div', { class: 'bar' }, Object.values(buttons)), table,
      el('table', { id: 'cmds', class: 'fix' }, el('thead', null, el('tr', null, el('th', { 'data-help': 'config.commands' }, '送る命令'), el('th', { class: 'new', 'data-help': 'config.reply' }, '返事'))), list));
    APP.unsent = () => { const have = UM.values(APP.rx.cfg); return Object.keys(next).filter((k) => next[k] !== have[k]).length + wrong.size; };
    APP.on('config', load);
    APP.on('line', (name) => { if (APP.frozen && /^(COMMAND|CONFIG|MODE|UNILOGLIST|DEVICENAME)$/i.test(name)) update(); }); // 表示の一時停止中でも，読んだ値と返事は出す
  },
  draw() { update(); },
});
})();
