// 補正データのパスワードが，使用中も，閉じたあとも，強制終了のあとも，ファイルのどこにもない．画面とやりとりは test/e2e/secret.js が見る
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, WINDOWS } = require('./_exe.js');
const { opened } = require('./_dialog.js');
const { places } = require('./_after.js');
const { line, fill, to, stages } = require('../e2e/_corr.js');

const CORE = 'Kx4Mejirushi7pQv', PASSWORD = `${CORE}&"<あ`, USER = 'wasa43', HEADER = Buffer.from(`${USER}:${PASSWORD}`).toString('base64');
/* 探す形．base64は，前に付くもので始まりの位置が3通りに変わる．端の文字は前後で変わるので除く */
const base64 = [0, 1, 2].map((k) => Buffer.from('?'.repeat(k) + CORE).toString('base64').replace(/=+$/, '').slice(k ? 4 : 0, -2));
const FORMS = [['平文', CORE], ['ユーザー名:パスワードのBase64', HEADER], ...base64.map((x, k) => [`Base64（${k}文字ずれ）`, x])]
  .flatMap(([name, text]) => [[name, Buffer.from(text)], [`${name}のUTF-16LE`, Buffer.from(text, 'utf16le')]]);

/* フォルダの中を全部読んで探す．読めなかったファイルは，見ていないものとして別に返す */
function scan(...folders) {
  const found = [], unread = [];
  let files = 0, bytes = 0;
  const look = (place) => {
    let entries;
    try { entries = fs.readdirSync(place, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') unread.push([place, e.code]); return; }
    for (const f of entries) {
      const at = path.join(place, f.name);
      if (FORMS.some(([, form]) => Buffer.from(f.name).includes(form))) found.push([at, '名前']);
      if (f.isDirectory()) { look(at); continue; }
      if (!f.isFile()) continue;
      let data;
      try { data = fs.readFileSync(at); } catch (e) { if (e.code !== 'ENOENT') unread.push([at, e.code]); continue; } // 数えたあとに消えたものは，残っていない
      files++;
      bytes += data.length;
      for (const [name, form] of FORMS) if (data.includes(form)) found.push([at, name]);
    }
  };
  folders.forEach(look);
  return { found, unread, files, MB: Math.round(bytes / 1e5) / 10 };
}

suite(() => {
  scene('つなぐ，記録，設定の保存，閉じる，強制終了', async (exe) => {
    const caster = await exe.caster({ version: 2, user: USER, password: PASSWORD }), board = await exe.board({ first: [...exe.BASIC, 'CONFIG HEADING LENGTH 50 2'] });
    const here = path.join(exe.root, '保存した設定'), look = () => scan(exe.root, exe.logs), beside = `${process.env.UM_CENTER_EXE}.WebView2`; // besideは，一時フォルダを使えなかったWebView2が使う場所
    fs.mkdirSync(here);
    const short = (scanned) => ({ ファイル: scanned.files, MB: scanned.MB, 読めない: scanned.unread.map(([at, code]) => `${code} ${path.relative(exe.root, at)}`) });
    const none = (what, scanned) => { exe.note(what, short(scanned)); A.deepEqual(scanned.found, [], `${what}に，パスワードがある`); A.equal(fs.existsSync(beside), false, beside); return scanned; };
    /* 補正データをつなぎ，記録を始める */
    const begin = async () => {
      await exe.connect(board);
      await fill(exe, to(caster, { user: USER, password: PASSWORD }));
      await exe.press('F3');
      await exe.until('記録', async () => (await exe.status()).rec, (s) => /^記録 \d/.test(s));
      await line(exe, 'open').click();
      await exe.until('補正データ', async () => (await stages(exe)).UM982[0], '送信中');
    };

    // 探し方が効くか．わざと置いて，全部見つかること
    const mine = await places(exe), folders = [path.dirname(exe.settingsFile), exe.temp, ...Object.values(mine).filter(Boolean).map((f) => path.join(exe.temp, f)), here, exe.logs];
    const made = [], existed = fs.existsSync(exe.logs), old = look();
    A.deepEqual(old.found, []);
    for (const folder of folders) {
      fs.mkdirSync(folder, { recursive: true });
      FORMS.forEach(([name, form], k) => { const at = path.join(folder, `わざと${k}.bin`); fs.writeFileSync(at, Buffer.concat([Buffer.alloc(70001 + k, 0x5a), form, Buffer.from([0xff, 0, 10])])); made.push([at, name]); });
    }
    const named = path.join(here, `${CORE}.txt`), held = path.join(here, 'つかんだまま.bin');
    fs.writeFileSync(named, '');
    fs.writeFileSync(held, CORE);
    if (WINDOWS) await exe.win('hold', held);
    const quick = () => { try { fs.readFileSync(held); return '読めた'; } catch (e) { return e.code; } }, was = [quick()];
    const trial = look(), freed = was.push(quick()) && WINDOWS ? await exe.win('release') : null, key = ([at, name]) => `${at}　${name}`;
    for (const one of made) A.ok(trial.found.some((f) => key(f) === key(one)), `わざと置いたものを見つけられない：${key(one)}`);
    A.ok(trial.found.some((f) => key(f) === key([named, '名前'])));
    A.equal(trial.unread.some(([at]) => at === held), WINDOWS, `つかんだファイルを読めないはず　${trial.unread.length}　${trial.found.some(([at]) => at === held) ? '読めた' : '読めていない'}　${was}　${JSON.stringify(freed)}`);
    if (process.env.UM_TRACE) exe.note('つかみ', JSON.stringify([was, freed])); // 開いていて読めないファイルは，読めないと分かる
    A.equal(trial.found.some(([at]) => at === held), !WINDOWS);
    for (const at of [...made.map(([at]) => at), named, held]) fs.unlinkSync(at);
    if (!existed) fs.rmdirSync(exe.logs);
    exe.note('わざと置いて見つけた数', made.length + 1);

    // 使用中
    await begin();
    await exe.menu('受信機', '今の設定を読む');
    await exe.until('読む', async () => (await exe.status()).say, '設定の読み取り　OK');
    const config = path.join(here, '設定.txt');
    await exe.menu('ファイル', '設定ファイルを保存');
    const box = await opened(exe);
    await box.fill(config);
    await box.ok();
    await exe.until('設定ファイル', () => fs.existsSync(config) && fs.statSync(config).size > 100, true);
    await exe.until('設定の保存', exe.settings, (s) => s?.corr?.user === USER && s.corr.mount === 'TEST');
    await sleep(1500);
    A.deepEqual((await caster.requests()).map((r) => r.headers.authorization), [`Basic ${HEADER}`]); // 本当に使った
    const using = none('使用中', look());
    A.ok(using.files >= 3); // 設定，記録，設定ファイル

    // 閉じたあと．読めないファイルがあれば，0件とは言えない
    await exe.quit();
    await sleep(500);
    A.deepEqual(none('閉じたあと', look()).unread, []);

    // 強制終了のあと．一時フォルダが残るので，使用中に読めなかったものも，ここで読める
    await exe.start();
    const again = await places(exe).catch(() => null);
    await begin();
    await sleep(1500);
    none('2回目の使用中', look());
    await exe.kill();
    await sleep(500);
    if (WINDOWS && again) A.ok(fs.existsSync(path.join(exe.temp, again.WebView2)), 'WebView2のフォルダが残っていないので，中を見られない');
    A.deepEqual(none('強制終了のあと', look()).unread, []);
  });
}, 1);
