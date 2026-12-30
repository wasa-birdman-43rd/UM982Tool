/* 受信元．デモ，ログ，シリアルを同じ形で扱う．約束は docs/CONTRACT.md の第5節 */
(function (root) {
'use strict';
const UM = typeof module !== 'undefined' ? require('./core.js') : root.UM;
const RTCM = typeof module !== 'undefined' ? require('./rtcm.js') : root.RTCM;
const TICK = 50; // ms
const CHUNK = 2000; // 行．一度に続けて流すのはここまで（読むのと解析で約10 ms）
const DAY = 86400e3;
const BACK = { ms: 610e3, least: 30000, most: 120000 }; // 位置を移したときに流し直す量．グラフの600秒ぶんと少しの余り．少なくともleast行，多くてもmost行
const LATE = 500; // ms．poll()の返事がこれより遅れたら，時計だけ先に進める
const BROKEN = '内部の通信エラー';

/* 受け取る側で例外が出ても，受信元は止めない */
function safe(fn) { try { fn(); } catch (e) { console.error(e); } }
const hand = (source, lines, t) => safe(() => source.onLines(lines, t));
/* 画面を描く間を空ける．setTimeoutは，窓が隠れると1秒に1回になるので使わない */
const rest = () => new Promise((done) => {
  const c = new MessageChannel();
  c.port1.onmessage = () => { c.port1.close(); done(); };
  c.port2.postMessage(0);
});

/* 擬似の受信機．nowは単調に進むmsの時計．試験では，nowを渡して tick() を直接呼ぶ */
function demo({ scn = 'ok', now = () => performance.now(), start } = {}) {
  const machine = new UM.Demo({ start });
  machine.scn = scn;
  let timer = null, t = null, waiting = [];
  const source = {
    kind: 'demo', name: 'デモ', sim: true, machine,
    onLines: () => {},
    async start() {
      t = now();
      timer = setInterval(source.tick, TICK);
      return { ok: true, error: '' };
    },
    async stop() { clearInterval(timer); timer = null; waiting = []; return { ok: true, error: '' }; },
    async send(text) {
      if (timer === null) return { ok: false, error: '未接続' };
      waiting.push(...machine.command(text));
      return { ok: true, error: '' };
    },
    tick() {
      // 裏に回って呼ばれる間があいても，50 msずつ進める
      for (const end = now(); timer !== null && t + TICK <= end; ) {
        t += TICK;
        const lines = [...waiting, ...machine.step(TICK / 1000)];
        waiting = [];
        hand(source, lines, t);
      }
    },
  };
  return source;
}

/* 終わりのCRを取る．/\r*\n/で分けると，CRだけが続くファイルで，長さの2乗の時間がかかる */
function bare(x) {
  let n = x.length;
  while (n && x.charCodeAt(n - 1) === 13) n--;
  return n === x.length ? x : x.slice(0, n);
}
/* ログの行．改行と空の行の扱い，途中から始まる最初の行を捨てることは，link.py と同じ */
function split(text) {
  const lines = text.split('\n').map(bare).filter(Boolean);
  if (lines.length > 1 && !/^[\r\n$#]/.test(text)) lines.shift();
  return lines;
}
/* 版の行のどれかが，擬似UM982のものか */
function isSim(text) {
  const rx = new UM.Rx();
  for (const [line] of text.matchAll(/#VERSION[^\r\n]*/gi)) {
    rx.feed(line, 0);
    if (rx.ver && rx.ver.sim) return true;
  }
  return false;
}
/* 出力の行のほかに，画面に残るもの：版，命令への返事，設定，出力の一覧．拾うだけで，読むのは core.js */
const LASTING = /\$(?:command|config|devicename),|#(?:VERSION|MODE|UNILOGLIST)|^<?\s*(?:\d{1,3}|[A-Z]\w+\s+COM\d\s.*)$/i;

/* 行を流す時刻t[ms]を，i行目から順に決める．utcOf(i)は，行の中の時刻（その日のUTCでのms）か null */
class Plan {
  constructor(utcOf, i, t) { Object.assign(this, { utcOf, i, t, utc: null, blank: 0 }); } // utcは，tのときのログの中の時刻
  next() {
    const utc = this.utcOf(this.i++);
    if (utc === null) { // 時刻のない行は，前と同時．時刻が分からない間と，200行を超えて続いたら，1秒200行
      if (this.utc === null || ++this.blank > 200) this._go(5);
      return this.t;
    }
    this.blank = 0;
    let d = this.utc === null ? 0 : utc - this.utc;
    if (d < -DAY / 2) d += DAY; // 0時をまたいだ
    else if (d > DAY - UM.STALE) d -= DAY; // 0時をまたいだあとに，少し前の行が届いた
    if (d > 0) this._go(Math.min(d, UM.STALE)); // 途切れた記録は，3秒に縮める
    if (this.utc === null || d < -UM.STALE || d > UM.STALE) this.utc = utc; // 飛んだところから数え直す
    return this.t;
  }
  _go(ms) { this.t += ms; if (this.utc !== null) this.utc = (this.utc + ms) % DAY; }
}

/* 保存した受信文字列の再生 */
function log(text, name, { now = () => performance.now() } = {}) {
  const lines = split(text), total = lines.length, times = new Int32Array(total).fill(-2); // 読んだ時刻の控え．-2は未読，-1は時刻なし
  const utcOf = (i) => {
    if (times[i] === -2) times[i] = UM.lineTime(lines[i]) ?? -1;
    return times[i] < 0 ? null : times[i];
  };
  const state = { pos: 0, total, playing: false, ended: !total };
  let clock = now(), before = clock; // 流す時計と，前に進めたときのPCの時計
  let next, due, plan; // 次に渡す行，その時刻．位置を移したあとの流し直しの間だけ，nextはstate.posより前にある
  let timer = null, stopped = false, filling = false, turn = 0;
  function aim(i) { next = i; plan = new Plan(utcOf, i, clock); look(); }
  function look() { due = next < total ? plan.next() : Infinity; }
  aim(0);

  /* endの手前まで，時計がlimitになるまでの行を，時刻ごとに渡す．CHUNK行で区切る．まだ残っていれば真 */
  function give(end, limit) {
    const my = turn, stop = Math.min(end, next + CHUNK);
    while (next < stop && due <= limit) {
      const t = due, part = [];
      while (next < stop && due === t) { part.push(lines[next++]); look(); }
      clock = Math.max(clock, t);
      if (next > state.pos) state.pos = next;
      state.ended = state.pos === total;
      hand(source, part, t);
      if (my !== turn) return false; // 渡した先で，止めたか位置を移した
    }
    return next < end && due <= limit;
  }
  /* state.posまで，待たずに流す．長ければ区切る */
  async function fill() {
    if (stopped) return;
    const my = ++turn;
    filling = true;
    while (give(state.pos, Infinity)) await rest();
    if (my !== turn) return; // 途中で止めたか，また位置を移した
    filling = false;
    before = now();
  }
  /* posの画面を作るために，どの行から流し直すか */
  function back(pos) {
    const most = Math.max(0, pos - BACK.most), end = near(pos - 1);
    let i = Math.max(0, pos - BACK.least);
    while (i > most && !((end - near(i) + DAY) % DAY >= BACK.ms)) i -= 1000;
    return Math.max(i, most);
  }
  /* i行目か，その少し前の時刻．なければNaN */
  function near(i) {
    for (let k = i; k >= 0 && k > i - 200; k--) if (utcOf(k) !== null) return utcOf(k);
    return NaN;
  }

  const source = {
    kind: 'log', name, sim: isSim(text), speed: 1, state,
    onLines: () => {},
    async start() {
      if (!total) return { ok: false, error: `${name}は空` };
      stopped = false;
      source.resume();
      if (timer === null) timer = setInterval(source.tick, TICK);
      return { ok: true, error: '' };
    },
    async stop() {
      clearInterval(timer);
      timer = null;
      turn++;
      stopped = true;
      filling = state.playing = false;
      state.pos = next;
      return { ok: true, error: '' };
    },
    async send() { return { ok: false, error: '再生中は送れません' }; },
    pause() { state.playing = false; },
    resume() { state.playing = !stopped; before = now(); },
    step() {
      if (stopped || state.pos >= total) return;
      state.pos++;
      state.ended = state.pos === total;
      fill();
    },
    /* 戻り値は，流し直しが終わったら解決するPromise */
    async seek(ratio) {
      if (stopped) return;
      const pos = Math.round(Math.min(1, Math.max(0, +ratio || 0)) * total), from = back(pos);
      aim(from);
      state.pos = pos;
      state.ended = pos === total;
      const early = lines.slice(0, from).filter((x) => LASTING.test(x));
      if (early.length) hand(source, early, clock);
      await fill();
    },
    tick() {
      const at = now(), passed = Math.max(0, at - before);
      before = at;
      if (stopped || filling || !(state.playing || state.ended)) return;
      clock += state.ended ? passed : passed * source.speed;
      const my = turn;
      if (!give(total, clock) && my === turn) hand(source, [], clock);
    },
    async rows() {
      const rx = new UM.Rx({ maxRows: Infinity }), all = new Plan(utcOf, 0, 0);
      for (let i = 0; i < total; i++) {
        if (i && i % CHUNK === 0) await rest();
        rx.feed(lines[i], all.next());
      }
      return rx.rows;
    },
  };
  return source;
}

/* api.poll() を呼ぶただ1つの場所．行は，今の SRC.serial へ渡す（sink，opens，api は，そのための内側の約束） */
function poller(api, { now = () => performance.now() } = {}) {
  let timer = null, waiting = false, turn = 0, told = -Infinity; // toldは，自分で進めて渡した時計
  let last = { asked: 0, state: 'closed', opens: 0, port: null, baud: null, dropped: 0, error: '', now: now() }, seen = last.now; // 最後に読めた結果と，そのときの自分の時計
  /* 最後の結果のまま，時計と，補正データの古さだけを進めたもの */
  function still() {
    const passed = now() - seen, { corr } = last, older = (s) => (s == null ? s : s + passed / 1000);
    return { ...last, lines: [], t: [], rtcm: [], now: told = last.now + passed,
      corr: corr && { ...corr, age: older(corr.age), sent_age: older(corr.sent_age), rate: passed < UM.STALE ? corr.rate : 0 } };
  }
  function pass(p, to) {
    p = { ...p, now: Math.max(told, p.now) }; // 遅れて届いた返事で，時計を戻さない
    if (to === io.sink) safe(() => io.onStatus(p)); // 問い合わせている間に受信元が替わったら，前の接続の状態なので捨てる
    for (const [t, data] of p.rtcm || []) safe(() => io.onRtcm(RTCM.fromBase64(data), t));
    if (to && to === io.sink) safe(() => to(p));
  }
  const io = {
    api, sink: null,
    get opens() { return last.opens; },
    asked: 0, // 聞いた回数．結果の asked は，それが何回目に聞いたものか．前の結果で時計だけを進めたものは，前の回のまま
    onStatus: () => {}, onRtcm: () => {},
    start() {
      if (timer === null) timer = setInterval(() => (waiting && now() - seen >= LATE ? pass(still(), io.sink) : io.tick()), TICK);
    },
    stop() { clearInterval(timer); timer = null; turn++; },
    async tick() {
      if (waiting) return;
      waiting = true;
      const my = turn, to = io.sink, asked = ++io.asked;
      let p = null;
      try { p = await api.poll(); } catch { /* 下で，途切れたとみなす */ }
      waiting = false;
      if (my !== turn) return;
      if (p && p.ok !== false && Array.isArray(p.lines)) { last = p = { ...p, asked }; seen = now(); }
      else p = { ...still(), state: last.state === 'closed' ? 'closed' : 'lost', error: (p && p.error) || BROKEN };
      pass(p, to);
    },
  };
  return io;
}

/* 基板．行は poller から受け取る */
function serial(poller, port, baud) {
  let on = false, before = 0, closing = null; // beforeは，始める前に開いた回数
  const ask = async (name, ...args) => {
    try { const r = await poller.api[name](...args); return { ok: !!r.ok, error: r.error || '' }; } catch { return { ok: false, error: BROKEN }; }
  };
  /* 1回ぶんの行を，到着時刻ごとに渡す */
  function receive(p) {
    const lines = p.opens > before ? p.lines : []; // 始める前の接続の行は渡さない
    let t = null;
    for (let i = 0; i < lines.length && on; ) {
      const part = [];
      for (t = p.t[i]; i < lines.length && p.t[i] === t; i++) part.push(lines[i]);
      hand(source, part, t);
    }
    if (on && t !== p.now) hand(source, [], p.now);
  }
  function release() { on = false; if (poller.sink === receive) poller.sink = null; }
  const source = {
    kind: 'serial', name: port, sim: false,
    onLines: () => {},
    async start() {
      on = true;
      closing = null;
      before = poller.opens;
      poller.sink = receive;
      const r = await ask('open', port, baud);
      if (!r.ok) release();
      return r;
    },
    async stop() {
      if (on) { release(); closing = ask('close'); }
      return (await closing) || { ok: true, error: '' };
    },
    async send(text) { return on ? ask('write', text) : { ok: false, error: '未接続' }; },
  };
  return source;
}

const api = { demo, log, poller, serial };
if (typeof module !== 'undefined') module.exports = api; else root.SRC = api;
})(this);
