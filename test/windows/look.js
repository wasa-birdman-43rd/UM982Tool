/* exeの見た目：字の切れ，横の送り，はみ出し，重なり，ヘルプの大きさ，枠の差し替え，書体，4つの配置の画像．
   物差しと場面は，Linuxの画面の試験と同じもの（test/ui/_look.js）．状態と撮影は，画面の撮影と同じもの（tools/shots.js）．

   倍率125%と150%は，CDPの上書き（Emulation.setDeviceMetricsOverride）．字の配置はその倍率の画素で計算し直されるが，Windowsの表示倍率そのものではない．
   窓の枠，窓の大きさの決め方，字の幅の丸め方（WebView2が起動のときに画面の倍率から決めるもの）は，100%のまま．本物の125%と150%は，表示倍率を変えたPCで見る．

   枠の差し替えで，大きさと倍率を絞った理由
     差し替えで起きるのは「列がその枠に要る幅まで広がる」ことと「その幅で表が入る」ことの2つ．
     後ろは，表のある8つの枠を，要る幅から480まで1 pxずつ，倍率3通りで見る（書体が違えば，ここで切れる）．
     前は，窓の一番小さい1024×600だけで，4つの配置の全部の組を見る．ほかの大きさでは列が広くなるだけで，Linuxでは4つの大きさで総当たりしている．
     右クリックの本物のマウスは look.alone.js */
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, ROOT, WINDOWS } = require('./_exe.js');
const { SHOTS, STATES, take } = require('../../tools/shots.js');
const { HAND } = require('../ui/_page.js');
const look = require('../ui/_look.js');
const HELP = require('../../web/help.js');

const FOLDER = path.join(ROOT, 'artifacts/windows');
const SCALES = [1, 1.25, 1.5], FACE = 'Yu Gothic UI'; // FACE は，web/style.css の1番目の書体
const PHOTOS = require('./photos.json').look; // 残す画像．名前は tools/shots.js の表のもの．全部残ったかは，run.py が見る
A.deepEqual(PHOTOS.filter((name) => !SHOTS.some((row) => row.name === name)), [], 'tools/shots.js の表にない画像');

/* その状態にして，配置と大きさと倍率を変えて見る．落ちるときも，画像は先に残す */
async function check(exe, state, layouts, first = () => {}) {
  await look.resize(exe.page, exe.session, [1440, 860]);
  await STATES[state].reach(exe);
  await first(exe);
  const { bad, count } = await look.every(exe.page, exe.session, layouts), rows = SHOTS.filter((row) => row.state === state && PHOTOS.includes(row.name));
  exe.note(`${state}：字の切れ，横の送り，はみ出し，重なり`, `${bad.length}件．見た字 ${count}か所，配置${layouts.length} × 大きさと倍率${look.SIZES.length}`);
  fs.mkdirSync(FOLDER, { recursive: true });
  await exe.page.evaluate((l) => APP.act('layout', l), layouts[0]);
  const again = await take(exe, rows.map((row) => ({ ...row, name: `look-${row.name}` })), FOLDER);
  if (again) exe.note(`${state}：ヘルプが消えて，出し直した回数`, again);
  look.none(bad);
}

/* 実際に使われた書体．{書体: 字の数} */
async function faces(exe, selector) {
  const { root } = await exe.session.send('DOM.getDocument', { depth: 0 }), { nodeIds } = await exe.session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector }), sum = {};
  for (const nodeId of nodeIds) for (const { familyName, glyphCount } of (await exe.session.send('CSS.getPlatformFontsForNode', { nodeId })).fonts) sum[familyName] = (sum[familyName] || 0) + glyphCount;
  return sum;
}
async function fonts(exe) {
  await exe.session.send('DOM.enable');
  await exe.session.send('CSS.enable');
  await exe.page.evaluate(() => { // 図の字は調べられないので，図と同じ指定の字を置いて調べる
    const n = APP.el('div', { id: 'face', style: `position:fixed;left:0;top:0;font:${document.querySelector('#p-level canvas').getContext('2d').font}` }, '衛星系の名前 50');
    document.body.append(n);
  });
  const found = { 日本語: await faces(exe, '.p:not([hidden]) > h2 > span'), 英数字: await faces(exe, '#s-model, #hv b, #nav td.r'), 等幅: await faces(exe, '#raw div'), 図の字: await faces(exe, '#face') };
  await exe.page.evaluate(() => document.getElementById('face').remove());
  const say = Object.entries(found).map(([kind, sum]) => `${kind} ${Object.entries(sum).map(([name, n]) => `${name}（${n}字）`).join('と')}`).join('，');
  const folder = path.join(process.env.WINDIR || '', 'Fonts'), files = WINDOWS && fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => /^(yugoth|meiryo|msgoth|consola)/i.test(f)) : [];
  const want = { 日本語: FACE, 英数字: FACE, 等幅: 'Consolas', 図の字: FACE }, has = Object.entries(want).every(([kind, name]) => Object.keys(found[kind]).join() === name);
  exe.note('使われた書体', `${say}．${has ? `この結果は，${FACE} と Consolas で見たもの` : 'この結果は，Windowsの書体で見たものではない'}．PCにある書体のファイル ${files.join(' ') || '調べていない'}`);
  exe.note('125%と150%の出し方', 'CDPの上書き（Emulation.setDeviceMetricsOverride）．本物のWindowsの表示倍率では確かめていない');
  for (const [kind, sum] of Object.entries(found)) A.ok(Object.values(sum).reduce((a, b) => a + b, 0) > 5, `${kind}の書体を読めていない ${say}`);
  if (WINDOWS) A.ok(has, `画面の書体が ${JSON.stringify(want)} でない．字の切れとヘルプの行数を，Windowsで確かめたことにならない　${say}`);
}

