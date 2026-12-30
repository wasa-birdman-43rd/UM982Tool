/* 通し試験の土台．本物の部品だけをつなぐ．

   擬似UM982（build/host/sim_host）と試験用の配信局（test/caster.py） ＝ _bridge.py の中の Link，Corr，Store，Api ＝ web/ の画面（Chromium）
   偽物は，pywebviewの代わりのHTTPと，窓の操作（保存先と，開くファイルを選ぶ窓）だけ．

   const { suite, scene } = require('./_kit.js');
   suite(() => {
     scene('題', async (ui) => {
       const board = await ui.board({ scn: 'WEAK', first: ui.BASIC });
       await ui.connect(board);
       await ui.until('診断', ui.states, ['正常', '正常', '正常', '注意', '注意', '—']);
     });
   });

   Ui.open({ beside: ui })    2つ目を起動する．設定と記録の置き場所は，1つ目と同じ．終わったら close() する
   scene の前の引数 { split: バイト数 }   記録を分ける大きさを縮める

   場面（scene）ごとに，台，一時フォルダ，画面が別になる．1ファイルの中の場面は同時に動く．suite の引数で数を絞れる．
   失敗したら，artifacts/e2e/ に画面の写し（.png）と，そのときの値（.txt）を残す．画面の中の例外と console.error も失敗にする．

   基板  ui.board({ scn:'OK', speed:1, pty:false, first:[先に送る命令], name:'USB-SERIAL CH340', ident, listed:true })
     ident は 'VID:PID:シリアル番号'．省くと，TCPは ''，pty は1つずつ違うもの．listed が偽なら一覧に出さない
     b.device()    ポートの名前．pty は，抜き差しで必ず変わる
     b.commands()  PCから届いた命令の行の配列．補正データが混ざるときは b.heard()（届いたバイト列．1文字＝1バイト）．pty では使えない
     b.said()      基板が出した文字列の，終わりの約2 MB
     b.when()      それを出した [時刻ms, バイト数] を，はじめから全部．台の時計（Pythonの time.perf_counter）
     b.came()      PCから届いた [時刻ms, バイト数]．同じ形，同じ時計
     b.drop(秒)    抜いて，その秒数のあと挿す
     b.linked()    PCがつながっているか．pty では使えない
     ui.BASIC      「基本の出力」と同じ命令．first に渡すと，つないだときには，もう出力が流れている
   配信局  ui.caster({ mode, version, user, password, period, gga })  意味は test/caster.py
     c.port  c.host  c.stop()  c.start()（同じ番号で待ち直す）  c.requests()  c.sent()（送ったバイト数）  c.data()（送ったバイト列．1文字＝1バイト）  c.when()（1周期ごとの，送った [時刻ms, バイト数]．b.came() と同じ時計）  c.linked()（つながっている相手がいるか）
     c.hold(true)  つないだまま流すのを止める．c.hold(false) で続ける．流れたままだと，混んだPCでは，画面と送った量を続けて読む間に，次が流れる
   2台目のシリアル  ui.feeder({ baud:115200, period:1 })  RTCMを流す擬似端末．相手がbaudで開いている間だけ流す
     f.device  f.data()  f.unplug()  f.plug()（同じ名前で挿し直す）  f.hold(真偽)
   操作
     ui.connect(board)       一覧から選び，接続を押し，つながるまで待つ
     ui.choose(名前)         ポートの一覧から選ぶだけ．基板か，一覧に出る文字の一部
     ui.baud('自動')  ui.layout('設定')  ui.menu('受信機', '基板に保存')  ui.press('F2')
     ui.type('SIM WEAK')     コンソールに打って Enter
     ui.answer('やめる')     確認のボタンを押す
     ui.page                 Playwright の Page．ほかの操作はこれで
   読む
     ui.status()   ステータスバー {port,model,lines,last,diag,paused,rec,say,fake}．出ていないものは ''
     ui.states()   診断の6行の状態．ui.values() はその値の欄．ui.advice() は処置
     ui.table('#nav')        表を {行の見出し:[ほかのセルの文字]} にしたもの．1回で全部読むので，行どうしは同じときの値
     ui.heading()            方位の枠の値 {方位,σ,ピッチ,基線長,設定,差,相対}
     ui.text(selector)       文字．なければ null
     ui.asking()             出ている確認の文．なければ null
   待つ．画面は0.1秒ごとに描くので，操作した直後の値は ui.until で読む
     ui.until(題, 読む関数, 期待, 秒=10)   期待は，値か，真偽を返す関数．合ったら読んだ値を返す．合わなければ，最後の値を書いて失敗
     ui.keep(題, 読む関数, 期待, 秒)       その秒数の間，ずっと合っていることを確かめる
     ui.watchFake()          呼んでから，「擬似UM982」の表示が消えていないかを見続ける．戻り値の関数を await で呼ぶと，消えていれば失敗
   ファイル
     ui.folder      一時フォルダ．ui.logs は記録の置き場所，ui.settings() は保存された設定（なければ null）
     ui.file(名前, 中身) → 場所    ui.pick(場所)  次から「開く」で選ぶファイル．'' ならやめる    ui.saved() 「保存」で選んだ場所の一覧
   ui.restart()     画面を閉じて，起動し直す．設定，基板，配信局は残る
   ui.stdout  ui.stderr   台が出した文字の全部
   ui.rig(名前, …)  _bridge.py の Rig の関数を直接呼ぶ

   Windowsのexeを動かす台（test/windows/_exe.js）は，この Ui を継いで，画面の出し方だけを替えている． */
