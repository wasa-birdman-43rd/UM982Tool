/* Windowsの試験の台（test/windows/_exe.js）のうち，exeがなくても確かめられるところ．本物の窓での試験は test/windows/rig.alone.js */
'use strict';
const { it } = require('node:test');
const A = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

/* 画面は開かないので，Playwrightが入っていないPC（check.py --windows）でも動くようにする */
const load = Module._load;
Module._load = (name, ...rest) => (name === 'playwright' ? {} : load(name, ...rest));
const { Exe, threads, WINDOWS } = require('./windows/_exe.js');

/* 起動した形だけの台．返事は answers から */
function fake(answers) {
  const exe = new Exe(), asked = [];
  Object.assign(exe, { pid: 4321, over: new Promise(() => {}), page: { isClosed: () => true } });
  exe.win = async (name) => { asked.push(name); return answers[name](); };
  exe.dismiss = async () => { asked.push('片付け'); };
  return { exe, asked };
}
const processes = () => [{ pid: 4321, name: 'UM-center.exe' }, { pid: 4322, name: 'msedgewebview2.exe' }];
const windows = () => [{ hwnd: 1, title: '別の題', class: 'Form', rect: [0, 0, 10, 10], hung: true }];

it('閉じるところで失敗したら，残りを止める前の様子が，失敗の文に入る', async () => {
  const { exe, asked } = fake({ processes, windows });
  exe.quit = async () => { throw new Error('UM-centerの窓がない'); };
  await A.rejects(exe.close(), (e) => {
    for (const text of [e.message, e.stack]) { // 注釈に出るのは stack の方
      A.match(text, /^(?:Error: )?UM-centerの窓がない\nexe：動いている pid 4321\nプロセス：\[ \[ 4321, 'UM-center\.exe' \], \[ 4322, 'msedgewebview2\.exe' \] \]\n窓：\[ \[ '別の題', 'Form', '0,0,10,10', '応答なし' \] \]/);
    }
    return true;
  });
  A.equal(asked.at(-1), '片付け');
});

it('様子を読めなくても，片付けまで進み，もとの失敗が残る', async () => {
  const { exe, asked } = fake({ processes: () => { throw new Error('台が落ちた'); }, windows: () => new Promise(() => {}) }); // 窓は，いつまでも返らない
  exe.quit = async () => { throw new Error('もとの失敗'); };
  const hold = setTimeout(() => {}, 60000); // later() は，プロセスを引き止めない．本物では，台とのつながりが引き止めている
  try {
    await A.rejects(exe.close(), /^Error: もとの失敗\nexe：動いている pid 4321\nプロセス：読めない：台が落ちた\n窓：読めない：5秒待っても返らない/);
  } finally { clearTimeout(hold); }
  A.equal(asked.at(-1), '片付け');
});

/* faulthandler の書いたものの形（Python 3.12） */
const DUMP = String.raw`Timeout (0:00:09)!
Thread 0x00001a10 (most recent call first):
  File "threading.py", line 355 in wait
  File "webview\\util.py", line 264 in _call

Thread 0x00001a20 (most recent call first):
  File "threading.py", line 355 in wait
  File "webview\\util.py", line 264 in _call

Thread 0x00001a14 (most recent call first):
  File "D:\\a\\UM982Tool\\app\\main.py", line 340 in closing
  File "webview\\event.py", line 42 in execute
  File "webview\\platforms\\winforms.py", line 401 in on_closing
  File "webview\\platforms\\winforms.py", line 805 in create

Thread 0x00001a18 (most recent call first):
  <no Python frame>
`;

it('スレッドの場所：1つのスレッドが1行．窓のスレッドが先．同じものは数だけ', () => {
  const rows = ['窓のスレッド　main.py:340 closing < event.py:42 execute < winforms.py:401 on_closing < winforms.py:805 create', 'threading.py:355 wait < util.py:264 _call　×2', 'Pythonの行なし'];
  A.deepEqual(threads(DUMP), rows);
  A.deepEqual(threads(`Timeout (0:00:01)!\nThread 0x1 (most recent call first):\n  File "a.py", line 1 in old\n${DUMP}`), rows); // 2回書いたら，あとのもの
  A.deepEqual(threads(`${DUMP}\n窓　閉じる前の知らせ True　閉じた知らせ False\n`), [...rows, '閉じる前の知らせ True　閉じた知らせ False']); // ×がどこまで進んだか．終わりに付ける
  A.deepEqual(threads(''), []);
});

it('閉じても終わらなかったら，窓の様子とスレッドの場所が，失敗の文に入る．Windowsでは，もう一度×を送った結果も', async () => {
  const { exe } = fake({ windows: () => [{ title: 'UM-center', class: 'Form', enabled: true, hung: false }], answer: () => 3, close: () => 2 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'um982-')), hold = setTimeout(() => {}, 60000);
  exe.stacks = path.join(folder, 'stacks.txt');
  fs.writeFileSync(exe.stacks, DUMP);
  exe.detach = async () => {};
  try {
    await A.rejects(exe.ended(), (e) => {
      A.match(e.message, /^閉じても，15秒で終わらない\n窓：.*UM-center.*\nスレッドの場所：\n {2}窓のスレッド　main\.py:340 closing/);
      A.match(e.message, /Pythonの行なし/);
      if (WINDOWS) A.match(e.message, /もう一度×を送ると：4秒待っても終わらない$/);
      return true;
    });
  } finally { clearTimeout(hold); fs.rmSync(folder, { recursive: true }); }
});

it('閉じ忘れたexeは，最後に止めて，失敗にする', async () => {
  const { exe, asked } = fake({ processes, windows });
  exe.over = Promise.resolve('終了コード 0');
  Exe.left.add(exe);
  await A.rejects(Exe.end(), /閉じ忘れたexe/);
  A.deepEqual([asked, Exe.left.size], [['片付け'], 0]);
  A.equal(process.exitCode, 1); // run.py は，終了コードで合否を決める
  process.exitCode = undefined;
  await Exe.end();
  A.equal(process.exitCode, undefined);
});

it('閉じたあとに固まり，exeの中の見張りが終わらせたときは，失敗にする', async () => {
  const quit = async (over, after) => {
    const { exe } = fake({ windows: () => [], close: () => 2 });
    Object.assign(exe, { arm: async () => true, detach: async () => {}, page: { evaluate: async () => {} }, over: new Promise((done) => setTimeout(done, after, over)) });
    return exe.quit();
  };
  A.ok(await quit('終了コード 0', 5) < 5000);
  await A.rejects(quit('終了コード 1', 5), /ふつうに終わっていない.*終了コード 1/);
});
