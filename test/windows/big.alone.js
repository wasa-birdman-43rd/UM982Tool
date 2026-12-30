// 30 MBのログ：開く，位置を移す，早送り，CSVの時間と，メモリ（exeとWebView2の合計）．最初，真ん中，最後の値が，ファイルの行と合うこと．これだけで動かす
'use strict';
const A = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { suite, scene, UM, ROOT, WINDOWS } = require('./_exe.js');
const { opened } = require('./_dialog.js');
const { count, rowsOf, pace, expected, parse, clock, agree } = require('../e2e/_record.js');

const SIZE = 30e6; // バイト
const LINE = { open: 10000, seek: 3000, memory: 1.5e9 }; // 合否の線．ms，ms，バイト
const button = (exe, name) => exe.page.locator(`#tb [aria-label="${name}"]`);

/* 擬似UM982を1000倍の時計で動かし，出力をそのまま並べる．約2時間20分ぶん．行の途中から始まらないようにする．
   台の board は，間に挟む中継が遅いので使わない */
async function make() {
  const sim = spawn(path.join(ROOT, 'build/host', WINDOWS ? 'sim_host.exe' : 'sim_host'), ['--tcp', '0', '--speed', '1000'], { stdio: ['ignore', 'pipe', 'inherit'] }), parts = [];
  try {
    const [ready] = await once(sim.stdout, 'data'), line = net.connect(+String(ready).trim().split(':').pop(), '127.0.0.1');
    line.write([...UM.BASIC, 'VERSIONA'].map((command) => `${command}\r\n`).join(''));
    let size = 0;
    for await (const data of line) { parts.push(data); size += data.length; if (size > SIZE + 5000) break; }
  } finally { sim.kill(); }
  const all = Buffer.concat(parts);
  return all.subarray(all.indexOf('\n') + 1, all.lastIndexOf('\n') + 1).toString('latin1');
}
/* 終わりの約k行．その中の最初のGGAから */
const tail = (rows, k) => rows.slice(rows.findIndex((x, i) => i >= rows.length - k && x.startsWith('$GNGGA')));
/* n行目までを流したときに，画面に出るはずの値．core.js は使わない */
function want(rows, n) {
  const last = expected(tail(rows.slice(0, n), 2000)), gga = last.findLast((r) => r[1] !== null), hdg = last.findLast((r) => r[13] !== null);
  return { UTC: clock(gga[0]).slice(0, 11), 緯度: gga[2].toFixed(8), 経度: gga[3].toFixed(8), 標高: gga[4].toFixed(2), 使用衛星: String(gga[5]), 方位: hdg[13].toFixed(1), 行: rows[n - 1] };
}
async function shown(exe) {
  const nav = await exe.table('#nav');
  return { ...Object.fromEntries(['UTC', '緯度', '経度', '標高', '使用衛星'].map((k) => [k, nav[k][0]])), 方位: (await exe.heading()).方位, 行: await exe.page.evaluate(() => document.querySelector('#raw').lastChild?.textContent) };
}

