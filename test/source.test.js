// 受信元（ログ，poller，シリアル）の試験．約束の試験は contract/source.test.js．時刻の期待値は手計算
const { test, afterEach } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const U = require('../web/core.js');
const FILE = path.join(__dirname, '../web/source.js');
const SRC = require(FILE);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cpu = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; }; // このプロセスが計算に使った時間[ms]．混んだPCで順番を待たされた時間は入らない
const gga = (utc, alt = 61.8) => U.nmea(`GNGGA,${utc},4004.73879510,N,11614.19821957,E,1,28,0.7,${alt},M,-8.4923,M,,`);
const RMC = (utc) => U.nmea(`GNRMC,${utc},A,4004.73,N,11614.19,E,0.01,,271226,,,A,V`);
const GSV = U.nmea('GPGSV,1,1,01,05,45,120,40,1');
/* 14:00:00からのms → '140001.05' */
const at = (ms, from = 14 * 3600e3) => { const s = ((from + ms) / 1000) % 86400; return [s / 3600, (s / 60) % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join('') + (s % 60).toFixed(2).padStart(5, '0'); };
/* 失敗した試験のタイマーが残ると，全体が終わらなくなる */
const running = [];
const keep = (s) => { running.push(s); return s; };
afterEach(async () => { for (const s of running.splice(0)) await s.stop(); });
/* 渡された順の [行, t]．空の呼び出しは calls にだけ残る */
function watch(s) {
  const seen = [], calls = [];
  s.onLines = (lines, t) => { calls.push({ n: lines.length, t }); for (const l of lines) seen.push([l, t]); };
  return { seen, calls };
}
/* 手で進める時計つきのログ */
async function hand(text, name = 'a.log') {
  const c = { now: 1000 }, s = keep(SRC.log(text, name, { now: () => c.now })), w = watch(s);
  const r = await s.start();
  return { s, ...w, r, skip(ms) { c.now += ms; }, go(ms, step = 50) { for (const end = c.now + ms; c.now < end; ) { c.now += step; s.tick(); } } };
}
/* 例外の知らせを数えて，画面に出さない */
async function quiet(fn) {
  const old = console.error;
  let n = 0;
  console.error = () => { n++; };
  try { await fn(); } finally { console.error = old; }
  return n;
}
/* 行ごとの，最初の行からの時刻[ms] */
const offsets = async (lines) => {
  const h = await hand(lines.join('\n'));
  h.go(200000, 1000);
  await h.s.stop();
  A.deepEqual(h.seen.map((x) => x[0]), lines);
  return h.seen.map((x) => x[1] - h.seen[0][1]);
};
/* 20 Hzの測位と方位に，1 Hzの衛星がつく記録．途中の版と設定つき */
function flight(sec, { start = Date.UTC(2026, 11, 27, 23, 50), all = 0.05 } = {}) {
  const m = new U.Demo({ start }), out = [...m.command('VERSIONA'), ...m.command('CONFIG'), ...m.command('UNILOGLIST')];
  Object.assign(m.per, { GPGGA: all, UNIHEADINGA: all, GPGST: all, GPRMC: all });
  for (let i = 0; i < sec * 20; i++) out.push(...m.step(0.05));
  return out;
}
/* 画面に出るものを，時計の進み方によらない形にする */
function face(rx, t) {
  const last = rx.gga.t, series = (k) => rx.series(k).map(([x, v]) => [Math.round(x - last), v]);
  return { gga: [rx.gga.utc, rx.gga.alt, last - t], hdg: rx.hdg.hdg, utc: rx.utc(last), ver: rx.ver && rx.ver.fw, cfg: U.values(rx.cfg), live: rx.live('m', t).length, avg: rx.avg('s', t),
    hs: series('hdg'), alt: series('alt'), cm: series('cm'), pos: rx.pos.map((p) => [Math.round(p.t - last), p.lat]), raw: rx.raw.slice(-500).map((x) => x.text), rate: rx.rate('GNGGA', t) };
}

test('画面では，大域の名前 SRC を1つだけ出す', () => {
  const page = vm.createContext({});
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), page);
  A.deepEqual(Object.keys(page), ['SRC']);
  A.deepEqual(Object.keys(page.SRC), ['demo', 'log', 'poller', 'serial']);
});
test('demo：onLinesの例外で止まらない．onLinesの中で止めたら，そのあとは呼ばない', async () => {
  let now = 0, n = 0;
  const s = keep(SRC.demo({ now: () => now }));
  s.onLines = () => { if (++n < 5) throw new Error('x'); if (n === 8) s.stop(); };
  await s.start();
  now = 1000;
  A.equal(await quiet(() => s.tick()), 4);
  A.equal(n, 8);
});