/* Linuxの画面の試験と同じ，手で動かす受信元につなぐ．名前の長いポートを選び，全部の枠に値を入れておく．値は偽データ */
async function puppet(exe) {
  const { page } = exe;
  await page.addInitScript(look.frames);
  await page.addInitScript({ content: HAND });
  await page.evaluate(() => APP.poller.stop()); // Pythonの返事が，読み直したあとのページに届くと，pywebviewの例外になる
  await sleep(300);
  await page.reload();
  await exe.booted();
  await page.evaluate(look.ruler);
  await look.resize(page, exe.session, [1440, 860]);
  await page.evaluate(async () => {
    await APP.poller.stop(); // ここからは，行も時計も試験が進める
    window.src = hand('serial', 'COM13');
    SRC.serial = () => src;
    await APP.act('port', { device: 'COM13', name: 'Silicon Labs CP210x USB to UART Bridge (COM13)', id: 'x' });
    await APP.act('connect');
  });
  await page.evaluate(look.fill);
}

/* 環境設定の書体を1つずつ選び，全部の配置を見る．崩れたら，書体ごとに，何がどこで足りないかを出す．選んだ書体が実際に使われたかも残す */
async function each(exe, id, selectors, state = 'std') {
  const { page, session } = exe, list = await page.evaluate((id) => PREFS.item(id).choices.filter(([v]) => v !== 'std'), id), broken = [];
  await look.resize(page, session, [1440, 860]);
  await STATES[state].reach(exe);
  await session.send('DOM.enable');
  await session.send('CSS.enable');
  for (const [value, name] of list) {
    await page.evaluate(([id, v]) => { const r = PREFS.set(id, v); if (!r.ok) throw new Error(r.why); }, [id, value]);
    const lacking = await page.evaluate((id) => PREFS.item(id).note(), id), used = Object.keys(await faces(exe, selectors)).join('と');
    const { bad, count } = await look.every(page, session, Object.keys(look.LAYOUTS), [[[1440, 860], 1], [[1024, 600], 1.25], [[911, 512], 1.5]]), found = look.digest(bad);
    exe.note(`書体「${name}」`, `使われた書体 ${used}${lacking ? `（${lacking}）` : ''}．字の切れ，はみ出し，重なり ${bad.length}件／見た字 ${count}か所`);
    if (bad.length) broken.push(`書体「${name}」（使われた書体 ${used}）で ${bad.length}件\n${found.slice(0, 6).join('\n')}${found.length > 6 ? `\nほかに${found.length - 6}種類` : ''}`);
    await page.evaluate((id) => PREFS.reset(id), id);
  }
  A.ok(!broken.length, `崩れる書体が${broken.length}つ．選ぶものから外すか，欄を直す\n${broken.join('\n')}`);
}

