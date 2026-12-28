// 保存と開く，本物のWindowsの窓：一番前に出るか，最初の場所と名前，やめる，上書き，日本語の名前，書いた中身．一番前の窓を見るので，これだけで動かす
'use strict';
const A = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { suite, scene, sleep, ROOT, WINDOWS } = require('./_exe.js');
const { main, opened, ways } = require('./_dialog.js');
const { record, rowsOf, expected, parse, clock, agree } = require('../e2e/_record.js');
const { line } = require('../e2e/_corr.js');

const OK = ['正常', '正常', '正常', '正常', '正常', '—'];
const NAME = /^um982_\d{8}_\d{6}_sim(\.csv)?$/; // 拡張子を隠す設定のWindowsでは，欄に出ないことがある
const list = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).sort() : []);
const says = (exe) => async () => (await exe.status()).say;
/* 新しい知らせが出ていないこと．前の知らせは，しばらくすると消える */
const silent = async (exe, before) => { const now = await says(exe)(); A.ok(now === before || now === '', `やめたのに，知らせが出た：${now}`); };
const saved = (exe, place) => exe.until('保存した場所', says(exe), `保存　${place}`);
const front = (exe, hwnd) => exe.until('一番前の窓', async () => ((await exe.win('front')) || {}).hwnd, hwnd);
/* ファイル名の欄に，はじめから入っている名前 */
const given = (exe, box, form = NAME) => exe.until('はじめの名前', () => box.name(), (name) => form.test(name));
const whole = (name) => name.replace(/(\.csv)?$/, '.csv');
const csv = async (exe) => { await exe.menu('ファイル', 'CSVで書き出す'); return opened(exe); };
/* つないで，値が出るまで */
async function begin(exe, first = exe.BASIC) {
  const board = await exe.board({ first });
  await exe.win('activate');
  await exe.connect(board);
  await exe.until('診断', exe.states, OK);
  return board;
}
/* 日本語と空白の入った，保存先のフォルダ */
function folder(exe) { const place = path.join(exe.root, '保存 先（試験）'); fs.mkdirSync(place); return place; }

