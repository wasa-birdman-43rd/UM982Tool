/* Windowsの試験の台（test/windows/_exe.js）のうち，exeがなくても確かめられるところ．本物の窓での試験は test/windows/rig.alone.js */
'use strict';
const { it } = require('node:test');
const A = require('node:assert/strict');
const Module = require('node:module');

/* 画面は開かないので，Playwrightが入っていないPC（check.py --windows）でも動くようにする */
const load = Module._load;
Module._load = (name, ...rest) => (name === 'playwright' ? {} : load(name, ...rest));
const { Exe } = require('./windows/_exe.js');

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