const open = (layout) => ({ settings: { version: 1, base: 0.5, layout } });
suite(() => {
  // 値は擬似UM982のもの．8倍の速さで動かし，60秒ぶんの波形が入ったところで時計を止めて見る
  scene('標準：正常．字の切れ，書体，画像', open('std'), (exe) => check(exe, 'std', ['std'], fonts));
  scene('方位：静止試験の途中．字の切れ，画像', open('head'), (exe) => check(exe, 'head', ['head']));
  scene('補正：RTK Fix．字の切れ，画像', open('corr'), (exe) => check(exe, 'corr', ['corr']));
  scene('設定：読んだ値と，変えた2つ．字の切れ，画像', open('conf'), (exe) => check(exe, 'conf', ['conf']));
  scene('副アンテナが弱い：4つの配置の字の切れ，画像', open('std'), (exe) => check(exe, 'weak', ['std', 'head', 'corr', 'conf']));

  scene('環境設定の「画面の書体」を1つずつ：4つの配置の字の切れ，はみ出し，重なり', { ...open('std'), limit: 300000 }, (exe) => each(exe, 'look.font', '.p:not([hidden]) > h2 > span'));
  scene('環境設定の「コンソールの書体」を1つずつ：4つの配置の字の切れ，はみ出し，重なり', { ...open('std'), limit: 300000 }, (exe) => each(exe, 'look.mono', '#raw div'));

  scene('枠の差し替えと，列を広げる動き', { limit: 300000 }, async (exe) => {
    const { page, session } = exe, bad = [];
    await puppet(exe);
    await look.widening(page);
    for (const scale of SCALES) {
      await look.resize(page, session, [1440, 860], scale);
      bad.push(...(await look.widths(page)).map((s) => `幅を変える ${scale * 100}%　${s}`));
    }
    await look.resize(page, session, [1024, 600]);
    const { n, bad: more, tight } = await look.swaps(page);
    look.none([...bad, ...more.map((s) => `差し替え 1024×600　${s}`)], '横の送りと，表の字の切れ');
    A.deepEqual([n, tight], [(8 + 6 + 7 + 5) * 14, 0]); // 4つの配置の枠の数と，ほかの14枠．1024では，要る幅が窓に入らない組はない
    exe.note('枠の差し替え', `${n}組と，表のある8枠の幅（要る幅から480まで）× 倍率3通りで，横の送りと字の切れ 0件`);
    A.equal(await page.evaluate(() => { APP.act('layout', 'conf'); APP.act('layoutReset'); const n = document.querySelector('.pane-config'); n.style.paddingBottom = '900px'; const w = n.offsetWidth - n.clientWidth; n.style.paddingBottom = ''; return w; }), 14); // 縦のスクロールバーの幅．要る幅の計算に入れた値
  });

  scene('版の情報のライセンス：中に入っている文書の全部を，終わりまで送れる', async (exe) => {
    const { page } = exe, read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
    await page.evaluate(() => { APP.act('about'); });
    await page.locator('#ask button', { hasText: 'ライセンス' }).click();
    const text = page.locator('#ask .long');
    A.equal(await text.textContent(), `${read('LICENSE')}\n${'='.repeat(78)}\n\n${read('THIRD_PARTY_LICENSES.txt')}`.trimEnd());
    await page.keyboard.press('End');
    await exe.until('終わりまで送る', () => text.evaluate((n) => n.scrollTop > 0 && n.scrollTop + n.clientHeight > n.scrollHeight - 2), true);
    await page.keyboard.press('Escape');
    A.equal(await page.locator('#ask').count(), 0);
  });

  scene('ヘルプの全部の文，設定の選べる値，ステータスバー，段，使い方', async (exe) => {
    const { page, session } = exe, bad = [], items = Object.keys(HELP).filter((id) => !HELP[id].text).length;
    await puppet(exe);
    for (const [size, scale] of [[[1366, 768], 1], [[1024, 600], 1.25], [[911, 512], 1.5]]) {
      const where = look.named([size, scale]);
      await look.resize(page, session, size, scale);
      const r = await page.evaluate(() => ruler.hints());
      bad.push(...r.bad.map((s) => `ヘルプ ${where}　${s}`));
      A.equal(r.most.length, items, 'ヘルプを出した数');
      exe.note(`ヘルプ ${where}`, `${items}個を，窓の四隅と中央に出した．高いもの ${r.most.slice(0, 3).map(([id, lines, height]) => `${id} ${lines}行 ${height} px`).join('，')}`);
      bad.push(...(await look.many(page)).map((s) => `時系列 ${where}　${s}`), ...(await look.options(page)).map((s) => `設定 ${where}　${s}`));
      await look.crowded(page);
      const m = await look.manual(page);
      await page.keyboard.press('Escape');
      A.equal(m.rows, items, '使い方の項目の数');
      bad.push(...m.cut.map((s) => `使い方 ${where}　${s}`));
    }
    look.none(bad, 'ヘルプの大きさと場所，欄に入らない字');
  });
}, 2);