/* ---- ログ：行の分け方 ---- */
test('ログの行：CRLF，LF，混ざったもの，空の行，改行のない最後の行', async () => {
  const a = [gga('140000.00'), GSV, gga('140001.00')];
  for (const text of [a.join('\r\n') + '\r\n', a.join('\n'), a.join('\n') + '\n', `\r\n${a[0]}\r\r\n\n\n${a[1]}\n${a[2]}\r`, `${a[0]}\n\r\n${a[1]}\r\n${a[2]}\n\r`]) {
    const h = await hand(text);
    h.go(2000);
    await h.s.stop();
    A.deepEqual(h.seen.map(([l]) => l.replace(/\r$/, '')), a);
    A.equal(h.s.state.total, 3);
  }
});
test('ログの行：途中で切れた最後の行は，エラー1件．途中から始まる最初の行は捨てる', async () => {
  const cut = gga('140001.00').slice(0, 40), h = await hand([gga('135959.00').slice(30), gga('140000.00'), cut].join('\r\n'));
  h.go(2000);
  A.deepEqual(h.seen.map((x) => x[0]), [gga('140000.00'), cut]);
  const rx = new U.Rx();
  h.seen.forEach(([l, t]) => rx.feed(l, t));
  A.deepEqual([rx.lines, rx.bad, rx.gga.utc], [2, 1, '140000.00']);
  await h.s.stop();
  // 改行の直後から始まる記録と，1行だけのファイルは，捨てない
  A.equal(SRC.log('\r\nabc\r\n$x\r\n', 'a').state.total, 2);
  A.equal(SRC.log('abc', 'a').state.total, 1);
});
test('空のファイル，改行だけのファイルは，理由を返して始めない', async () => {
  for (const text of ['', '\r\n\n\r\n', '\r']) {
    const h = await hand(text, 'empty.log');
    A.deepEqual(h.r, { ok: false, error: 'empty.logは空' });
    A.deepEqual({ ...h.s.state }, { pos: 0, total: 0, playing: false, ended: true });
    h.s.seek(0.5); h.s.step(); h.s.resume(); h.s.pause(); h.s.tick();
    A.deepEqual([await h.s.rows(), h.seen.length], [[], 0]);
    await h.s.stop();
  }
});
test('1行だけのファイル：流して終わり，あとは時計だけ', async () => {
  const h = await hand(gga('140000.00'));
  h.go(50);
  A.deepEqual([h.seen.length, h.s.state.pos, h.s.state.ended], [1, 1, true]);
  h.go(5000);
  A.equal(h.seen.length, 1);
  A.equal(h.calls.at(-1).t - h.seen[0][1], 5050);
  await h.s.stop();
});
test('UM982と関係のないファイル：最後まで流れ，偽の値が出ない', async () => {
  const png = fs.readFileSync(path.join(__dirname, '../docs/ui/mock.png'), 'latin1'), text = fs.readFileSync(path.join(__dirname, '../docs/UI.md'), 'latin1');
  for (const x of [png, text, 'x'.repeat(3e6), '$'.repeat(40000) + '\n' + '#,*'.repeat(9000), '\0'.repeat(1000)]) {
    const h = await hand(x), rx = new U.Rx(), from = cpu();
    A.equal(h.s.sim, false);
    h.go(h.s.state.total * 5 + 200, 1000);
    h.seen.forEach(([l, t]) => rx.feed(l, t));
    A.deepEqual([h.s.state.ended, rx.last, rx.gga, rx.hdg, (await h.s.rows()).length], [true, null, null, null, 0]);
    A.ok(cpu() - from < 5000);
    await h.s.stop();
  }
});

