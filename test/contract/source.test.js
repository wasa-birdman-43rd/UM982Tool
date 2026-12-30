// source.js の約束（docs/CONTRACT.md 第5節）
const { test } = require('node:test');
const A = require('node:assert/strict');
const U = require('../../web/core.js');
const SRC = require('../../web/source.js');

/* 手で進める時計と，onLinesの記録 */
function watch(source) {
  const calls = [];
  source.onLines = (lines, t) => calls.push({ t, lines: [...lines] });
  return calls;
}
const START = Date.UTC(2026, 11, 27, 3);

test('demo：形と，50 msごとの呼び出し', async () => {
  let now = 1000;
  const s = SRC.demo({ now: () => now, start: START }), calls = watch(s);
  A.deepEqual([s.kind, typeof s.name, s.sim], ['demo', 'string', true]);
  A.equal((await s.send('VERSIONA')).ok, false); // つなぐ前
  A.deepEqual(await s.start(), { ok: true, error: '' });
  try {
    now += 1000;
    s.tick();
    A.deepEqual(calls.map((c) => c.t), Array.from({ length: 20 }, (_, i) => 1050 + i * 50));
    A.ok(calls.some((c) => c.lines.length === 0), '行が0本でも呼ぶ');
    A.deepEqual(await s.send('MODE'), { ok: true, error: '' });
    now += 50;
    s.tick();
    A.equal(calls.at(-1).lines[0], '$command,MODE,response: OK*5D');
    now += 9000;
    s.tick();
    const rx = new U.Rx();
    calls.forEach((c) => c.lines.forEach((l) => rx.feed(l, c.t)));
    A.equal(U.diagnose(rx, { now: calls.at(-1).t, state: 'open' }).map((x) => x.st).join(' '), 'ok ok ok ok ok off');
  } finally { await s.stop(); }
});
/* 300 ms待つ．混んだPCでは，その間に自分のタイマーが2回動かないことがあるので，2回になるまで繰り返す．返すのは，50 msごとのタイマーが動ける回数の上限 */
async function turns(count) {
  const from = performance.now();
  do await new Promise((r) => setTimeout(r, 300)); while (count() < 2 && performance.now() - from < 10000);
  return (performance.now() - from) / 50 + 2;
}
test('demo：start()のあとは自分で進み，stop()で止まる', async () => {
  const s = SRC.demo(), calls = watch(s);
  await s.start();
  const most = await turns(() => calls.length);
  const stopped = s.stop();
  A.ok(stopped instanceof Promise);
  await stopped;
  const n = calls.length;
  A.ok(n >= 2 && n <= most, `${n} ${most}`);
  await new Promise((r) => setTimeout(r, 120));
  A.equal(calls.length, n);
});

