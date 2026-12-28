/* コンソール：受信文字列と命令．止めている間も受信は続く */
(function () {
'use strict';
const { el, text } = APP;
const KINDS = [['', 'すべて'], ['nmea', 'NMEA'], ['uni', 'Unicore'], ['rs', '命令と返事'], ['er', 'エラー']];
const SHOW = 200, PAST = 100; // 流しているときに出す行数，覚えておく命令の数
const waiting = new Set(); // 直接打って，返事を待っている命令
let body, box, input, send, only, hold, held = false, filter = '', last = 0, past = [], at = 0, drawn = null, tall = 0;

const nameOf = (r) => (/^[$#](\w+)/.exec(r.text) || [])[1] || '';
function match(r) {
  if (!filter) return true;
  if (filter === 'nmea') return !r.kind && r.text[0] === '$';
  if (filter === 'uni') return !r.kind && r.text[0] === '#';
  if (filter === 'rs') return r.kind === 'rs' || r.kind === 'tx';
  if (filter === 'er') return r.kind === 'er';
  return nameOf(r) === filter;
}
function line(r) {
  if (r.kind === 'tx') return el('div', null, `> ${r.text}`);
  const m = r.kind === 'er' ? null : /^[$#]\w+/.exec(r.text), refused = r.kind === 'rs' && /^\$command,.*,response:(?!\s*OK\*)/i.test(r.text);
  return el('div', { class: r.kind === 'er' || refused ? 'er' : null }, m && el('u', null, m[0]), m ? r.text.slice(m[0].length) : r.text);
}
/* 新しい行だけを足す．allなら，残っている行を全部出し直す */
function put(rx, all) {
  if (all) last = 0;
  const raw = rx.raw;
  let i = raw.length;
  while (i > 0 && raw[i - 1].seq > last) i--;
  const add = raw.slice(i).filter(match).slice(all ? 0 : -SHOW);
  if (raw.length) last = raw[raw.length - 1].seq;
  if (all) box.replaceChildren(...add.map(line));
  else if (add.length) {
    box.append(...add.map(line));
    while (box.childElementCount > SHOW) box.firstChild.remove();
  }
  if (all || add.length) box.scrollTop = box.scrollHeight;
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
function choose() {
  const names = drawn ? Object.keys(drawn.msgs).sort() : [];
  const row = ([id, title]) => ({ label: title, check: filter === id, run: () => { filter = id; text(only, `${title} ▾`); if (drawn) put(drawn, true); } });
  APP.popup([...KINDS.map(row), ...(names.length ? [null, ...names.map((n) => row([n, n]))] : [])], only);
}
function submit() {
  const s = input.value.trim();
  if (!s) return;
  if (send.disabled) { APP.send(s); return; } // 送れない理由がステータスバーに出る
  if (past[past.length - 1] !== s) past.push(s);
  if (past.length > PAST) past.shift();
  at = past.length;
  input.value = '';
  // 直接打った命令には確認を出さない．再起動するものは，戻るのを待つ APP.run で送る
  const danger = UM.danger(s);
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
  if (e.key === 'Enter') { e.preventDefault(); submit(); return; }
  const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
  if (!d) return;
  e.preventDefault();
  at = Math.max(0, Math.min(past.length, at + d));
  input.value = past[at] || '';
  input.setSelectionRange(input.value.length, input.value.length);
}
APP.pane({
  id: 'console', title: 'コンソール',
  mount(node, head) {
    body = node;
    only = el('button', { class: 'lk', 'aria-haspopup': 'menu', 'data-help': 'console.filter', onclick: choose }, 'すべて ▾');
    hold = el('button', { class: 'lk', 'aria-pressed': 'false', 'data-help': 'console.hold', onclick: () => stop(!held) }, '停止');
    head.append(only, hold);
    box = el('div', { id: 'raw', 'data-help': 'console.raw' });
    box.addEventListener('wheel', (e) => { if (e.deltaY < 0) stop(true); }, { passive: true }); // 上へ送ったら止める
    input = el('input', { 'aria-label': '命令', spellcheck: 'false', autocomplete: 'off', 'data-help': 'console.input', onkeydown: key });
    send = el('button', { 'data-help': 'console.send', onclick: submit }, '送信');
    body.append(box, el('div', { id: 'cmd' }, input, send));
    APP.on('line', answer);
    APP.on('reset', () => { waiting.clear(); drawn = null; stop(false); last = 0; box.replaceChildren(); });
  },
  draw(rx) {
    const h = Math.max(1, Math.floor((body.clientHeight - 27) / 15)) * 15; // 行の途中で切れない高さ
    if (tall !== h) { tall = h; box.style.height = `${h}px`; if (!held) box.scrollTop = box.scrollHeight; } // 横に送るつまみが出ると，clientHeight は決めた高さより小さい
    const block = !APP.src || APP.link.state !== 'open' || APP.link.kind === 'log';
    if (send.disabled !== block) send.disabled = block;
    if (!held) { drawn = rx; put(rx, false); } else drawn = rx;
  },
});
})();
