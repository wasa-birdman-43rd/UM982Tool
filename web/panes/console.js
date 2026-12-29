/* コンソール：受信文字列と命令．止めている間も受信は続く */
(function () {
'use strict';
const { el, text } = APP;
const opt = (id) => PREFS.get(`console.${id}`);
const KINDS = PREFS.item('console.filter').choices;
const waiting = new Set(); // 直接打って，返事を待っている命令
let body, box, unit, input, send, only, hold, list, held = false, filter = opt('filter'), last = 0, above = null, past = [], at = 0, drawn = null, tall = 0;

/* 残す行数．次に届く行から効く．枠を出していなくても数える */
APP.on('line', () => { APP.rx.maxRaw = opt('keep'); });

const nameOf = (r) => (/^[$#](\w+)/.exec(r.text) || [])[1] || '';
/* 環境設定の「出さない出力」．終わりが同じ名前に当たる */
const hidden = () => opt('hide').toUpperCase().split(/\s+/).filter(Boolean);
function match(r) {
  if (filter === 'rs') return r.kind === 'rs' || r.kind === 'tx';
  if (filter === 'er') return r.kind === 'er';
  if (filter === 'nmea' && (r.kind || r.text[0] !== '$')) return false;
  if (filter === 'uni' && (r.kind || r.text[0] !== '#')) return false;
  if (!KINDS.some(([id]) => id === filter)) return nameOf(r) === filter;
  return !!r.kind || !hidden().some((s) => nameOf(r).toUpperCase().endsWith(s));
}
/* 行の頭の時刻か，上の行からの間隔 */
function stamp(r, before) {
  const how = opt('time');
  return how !== 'off' && el('i', null, how === 'clock' ? UNITS.time(drawn.utc(r.t), 1) : before ? String(Math.round(r.t - before.t)) : '—');
}
function line(r, before) {
  const color = opt('color'), refused = r.kind === 'rs' && /^\$command,.*,response:(?!\s*OK\*)/i.test(r.text), own = color === 'rs' && (r.kind === 'tx' || r.kind === 'rs');
  const cls = r.kind === 'er' || refused ? 'er' : own ? 'rs' : null;
  if (r.kind === 'tx') return el('div', { class: cls }, stamp(r, before), `> ${r.text}`);
  const m = r.kind === 'er' || own || color === 'er' ? null : /^[$#]\w+/.exec(r.text);
  return el('div', { class: cls }, stamp(r, before), m && el('u', null, m[0]), m ? r.text.slice(m[0].length) : r.text);
}
/* 新しい行だけを足す．allなら，残っている行を出し直す．most は，出す行の数．足した中に，読めない行があれば真 */
function put(rx, all, most = all ? opt('keep') : opt('show')) {
  if (all) { last = 0; above = null; }
  const raw = rx.raw;
  let i = raw.length;
  while (i > 0 && raw[i - 1].seq > last) i--;
  const fresh = raw.slice(all ? -opt('keep') : i), add = fresh.filter(match).slice(-most);
  if (raw.length) last = raw[raw.length - 1].seq;
  const nodes = add.map((r) => { const n = line(r, above); above = r; return n; });
  if (all) box.replaceChildren(...nodes);
  else if (nodes.length) {
    box.append(...nodes);
    while (box.childElementCount > most) box.firstChild.remove();
  }
  if (all || nodes.length) box.scrollTop = box.scrollHeight;
  return !all && fresh.some((r) => r.kind === 'er');
}
/* 見出し．隠している出力があることと，行の頭の単位を，いつも出す */
function head() {
  const names = hidden(), title = (KINDS.find(([id]) => id === filter) || [0, filter])[1], hides = names.length && ['all', 'nmea', 'uni'].includes(filter);
  text(only, `${title}${hides ? `（${names.length > 1 || names[0].length > 9 ? `${names.length}種類` : names[0]}なし）` : ''} ▾`);
  only.classList.toggle('cut', !!hides); // 長くなるのは，このときだけ
  unit.hidden = opt('time') === 'off';
  text(unit, opt('time') === 'clock' ? `時刻　${UNITS.name('time')}` : '間隔　ms');
}
/* 環境設定が変わった．ids がなければ，起動のとき */
function apply(ids) {
  const has = (...names) => !ids || names.some((n) => ids.includes(n));
  if (has('console.filter')) filter = opt('filter');
  head();
  box.classList.toggle('wrap', opt('wrap'));
  if (past.length > opt('history')) { past = past.slice(-opt('history')); at = past.length; }
  if (opt('macros').length) input.before(list); else list.remove(); // 登録がなければ，ボタンも置かない
  if (drawn && has('fmt.time', ...['keep', 'show', 'time', 'wrap', 'color', 'filter', 'hide'].map((n) => `console.${n}`))) put(drawn, true, held ? undefined : opt('show'));
}
function stop(on) {
  if (held === on) return;
  held = on;
  if (drawn) put(drawn, true); // 止めたら，さかのぼって見られるように全部出す
  box.classList.toggle('hold', on);
  hold.classList.toggle('on', on);
  hold.setAttribute('aria-pressed', String(on));
  box.scrollTop = box.scrollHeight;
}
/* 環境設定の「読めない行で止める」．止めて，その行が見える所まで送る */
function halt() {
  stop(true);
  const n = [...box.querySelectorAll('.er')].at(-1);
  if (n) box.scrollTop = n.offsetTop - box.clientHeight / 2;
  APP.say('コンソール　読めない行で停止');
}
function choose() {
  const names = drawn ? Object.keys(drawn.msgs).sort() : [];
  const row = ([id, title]) => ({ label: title, check: filter === id, run: () => { filter = id; head(); if (drawn) put(drawn, true); } });
  APP.popup([...KINDS.map(row), ...(names.length ? [null, ...names.map((n) => row([n, n]))] : [])], only);
}
/* よく使う命令．入力欄に入れるだけで，送らない．入れた命令が危険なものなら，送る前に確認を出す．字を直しても，履歴から呼び出しても，登録と同じ字を打っても同じ */
const norm = (s) => s.trim().toUpperCase().replace(/\s+/g, ' ');
let picked = false; // 欄の字が，登録から入れたものか
const chosen = new Set(); // 登録から入れて送った命令
const short = (s) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);
function macros() {
  APP.popup(opt('macros').map(({ name, cmd }) => ({ label: name, key: short(cmd), help: 'prefs.console.macros', run: () => { input.value = cmd; picked = true; input.focus(); } })), list);
}
PREFS.item('console.macros').note = (get) => { const names = get('console.macros').filter((m) => UM.danger(m.cmd)).map((m) => m.name); return names.length ? `送る前に確認　${short(names.join('，'))}` : ''; };
const allow = () => { const block = !APP.canSend(); if (send.disabled !== block) send.disabled = block; };
async function submit() {
  const s = input.value.trim();
  if (!s) return;
  if (!APP.canSend()) { APP.send(s); return; } // 送れない理由がステータスバーに出る．ボタンの灰色は，止めている間は前のままのことがあるので，見ない
  const danger = UM.danger(s), listed = picked || chosen.has(norm(s)) || opt('macros').some((m) => norm(m.cmd) === norm(s));
  if (danger && listed && !(await APP.risk(s))) return; // 直接打った命令には確認を出さない
  if (picked) chosen.add(norm(s));
  picked = false;
  if (past[past.length - 1] !== s) past.push(s);
  if (past.length > opt('history')) past.shift();
  at = past.length;
  input.value = '';
  // 再起動するものは，戻るのを待つ APP.run で送る
  if (danger && danger.restart) APP.run([s]).then(([r]) => { if (!r.ok) APP.say(`${r.cmd}　${r.text}`); });
  else { waiting.add(s.toUpperCase()); APP.send(s); }
}
/* 断られた返事の行は，すぐ流れて見えなくなるので，ステータスバーにも出す */
function answer(name) {
  const r = name === 'command' && APP.rx.replies.at(-1);
  if (r && waiting.delete(r.cmd.trim().toUpperCase()) && !r.ok) APP.say(`${r.cmd}　${r.text}`);
}
function key(e) {
  if (e.isComposing) return;
  if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) submit(); return; } // 登録を選んだEnterを押し続けても，送らない
  const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!d) return;
  e.preventDefault();
  at = Math.max(0, Math.min(past.length, at + d));
  input.value = past[at] || '';
  picked = chosen.has(norm(input.value));
  input.setSelectionRange(input.value.length, input.value.length);
}
APP.pane({
  id: 'console', title: 'コンソール',
  mount(node, top) {
    body = node;
    only = el('button', { class: 'lk', 'aria-haspopup': 'menu', 'data-help': 'console.filter', onclick: choose });
    unit = el('span', { hidden: true, 'data-help': 'prefs.console.time' });
    hold = el('button', { class: 'lk', 'aria-pressed': 'false', 'data-help': 'console.hold', onclick: () => stop(!held) }, '停止');
    top.append(unit, only, hold);
    box = el('div', { id: 'raw', 'data-help': 'console.raw' });
    box.addEventListener('wheel', (e) => { if (e.deltaY < 0) stop(true); }, { passive: true }); // 上へ送ったら止める
    input = el('input', { 'aria-label': '命令', spellcheck: 'false', autocomplete: 'off', 'data-help': 'console.input', onkeydown: key, oninput: () => { if (!input.value.trim()) picked = false; } });
    list = el('button', { class: 'macros', 'aria-haspopup': 'menu', 'data-help': 'prefs.console.macros', onclick: macros }, '命令 ▾');
    send = el('button', { 'data-help': 'console.send', onclick: submit }, '送信');
    body.append(box, el('div', { id: 'cmd' }, input, send));
    apply();
    APP.on('load', () => apply());
    APP.on('prefs', apply);
    APP.on('line', answer);
    APP.on('status', allow); // 表示を止めている間も
    APP.on('reset', () => { waiting.clear(); drawn = above = null; stop(false); last = 0; box.replaceChildren(); });
  },
  draw(rx) {
    const h = Math.max(1, Math.floor((body.clientHeight - 27) / 15)) * 15; // 行の途中で切れない高さ
    if (tall !== h) { tall = h; box.style.height = `${h}px`; if (!held) box.scrollTop = box.scrollHeight; } // 横に送るつまみが出ると，clientHeight は決めた高さより小さい
    allow();
    drawn = rx;
    if (!held && put(rx, false) && opt('stopOnError')) halt();
  },
});
})();