/* ---- ログ：時計 ---- */
test('流す時刻：0時またぎ，遅れて届いた行，途切れ，戻り', async () => {
  const G = (list) => offsets(list.map((x) => (x ? gga(x) : GSV)));
  A.deepEqual(await G(['235959.80', '', '235959.90', '000000.00', '', '000000.10']), [0, 0, 100, 200, 200, 300]);
  A.deepEqual(await G(['235959.90', '000000.10', '235959.95', '000000.20', '000001.00']), [0, 200, 200, 300, 1100]); // 0時のあとに，0時の前の行が遅れて届く
  A.deepEqual(await G(['235950.00', '000500.00', '000501.00']), [0, 3000, 4000]); // 0時をまたいで途切れた
  A.deepEqual(await G(['140000.00', '140003.00', '140006.01', '140007.01']), [0, 3000, 6000, 7000]); // 3秒ちょうどはそのまま，超えたら3秒
  A.deepEqual(await G(['140010.00', '140007.00', '140010.50']), [0, 0, 500]); // 3秒以内の戻りは，前と同時
  A.deepEqual(await G(['140010.00', '140006.99', '140007.99']), [0, 0, 1000]); // 3秒を超える戻りは，そこから数え直す
  A.deepEqual(await G(['200000.00', '080000.00', '080001.00']), [0, 0, 1000]); // ちょうど半日の戻りは，0時ではない
  A.deepEqual(await G(['200001.00', '080000.00', '080001.00']), [0, 3000, 4000]); // 半日より大きい戻りは，0時をまたいで途切れた
});
test('流す時刻：時刻の種類が混ざっても同じ．時刻のない行と，エラーの行は前と同時', async () => {
  // 週の7日目の23:59:59.9（UTC）＝GPS時刻で翌週の17.9秒．うるう秒18
  const head = (ms) => U.uni(`UNIHEADINGA,89,GPS,FINE,2251,${ms},0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5000,144.0000,1.0000,0.0000,0.2000,0.4000,"999",29,25,25,21,3,01,3,f3`);
  const bad = gga('140500.00').replace('4004', '4005'), unknown = U.uni('VERSIONA,98,GPS,UNKNOWN,1,711000,0,0,18,144;UM982,R4.10Build11826,-,-,-,2023/11/24');
  A.deepEqual(await offsets([gga('235959.90'), head(17900), RMC('235959.90'), bad, unknown, 'AAAA', head(18000), gga('000000.00'), head(18100)]), [0, 0, 0, 0, 0, 0, 100, 100, 200]);
});
test('流す時刻：時刻のない行が長く続いたあとも，ログの時刻と合う', async () => {
  // 201〜600行目の400行が5 msずつ＝2000 ms．次の行は5秒後なので，残りの3000 ms
  const a = await offsets([gga('140000.00'), ...Array(600).fill(GSV), gga('140005.00'), gga('140006.00')]);
  A.deepEqual([a[200], a[201], a[600], a[601], a[602]], [0, 5, 2000, 5000, 6000]);
  const c = await offsets([gga('140000.00'), ...Array(600).fill(GSV), gga('140002.50'), ...Array(600).fill(GSV), gga('140003.50'), gga('140005.00')]);
  A.deepEqual([c[601], c[1201], c[1202], c[1203]], [2500, 4500, 4500, 5000]); // 流しすぎた分は，あとの行で取り戻す
  // 200行までのまとまりが何度あっても，遅れない
  const b = await offsets(Array.from({ length: 10 }, (_, i) => [gga(`1400${String(i).padStart(2, '0')}.00`), ...Array(200).fill(GSV)]).flat());
  A.equal(b.at(-1), 9000);
});
test('1，2，5，10倍：20 Hzで，行の時刻と流れる速さが合い，遅れがたまらない', async () => {
  const text = flight(120).join('\r\n');
  for (const speed of [1, 2, 5, 10]) {
    const h = await hand(text), t0 = h.calls.length;
    h.s.speed = speed;
    let first = null, worst = 0;
    h.go(50);
    first = h.calls[t0].t;
    for (let real = 50; real < 9000; real += 50) {
      h.go(50);
      worst = Math.max(worst, Math.abs(h.seen.at(-1)[1] - first - (real + 50) * speed));
    }
    A.ok(worst <= 50, `${speed}倍 ${worst}`); // 20 Hzなので，最後の行は50 ms以内
    // 行の中の時刻の差と，tの差
    const timed = h.seen.map(([l, t]) => [U.lineTime(l), t]).filter(([u]) => u !== null);
    for (const [u, t] of timed.slice(1)) A.equal((u - timed[0][0] + 86400e3) % 86400e3, Math.round(t - timed[0][1]));
    A.ok(h.calls.every((c, i) => !i || c.t >= h.calls[i - 1].t));
    await h.s.stop();
  }
});
test('本物のタイマーで10倍：重い受け手でも，流れる速さは10倍のまま', async () => {
  const s = keep(SRC.log(flight(600).join('\n'), 'a.log')), rx = new U.Rx(); // 測っている間に終わらない長さ
  let t = null, first = null, caught = false;
  s.onLines = (lines, x) => { first ??= x; t = x; caught = !lines.length; for (const l of lines) rx.feed(l, x); for (const end = performance.now() + (lines.length ? 2 : 0); performance.now() < end; ); };
  const early = performance.now();
  await s.start();
  const late = performance.now();
  s.speed = 10;
  await sleep(1500);
  const least = performance.now() - late;
  do s.tick(); while (!caught); // 混んだPCで呼ばれる間があくと，1回（2000行まで）では追いつかない
  const most = performance.now() - early;
  await s.stop();
  first -= 5; // 1行目は時刻のない返事なので，始めてから5 ms後
  A.ok(t - first >= least * 10 - 1 && t - first <= most * 10 + 1, `${least * 10} ${t - first} ${most * 10}`);
});
test('呼ばれる間が大きくあいても，続けて流すのは2000行までで，あとで追いつく', async () => {
  const h = await hand(flight(120).join('\n'));
  h.go(60000, 60000); // 1分の無音のあとの1回
  A.equal(h.seen.length, 2000);
  let n = 1;
  for (; h.seen.at(-1)[1] < h.calls[0].t + 59900; n++) h.go(50);
  A.ok(n < 10, String(n));
  h.go(50);
  A.ok(h.calls.at(-1).t - h.seen.at(-1)[1] <= 50);
  await h.s.stop();
});
test('終わったあと：止めていても10倍でも，時計だけが実時間で進む．戻せば，また流れる', async () => {
  const h = await hand([gga('140000.00'), gga('140001.00')].join('\n'));
  h.s.speed = 10;
  h.go(200);
  A.equal(h.s.state.ended, true);
  h.s.pause();
  const t = h.calls.at(-1).t, n = h.seen.length;
  h.go(3000);
  A.deepEqual([h.calls.at(-1).t - t, h.seen.length], [3000, n]);
  h.s.step(); // もう行がない
  A.deepEqual([h.s.state.pos, h.seen.length], [2, n]);
  h.s.seek(0);
  A.deepEqual({ ...h.s.state }, { pos: 0, total: 2, playing: false, ended: false });
  const paused = h.calls.length;
  h.go(500);
  A.equal(h.calls.length, paused);
  h.s.resume();
  h.go(50);
  A.equal(h.seen.at(-1)[0], gga('140000.00'));
  A.ok(h.seen.at(-1)[1] >= t + 3000); // 時計は戻らない
  await h.s.stop();
});
test('一時停止の間の時間は，再開したときに流れない．1行送りは，次の行の時刻まで進める', async () => {
  const h = await hand([gga('140000.00'), GSV, gga('140001.00'), gga('140002.00')].join('\n'));
  h.go(500);
  h.s.pause();
  const t = h.calls.at(-1).t;
  h.go(60000, 60000);
  h.skip(60000);
  h.s.step();
  A.deepEqual(h.seen.at(-1), [gga('140001.00'), h.seen[0][1] + 1000]);
  h.s.resume();
  h.go(50);
  A.ok(h.calls.at(-1).t - t <= 600);
  h.go(800);
  A.equal(h.seen.length, 3);
  h.s.pause();
  h.skip(60000);
  h.s.resume();
  h.go(50);
  A.equal(h.seen.length, 3);
  h.go(100);
  A.equal(h.seen.length, 4);
  await h.s.stop();
});

