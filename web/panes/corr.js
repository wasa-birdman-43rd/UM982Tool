/* 補正データ：上に接続の設定，下に4行の表，その下に配信局の一覧．パスワードはこの枠の中だけに置き，保存しない */
(function () {
'use strict';
const { el, text, num } = APP;
const KINDS = [['ntrip', 'NTRIP'], ['serial', '2台目のシリアル'], ['file', 'ファイル']];
const RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((v) => [v, String(v)]);
const GGA = [[0, '送らない'], [1, '1'], [5, '5'], [10, '10'], [30, '30'], [60, '60']];
/* 番号，項目，単位，受け取り方，入力の種類．passwordだけは set に入れない */
const FIELDS = [
  ['kind', '受け取り方', '', null, KINDS],
  ['host', '配信局', '', 'ntrip', 'text'], ['port', 'ポート番号', '', 'ntrip', 'number'], ['mount', 'マウントポイント', '', 'ntrip', 'text'], ['user', 'ユーザー名', '', 'ntrip', 'text'],
  ['password', 'パスワード（保存しない）', '', 'ntrip', 'password'], ['gga', '位置の送信間隔', 's', 'ntrip', GGA],
  ['device', 'ポート', '', 'serial', 'port'], ['baud', '通信速度', 'bps', 'serial', RATES],
  ['path', 'ファイル', '', 'file', 'path'], ['rate', '流す速さ', 'B/s', 'file', 'number'], ['loop', '繰り返し', '', 'file', [[false, 'なし'], [true, 'あり']]],
];
const START = { kind: 'ntrip', host: '', port: 2101, mount: '', user: '', gga: 0, device: '', baud: 115200, path: '', rate: 500, loop: false };
const STATE = { closed: '未接続', connecting: '接続中', open: '受信中', lost: '切断' };
const STAGES = [['caster', '配信局', 'B/s'], ['pc', 'PC', '枠'], ['um982', 'UM982', 'B'], ['fix', '解', '機']];
const LIST = [['mount', 'マウントポイント', '', 112], ['dist', '距離 [km]', 'r', 68], ['format', '形式', '', 76], ['nav', '衛星系', '', 150], ['name', '名前', '', null]]; // 狭い枠では，1つの基準局を2行に書く（style.css）
const LATE = ['host', 'user']; // 欄を離れたときに保存する．「パスワード@アドレス」と打つ途中の文字を残さないため
const set = { ...START }, inputs = {}, lines = {}, stages = {};
let body, table, error, away, caption, roll, box, open, listing, password = '', found = null, fetching = false, picked = [], measured = 0;

APP.set.corr = { ...START, ...APP.set.corr }; // 読む前から，初期値を入れておく．変えていない欄が，変えたものとして保存されないように
const face = (id, options) => (options.find(([v]) => v === set[id]) || [0, String(set[id])])[1];
/* 接続に渡す設定．足りない欄があれば，その番号を返す */
function lack() {
  const need = { ntrip: ['host', 'port', 'mount'], serial: ['device', 'baud'], file: ['path', 'rate'] }[set.kind].find((k) => !set[k]);
  return need || (set.kind === 'ntrip' && set.user && !password ? 'password' : null);
}
function config() {
  const { kind, host, port, mount, user, gga, device, baud, path, rate, loop } = set;
  return { ntrip: { kind, host, port, mount, user, password, gga }, serial: { kind, device, baud }, file: { kind, path, rate, loop } }[kind];
}
function changed(save = true) {
  APP.corrConfig = lack() ? null : config();
  if (save) { APP.set.corr = { ...set, ...(usual !== START.gga && { ggaUsual: usual }) }; APP.save(); }
  update();
}
function put(id, v, save = true) {
  if ((id === 'host' || id === 'port') && v !== set[id] && found) { found = null; drawList(); } // 前の一覧は，別の配信局のもの
  set[id] = v;
  changed(save);
}
/* 「位置の送信間隔」の初期値（環境設定）が変わったら，欄が前の初期値のままのときだけ替える．つないでいる間は替えず，切ったあとに．
   欄に入れた初期値も覚えておく（ggaUsual）．つないだまま終わったときは，次の起動で替える */
let usual = START.gga;
function follow() {
  const next = PREFS.get('corr.gga');
  if (next === usual || APP.corr.state !== 'closed') return;
  const mine = set.gga !== usual;
  usual = next;
  if (mine) changed(); else put('gga', next);
}
/* 保存してあった設定を入れる．形の合わない欄は使わない */
function restore() {
  const s = APP.set.corr || {};
  for (const [k, v] of Object.entries(START)) if (typeof s[k] === typeof v) set[k] = s[k];
  if (!KINDS.some(([k]) => k === set.kind)) set.kind = START.kind;
  for (const id of ['host', 'port', 'mount', 'user', 'path', 'rate']) inputs[id].value = String(set[id] || '');
  usual = GGA.some(([v]) => v === s.ggaUsual) ? s.ggaUsual : START.gga;
  changed(false);
  follow();
}
function field([id, title, unit, , type]) {
  const attrs = { 'aria-label': title };
  if (Array.isArray(type)) return el('button', { class: unit ? 'pick r' : 'pick', 'aria-haspopup': 'menu', ...attrs, onclick: () => APP.popup(type.map(([v, name]) => ({ label: name, check: set[id] === v, run: () => put(id, v) })), inputs[id]) });
  if (type === 'port') return el('button', { class: 'pick', 'aria-haspopup': 'menu', ...attrs, onclick: ports });
  const input = el('input', { ...attrs, type: type === 'password' ? 'password' : 'text', class: type === 'number' ? 'r' : null, inputmode: type === 'number' ? 'numeric' : null, readonly: type === 'path', autocomplete: type === 'password' ? 'new-password' : 'off', spellcheck: 'false', maxlength: 200,
    oninput: () => {
      if (type === 'password') { password = input.value; changed(false); return; }
      const s = input.value.normalize('NFKC').trim(), v = +s, most = id === 'port' ? 65535 : 1000000, good = type !== 'number' || (s && Number.isInteger(v) && v > 0 && v <= most);
      input.classList.toggle('bad', !good && !!s);
      if (type === 'number') APP.limit(title, !good && s && `1〜${most}`);
      put(id, type !== 'number' ? s : good ? v : 0, !LATE.includes(id));
    }, onchange: LATE.includes(id) ? () => changed() : null });
  return input;
}
/* 基板につないでいるポートは出さない */
async function ports() {
  const r = await APP.call('ports'), main = APP.src && APP.link.kind === 'serial' ? APP.link.port : null, items = (Array.isArray(r) ? r : []).filter((p) => p.device !== main);
  APP.popup(items.length ? items.map((p) => ({ label: [p.device, p.name].filter(Boolean).join('　'), check: p.device === set.device, run: () => put('device', p.device) })) : [{ label: 'ポートなし', off: true, run() {} }], inputs.device);
}
async function browse() { const f = await APP.openFile('rtcm'); if (f.ok) { inputs.path.value = f.path; put('path', f.path); } }
function focus(id) { update(); inputs[id].focus(); }
function missing() {
  const need = lack();
  if (need) APP.say(`${FIELDS.find(([id]) => id === need)[1].replace('（保存しない）', '')}なし`);
  focus(need || 'kind');
}

/* ---- 配信局の一覧 ---- */
async function fetchList() {
  if (fetching || !APP.can('corrList')) return;
  if (set.kind !== 'ntrip') put('kind', 'ntrip');
  if (!set.host || !set.port) { APP.say(`${set.host ? 'ポート番号' : '配信局'}なし`); focus(set.host ? 'port' : 'host'); return; }
  fetching = true;
  found = null;
  drawList();
  reveal();
  const { host, port, user } = set, r = await APP.call('corr_list', { kind: 'ntrip', host, port, mount: '', user, password, gga: 0 });
  fetching = false;
  // 「名前:パスワード@…」と書く人がいる．題に出すのは，書式の合うアドレスだけ
  found = host !== set.host || port !== set.port ? null : { rows: r.ok && Array.isArray(r.list) ? r.list : [], error: r.error || '', host: (/^(?:http:\/\/|ntrip:\/\/)?([\w.-]+)\/*$/.exec(host) || [0, '—'])[1] };
  drawList();
  reveal();
}
/* 低い枠では，一覧は下に隠れる．題が一番上に来るまで送る */
function reveal() { body.scrollTop = caption.offsetTop; }
function drawList() {
  caption.replaceChildren(...(fetching ? ['配信局の一覧　取得中'] : !found ? ['配信局の一覧　—'] : [`配信局の一覧　${found.host}　`, el('span', null, `${found.rows.length} 件`), found.error ? `　${found.error}` : '']));
  caption.classList.toggle('bad', !!found && !!found.error);
  picked = (found ? found.rows : []).map((m) => {
    const cells = Object.fromEntries(LIST.map(([id, , cls]) => [id, el('td', { class: cls || null }, id === 'dist' ? '' : (m[id] || '—').split(/(?<=\+)/).flatMap((x, i) => (i ? [el('wbr'), x] : [x])))])); // 衛星系は「+」のあとで折る
    const tr = el('tr', { onclick: () => { if (inputs.mount.disabled) return; inputs.mount.value = m.mount; put('mount', m.mount); } }, Object.values(cells));
    return { tr, mount: m.mount, lat: m.lat, lon: m.lon, far: cells.dist, dist: null };
  }).sort((a, b) => (a.mount < b.mount ? -1 : 1));
  box.replaceChildren(...picked.map((p) => p.tr));
  measure(APP.rx.fresh(APP.rx.gga, APP.t));
  update();
}
/* 今の位置からの距離と，近い順の並び．位置が分からない間は，距離だけを—にする */
function measure(g) {
  measured = performance.now();
  for (const p of picked) { p.dist = g && p.lat != null && p.lon != null ? RTCM.distance(p, g.lat, g.lon) : null; text(p.far, num(p.dist == null ? null : p.dist / 1000, 1)); }
  if (!g) return;
  const next = [...picked].sort((a, b) => (a.dist ?? Infinity) - (b.dist ?? Infinity) || (a.mount < b.mount ? -1 : 1));
  if (next.some((p, i) => p !== picked[i])) box.append(...next.map((p) => p.tr));
  picked = next;
}

/* ---- 表示 ---- */
/* 配信局の行の状態．gは，基板から届いている位置．つながっていても，データが来ていなければ「受信中」とは書かない（直近5秒の速さが0．ntrip.py の rate）．
   基準点を作る配信局は，位置を1つ受け取るまで流さない．送る設定なのに，まだ測位していないあいだは「位置待ち」 */
function source(corr, g) {
  if (corr.state !== 'open' || corr.rate) return STATE[corr.state] || '—';
  return set.kind === 'ntrip' && set.gga && !corr.bytes && !(g && g.q) ? '位置待ち' : '受信待ち';
}
function update() {
  const on = APP.corr.state !== 'closed';
  for (const [id, , , kind, type] of FIELDS) {
    lines[id].hidden = !!kind && kind !== set.kind;
    if (inputs[id].disabled !== on) inputs[id].disabled = on; // つないでいる間は変えられない
    if (Array.isArray(type)) text(inputs[id], face(id, type));
  }
  caption.hidden = set.kind !== 'ntrip';
  roll.hidden = caption.hidden || !picked.length;
  text(inputs.device, set.device || '—');
  if (set.kind === 'file') inputs.path.scrollLeft = 1e4; // 長い場所は，終わりのファイル名を見せる
  text(open, on ? '切断' : '接続');
  for (const [b, off] of [[open, !APP.can('corr')], [listing, fetching || !APP.can('corrList')], [away, !APP.api || on]]) if (b.disabled !== off) b.disabled = off;
  for (const p of picked) p.tr.classList.toggle('sel', p.mount === set.mount);
}
function stage(id, state, amount, age, cls = '') {
  const [tr, a, b, c] = stages[id];
  text(a, state);
  text(b, amount == null ? '—' : String(amount));
  text(c, num(age, 1));
  if (tr.className !== cls) tr.className = cls;
}
APP.pane({
  id: 'corr', title: '補正データ',
  mount(node) {
    body = node;
    open = el('button', { class: 'btn', 'data-help': 'corr.open', onclick: () => APP.act('corr') }, '接続');
    listing = el('button', { class: 'btn', 'data-help': 'corr.list', onclick: fetchList }, '配信局の一覧');
    away = el('button', { class: 'btn in', 'data-help': 'corr.browse', onclick: browse }, '参照');
    const form = el('table', { class: 'fix' }, el('colgroup', null, [158, null, 36].map((w) => el('col', { style: w ? `width:${w}px` : null }))), FIELDS.map((f) => {
      const [id, title, unit, , type] = f;
      inputs[id] = field(f);
      return (lines[id] = el('tr', { 'data-help': `corr.${id}` }, el('th', null, title), el('td', { class: 'in', colspan: unit ? null : 2 }, type === 'path' ? el('div', null, inputs[id], away) : inputs[id]), unit && el('td', null, unit)));
    }));
    table = el('table', { id: 'stages', class: 'fix' }, el('tr', null, [['stage', '経路', '', 52], ['state', '状態', '', null], ['amount', '量', 'r', 60], ['unit', '単位', '', 36], ['age', '古さ [s]', 'r', 56]].map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `corr.${id}` }, title))));
    for (const [id, title, unit] of STAGES) {
      const cells = [el('td'), el('td', { class: 'r' }), el('td', { class: 'r' })], tr = el('tr', { 'data-help': `corr.${id}` }, el('td', null, title), cells[0], cells[1], el('td', null, unit), cells[2]);
      stages[id] = [tr, ...cells];
      table.append(tr);
    }
    const far = el('td', { class: 'r' });
    stages.far = far;
    table.append(el('tr', { 'data-help': 'corr.distance' }, el('td', { colspan: 2 }, '基準局まで'), far, el('td', null, 'km'), el('td')));
    error = el('div', { id: 'corrError', class: 'note bad', 'data-help': 'corr.error', hidden: true });
    caption = el('div', { class: 'note', 'data-help': 'corr.table' });
    box = el('tbody');
    body.append(el('div', { class: 'bar' }, open, listing), form, table, error, caption,
      roll = el('div', { class: 'roll' }, el('table', { class: 'list fix' }, el('thead', null, el('tr', null, LIST.map(([id, title, cls, w]) => el('th', { class: cls || null, style: w ? `width:${w}px` : null, 'data-help': `corr.list${id[0].toUpperCase()}${id.slice(1)}` }, title)))), box)));
    restore();
    drawList();
    APP.on('load', restore);
    APP.on('prefs', (ids) => { if (ids.includes('corr.gga')) follow(); });
    APP.on('corr', follow);
    APP.on('corr', (what) => { if (what === 'setup') focus('kind'); else if (what === 'lack') missing(); else if (what === 'list') fetchList(); else update(); });
  },
  draw(rx, t) {
    const { corrAt: corr, mon, tc } = APP, board = APP.link.kind === 'serial', g = board || corr.state === 'closed' ? rx.fresh(rx.gga, t) : null, nothing = !mon.frames && !mon.bad, rest = corr.state === 'open' && corr.rate ? '' : 'O'; // 今は流れていないところは灰色．ログやデモの位置は配信局へ行かず，その解に，今つないでいる補正データは効いていない
    stage('caster', source(corr, g), corr.state === 'closed' ? null : num(corr.rate, 0), corr.age, corr.state === 'lost' ? 'B' : corr.state === 'closed' ? 'O' : UM.lateCorr(corr.state, corr.age) ? 'W' : '');
    const other = corr.state === 'open' && corr.rtcm === false; // 通信速度の間違い，RTCMではない形式
    const last = mon.last == null ? null : (tc - mon.last) / 1000;
    stage('pc', other ? 'RTCMなし' : nothing ? '—' : mon.bad ? `CRCエラー ${mon.bad}` : '正常', nothing ? null : mon.frames, last, other || mon.bad || UM.lateCorr(corr.state, last) ? 'W' : rest);
    const stuck = !!corr.error && corr.state === 'open' && !other; // 送るものがないときは，基板のせいではない
    stage('um982', stuck ? '送れない' : corr.state === 'open' && corr.sent ? '送信中' : '—', corr.sent || null, corr.sent_age, stuck ? 'B' : rest);
    stage('fix', g ? UM.QUAL[g.q] || '—' : '—', g && g.n, g && g.age, g ? '' : 'O');
    const far = g ? RTCM.distance(mon.station, g.lat, g.lon) : null;
    text(stages.far, num(far == null ? null : far / 1000, 2));
    const why = stuck && corr.error === '未接続' ? '基板：未接続' : corr.error, fresh = !!why && (error.hidden || error.textContent !== why); // 送り先の返事は，そのままでは，配信局のことと紛れる
    text(error, why);
    error.hidden = !why;
    if (picked.length && performance.now() - measured >= 1000) measure(g); // 毎秒1回まで
    update();
    if (fresh) error.scrollIntoView({ block: 'nearest' }); // 低い枠では，下に隠れている
  },
});
})();