'use strict';
const { describe, it, after } = require('node:test');
const A = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { pathToFileURL } = require('node:url');
const { isDeepStrictEqual, inspect } = require('node:util');
const { chromium } = require('playwright');
const UM = require('../../web/core.js');

const ROOT = path.join(__dirname, '../..');
const PAGE = pathToFileURL(path.join(ROOT, 'web/index.html')).href;
const FILE = path.basename(process.argv[1] || 'e2e', '.js');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/* pyserialの入ったPython．check.py から動かすと，check.py と同じもの．worktreeでは，元の場所の .venv を使う */
function python() {
  if (process.env.PYTHON) return process.env.PYTHON;
  let home = ROOT;
  try { home = path.dirname(execFileSync('git', ['-C', ROOT, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim()); } catch { /* gitの外 */ }
  return [ROOT, home].map((dir) => path.join(dir, '.venv/bin/python')).find((file) => fs.existsSync(file)) || 'python3';
}

/* 画面の中で動く．pywebviewと同じく，ページを読み終えてから関数を置き，pywebviewready を出す */
function inject({ port, names }) {
  const call = (name) => async (...args) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/${name}`, { method: 'POST', body: JSON.stringify(args) });
    const body = await r.json();
    if (!r.ok) throw new Error(body);
    return body;
  };
  addEventListener('load', () => setTimeout(() => {
    window.pywebview = { api: Object.fromEntries(names.map((name) => [name, call(name)])) };
    dispatchEvent(new CustomEvent('pywebviewready'));
  }));
}

let browser = null; // 1ファイルに1つ
const launch = () => (browser ||= chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] }));

class Ui {
  BASIC = UM.BASIC;
  errors = [];
  boards = [];
  stdout = '';
  stderr = '';

  static async open(options = {}) {
    const ui = new this();
    for (const name of ['states', 'values', 'advice', 'status', 'asking', 'heading', 'settings', 'saved']) ui[name] = ui[name].bind(ui); // until に，そのまま渡せるように
    try { await ui.begin(options); } catch (e) { await ui.close().catch(() => {}); throw e; }
    return ui;
  }
  static async end() { if (browser) await (await browser).close(); }
  async begin({ size = [1440, 860], settings, beside, split }) {
    this.size = size;
    this.folder = beside ? beside.folder : fs.mkdtempSync(path.join(os.tmpdir(), 'um982-e2e-'));
    this.guest = !!beside; // フォルダは，1つ目が消す
    this.logs = path.join(this.folder, 'Documents/UM-center');
    if (settings) this.keepSettings(settings);
    await this.partner(path.join(__dirname, '_bridge.py'), { HOME: this.folder, ...(split && { UM982_SPLIT: String(split) }) });
    await this.show();
  }
  /* 相手と道具を受け持つPythonを起動し，最初の1行を待つ */
  async partner(script, env = {}) {
    this.process = spawn(python(), [script, this.folder], { env: { ...process.env, ...env, PYTHONUTF8: '1' } });
    this.process.stderr.on('data', (data) => { this.stderr += data; });
    this.process.stdout.on('data', (data) => { this.stdout += data; });
    this.gone = new Promise((done) => { this.process.on('close', done); this.process.on('error', (e) => { this.stderr += e; done(); }); });
    const lines = readline.createInterface({ input: this.process.stdout }), first = await Promise.race([new Promise((done) => lines.once('line', done)), this.gone]);
    if (typeof first !== 'string') throw new Error(`台が起動しない\n${this.stderr}`);
    this.ready = JSON.parse(first);
  }
  async dismiss() {
    if (!this.process) return;
    this.process.stdin.on('error', () => {});
    this.process.stdin.end();
    let timer;
    const late = new Promise((done) => { timer = setTimeout(done, 12000, true); }); // 台は，片付けが止まっても5秒で終わる作り（_bridge.py の serve）．それも効かないときに，試験の全体を止めない
    if (await Promise.race([this.gone, late])) { this.process.kill('SIGKILL'); this.stderr += '\n台が，12秒たっても片付け終わらないので止めた'; }
    clearTimeout(timer);
  }
  async show() {
    this.context = await (await launch()).newContext({ viewport: { width: this.size[0], height: this.size[1] }, acceptDownloads: false });
    const page = this.page = await this.context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => this.errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') this.errors.push(m.text()); });
    await page.addInitScript(inject, this.ready);
    await page.goto(`${PAGE}#app`);
    await this.booted();
  }
  /* 設定を読み終え，そのあとに1回描くまで．混んでいると，読む前にも描かれているので，1度空にして，また書かれるのを待つ */
  booted(options) {
    return this.page.waitForFunction(() => {
      if (!window.APP || !APP.poller) return false;
      const node = document.getElementById('s-port');
      if (!window.emptied) { window.emptied = true; node.textContent = ''; }
      return node.textContent;
    }, undefined, options);
  }
  async close() {
    if (this.context) await this.context.close().catch(() => {});
    await this.dismiss();
    if (this.folder && !this.guest) fs.rmSync(this.folder, { recursive: true, force: true });
  }
  async restart() {
    await this.context.close();
    await this.rig('restart');
    await this.show();
  }
  rig(name, ...args) { return this.ask('rig', name, ...args); }
  async ask(kind, name, ...args) {
    const r = await fetch(`http://127.0.0.1:${this.ready.port}/${kind}/${name}`, { method: 'POST', body: JSON.stringify(args), signal: AbortSignal.timeout(60000) }).catch((e) => { throw new Error(`${name}：台から返事がない　${e.message}`); }), body = await r.json();
    if (!r.ok) throw new Error(`${name}：${body}`);
    return body;
  }

  /* ---- 相手 ---- */
  async board(options = {}) {
    const { number } = await this.rig('board', options), ask = (name, ...args) => this.rig(name, number, ...args);
    const board = {
      device: () => ask('device'), drop: (seconds) => ask('drop', seconds), heard: () => ask('heard'), said: () => ask('said'), linked: () => ask('linked'),
      commands: async () => (await ask('heard')).split(/[\r\n]+/).filter(Boolean),
      when: () => ask('when'), came: () => ask('came'),
    };
    this.boards.push(board);
    return board;
  }
  async caster(options = {}) {
    const { number, port } = await this.rig('caster', options), ask = (name) => () => this.rig(name, number);
    return { host: '127.0.0.1', port, stop: ask('caster_stop'), start: ask('caster_start'), requests: ask('requests'), sent: ask('caster_sent'), data: ask('caster_data'), when: ask('caster_when'), linked: ask('caster_linked'), hold: (on) => this.rig('caster_hold', number, on) };
  }
  async feeder(options = {}) {
    const { number, device } = await this.rig('feeder', options);
    return { device, data: () => this.rig('feeder_data', number), unplug: () => this.rig('feeder_plug', number, false), plug: () => this.rig('feeder_plug', number, true), hold: (on) => this.rig('feeder_hold', number, on) };
  }

  /* ---- 操作 ---- */
  async choose(what) {
    const name = typeof what === 'string' ? what : await what.device();
    await this.page.locator('#port').click();
    await this.page.locator('.pop [role^=menuitem]', { hasText: name }).click();
  }
  async baud(name) {
    await this.page.locator('#baud').click();
    await this.page.locator('.pop').getByText(String(name), { exact: true }).click();
  }
  async layout(name) {
    await this.page.locator('#layout').click();
    await this.page.locator('.pop').getByText(name, { exact: true }).click();
  }
  async menu(bar, name) {
    await this.page.locator('#menu > span', { hasText: bar }).click();
    await this.page.locator('.pop').getByText(name, { exact: true }).click();
  }
  press(key) { return this.page.keyboard.press(key); }
  async type(command) {
    const input = this.page.locator('#cmd input');
    await input.fill(command);
    await input.press('Enter');
  }
  answer(name) { return this.page.locator('#ask').getByRole('button', { name, exact: true }).click(); }
  async connect(board) {
    if (board) await this.choose(board);
    await this.page.locator('#tb').getByRole('button', { name: '接続', exact: true }).click();
    await this.until('つながる', () => this.page.evaluate(() => [APP.link.state, APP.link.error]), ['open', '']);
  }

  /* ---- 読む ---- */
  text(selector) { return this.page.evaluate((s) => { const n = document.querySelector(s); return n && n.textContent; }, selector); }
  status() {
    return this.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#sb > span')].map((n) => [n.id.replace('s-', ''), n.getClientRects().length ? n.textContent : ''])));
  }
  _diag(k) { return this.page.evaluate((k) => [...document.querySelectorAll('#diag tr')].slice(1).map((r) => r.cells[k].textContent), k); }
  states() { return this._diag(1); }
  values() { return this._diag(2); }
  advice() { return this.text('#fix'); }
  asking() { return this.text('#ask p'); }
  table(selector) {
    return this.page.evaluate((s) => Object.fromEntries([...document.querySelectorAll(`${s} tr`)].filter((r) => r.cells.length > 1).map((r) => [r.cells[0].textContent.trim(), [...r.cells].slice(1).map((c) => c.textContent)])), selector);
  }
  heading() {
    return this.page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#hv > div')].reverse().map((r) => [r.children[0].textContent, r.children[1].textContent])));
  }

  /* ---- 待つ ---- */
  async until(what, read, want, seconds = 10) {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      const got = await read();
      if (typeof want === 'function' ? want(got) : isDeepStrictEqual(got, want)) return got;
      if (Date.now() > end) A.fail(`${what}：${seconds}秒待っても合わない\n  期待 ${typeof want === 'function' ? want : inspect(want)}\n  実際 ${inspect(got)}`);
      await sleep(30);
    }
  }
  async keep(what, read, want, seconds) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(30)) {
      const got = await read();
      if (!(typeof want === 'function' ? want(got) : isDeepStrictEqual(got, want))) A.fail(`${what}：続かなかった\n  期待 ${typeof want === 'function' ? want : inspect(want)}\n  実際 ${inspect(got)}`);
    }
  }
  async watchFake(want = '擬似UM982') {
    await this.until('偽データの表示', async () => (await this.status()).fake, want);
    await this.page.evaluate((want) => {
      const seen = window.fakeSeen = { count: 0, wrong: [] }, node = document.getElementById('fake'); // 描くたびに見る
      (function look() {
        const r = node.getBoundingClientRect(), whole = r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
        seen.count++;
        if (node.textContent !== want || !whole) seen.wrong.push([Math.round(performance.now()), node.textContent, whole]);
        requestAnimationFrame(look);
      })();
    }, want);
    return async () => {
      const seen = await this.page.evaluate(() => ({ count: fakeSeen.count, wrong: fakeSeen.wrong.slice(0, 5) }));
      A.ok(seen.count > 10, `偽データの表示を見た回数 ${seen.count}`);
      A.deepEqual(seen.wrong, [], '偽データの表示が消えた［時刻ms，文字，全部見えるか］');
    };
  }

  /* ---- ファイル ---- */
  get settingsFile() { return path.join(this.folder, '.config/UM-center/settings.json'); }
  keepSettings(settings) {
    fs.mkdirSync(path.dirname(this.settingsFile), { recursive: true });
    fs.writeFileSync(this.settingsFile, JSON.stringify(settings));
  }
  settings() { return fs.existsSync(this.settingsFile) ? JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')) : null; }
  file(name, body) {
    const place = path.join(this.folder, name);
    fs.writeFileSync(place, body);
    return place;
  }
  pick(place) { return this.rig('pick', place); }
  saved() { return this.rig('saved'); }

  async photo() {} // 画面の画像．Windowsの台だけが残す

  /* 失敗したときの写し．返すのは，失敗の文に足すもの */
  async leave(base, error) {
    fs.mkdirSync(path.dirname(base), { recursive: true });
    const tail = (text, n) => String(text).slice(-n), quiet = (job) => job.catch((e) => `読めない：${e.message}`);
    const parts = [error.stack, '---- 画面の例外', this.errors.join('\n')];
    if (this.page && !this.page.isClosed()) {
      await quiet(this.page.screenshot({ path: `${base}.png` }));
      parts.push('---- ステータスバー', inspect(await quiet(this.status())), '---- 診断', inspect(await quiet(this.states())), inspect(await quiet(this.values())),
        '---- コンソール', tail(await quiet(this.page.evaluate(() => APP.rx.raw.slice(-60).map((r) => `${r.t.toFixed(0)} ${r.kind || '  '} ${r.text}`).join('\n'))), 8000));
    }
    for (const [i, board] of this.boards.entries()) parts.push(`---- 基板${i} に届いた文字列`, tail(await quiet(board.heard()), 1000));
    parts.push('---- 台', tail(this.stderr, 4000));
    fs.writeFileSync(`${base}.txt`, parts.join('\n'));
    return `写し：${base}.png，.txt`;
  }
}