/* ---- ログ：位置 ---- */
test('位置を移した画面は，そこまで流したときと同じ（3万行まで）', async () => {
  const lines = flight(100), text = lines.join('\r\n');
  A.ok(lines.length > 8000 && lines.length < 30000);
  for (const ratio of [0.003, 0.37, 0.8, 1]) {
    const a = await hand(text), b = await hand(text), x = new U.Rx(), y = new U.Rx();
    b.s.speed = 10;
    await a.s.seek(ratio);
    const pos = a.s.state.pos;
    A.equal(pos, Math.round(ratio * lines.length));
    a.seen.forEach(([l, t]) => x.feed(l, t));
    while (b.s.state.pos < pos) b.go(50);
    b.seen.slice(0, pos).forEach(([l, t]) => y.feed(l, t));
    A.deepEqual(face(x, a.seen.at(-1)[1]), face(y, b.seen[pos - 1][1]));
    A.deepEqual([x.lines, x.bad], [y.lines, y.bad]);
    await a.s.stop(); await b.s.stop();
  }
});
test('長い記録：グラフの600秒，版，設定がそろう．tは戻らない．止まる時間が短い', async () => {
  const lines = flight(1800), text = lines.join('\r\n');
  A.ok(lines.length > 150000);
  let gap = 0, last = cpu();
  const timer = setInterval(() => { const n = cpu(); gap = Math.max(gap, n - last); last = n; }, 1);
  const s = keep(SRC.log(text, 'a.log', { now: () => Math.floor(performance.now()) })), all = new U.Rx(), marks = {}; // 端数があると，ちょうど600秒前の点が丸めで抜ける
  let rx, prev = -Infinity;
  await sleep(5); gap = 0;
  s.onLines = (part, t) => { A.ok(t >= prev, 'tが戻った'); prev = t; for (const l of part) rx.feed(l, t); };
  try {
    // はじめから全部流したときの画面．時刻は20 Hzの刻みから別に作る
    let t = 0, u = null;
    lines.forEach((l, i) => {
      const v = U.lineTime(l);
      if (v !== null) { if (u !== null) t += (v - u + 86400e3) % 86400e3; u = v; }
      all.feed(l, t);
      if (i + 1 === Math.round(0.7 * lines.length) || i + 1 === lines.length) marks[i + 1] = face(all, t);
    });
    await sleep(5); gap = 0;
    for (const ratio of [1, 0.7]) {
      rx = new U.Rx();
      const done = s.seek(ratio);
      A.equal(s.state.pos, Math.round(ratio * lines.length)); // 位置はすぐ変わる
      s.tick(); // 流し直しの間は，進まない
      A.equal(s.state.pos, Math.round(ratio * lines.length));
      await done;
      A.ok(rx.lines < 90000, String(rx.lines)); // 全部は流し直さない
      A.ok(rx.series('hdg').length > 11900);
      const x = face(rx, prev), y = marks[s.state.pos];
      for (const k of Object.keys(y)) A.deepEqual(x[k], y[k], k);
    }
    A.ok(gap < 500, `止まった時間 ${gap}`);
    let turns = 0;
    const count = setInterval(() => turns++, 1), rows = await s.rows();
    clearInterval(count);
    A.ok(turns > 20, `書き出しの間に動けた回数 ${turns}`);
    A.equal(rows.length, 1800 * 20);
    A.deepEqual([rows[0].utc, rows.at(-1).utc], [85800050, 1200000]); // 23:50:00.05から，0時をまたいで00:20:00
    A.ok(rows.every((r) => r.q === 1 && r.hdg > 0 && r.sn > 0 && r.v >= 0));
    A.ok(gap < 500, `止まった時間 ${gap}`);
  } finally { clearInterval(timer); await s.stop(); }
});
test('1 Hzの長い記録：散らばりの3600点がそろうまで戻る', async () => {
  const h = await hand(Array.from({ length: 9000 }, (_, i) => gga(at(i * 1000))).join('\n')), rx = new U.Rx();
  await h.s.seek(1);
  h.seen.forEach(([l, t]) => rx.feed(l, t));
  A.deepEqual([rx.pos.length, rx.pos.at(-1).t - rx.pos[0].t, rx.lines], [3600, 3599000, 9000]);
  await h.s.stop();
});
test('流し直しの途中：1行送り，移し直し，停止', async () => {
  const lines = flight(300), h = await hand(lines.join('\n')), N = lines.length;
  const a = h.s.seek(0.5);
  A.equal(h.seen.length, 2000); // まだ途中
  h.go(200); // 終わるまで，時計は進めない
  A.equal(h.seen.length, 2000);
  h.s.pause();
  h.s.step();
  A.equal(h.s.state.pos, Math.round(N / 2) + 1);
  await a;
  for (; h.seen.length < h.s.state.pos; ) await sleep(1);
  A.deepEqual(h.seen.map((x) => x[0]), lines.slice(0, Math.round(N / 2) + 1)); // 抜けも重なりもない
  A.ok(h.calls.every((c, i) => !i || c.t >= h.calls[i - 1].t));
  h.seen.length = 0;
  h.s.seek(0.9);
  const b = h.s.seek(0.4); // 前の流し直しはやめる
  h.seen.splice(0, h.seen.length - 2000);
  await b;
  await sleep(20);
  A.deepEqual(h.seen.map((x) => x[0]), lines.slice(0, Math.round(N * 0.4)));
  h.s.seek(1);
  await h.s.stop();
  const n = h.calls.length;
  await sleep(50);
  h.s.tick(); h.s.step(); h.s.resume(); await h.s.seek(0.2); h.go(1000);
  A.equal(h.calls.length, n);
});
test('位置の移動は，範囲の外でも，数でなくても，落ちない', async () => {
  const h = await hand([gga('140000.00'), gga('140001.00')].join('\n'));
  for (const [ratio, pos] of [[-1, 0], [2, 2], [NaN, 0], [0.5, 1]]) { await h.s.seek(ratio); A.equal(h.s.state.pos, pos); }
  await h.s.stop();
});
test('ログ：onLinesの例外で止まらない．行は1回ずつ．onLinesの中で止めたら，そのあとは呼ばない', async () => {
  const lines = Array.from({ length: 20 }, (_, i) => gga(at(i * 50)));
  const h = await hand(lines.join('\n')), got = [];
  h.s.onLines = (l) => { got.push(...l); throw new Error('x'); };
  A.ok(await quiet(() => h.go(2000)) > 20);
  A.deepEqual([got, h.s.state.ended], [lines, true]);
  await h.s.stop();
  const k = await hand(lines.join('\n'));
  let n = 0;
  k.s.onLines = (l) => { n += l.length; if (n === 3) k.s.stop(); };
  k.go(2000, 1000);
  await sleep(80);
  A.deepEqual([n, k.s.state.playing], [3, false]);
});
test('rows()：再生中でも，途中から書き出しても同じ．0時をまたいでも，1行ずつ', async () => {
  const lines = flight(20, { start: Date.UTC(2026, 11, 27, 23, 59, 50) }), h = await hand(lines.join('\n'));
  h.go(3000);
  const pos = h.s.state.pos, job = h.s.rows();
  h.go(1000);
  const rows = await job, again = await h.s.rows();
  A.deepEqual(rows, again);
  A.deepEqual([rows.length, rows[0].utc, rows[199].utc, rows.at(-1).utc], [400, 86390050, 0, 10000]);
  A.ok(h.s.state.pos > pos);
  await h.s.stop();
});
test('擬似UM982の版：化けた版の行では，偽データとしない', () => {
  const v = U.uni('VERSIONA,89,GPS,FINE,2251,168052600,0,0,18,11;UM982,SIM-ESP32,-,-,-,2026/12/27');
  const sim = (...l) => SRC.log(l.join('\r\n'), 'a').sim;
  A.deepEqual([sim(gga('140000.00'), 'zz' + v), sim(gga('140000.00'), v.replace('ESP32', 'ESP33')), sim('$command,VERSIONA,response: OK*XX', '#VERSIONA')], [true, false, false]);
});