suite(() => {
  scene('30 MB', { limit: 300000 }, async (exe) => {
    const text = await make(), rows = rowsOf(text), log = path.join(exe.root, '長い飛行 1.log');
    fs.writeFileSync(log, text, 'latin1');
    A.ok(rows.length > 300000, `${rows.length}行`);
    const gga = rows.filter((x) => x.startsWith('$GNGGA')), at = (x) => clock(expected([x])[0][0]);
    exe.note('ログ', { MB: fs.statSync(log).size / 1e6, 行: rows.length, はじめ: at(gga[0]), 終わり: at(gga.at(-1)) });

    /* メモリは，ずっと測って一番大きいところを取る */
    const memory = { 開く前: await exe.memory(), 最大: 0 };
    const look = async () => { memory.最大 = Math.max(memory.最大, await exe.memory().catch(() => 0)); }, watcher = setInterval(look, 250).unref();

    // 開く．「開く」を押してから，最初の値が出るまで
    await exe.menu('ファイル', 'ログを開く');
    let box = await opened(exe);
    await box.fill(log);
    let began = Date.now();
    await box.ok();
    await exe.until('最初の値', async () => { const s = await exe.status(); return [s.port, s.fake, (await exe.table('#nav')).UTC[0] !== '—', (await exe.heading()).方位 !== '—'].join(); }, `${path.basename(log)},再生　擬似UM982,true,true`, 60);
    const ms = { 開く: Date.now() - began };
    await button(exe, '一時停止').click();
    await exe.until('一時停止', async () => (await exe.status()).paused, '一時停止');
    memory.開いたあと = await exe.memory();
    const first = await count(exe);
    A.ok(first > 0 && first < 5000, `${first}行目で止めた`); // 止めるまでに，少し進む
    await exe.until('最初', () => shown(exe), want(rows, first));
    A.equal(await exe.page.evaluate(() => APP.src.state.total), rows.length);

    // 位置を移す．つまみは1/1000きざみ
    for (const [name, to] of [['真ん中へ', 500], ['4分の3へ', 750], ['4分の1へ', 250], ['最後へ', 1000], ['真ん中へ戻す', 500]]) {
      const n = Math.round((to / 1000) * rows.length), goal = want(rows, n);
      began = Date.now();
      await exe.page.locator('#seek').fill(String(to));
      await exe.until(name, async () => ({ ...await shown(exe), 位置: await exe.page.evaluate(() => APP.src.state.pos) }), { ...goal, 位置: n }, 30);
      ms[name] = Date.now() - began;
    }

    // 早送り
    await exe.page.locator('#speed').click();
    await exe.page.locator('.pop').getByText('×10', { exact: true }).click();
    await button(exe, '再生').click();
    const rate = await pace(exe, 5000), gap = await exe.page.evaluate(() => new Promise((done) => {
      let last = performance.now(), most = 0;
      const end = last + 3000;
      (function look() { const now = performance.now(); most = Math.max(most, now - last); last = now; if (now > end) done(Math.round(most)); else requestAnimationFrame(look); })();
    }));

    // 全部の行をCSVに
    await button(exe, '一時停止').click();
    const csv = path.join(exe.root, '長い飛行 1.csv');
    began = Date.now();
    await exe.menu('ファイル', 'CSVで書き出す');
    box = await opened(exe, 60);
    ms.CSVを作って窓が出るまで = Date.now() - began;
    await box.fill(csv);
    began = Date.now();
    await box.ok();
    await exe.until('CSV', async () => (await exe.status()).say, `保存　${csv}`, 60);
    ms.CSVの保存 = Date.now() - began;
    const got = parse(csv), head = expected(rows.slice(0, 4000)).slice(0, 50), end = expected(tail(rows, 4000)).slice(-50);
    head.forEach((w, i) => agree(got[i], w, `CSVのはじめから${i}行目`));
    end.forEach((w, i) => agree(got[got.length - 50 + i], w, `CSVの終わりの50行のうち${i}行目`));

    clearInterval(watcher);
    await look();
    exe.note('時間[ms]', ms);
    exe.note('早送り', { '×10の実際の倍率': +rate.toFixed(2), '描く間隔の最大[ms]': gap });
    exe.note('メモリ[MB]', Object.fromEntries(Object.entries(memory).map(([k, v]) => [k, Math.round(v / 1e6)])));
    exe.note('CSV', { 行: got.length, MB: fs.statSync(csv).size / 1e6 });
    A.ok(rate > 7 && rate < 13.5, `×10 のはずが ${rate}倍`);
    A.ok(ms.開く <= LINE.open, `開くまで ${ms.開く} ms`);
    for (const [name, v] of Object.entries(ms)) if (/へ/.test(name)) A.ok(v <= LINE.seek, `${name} ${v} ms`);
    A.ok(memory.最大 <= LINE.memory, `メモリ ${memory.最大 / 1e6} MB`);
  });
}, 1);