/* 失敗の文に足す．表示されるのは stack の方なので，そちらにも，元の文のすぐ後ろに入れる */
function explain(error, text) {
  const before = error.message, { stack } = error;
  error.message = `${before}\n${text}`;
  error.stack = String(stack).includes(before) ? String(stack).replace(before, () => error.message) : `${error.message}\n${stack}`;
}

/* 場面の道具．Kindは，Uiか，それを継いだもの．folderは写しを残すところ．limitは1つの場面の長さ[ms]で，scene の options.limit でも変えられる */
function bench(Kind, folder, { limit = 90000, atOnce = 3 } = {}) {
  function scene(name, options, work = options) {
    if (work === options) options = {};
    const timeout = options.limit || limit;
    it(name, { timeout }, async () => {
      const began = Date.now(), base = path.join(ROOT, folder, `${FILE}-${name.replace(/[^\p{L}\p{N}]+/gu, '_')}`);
      for (const end of ['.png', '.txt']) fs.rmSync(base + end, { force: true });
      const ui = await Kind.open(options);
      let failed = null, timer;
      try {
        // 時間切れでも写しを残せるように，itより先に終える
        await Promise.race([work(ui), new Promise((_, no) => { timer = setTimeout(no, began + timeout * 0.9 - Date.now(), new Error(`${timeout * 0.9e-3}秒で終わらない`)); })]);
        A.deepEqual(ui.errors, [], '画面の中の例外');
        A.equal(ui.stderr, '', '台のエラー出力');
      } catch (error) {
        failed = error;
        explain(error, await ui.leave(base, error));
      }
      clearTimeout(timer);
      try { await ui.close(); } catch (error) { if (failed) explain(failed, `片付けでも失敗：${error.message}`); else failed = error; }
      if (failed) throw failed;
    });
  }
  /* atOnce：同時に動かす場面の数 */
  function suite(work, count = atOnce) {
    describe(FILE, { concurrency: count }, () => {
      work();
      after(() => Kind.end());
    });
  }
  return { suite, scene };
}

module.exports = { ...bench(Ui, 'artifacts/e2e'), bench, explain, sleep, UM, ROOT, Ui };