/* ---- poller とシリアル ---- */
const idle = { state: 'open', opens: 1, port: 'COM3', baud: 115200, lines: [], t: [], now: 1000, dropped: 0, error: '', rec: { on: false, path: '', bytes: 0 }, corr: { state: 'closed', error: '' }, rtcm: [] };
/* 返事を手で返す api */
function board() {
  const b = { log: [], waiting: [], answer(p) { b.waiting.shift()(p); return sleep(0); } }, OK = { ok: true, error: '' };
  b.poll = () => new Promise((r) => b.waiting.push(r));
  b.open = async (...a) => { b.log.push(['open', ...a]); return { ...OK, baud: 115200 }; };
  b.close = async () => { b.log.push(['close']); return OK; };
  b.write = async (x) => { b.log.push(['write', x]); return OK; };
  return b;
}
async function wire(now = () => 0) {
  const b = board(), io = keep(SRC.poller(b, { now })), seen = [];
  io.onStatus = (p) => seen.push(`${p.state} ${p.opens}`);
  const plug = (name) => { const s = SRC.serial(io, name, 115200); s.onLines = (lines, t) => { if (lines.length) seen.push(`${name} ${lines} ${t}`); }; return s; };
  const poll = async (p) => { const done = io.tick(); await b.answer({ ...idle, ...p }); await done; };
  return { b, io, seen, plug, poll };
}
test('シリアル：開き直しの前の行は，前のopensのまま渡し，後の行と混ぜない', async () => {
  const { seen, plug, poll } = await wire(), s = plug('COM3');
  await poll({ state: 'closed', opens: 0 });
  await s.start();
  await poll({ state: 'opening', opens: 0 });
  await poll({ opens: 1, lines: ['a'], t: [10] });
  await poll({ state: 'lost', opens: 1, lines: ['b'], t: [20] });
  await poll({ opens: 2, lines: ['c'], t: [30] });
  A.deepEqual(seen, ['closed 0', 'opening 0', 'open 1', 'COM3 a 10', 'lost 1', 'COM3 b 20', 'open 2', 'COM3 c 30']);
});
test('シリアル：始める前に問い合わせた結果は，知らない間に開き直していた前の接続のものでも，渡さない', async () => {
  const { b, io, seen, plug, poll } = await wire(), one = plug('COM3'), two = plug('COM5');
  await one.start();
  await poll({ opens: 3, lines: ['a'], t: [10] });
  const late = io.tick(); // COM3への問い合わせ中に，受信元を替える
  await one.stop();
  await two.start();
  await b.answer({ ...idle, opens: 4, lines: ['COM3の行'], t: [20], rtcm: [[25, '0w==']] });
  await late;
  await poll({ state: 'opening', port: 'COM5', opens: 4 });
  await poll({ port: 'COM5', opens: 5, lines: ['b'], t: [40] });
  A.deepEqual(seen, ['open 3', 'COM3 a 10', 'opening 4', 'open 5', 'COM5 b 40']);
  A.deepEqual(b.log, [['open', 'COM3', 115200], ['close'], ['open', 'COM5', 115200]]);
});
test('シリアル：止めたあと，問い合わせ中だった行を渡さない．命令も送らない．onLinesの中で止めても同じ', async () => {
  const { b, io, seen, plug, poll } = await wire(), s = plug('COM3');
  A.deepEqual(await s.send('MODE'), { ok: false, error: '未接続' });
  await s.stop(); // 始める前．ほかの接続を閉じない
  A.deepEqual(b.log, []);
  await s.start();
  const late = io.tick();
  await Promise.all([s.stop(), s.stop()]);
  await b.answer({ ...idle, lines: ['a'], t: [10] });
  await late;
  A.equal((await s.send('MODE')).ok, false);
  A.deepEqual([seen, b.log], [[], [['open', 'COM3', 115200], ['close']]]);
  const got = [], k = plug('COM3');
  k.onLines = (l) => { got.push(...l, l.length); k.stop(); };
  await k.start();
  await poll({ opens: 2, lines: ['a', 'a2', 'b', 'c'], t: [1, 1, 2, 3] });
  A.deepEqual(got, ['a', 'a2', 2]);
});
test('シリアル：判定中にやめる，開けない，例外', async () => {
  const { b, io, seen, plug, poll } = await wire(), s = plug('COM3');
  let give;
  b.open = () => new Promise((r) => { give = r; });
  b.close = async () => { b.log.push(['close']); give({ ok: false, baud: null, error: '' }); return { ok: true, error: '' }; };
  const opened = s.start();
  await s.stop();
  A.deepEqual([await opened, b.log], [{ ok: false, error: '' }, [['close']]]);
  b.open = () => { throw new Error('x'); };
  const r = await plug('COM3').start();
  A.deepEqual([r.ok, r.error], [false, '内部の通信エラー']);
  await poll({ opens: 1, lines: ['a'], t: [10] }); // 開けなかった受信元には渡らない
  A.deepEqual([seen, io.sink], [['open 1'], null]);
  const t = plug('COM3');
  b.open = async () => ({ ok: true, error: '' });
  await t.start();
  b.write = async () => { throw new Error('x'); };
  b.close = async () => { throw new Error('x'); };
  A.deepEqual(await t.send('MODE'), { ok: false, error: '内部の通信エラー' });
  await t.stop();
});
test('poller：受け取る側の例外と，読めない写しで，止まらない', async () => {
  const { io, plug, poll } = await wire(), s = plug('COM3'), got = [];
  await s.start();
  io.onStatus = () => { throw new Error('x'); };
  io.onRtcm = (b, t) => { got.push([...b, t]); throw new Error('x'); };
  s.onLines = (l, t) => { got.push([...l, t]); throw new Error('x'); };
  const p = { lines: ['a', 'b'], t: [10, 20], now: 30, rtcm: [[5, '!'], [6, '0w==']] };
  A.equal(await quiet(async () => { await poll(p); await poll({ ...p, now: 40 }); }), 2 * 6);
  A.deepEqual(got, [[0xd3, 6], ['a', 10], ['b', 20], [30], [0xd3, 6], ['a', 10], ['b', 20], [40]]);
});
test('poller：失敗しても次から続く．1度も読めていなければ未接続のまま．おかしな返事も失敗とみなす', async () => {
  let now = 0;
  const { b, io, poll } = await wire(() => now), seen = [];
  io.onStatus = (p) => seen.push([p.state, p.opens, p.now, p.lines.length, p.rtcm.length, p.error]);
  const wrong = async (p) => { const done = io.tick(); await b.answer(p); await done; };
  await wrong({ ok: false, error: '未実装' });
  now = 100;
  await poll({ now: 9000, lines: ['a'], t: [8990], rtcm: [[1, '0w==']] });
  now = 300;
  for (const p of [undefined, null, {}, { ...idle, ok: false, lines: ['b'], t: [1] }]) await wrong(p);
  b.poll = () => { throw new Error('x'); };
  now = 400;
  await io.tick();
  b.poll = async () => ({ ...idle, now: 9350 });
  now = 450;
  await io.tick();
  const lost = ['lost', 1, 9200, 0, 0, '内部の通信エラー'];
  A.deepEqual(seen, [['closed', 0, 0, 0, 0, '未実装'], ['open', 1, 9000, 1, 1, ''], lost, lost, lost, lost, ['lost', 1, 9300, 0, 0, '内部の通信エラー'], ['open', 1, 9350, 0, 0, '']]);
});
test('poller：返事が遅い間も，時計は進む．遅れて届いた返事で，時計が戻らない', async () => {
  const b = board(), io = keep(SRC.poller(b)), s = SRC.serial(io, 'COM3', 115200), calls = [], status = [];
  io.onStatus = (p) => status.push([p.state, p.now]);
  s.onLines = (lines, t) => calls.push([lines.length, t]);
  await s.start();
  io.start();
  try {
    await sleep(80);
    const from = performance.now();
    await b.answer({ ...idle, now: 5000 });
    A.deepEqual(calls, [[0, 5000]]);
    await sleep(1100); // 返事が来ない
    A.equal(b.waiting.length, 1); // 重ねて問い合わせない
    const slow = calls.at(-1)[1], passed = performance.now() - from; // passedは，ふつうは約1100 ms
    A.ok(slow > 5800 && slow <= 5000 + passed, `${slow} ${passed}`);
    A.deepEqual(status.at(-1), ['open', slow]);
    A.ok(calls.every((c, i) => !i || c[1] >= calls[i - 1][1]));
    await b.answer({ ...idle, now: 5060, lines: ['a'], t: [5050] }); // 返事を作ったあとに，届くのが遅れた
    A.deepEqual(calls.slice(-2), [[1, 5050], [0, calls.at(-1)[1]]]);
    A.ok(calls.at(-1)[1] >= slow);
    await sleep(80);
    A.equal(b.waiting.length, 1); // 次を問い合わせている
    io.stop();
    const n = status.length;
    await b.answer({ ...idle, now: 9000 });
    A.equal(status.length, n);
  } finally { io.stop(); }
});
test('ログとデモのstop()も，シリアルと同じ形を返す．始めていなくても，2回呼んでも', async () => {
  for (const s of [keep(SRC.log(gga('140000.00'), 'a.log')), keep(SRC.demo())]) {
    const got = [await s.stop()];
    await s.start();
    got.push(await s.stop(), await s.stop());
    A.deepEqual(got, [1, 2, 3].map(() => ({ ok: true, error: '' })), s.kind);
  }
});
test('シリアル：閉じられなかった理由を，stop()が返す．2回目は聞き直さない', async () => {
  for (const [close, want] of [[async () => ({ ok: false, error: '閉じられません' }), { ok: false, error: '閉じられません' }], [async () => ({ ok: true, error: '' }), { ok: true, error: '' }],
    [async () => { throw new Error('x'); }, { ok: false, error: '内部の通信エラー' }]]) {
    let n = 0;
    const io = keep(SRC.poller({ open: async () => ({ ok: true, baud: 115200, error: '' }), close: () => { n++; return close(); }, poll: async () => idle })), s = SRC.serial(io, 'COM3', 115200);
    A.deepEqual(await s.stop(), { ok: true, error: '' }); // 始めていない
    await s.start();
    A.deepEqual([await s.stop(), await s.stop(), n], [want, want, 1]);
  }
});
test('poller：start()を2回呼んでも1つ．stop()のあと，また始められる', async () => {
  let n = 0;
  const io = keep(SRC.poller({ poll: async () => { n++; return idle; } }));
  io.start(); io.start();
  await sleep(210);
  io.stop();
  const first = n;
  A.ok(first >= 1 && first <= 5, String(first));
  await sleep(100);
  A.equal(n, first);
  io.start();
  await sleep(120);
  io.stop();
  A.ok(n > first);
});
/* 段階5で見つけた：0x0Dが続くファイルで，長さの2乗の時間がかかっていた（5万個で約1.2秒，10万個で約4.4秒） */
test('ログ：改行のないCRが続いても，大きさに比例した時間で開く', () => {
  const text = `${gga('140000.00')}\r\n${'\r'.repeat(1e5)}x\r\n${'\r'.repeat(1e5)}${gga('140001.00')}\r\r\n\r\r\n${gga('140002.00')}\r`, t0 = cpu(), s = SRC.log(text, 'a');
  A.equal(s.state.total, 4); // 空の行は数えない
  A.ok(cpu() - t0 < 1000, `${Math.round(cpu() - t0)} ms`);
});
test('poller：PCの返事が途切れている間は，補正データの古さも進め，3秒で速さを0にする', async () => {
  let ms = 0;
  const { io, b, poll } = await wire(() => ms), seen = [], corr = { state: 'open', kind: 'ntrip', bytes: 9000, sent: 9000, rate: 575, age: 0.2, sent_age: 0.3, error: '' };
  io.onStatus = (p) => seen.push([p.state, p.corr.state, p.corr.bytes, p.corr.rate, +p.corr.age?.toFixed(3), +p.corr.sent_age?.toFixed(3)]);
  await poll({ corr });
  A.deepEqual(seen.pop(), ['open', 'open', 9000, 575, 0.2, 0.3]);
  b.poll = async () => { throw new Error('切れた'); };
  const fail = async (at) => { ms = at; await io.tick(); return seen.pop(); };
  A.deepEqual(await fail(2900), ['lost', 'open', 9000, 575, 3.1, 3.2]);
  A.deepEqual(await fail(3000), ['lost', 'open', 9000, 0, 3.2, 3.3]);
  A.deepEqual(await fail(12000), ['lost', 'open', 9000, 0, 12.2, 12.3]);
  b.poll = async () => ({ ...idle, now: 13000, corr: { ...corr, age: null, sent_age: null } }); // まだ1度も届いていない
  await fail(13000);
  b.poll = async () => { throw new Error('切れた'); };
  ms = 17000;
  let last;
  io.onStatus = (p) => { last = p.corr; };
  await io.tick();
  A.deepEqual([last.age, last.sent_age, last.rate], [null, null, 0]); // ないものは，ないまま
});
