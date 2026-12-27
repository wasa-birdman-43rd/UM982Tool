/* 受信元．デモ，ログ，シリアルを同じ形で扱う．約束は docs/CONTRACT.md の第5節．
   動くのはデモだけ．log，poller，serialは形だけの骨組みで，中身は段階2で結合の担当が作る */
(function (root) {
'use strict';
const UM = typeof module !== 'undefined' ? require('./core.js') : root.UM;
const TICK = 50; // ms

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
    async stop() { clearInterval(timer); timer = null; waiting = []; },
    async send(text) {
      if (timer === null) return { ok: false, error: '接続していません' };
      waiting.push(...machine.command(text));
      return { ok: true, error: '' };
    },
    tick() {
      // 裏に回って呼ばれる間があいても，50 msずつ進める
      for (const end = now(); t + TICK <= end; ) {
        t += TICK;
        const lines = [...waiting, ...machine.step(TICK / 1000)];
        waiting = [];
        source.onLines(lines, t);
      }
    },
  };
  return source;
}

/* 保存した受信文字列の再生 */
function log(text, name, { now = () => performance.now() } = {}) {
  return {
    kind: 'log', name, sim: false, speed: 1, state: { pos: 0, total: 0, playing: false, ended: true },
    onLines: () => {},
    async start() { return { ok: false, error: '未実装' }; },
    async stop() {},
    async send() { return { ok: false, error: '再生中は送れません' }; },
    pause() {}, resume() {}, step() {}, seek(ratio) {}, tick() {},
    async rows() { return []; },
  };
}

/* api.poll() を呼ぶただ1つの場所．行は，今の SRC.serial へ渡す */
function poller(api, { now = () => performance.now() } = {}) {
  return { onStatus: () => {}, onRtcm: () => {}, start() {}, stop() {}, async tick() {} };
}

/* 基板．行は poller から受け取る */
function serial(poller, port, baud) {
  return {
    kind: 'serial', name: port, sim: false,
    onLines: () => {},
    async start() { return { ok: false, error: '未実装' }; },
    async stop() {},
    async send(text) { return { ok: false, error: '未実装' }; },
  };
}

const api = { demo, log, poller, serial };
if (typeof module !== 'undefined') module.exports = api; else root.SRC = api;
})(this);