suite(() => {
  scene('保存の窓：一番前，最初の場所と名前，やめる，中身', async (exe) => {
    await begin(exe);
    const log = await record(exe, () => sleep(5000));
    const files = () => [list(exe.logs), list(exe.documents), list(exe.root)], before = files(), said = await says(exe)();

    let box = await csv(exe);
    await front(exe, box.hwnd);
    const name = await given(exe, box);
    exe.note('保存の窓', { 題: (await exe.win('front')).title, 名前の欄: name, 場所の欄: await box.place() });
    if (WINDOWS) await exe.win('picture', path.join(ROOT, 'artifacts/windows/files-保存の窓.png'), true);
    await exe.until('窓が出ている間も，受信が進む', async () => (await exe.states())[0], '正常');
    await box.cancel();
    await sleep(700);
    A.deepEqual(files(), before, 'やめたのに，ファイルができた');
    await silent(exe, said);
    const { hwnd, enabled } = await main(exe);
    A.equal(enabled, true);
    await front(exe, hwnd); // ツールの窓に戻る

    box = await csv(exe); // 本物のキーでやめる
    await front(exe, box.hwnd);
    await exe.win('press', 'Esc');
    await exe.until('Escで閉じる', () => box.gone(), true);
    await sleep(700);
    A.deepEqual(files(), before, 'Escでやめたのに，ファイルができた');
    await silent(exe, said);

    box = await csv(exe); // 出てきた名前と場所のまま保存する
    const first = whole(await given(exe, box)), place = path.join(exe.logs, first);
    await box.ok();
    await saved(exe, place);
    const got = new Map(parse(place).map((r) => [r[0], r])), want = expected(rowsOf(fs.readFileSync(log, 'latin1'))).slice(12, -12); // はじめと終わりの1秒は，記録の外の行が混ざる
    A.ok(want.length > 15, `${want.length}行`);
    want.forEach((w) => agree(got.get(clock(w[0])) || [], w, `CSV ${clock(w[0])}`));
    A.deepEqual([list(exe.logs).filter((f) => !before[0].includes(f)), list(exe.root)], [[first], before[2]]);
  });

  scene('保存の窓：日本語の名前，前に選んだ場所，上書き', async (exe) => {
    await begin(exe);
    const here = folder(exe), place = path.join(here, '鳥人間 試験①.csv');
    await sleep(1000);
    let box = await csv(exe);
    await box.fill(place);
    await box.ok();
    await saved(exe, place);
    const old = fs.readFileSync(place), rows = parse(place).length;
    A.ok(rows > 5, `${rows}行`);

    box = await csv(exe); // 次は，前に選んだフォルダから始まる
    const second = whole(await given(exe, box));
    await box.ok();
    await saved(exe, path.join(here, second));

    await sleep(1500);
    box = await csv(exe);
    await box.fill(place);
    let ask = await box.asked();
    exe.note('上書きの確認', { 題と文: await ask.text(), 部品: (await ask.parts()).filter((p) => p.class === 'Button').map((p) => [p.id, p.title]) });
    await front(exe, ask.hwnd);
    if (WINDOWS) await exe.win('picture', path.join(ROOT, 'artifacts/windows/files-上書きの確認.png'), true);
    await ask.no();
    await sleep(500);
    A.deepEqual([await box.gone(), fs.readFileSync(place).equals(old)], [false, true], '「いいえ」で，窓が消えたか，書き替わった');
    ask = await box.asked();
    await ask.yes();
    await exe.until('窓が消える', () => box.gone(), true);
    await saved(exe, place);
    A.ok(parse(place).length > rows, `${rows}行から増えていない`);
    A.deepEqual(list(here), [second, path.basename(place)].sort());
  });

  // .csvを付けずに打つ人がいる．付け足したあとの名前が，もうあるファイルと同じなら，そのときも聞かれないと，黙って上書きになる
  scene('保存の窓：拡張子を省いた名前', async (exe) => {
    await begin(exe);
    const here = folder(exe), place = path.join(here, '試験.csv');
    let box = await csv(exe);
    await box.fill(path.join(here, '試験'));
    await box.ok();
    await saved(exe, place);
    const old = fs.readFileSync(place);
    await sleep(1000);
    box = await csv(exe);
    await box.fill(path.join(here, '試験'));
    await (await box.asked()).no();
    A.ok(fs.readFileSync(place).equals(old));
    await box.cancel();
    A.deepEqual(list(here), ['試験.csv']);
  });

  scene('開く窓：ログ，設定ファイル，RTCM', async (exe) => {
    const board = await begin(exe, [...exe.BASIC, 'UNLOG GPGST', 'GPGGA 0.1', 'CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 12.5 0']), here = folder(exe);

    // 設定を読み，保存して，開く．期待は test/e2e/config.js と同じ
    const config = path.join(here, '設定 A.txt');
    await exe.menu('受信機', '今の設定を読む');
    await exe.until('読む', says(exe), '設定の読み取り　OK');
    await exe.menu('ファイル', '設定ファイルを保存');
    let box = await opened(exe);
    await given(exe, box, /^um982_config_\d{8}_\d{6}(\.txt)?$/);
    await box.fill(config);
    await box.ok();
    await saved(exe, config);
    const orders = ['CONFIG SIGNALGROUP 3 6', 'CONFIG HEADING LENGTH 50 2', 'CONFIG HEADING OFFSET 12.5 0', 'MODE ROVER SURVEY', 'GPGGA 0.1', 'GPRMC 1', 'UNLOG GPGST', 'UNIHEADINGA 0.1', 'GPGSV 1', 'GPGSVH 1', 'AGCA 1', 'FREQJAMSTATUSA 1'];
    A.equal(fs.readFileSync(config, 'utf8'), ['# UM982Tool 設定', ...orders, ''].join('\r\n'));
    await exe.layout('設定');
    await exe.menu('ファイル', '設定ファイルを開く');
    box = await opened(exe);
    await box.fill(config);
    await box.ok();
    await exe.until('開いた', says(exe), '設定ファイル　14項目');

    // 補正データのファイル
    await exe.layout('補正');
    await line(exe, 'kind').locator('button').click();
    await exe.page.locator('.pop [role^=menuitem]', { hasText: 'ファイル' }).click();
    const rtcm = path.join(here, '基準局 1.rtcm3'), shown = () => line(exe, 'path').locator('input').inputValue(), browse = async () => { await line(exe, 'browse').click(); return opened(exe); };
    fs.writeFileSync(rtcm, Buffer.from(await exe.rig('rtcm', 3), 'latin1'));
    box = await browse();
    await box.fill(rtcm);
    await box.ok();
    await exe.until('RTCMの場所', shown, rtcm);
    await (await browse()).cancel();
    await sleep(500);
    A.equal(await shown(), rtcm);

    // ログ．やめたら，今の接続のまま
    await exe.layout('標準');
    const log = path.join(here, '飛行 1.log'), state = () => exe.page.evaluate(() => [APP.link.kind, APP.link.state, APP.link.opens]), now = await state(), { say, port } = await exe.status();
    const said = await board.said();
    fs.writeFileSync(log, said, 'latin1');
    await exe.menu('ファイル', 'ログを開く');
    box = await opened(exe);
    await front(exe, box.hwnd);
    if (WINDOWS) await exe.win('picture', path.join(ROOT, 'artifacts/windows/files-開く窓.png'), true);
    await box.cancel();
    await sleep(700);
    A.deepEqual([await state(), (await exe.status()).port], [now, port]);
    await silent(exe, say);
    await exe.menu('ファイル', 'ログを開く');
    box = await opened(exe);
    await box.fill(log);
    await box.ok();
    await exe.until('再生', async () => { const s = await exe.status(); return [s.port, s.fake]; }, ['飛行 1.log', '再生　擬似UM982']);
    await exe.until('再生の診断', exe.states, OK);
    A.equal(await board.linked(), false); // 前の接続は切れる
    exe.note('効いた押し方', [...ways].sort());
  });
}, 1);