const ggaAt = (sec) => U.nmea(`GNGGA,03000${sec.toFixed(2)},4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,`);
const LOG = [ggaAt(0), 'AAAA', ggaAt(1), ggaAt(2), ggaAt(3), ggaAt(4)].join('\r\n') + '\r\n';
const gaps = (calls) => {
  const t = calls.flatMap((c) => c.lines.filter((l) => l.startsWith('$GNGGA')).map(() => c.t));
  return t.slice(1).map((x, i) => x - t[i]);
};
test('log：行の中の時刻に合わせて流す．終わったあとは時計だけ進む', async () => {
  let now = 0;
  const s = SRC.log(LOG, 'a.log', { now: () => now }), calls = watch(s);
  A.deepEqual([s.kind, s.name, s.sim, s.state.total], ['log', 'a.log', false, 6]);
  A.equal((await s.start()).ok, true);
  try {
    for (; now < 2500; now += 50) s.tick();
    A.deepEqual([s.state.pos, s.state.playing, s.state.ended], [4, true, false]);
    for (; now < 8000; now += 50) s.tick();
    for (const g of gaps(calls)) A.ok(Math.abs(g - 1000) <= 50, String(g));
    A.deepEqual([gaps(calls).length, s.state.pos, s.state.ended], [4, 6, true]);
    A.ok(calls.at(-1).t - calls.find((c) => c.lines.includes(ggaAt(4))).t >= 3000, '終わったあとも時計が進む');
    A.deepEqual(await s.send('MODE'), { ok: false, error: '再生中は送れません' });
  } finally { await s.stop(); }
});
test('log：×5は，5分の1の時間で終わり，tの間隔は変わらない', async () => {
  let now = 0;
  const s = SRC.log(LOG, 'a.log', { now: () => now }), calls = watch(s);
  await s.start();
  try {
    s.speed = 5;
    for (; now < 1100; now += 50) s.tick();
    A.equal(s.state.ended, true);
    A.equal(gaps(calls).length, 4);
    for (const g of gaps(calls)) A.ok(Math.abs(g - 1000) <= 250, String(g));
  } finally { await s.stop(); }
});
test('log：一時停止，1行送り，位置の移動', async () => {
  let now = 0;
  const s = SRC.log(LOG, 'a.log', { now: () => now }), calls = watch(s);
  await s.start();
  try {
    for (; now < 1500; now += 50) s.tick();
    s.pause();
    const pos = s.state.pos, t = calls.at(-1).t;
    for (; now < 5000; now += 50) s.tick();
    A.deepEqual([s.state.pos, s.state.playing], [pos, false]);
    A.equal(calls.at(-1).t, t);
    s.step();
    A.equal(s.state.pos, pos + 1);
    A.deepEqual(calls.at(-1).lines, [ggaAt(2)]);
    s.seek(0);
    A.equal(s.state.pos, 0);
    s.seek(0.5);
    A.equal(s.state.pos, 3);
    s.resume();
    now += 100;
    s.tick();
    A.equal(s.state.playing, true);
  } finally { await s.stop(); }
});
/* tick()を50 msごとに呼び，時計をuntilまで進める */
const play = async (text, until, look = () => {}) => {
  let now = 0;
  const s = SRC.log(text, 'a.log', { now: () => now }), calls = watch(s);
  await s.start();
  for (; now <= until; now += 50) { s.tick(); look(now, s); }
  await s.stop();
  return { s, calls, at: (line) => calls.find((c) => c.lines.includes(line)).t };
};
const gga = (utc) => U.nmea(`GNGGA,${utc},4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,`);
const NOTIME = U.nmea('GNGGA,,,,,,0,00,9999.0,,,,,,');
test('log：時刻のない記録は，1秒200行で流す', async () => {
  const pos = {};
  await play(Array(1000).fill(NOTIME).join('\r\n'), 3000, (now, s) => { pos[now] = s.state.pos; });
  A.ok(Math.abs(pos[1000] - 200) <= 15 && Math.abs(pos[3000] - 600) <= 15, `${pos[1000]} ${pos[3000]}`);
  // 時刻のある行のあとは，200行までは同時とみなし，それを超えたら同じ速さで流す
  await play([gga('030000.00'), ...Array(500).fill(NOTIME)].join('\n'), 1500, (now, s) => { pos[now] = s.state.pos; });
  A.ok(Math.abs(pos[50] - 211) <= 15 && Math.abs(pos[1000] - 401) <= 15, `${pos[50]} ${pos[1000]}`);
});
test('log：時刻が飛んだところ，戻ったところ，0時', async () => {
  const far = await play([gga('030000.00'), gga('031000.00'), gga('031001.00')].join('\n'), 5000);
  A.ok(Math.abs(far.at(gga('031000.00')) - far.at(gga('030000.00')) - 3000) <= 50); // 10分の空白は3秒に縮める
  A.ok(Math.abs(far.at(gga('031001.00')) - far.at(gga('031000.00')) - 1000) <= 50);
  const day = await play([gga('235959.00'), gga('000000.00')].join('\n'), 2000);
  A.ok(Math.abs(day.at(gga('000000.00')) - day.at(gga('235959.00')) - 1000) <= 50);
  const back = await play([gga('050000.00'), gga('030000.00'), gga('030001.00')].join('\n'), 2000); // 時刻が直されたとき
  A.ok(back.at(gga('030000.00')) - back.at(gga('050000.00')) <= 50);
  A.ok(Math.abs(back.at(gga('030001.00')) - back.at(gga('030000.00')) - 1000) <= 50);
  // 少し前の時刻の行が混ざっても，だんだん遅れていかない
  const mixed = [];
  for (let i = 0; i < 20; i++) mixed.push(gga(`0300${String(i).padStart(2, '0')}.00`), gga(i ? `0300${String(i - 1).padStart(2, '0')}.90` : '025959.90'));
  const m = await play(mixed.join('\n'), 20000);
  A.ok(Math.abs(m.at(gga('030019.00')) - m.at(gga('030000.00')) - 19000) <= 50);
});
test('log：擬似UM982の記録は，どこから再生しても偽データと分かる', async () => {
  const version = (fw) => U.uni(`VERSIONA,89,GPS,FINE,2251,168052600,0,0,18,11;UM982,${fw},-,-,-,2026/12/27`);
  const s = SRC.log([gga('030000.00'), version('SIM-ESP32'), gga('030001.00')].join('\n'), 'a.log');
  A.equal(s.sim, true);
  s.seek(1);
  A.equal(s.sim, true);
  A.equal(SRC.log([gga('030000.00'), version('R4.10Build11826')].join('\n'), 'a.log').sim, false);
});
test('log：rows()は，再生の位置によらず全部の行', async () => {
  const s = SRC.log(LOG, 'a.log', { now: () => 0 });
  const rows = await s.rows();
  A.deepEqual(rows.map((r) => r.utc), [0, 1, 2, 3, 4].map((i) => 3 * 3600e3 + i * 1000));
  A.equal(s.state.pos, 0);
});

