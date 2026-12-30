/* 画面の中に仕掛けて，poll() の時刻，行が届いた時刻，画面に出た時刻を残す．本体は変えず，画面が呼ぶ api.poll だけを包む

     const spy = await watch(exe);                 つないだあとに1回．画面を読み直したら，もう一度
     const { all, trip } = await spy.read(ms, ms)  その間（Date.now() の時刻）の集計
     steady('題', all)                              合否の線．99%が250 ms以下で，最大が1000 ms未満

   合否の線は，測る前に決めたもの（段階4の覚え書きの項目2）．間引かれると，1000 msか60 sになる．
   落ちたら，失敗の文を次の順に見る
     最大が1000 msか60 sの近くで，往復は短い       間引き．起動引数が効いていない
     往復の99%や最大も同じくらい長い               画面かPythonの側が忙しい．ほかの場面の負荷なら，名前を .alone.js にして，それだけで動かす
     同じときの試験の側の遅れも，同じくらい長い     PC全体が止まっていた */
'use strict';
const A = require('node:assert/strict');
const TEN = ['GPGGA 0.1', 'UNIHEADINGA 0.1', 'GPRMC 1', 'GPGST 1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1']; // 位置と方位を10 Hzで

/* 画面の中で動く */
function plant() {
  const { api } = APP, real = api.poll, at = () => performance.timeOrigin + performance.now();
  const log = window.spy = { calls: [], backs: [], arrived: [], drawn: [], sizes: [], seen: [[at(), document.visibilityState]] };
  api.poll = async () => {
    const i = log.calls.push(at()) - 1, p = await real();
    log.backs[i] = at();
    log.sizes[i] = (p.lines || []).length;
    (p.lines || []).forEach((line, k) => { if (line.slice(3, 7) === 'GGA,') log.arrived.push([log.backs[i], line.split(',')[1], p.t[k]]); });
    return p;
  };
  document.addEventListener('visibilitychange', () => log.seen.push([at(), document.visibilityState]));
  const cell = document.querySelector('#nav [data-help="nav.utc"] td'); // 測位の枠のUTC．GGAが届くたびに変わる
  if (cell) new MutationObserver(() => log.drawn.push([at(), cell.textContent.replaceAll(':', '')])).observe(cell, { childList: true, characterData: true, subtree: true });
}

const sorted = (a) => [...a].sort((x, y) => x - y);
const at = (a, p) => a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))];
const ms = (x) => (x == null ? null : Math.round(x * 10) / 10);
/* 数の列のまとめ */
const summary = (list) => { const a = sorted(list); return { 回数: a.length, 中央: ms(at(a, 50)), '99%': ms(at(a, 99)), 最大: ms(a.at(-1)) }; };
/* fromからtoまでの間隔．最初の1回までと，最後の1回からも入れる．途中で呼ばれなくなったことを見落とさないため．
   stalls は，試験の側の [いつから, 遅れ]．一番長い間と重なるものを並べる．どちらも止まっていれば，間引きではなく，PCの側の事情 */
function gaps(times, from, to, stalls) {
  const inside = [from, ...times.filter((t) => t >= from && t <= to), to], list = inside.slice(1).map((t, i) => t - inside[i]);
  const worst = list.indexOf(Math.max(...list)), when = (t) => `はじめから${((t - from) / 1000).toFixed(1)}秒`;
  const late = stalls.filter(([t]) => t >= from && t <= to), most = late.reduce((a, b) => (b[1] > a[1] ? b : a), [from, 0]);
  const same = late.filter(([t, x]) => t < inside[worst + 1] && t + 50 + x > inside[worst]);
  return { ...summary(list), 一番長い間: when(inside[worst]), 同じときの試験の側の遅れ: Math.max(0, ...same.map(([, x]) => x)), 試験の側の遅れの最大: `${most[1]}（${when(most[0])}）` };
}

async function watch(exe) {
  await exe.page.evaluate(plant);
  // 試験の側が同じころに止まっていなかったか．PC全体が重いだけのときと区別するため
  const stalls = [];
  let last = Date.now();
  const timer = setInterval(() => { const now = Date.now(); stalls.push([last, now - last - 50]); last = now; }, 50);
  timer.unref();
  return {
    async read(from, to = Date.now()) {
      const log = await exe.page.evaluate(() => window.spy), inside = (t) => t >= from && t <= to;
      const trip = summary(log.backs.map((t, k) => t - log.calls[k]).filter((x, k) => log.backs[k] && inside(log.calls[k])));
      return { log, trip, all: { ...gaps(log.calls, from, to, stalls), '往復の99%': trip['99%'], 往復の最大: trip.最大 } };
    },
    stop: () => clearInterval(timer),
  };
}
/* 合否の線 */
function steady(title, got) {
  A.ok(got.回数 > 1 && got['99%'] <= 250 && got.最大 < 1000, `poll() の間隔が線に届かない（99%が250 ms以下，最大が1000 ms未満）\n${JSON.stringify(got)}\n${title}`);
}

/* 台の時計（board.when() の時計）から，画面の時計（Date.now() と同じ起点）へ足す数．往復の一番短かった回で決める */
async function clocks(exe, times = 25) {
  const one = async (read) => {
    let best = Infinity, diff = 0;
    for (let i = 0; i < times; i++) {
      const a = performance.now(), got = await read(), b = performance.now();
      if (b - a < best) { best = b - a; diff = got - (a + b) / 2; }
    }
    return [diff, best];
  };
  const [rig, r1] = await one(() => exe.rig('clock')), [page, r2] = await one(() => exe.page.evaluate(() => performance.timeOrigin + performance.now()));
  return { add: page - rig, 誤差: ms((r1 + r2) / 2) };
}
/* 基板がGGAを出した時刻．{UTCの文字: 台の時計のms}．切ったあとに呼ぶ．流れている間は，文字列と時刻の読み取りがずれる */
async function sent(board) {
  const when = await board.when(), said = await board.said();
  A.equal((await board.when()).length, when.length, 'まだ流れている');
  const total = when.reduce((sum, [, n]) => sum + n, 0), out = {};
  let k = 0, passed = 0, place = total - said.length; // saidは終わりの約2 MBだけ
  for (const line of said.split('\n')) {
    place += line.length + 1;
    if (!line.endsWith('\r') || line.slice(3, 7) !== 'GGA,') continue;
    while (k < when.length && passed + when[k][1] < place) passed += when[k++][1];
    if (k < when.length) out[line.split(',')[1]] = when[k][0];
  }
  return out;
}

module.exports = { TEN, watch, steady, clocks, sent, summary };
