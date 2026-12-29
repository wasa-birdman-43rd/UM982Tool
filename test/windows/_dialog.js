/* 保存と開く窓（本物のWindowsの窓）を動かす．窓の題やボタンの文字は使わない．Windowsの言語で変わるため．

   const { main, opened, ways } = require('./_dialog.js');
   await exe.menu('ファイル', 'CSVで書き出す');
   const box = await opened(exe);          出るのを待つ．ツールの窓が出したもので，そのあいだツールの窓は操作を受けないことも確かめる
   box.name()                              ファイル名の欄の文字．窓が返事をしなければ null
   await box.fill('C:\\…\\名前.csv')       ファイル名を入れる
   await box.ok()  await box.cancel()      押して，窓が消えるのを待つ．await box.gone() は，消えていれば真
   const ask = await box.asked()           保存を押して，上書きの確認が出るのを待つ．await ask.yes()  await ask.no()

   押し方は，番号で決まるものを順に試す（ways に，効いた押し方が残る）．どれか1つが効けばよい．
     ボタンに「押す」を送る → 窓に「その番号のボタンが押された」と送る → 本物のキー（EnterとEsc） */
'use strict';
const A = require('node:assert/strict');
const { sleep } = require('../e2e/_kit.js');

const IDOK = 1, IDCANCEL = 2, IDYES = 6, IDNO = 7, NAME = [1001, 1148], PLACE = 1152; // NAMEは，ファイル名の欄の番号（保存の窓，開く窓）．PLACEは，フォルダを選ぶ窓の欄
const EACH = 5000; // ms．1つの押し方の効き目を待つ長さ
const isBox = (one) => one.class === '#32770';
const ways = new Set();

const main = async (exe) => (await exe.win('windows')).find((one) => one.title === 'UM-center' && !isBox(one));
/* その窓が出した，知らせや保存の窓 */
const from = async (exe, owner) => (await exe.win('windows')).find((one) => isBox(one) && one.owner === owner);

/* 押し方 [名前, すること] を，done() が真になるまで順に試す */
async function press(what, moves, done) {
  for (const [way, move] of moves) {
    const sent = await move().then(() => true, () => false); // その番号のボタンがない，窓がもうない
    const end = Date.now() + (sent ? EACH : 0);
    do { if (await done()) { ways.add(`${what}：${way}`); return; } await sleep(20); } while (Date.now() < end);
  }
  throw new Error(`${what}を押しても，変わらない`);
}

class Box {
  constructor(exe, hwnd) { this.exe = exe; this.hwnd = hwnd; }
  parts() { return this.exe.win('children', this.hwnd); }
  async button(id) { return (await this.parts()).find((p) => p.class === 'Button' && p.id === id && p.visible); }
  async edit() {
    const all = (await this.parts()).filter((p) => p.class === 'Edit' && p.visible);
    return all.find((p) => NAME.includes(p.id)) || all.find((p) => p.id === PLACE) || (all.length === 1 ? all[0] : undefined); // 番号がほかの値でも，1つしかなければそれ
  }
  async name() { const edit = await this.edit(); return edit && this.exe.win('text', edit.hwnd); }
  /* 場所の欄の文字．「Address: C:\…」の形．確かめには使わない */
  async place() { return (await this.parts()).filter((p) => p.class === 'ToolbarWindow32' && p.visible).map((p) => p.title).find((t) => /[:：]/.test(t)) || ''; }
  async fill(text) { A.equal(await this.exe.win('fill', (await this.edit()).hwnd, text), text); }
  async gone() { return !(await this.exe.win('windows')).some((one) => one.hwnd === this.hwnd); }
  async _press(what, id, key, done) {
    const button = await this.button(id);
    await press(what, [
      ['BM_CLICK', async () => this.exe.win('push', button.hwnd)],
      ['WM_COMMAND', () => this.exe.win('command', this.hwnd, id)],
      [`キー ${key}`, async () => { await this.exe.win('activate', this.hwnd); await this.exe.win('press', key); }],
    ], done);
  }
  ok() { return this._press('保存か開く', IDOK, 'Enter', () => this.gone()); }
  cancel() { return this._press('キャンセル', IDCANCEL, 'Esc', () => this.gone()); }
  async asked() {
    let found;
    await this._press('保存か開く', IDOK, 'Enter', async () => (found = (await this.exe.win('windows')).find((one) => isBox(one) && one.hwnd !== this.hwnd)));
    return new Ask(this.exe, found.hwnd);
  }
}
/* 上書きの確認．ボタンの番号が付かない作りのことがあるので，最後は並び順（はい，いいえ）で押す */
class Ask extends Box {
  async text() { return (await this.parts()).map((p) => p.title).filter(Boolean).join('／'); }
  _answer(what, id, last) {
    const buttons = async () => (await this.parts()).filter((p) => p.class === 'Button' && p.visible && p.enabled);
    return press(what, [
      ['BM_CLICK', async () => this.exe.win('push', (await buttons()).find((p) => p.id === id).hwnd)],
      ['TDM_CLICK_BUTTON', () => this.exe.win('task_button', this.hwnd, id)],
      ['並び順', async () => this.exe.win('push', (await buttons()).at(last ? -1 : 0).hwnd)],
    ], () => this.gone());
  }
  yes() { return this._answer('はい', IDYES, false); }
  no() { return this._answer('いいえ', IDNO, true); }
}

async function opened(exe, seconds = 15) {
  const found = await exe.until('保存か開く窓', async () => { const owner = await main(exe); return owner && from(exe, owner.hwnd); }, (one) => !!one, seconds);
  const box = new Box(exe, found.hwnd);
  await exe.until('ファイル名の欄とボタン', async () => {
    const all = [await box.edit(), await box.button(IDOK), await box.button(IDCANCEL)];
    return all.every(Boolean) || (await box.parts()).map((p) => [p.class, p.id, p.visible, p.title].join()); // なければ，あるものの一覧
  }, true);
  await exe.until('窓が出ている間，ツールの窓は操作を受けない', async () => ((await main(exe)) || {}).enabled, false);
  return box;
}

module.exports = { main, opened, ways };