/* 基板の代わりのapi．pollsに入れた結果を順に返す */
const idle = { state: 'open', opens: 2, port: 'COM3', baud: 115200, lines: [], t: [], now: 200, dropped: 0, error: '', rec: { on: false, path: '', bytes: 0 }, corr: { state: 'closed' }, rtcm: [] };
const fake = (...polls) => {
  const log = [], OK = { ok: true, error: '' };
  return {
    log, polls,
    open: async (...a) => { log.push(['open', ...a]); return { ...OK, baud: 115200 }; },
    close: async () => { await new Promise((r) => setTimeout(r, 10)); log.push(['close']); return OK; },
    write: async (x) => { log.push(['write', x]); return OK; },
    poll: async () => { const p = polls.shift() || idle; if (p instanceof Error) throw p; return p; },
  };
};
const listen = (io, s) => {
  const seen = [];
  io.onStatus = (p) => seen.push(['status', p.state, p.opens]);
  io.onRtcm = (b, t) => seen.push(['rtcm', [...b], t]);
  if (s) s.onLines = (lines, t) => seen.push(['lines', [...lines], t]);
  return seen;
};
test('poller：基板につないでいなくても，状態と補正データの写しを渡す', async () => {
  const api = fake({ ...idle, state: 'closed', opens: 0, corr: { state: 'connecting' }, rtcm: [[120, '0wAT'], [170, '/w==']] });
  const io = SRC.poller(api, { now: () => 0 }), seen = listen(io);
  await io.tick();
  A.deepEqual(seen, [['status', 'closed', 0], ['rtcm', [0xd3, 0, 0x13], 120], ['rtcm', [0xff], 170]]);
});
test('serial：状態，補正データ，行の順に渡す．行は到着時刻ごと', async () => {
  const api = fake({ ...idle, state: 'closed', opens: 1 }), io = SRC.poller(api, { now: () => 0 });
  await io.tick();
  const s = SRC.serial(io, 'COM3', 'auto'), seen = listen(io, s);
  A.deepEqual([s.kind, s.name, s.sim], ['serial', 'COM3', false]);
  A.deepEqual(await s.start(), { ok: true, error: '' });
  api.polls.push({ ...idle, state: 'closed', opens: 1, lines: ['前の接続の行'], t: [90], now: 95 });
  await io.tick();
  A.ok(!seen.some((x) => x[0] === 'lines' && x[1].length)); // 始める前に問い合わせた結果が遅れて届いたとき
  seen.length = 0;
  api.polls.push({ ...idle, lines: ['a', 'b', 'c'], t: [100, 100, 140], now: 150, rtcm: [[130, '0wAT']] });
  await io.tick();
  A.deepEqual(seen.slice(0, 4), [['status', 'open', 2], ['rtcm', [0xd3, 0, 0x13], 130], ['lines', ['a', 'b'], 100], ['lines', ['c'], 140]]);
  A.equal(seen.at(-1)[2], 150); // 行がなくても時計を進める
  A.deepEqual(await s.send('MODE'), { ok: true, error: '' });
  await s.stop();
  A.deepEqual(api.log, [['open', 'COM3', 'auto'], ['write', 'MODE'], ['close']]); // 閉じ終わってから戻る
  seen.length = 0;
  api.polls.push({ ...idle, lines: ['d'], t: [160], now: 170 });
  await io.tick();
  A.deepEqual(seen, [['status', 'open', 2]]); // 止めたあとも状態は渡す．行は渡さない
});
test('serial：開けなければ理由を返す', async () => {
  const api = fake(), s = SRC.serial(SRC.poller(api), 'COM9', 115200);
  api.open = async () => ({ ok: false, baud: null, error: 'COM9がありません' });
  A.deepEqual(await s.start(), { ok: false, error: 'COM9がありません' });
});
test('poller：poll()が失敗したら途切れたとみなし，時計は進める．返事を待つ間は次を呼ばない', async () => {
  let now = 0;
  const api = fake({ ...idle, now: 1000 }), io = SRC.poller(api, { now: () => now }), s = SRC.serial(io, 'COM3', 115200), seen = listen(io, s);
  await s.start();
  await io.tick();
  for (const bad of [{ ok: false, error: '内部の誤り' }, new Error('x')]) {
    seen.length = 0;
    now += 400;
    let status;
    io.onStatus = (p) => { status = p; };
    api.polls.push(bad);
    await io.tick();
    A.deepEqual([status.state, status.opens], ['lost', 2]);
    A.match(status.error, /[ぁ-んァ-ン一-龥]/);
    A.deepEqual(seen, [['lines', [], 1000 + now]]);
  }
  let count = 0, answer;
  api.poll = () => { count++; return new Promise((r) => { answer = r; }); };
  const first = io.tick();
  await io.tick();
  A.equal(count, 1);
  answer(idle);
  await first;
  const second = io.tick();
  A.equal(count, 2);
  answer(idle);
  await second;
});
test('poller：start()のあとは自分で呼び続け，stop()で止まる', async () => {
  const api = fake(), io = SRC.poller(api);
  let n = 0;
  io.onStatus = () => n++;
  io.start();
  const most = await turns(() => n);
  io.stop();
  const last = n;
  A.ok(last >= 2 && last <= most, `${last} ${most}`);
  await new Promise((r) => setTimeout(r, 120));
  A.ok(n <= last + 1);
});
