/* Windowsの試験の台．本物のexe（dist/UM-center.exe）を起動し，その画面を外から動かす．

   const { suite, scene } = require('./_exe.js');
   suite(() => {
     scene('題', { settings: { base: 0.5 } }, async (exe) => {
       const board = await exe.board({ first: exe.BASIC });
       await exe.connect(board);
       await exe.until('診断', exe.states, ['正常', '正常', '正常', '正常', '正常', '—']);
     });
   });

   動かし方    python test/windows/run.py dist/UM-center.exe          全部．Actionsでは注釈に出す
               python test/windows/run.py dist/UM-center.exe connect  test/windows/connect.js だけ
   ほかと同時に動かすと値が変わる場面（時間，メモリ，キーと一番前の窓）は，名前の終わりを .alone.js にする．ほかが終わってから，1つずつ動く．
   場面は180秒まで．長いものは scene の設定に limit:ミリ秒 を足す．画面の大きさをそろえて見るときは size:[幅, 高さ]（CDPの上書き．窓の大きさは変わらない）．

   ==== exeの起動のしかた ====
   1. 場面ごとに，日本語と空白の入ったフォルダ（exe.root）を作る
   2. _rig.py を1つ起動する．擬似UM982，配信局，Win32の操作はこの中
   3. 次の環境変数で，exeを起動する
        UM_CENTER_DEBUG_PORT  空いている番号．画面を外から動かす口（CDP）が，127.0.0.1のその番号に開く
        UM_CENTER_STACKS      固まったときに，exeが自分のスレッドの場所を書くファイル．頼むのは，閉じる前（arm）．窓とは別のスレッドが，GILなしで書く
        APPDATA               exe.appdata（設定の置き場所）
        TEMP，TMP             exe.temp（_MEI* と，WebView2の一時フォルダができる）
        PYTHON で始まるもの   消す
      「ドキュメント」（exe.documents）は，Windowsに聞く作りなので替えられない．本物のフォルダを使う．できたものは run.py が最後に消す
   4. Playwrightの connectOverCDP でつなぐ
   5. つながった画面が，起動したexeのものかを確かめる（prove）
        ・口を開いているのが，起動したexeの子孫か
        ・ページの場所が，そのexeが exe.temp に展開した web/index.html か
        ・画面の隅に塗った色が，そのexeの窓の画素に出るか（決まっていない色で2回）
   環境変数 UM_CENTER_EXE に命令を入れると，dist/UM-center.exe の代わりにそれを起動する．手元のLinuxで，台だけを確かめるため
        UM_CENTER_EXE="python app/main.py" python test/windows/run.py     （PyQt6とXvfbが要る．窓の操作は使えない）

   ==== 後始末 ====
   場面が終わると，×と同じ操作で閉じ，終わるまで15秒待つ．終わらなければ，その場面は失敗にして，強制終了する．
   そのとき失敗の文に，閉じる前と今の窓の様子，exeの全部のスレッドの場所，もう一度×を送ると閉じたかを入れる（stuck）．もう一度で閉じても，失敗のまま．
   閉じるところで失敗したら，残りを止める前に，そのときの様子（brief）を失敗の文に足す．
   止めるのは，起動したexeと，その子孫だけ．番号と作られた時刻で見分ける（_win.py）．名前でまとめて止めない．
   そのあと exe.root を消す．

   ==== exe の持ちもの ====
   test/e2e/_kit.js の Ui と同じ名前のものは，同じ働き（page，board，caster，connect，until，keep，status，states，table，heading，…）．違うところ
     ポートの一覧   擬似UM982は socket:// で，Windowsの一覧には出ない．画面がPythonに一覧を聞くところにだけ，足している
     exe.feeder，board({pty:true})   使えない（Windowsに擬似端末がない）
     exe.pick，exe.saved            使えない．保存と開く窓は本物が出るので，exe.win で動かす
     場面の設定の size   ない．窓の大きさは本物のまま
   足したもの
     exe.pid          起動したプロセス（exeは，自分を展開してから，本体をもう1つ起動する）
     exe.pids()       それと子孫のうち，今動いているもの．WebView2も入る．閉じたあとに呼べば，残ったもの
     exe.memory()     その全部の，自分だけが使っている量（プライベート バイト）の合計[バイト]．共有の分を二重に数えない
     exe.root  exe.appdata  exe.temp  exe.documents  exe.logs（ドキュメント\UM-center）
     exe.win(名前, …)  _win.py の関数．processes() commands()（起動の命令） windows(every) children(hwnd) front() minimize() restore() maximize() placement() activate() close()
                      press('Ctrl+L') write('文字') click(x,y) pixel(x,y) picture(場所, screen)．hwndを省くと，ツールの窓
                      stop(pid) 1つだけ強制終了  end_task() タスクの終了と同じ合図．保存と開く窓は _dialog.js，閉じたあとに残るものは _after.js
                      answer() 窓が返事をするまでのms．0.5秒でしなければ null  freeze() thaw() 窓のスレッドを止める，動かす
                      窓の題，場所，形は，窓が返事をしなくても読める．部品の文字（children の title，text(hwnd)）は，返事がないと読めず，null になる
     exe.quit()       ×で閉じる．プロセスが終わるまでのmsを返す．15秒で終わらなければ失敗．窓の返事が遅ければ，測った値に残す
     exe.kill()       強制終了
     exe.ended()      口を切り，プロセスが終わるのを待つ．quit()とkill()のほかの方法で終わらせたときに呼ぶ
     exe.start()      同じ設定でもう一度起動する．画面が出るまでのmsを返す．前回のポートが擬似UM982なら，一覧に足してから画面を1回読み直す（起動の直後は，まだ足せていないため）
     exe.restart()    quit() と start()．先に終わっていれば，start() だけ
     exe.reload()     画面だけを読み直す．Pythonの側は動いたまま．設定とポートの一覧は，読み直される
     exe.over         終わったら解決するPromise．「終了」のメニューのように，exeが自分で終わるとき
     Exe.open({ beside: exe })   2つ目を起動する．設定の置き場所と一時フォルダは，1つ目と同じもの．終わったら close() する
     exe.win('cover')  exe.win('uncover')  画面の全部を覆うふつうの窓を，ツールの窓のすぐ上に出す．消して，ツールの窓を前に出す．exe.win('exposure')  最小化しているか，どれだけ見えているか，一番前の窓の題
     exe.rig('clock')  exe.rig('ticks')  exe.rig('serial_ports')   台の時計，Pythonの時計の刻み，Windowsの表にあるポートの名前
     exe.detach()  exe.attach()   外から動かす口を，exeを動かしたまま切る，つなぎ直す
     exe.focus(偽)    ほかの窓が前にあっても，画面を「見えていて，フォーカスがある」ことにするのをやめる．ふだんは真（場面を同時に動かすため）
     exe.session      CDPを直接使う口．exe.session.send('Emulation.setDeviceMetricsOverride', {…}) など
     exe.note(題, 値)  測った値．run.py が最後の注釈にまとめる
     exe.photo(名前)   画面の画像を artifacts/windows/ に残す．1色しかなければ，run.py が失敗にする

   注意：最小化したときの間引きを測るときは，測る仕掛けをページに入れてから detach() し，終わったら attach() して読む．
         つながっている間は，exe.focus(true) でなくても，ブラウザが間引きをゆるめることがある．
*/
'use strict';
const A = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { inspect } = require('node:util');
const { chromium } = require('playwright');
const { bench, explain, sleep, UM, ROOT, Ui } = require('../e2e/_kit.js');

const WINDOWS = process.platform === 'win32';
const FOLDER = 'artifacts/windows', FILE = path.basename(process.argv[1] || 'exe', '.js');
const ATTACH = 60000, LEAVE = 15000; // 画面につながるまでと，閉じ終わるまでに待つ長さ[ms]
const SILENT = 'exeが書かない';
const SLOW = 5000; // 閉じるのにこれより長くかかったら，そのとき全部のスレッドがどこにいたかを残す[ms]．ふだんは3〜4秒
const within = (place, folder) => { const r = path.relative(fs.realpathSync.native(folder), fs.realpathSync.native(place)); return !r.startsWith('..') && !path.isAbsolute(r); };
const later = (ms) => new Promise((done) => setTimeout(done, ms, null).unref()); // 競争の片方に使う．待っている間に用が済んだら，プロセスを引き止めない
/* 失敗の文に足すものを読む．読めないとき，5秒で返らないとき（画面が固まった）は，そう書く */
const quiet = async (job) => { try { return await Promise.race([job(), later(5000).then(() => { throw new Error('5秒待っても返らない'); })]); } catch (e) { return `読めない：${String(e.message).split('\n')[0]}`; } };

/* faulthandler の書いたものを，短くする．1つのスレッドを1行にし，上にあるほど今の場所．同じものは数だけ．窓のスレッド（winforms.py の create）が先 */
function threads(text) {
  const all = new Map(), last = text.slice(Math.max(0, text.lastIndexOf('Timeout (')));
  for (const part of last.split(/^(?:Current thread|Thread) .*$/m).slice(1)) {
    const rows = [...part.matchAll(/File "(?:.*[\\/])?([^"\\/]+)", line (\d+) in (.+)/g)].filter(([, , , name]) => !name.startsWith('_bootstrap')).map(([, file, line, name]) => `${file}:${line} ${name.trim()}`);
    const key = (rows.length > 9 ? [...rows.slice(0, 7), '…', rows.at(-1)] : rows).join(' < ') || 'Pythonの行なし';
    all.set(key, (all.get(key) || 0) + 1);
  }
  const form = (row) => /winforms\.py:\d+ create/.test(row), seen = [...last.matchAll(/^窓　(.*)$/gm)].map(([, row]) => row); // どこまで閉じたか（app/main.py の close_seen）
  return [...[...all].sort((a, b) => form(b[0]) - form(a[0])).map(([row, n]) => `${form(row) ? '窓のスレッド　' : ''}${row}${n > 1 ? `　×${n}` : ''}`), ...seen];
}

/* 起動する命令 [プログラム, …引数] */
function command() {
  const text = process.env.UM_CENTER_EXE || path.join(ROOT, 'dist/UM-center.exe');
  if (fs.existsSync(text)) return [path.resolve(text)];
  return text.split(/\s+/).map((part) => (/[\\/]/.test(part) && fs.existsSync(part) ? path.resolve(part) : part));
}
/* 今の環境変数を，大文字小文字を区別せずに替えたもの．値が null なら消す */
function environment(change) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^PYTHON/i.test(name) && !Object.keys(change).some((k) => k.toLowerCase() === name.toLowerCase())));
  return { ...env, ...change };
}
function freePort() {
  return new Promise((done, fail) => { const door = net.createServer().on('error', fail).listen(0, '127.0.0.1', () => { const { port } = door.address(); door.close(() => done(port)); }); });
}
/* 画面の中で動く．Pythonの ports() の答えに，試験の相手を足す */
function addPorts() {
  const wrap = () => { const { api } = window.pywebview, real = api.ports; api.ports = async () => [...await real(), ...await window.um982Ports()]; };
  if (window.pywebview && window.pywebview.api && window.pywebview.api.ports) wrap(); else addEventListener('pywebviewready', wrap, { once: true, capture: true });
}

class Exe extends Ui {
  static left = new Set(); // 開いて，まだ片付けていないもの
  /* 場面ごとに片付けている．残っていれば，ここで止めて，失敗にする．残すと，nodeが終わらない */
  static async end() {
    const left = [...Exe.left];
    for (const exe of left) await exe.close().catch(() => {});
    if (left.length) process.exitCode = 1; // afterだけが落ちたとき，nodeの終了コードは0になる
    A.deepEqual(left.map((exe) => exe.pid), [], '閉じ忘れたexe');
  }
  async begin({ settings, beside, size }) {
    Exe.left.add(this);
    this.traces = [];
    this.size = size;
    // os.tmpdir() は C:\Users\RUNNER~1 の形のことがある．本当の名前に直す
    this.folder = this.root = beside ? beside.root : fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), '鳥人間 電装-'));
    this.guest = !!beside; // フォルダは，1つ目が消す
    this.appdata = path.join(this.root, '設定');
    this.temp = path.join(this.root, '一時 フォルダ');
    for (const folder of [this.appdata, this.temp]) fs.mkdirSync(folder, { recursive: true });
    if (settings) this.keepSettings(settings);
    try {
      await this.partner(path.join(__dirname, '_rig.py'), WINDOWS ? {} : { HOME: this.root });
      this.documents = this.ready.documents;
      this.logs = path.join(this.documents, 'UM-center');
      await this.start();
    } catch (e) { explain(e, await this.brief()); throw e; }
  }

  /* ---- 起動と終了 ---- */
  async start() {
    A.ok(!this.over || await Promise.race([this.over, false]), '前のexeが動いている');
    const [program, ...rest] = command();
    this.port = await freePort();
    this.stacks = `${this.root}-${this.port}.txt`; // rootの外．場面が，rootの中身の一覧を比べることがある
    this.traces.push(this.stacks);
    this.began = Date.now();
    this.output = '';
    this.before = null;
    this.app = spawn(program, rest, {
      cwd: this.root,
      env: environment({ UM_CENTER_DEBUG_PORT: String(this.port), UM_CENTER_STACKS: this.stacks, ...(WINDOWS ? { APPDATA: this.appdata, TEMP: this.temp, TMP: this.temp } : { HOME: this.root, TMPDIR: this.temp }) }),
      stdio: ['ignore', ...(WINDOWS ? ['ignore', 'ignore'] : ['pipe', 'pipe'])],
    });
    this.over = new Promise((done) => {
      this.app.on('error', (e) => done(`起動できない：${e.message}`));
      this.app.on('exit', (code, signal) => done(`終了コード ${code ?? signal}`));
    });
    for (const pipe of [this.app.stdout, this.app.stderr]) if (pipe) pipe.on('data', (data) => { this.output = (this.output + data).slice(-4000); });
    this.pid = this.app.pid;
    if (this.pid) await this.win('follow', this.pid);
    await this.attach();
    await this.booted();
    const boot = Date.now() - this.began;
    this.proof = await this.prove();
    if (this.size) await this.session.send('Emulation.setDeviceMetricsOverride', { width: this.size[0], height: this.size[1], deviceScaleFactor: 1, mobile: false });
    await this.page.addInitScript(addPorts);
    await this.page.evaluate(addPorts);
    const saved = (this.settings() || {}).port;
    if (saved && (await this.rig('listing')).some((p) => p.device === saved.device && p.id === saved.id)) {
      await this.reload();
    }
    return boot;
  }
  async reload() {
    // 読み直している間に前の poll() の返事が来ると，pywebviewの答えの受け口がまだなく，例外になる．先に止める
    await this.page.evaluate(async () => { APP.poller.stop(); await new Promise((done) => setTimeout(done, 100)); await APP.api.poll(); });
    await this.page.reload({ timeout: 30000 }); // 起動（booted）と同じ長さ
    await this.booted();
  }
  /* 画面の中の例外を集める．つなぐ前に出ていた分も入れる */
  async listen() {
    const take = (m) => { if (m.type() === 'error') this.errors.push(m.text()); };
    this.page.on('pageerror', (e) => this.errors.push(String(e)));
    this.page.on('console', take);
    this.errors.push(...(await this.page.pageErrors()).map(String));
    (await this.page.consoleMessages()).forEach(take);
  }
  /* 起動したときの知らせは，6秒で消える．このあとの台の用意（prove）が混んで長引くと，場面が読む前に消えるので，すぐ読んでおく */
  async booted() {
    await super.booted({ timeout: 30000 });
    this.said = (await this.status()).say;
  }
  /* 口が開くのを待ってつなぎ，ツールのページを探す */
  async attach() {
    const url = `http://127.0.0.1:${this.port}`, end = Date.now() + ATTACH;
    const wait = async (what) => {
      const over = await Promise.race([this.over, sleep(100)]);
      if (over) throw new Error(`${what}が出る前に，exeが終わった：${over}`);
      if (Date.now() > end) throw new Error(`${what}が，${ATTACH / 1000}秒待っても出ない`);
    };
    for (;;) {
      try { this.cdp = await (await fetch(`${url}/json/version`)).json(); break; } catch { await wait('外から動かす口'); }
    }
    this.browser = await chromium.connectOverCDP(url, { timeout: 30000, noDefaults: true }); // noDefaults：見え方の設定を，つないだだけで変えない
    for (;;) {
      this.page = this.browser.contexts().flatMap((c) => c.pages()).find((p) => /\/web\/index\.html#app$/.test(p.url()));
      if (this.page) break;
      await wait('ツールのページ');
    }
    this.page.setDefaultTimeout(10000);
    await this.listen();
    this.session = await this.page.context().newCDPSession(this.page);
    await this.focus(true);
    await this.page.exposeFunction('um982Ports', () => this.rig('listing'));
  }
  async detach() {
    if (this.browser) await Promise.race([this.browser.close(), later(5000)]); // 口を切るだけ．exeは動き続ける．固まったexeでは，返らないことがある
    this.browser = this.page = this.session = null;
  }
  focus(on) { return this.session.send('Emulation.setFocusEmulationEnabled', { enabled: on }); }
  /* ---- つながった画面が，起動したexeの窓に出ているものか．違えば失敗 ---- */
  async prove() { return { 口: await this.owned(), 場所: await this.placed(), 画素: await this.painted() }; }
  /* 口を開いているのが，起動したexeの子孫か．返すのは，その名前 */
  async owned() {
    const owner = await this.win('owner', this.port), all = await this.win('processes'), found = all.find((p) => p.pid === owner);
    if (!found) A.fail(`番号${this.port}を開いているのは${owner}で，起動したexeの子孫ではない ${inspect(all.map((p) => [p.pid, p.name]))}\n  ${inspect(await this.win('whose', owner), { depth: 4, breakLength: Infinity })}`);
    return found.name;
  }
  /* ページが，このexeの展開したものか．ソースのまま動かしているときは，このリポジトリのものか */
  async placed() {
    const place = fileURLToPath(this.page.url().split('#')[0]), [program, ...rest] = command();
    A.ok(within(place, /\.exe$/i.test(program) && !rest.length ? this.temp : ROOT), `ページの場所が違う：${place}`);
    return place;
  }
  /* 画面の隅に塗った色が，このexeの窓の画素に出るか．返すのは，どちらの読み方で見えたか */
  async painted(seconds = 10) {
    if (!WINDOWS) return '見ていない';
    const seen = [];
    for (let i = 0; i < 2; i++) { // 決まっていない色で2回．偶然合うことを避ける
      const color = [0, 1, 2].map(() => 20 + Math.floor(Math.random() * 200)), same = (c) => !!c && c.every((v, k) => Math.abs(v - color[k]) <= 3);
      await this.page.evaluate((c) => {
        const node = document.getElementById('proof') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'proof' }));
        node.style.cssText = `position:fixed;left:0;top:0;width:40px;height:40px;z-index:2147483647;pointer-events:none;background:rgb(${c})`;
      }, color);
      try {
        const got = await this.until('画面に塗った色が，exeの窓に出る', () => this.win('pixel', 20, 20).catch((e) => ({ 読めない: e.message })), (p) => same(p.window) || same(p.screen), seconds);
        seen.push(['window', 'screen'].filter((k) => same(got[k])).join('と'));
      } catch (e) { explain(e, `  塗った色 ${color}`); throw e; } finally { await this.page.evaluate(() => document.getElementById('proof').remove()); }
    }
    return seen.join('，');
  }

  /* 秒数のあとに，全部のスレッドの場所を書くように，exeに頼む．固まってからでは頼めない．返すのは，1秒の間に受け取ったか */
  async arm(seconds) {
    const ask = `${this.stacks}.ask`, end = Date.now() + 1000;
    fs.writeFileSync(ask, String(seconds));
    while (fs.existsSync(ask) && Date.now() < end) await sleep(20);
    return !fs.existsSync(ask);
  }
  /* 保存の窓などが消えた直後は，Windowsが窓を操作できるように戻すまで，×は押しても効かず，何も起きない．人と同じに，押せるようになってから押す．2秒で戻らなければ，そのまま押す */
  async pressable() {
    const able = async () => !(await this.win('windows')).some((one) => one.title === 'UM-center' && one.class !== '#32770' && !one.enabled), began = Date.now();
    if (await able()) return;
    while (!await able() && Date.now() - began < 2000) await sleep(20);
    this.before = { '×を押せるまで待ったms': Date.now() - began };
    this.note('×を押せるまで待ったms', String(Date.now() - began));
  }
  async quit() {
    this.before = null;
    if (WINDOWS) await this.pressable();
    const armed = await this.arm(SLOW / 1000), began = Date.now();
    let answer = 0;
    const doing = WINDOWS ? await quiet(() => this.win('doing')) : null;
    if (WINDOWS) answer = await this.win('close'); else await Promise.race([this.page.evaluate(() => { APP.api.quit(); }).catch(() => {}), later(5000)]); // 返事の前に窓が閉じることも，返事がないこともある．終わったかは，下で見る
    this.before = { '×の前の返事ms': answer, スレッドの場所を頼めた: armed, ...(doing && { '×の前': doing }), ...this.before };
    const over = await this.ended(), ms = Date.now() - began;
    if (over !== '終了コード 0') throw new Error(`閉じたが，ふつうに終わっていない．exeの中の見張りが止めたか，途中で落ちた　${ms} ms　${over}\nスレッドの場所（${SLOW / 1000}秒たったとき）：\n  ${this.where()}`);
    if (ms >= SLOW + 500) this.note('閉じるのが遅い', `${ms} ms　${SLOW / 1000}秒たったときのスレッドの場所：${this.where()}`);
    if (answer === null || answer > 100) this.note('閉じる前に，窓が返事をするまでのms', `${answer ?? '500を超えた'}（閉じ終わるまで ${ms}）`); // 長く固まっていても，15秒で閉じれば合格になるため，長さも残す
    return ms;
  }
  async ended() {
    await this.detach().catch(() => {}); // exeが先に終わっていることがある
    const over = await Promise.race([this.over, later(LEAVE)]);
    if (!over) throw new Error(`閉じても，${LEAVE / 1000}秒で終わらない\n${await this.stuck()}`);
    return over;
  }
  /* exeが書いた，全部のスレッドの場所 */
  where() {
    try { return threads(fs.readFileSync(this.stacks, 'utf8')).map((row) => row.slice(0, 420)).join('\n  ').slice(0, 1700) || SILENT; } catch { return SILENT; }
  }
  /* 終わらなかったときの様子．止める前に読む */
  async stuck() {
    const line = (v) => inspect(v, { breakLength: Infinity, depth: 4 }), read = () => this.where();
    const now = await quiet(async () => line((await this.win('windows')).map((one) => ({ 題: one.title, 操作できるか: one.enabled, 応答なし: one.hung }))));
    const answer = WINDOWS ? await quiet(async () => line(await this.win('answer'))) : '—', doing = WINDOWS ? await quiet(async () => line(await this.win('doing'))) : '—';
    const where = await quiet(async () => {
      if (read() === SILENT) { await this.arm(0.1); await sleep(1500); } // 閉じる前に頼んでいないとき．Pythonが動いていれば，今からでも書ける
      return read();
    });
    const again = WINDOWS && await quiet(async () => { await this.win('close'); return await Promise.race([this.over, later(4000)]) ? '終わった' : '4秒待っても終わらない'; });
    return `窓：${now}　返事ms：${answer}　今：${doing}　${this.before ? line(this.before) : ''}\nスレッドの場所：\n  ${where}${again ? `\nもう一度×を送ると：${again}` : ''}`;
  }
  async kill() {
    await this.win('kill');
    await this.ended();
  }
  async restart() {
    if (!await Promise.race([this.over, false])) await this.quit();
    await this.detach().catch(() => {});
    await this.start();
  }
  async close() {
    let failed = null;
    try { if (this.pid && (WINDOWS || this.page) && !await Promise.race([this.over, false])) await this.quit(); } catch (e) { explain(e, await this.brief()); failed = e; }
    await this.detach().catch(() => {});
    await this.dismiss(); // 残ったプロセスも，ここで止まる
    if (this.process && this.process.exitCode !== 0) this.note('台の片付けの失敗', `終了コード ${this.process.exitCode}　${this.stderr.slice(-300)}`);
    if (this.app && !await Promise.race([this.over, later(3000)])) { this.app.kill('SIGKILL'); this.note('台が止められなかったexe', String(this.pid)); }
    Exe.left.delete(this);
    for (const place of this.traces || []) for (const one of [place, `${place}.ask`]) try { fs.rmSync(one, { force: true, maxRetries: 20, retryDelay: 200 }); } catch (e) { this.note('消せないファイル', e.message); }
    if (this.root && !this.guest) try { fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch (e) { this.note('消せないフォルダ', e.message); }
    if (failed) throw failed;
  }

  /* ---- 調べる ---- */
  win(name, ...args) { return this.ask('win', name, ...args); }
  async pids() { return (await this.win('processes')).map((p) => p.pid); }
  async memory() { return (await this.win('processes')).reduce((sum, p) => sum + p.private, 0); }
  get settingsFile() { return WINDOWS ? path.join(this.appdata, 'UM-center/settings.json') : super.settingsFile; }
  settings() { try { return super.settings(); } catch { return null; } } // exeが置き換えている途中は，読めないことがある
  note(title, value) {
    const line = JSON.stringify({ file: FILE, title, value: typeof value === 'string' ? value : inspect(value, { breakLength: Infinity, depth: 6 }) });
    if (process.env.UM982_NOTES) fs.appendFileSync(process.env.UM982_NOTES, `${line}\n`); else console.log(`${title}：${JSON.parse(line).value}`);
  }
  async photo(name) {
    fs.mkdirSync(path.join(ROOT, FOLDER), { recursive: true });
    await this.page.screenshot({ path: path.join(ROOT, FOLDER, `${FILE}-${name}.png`) });
  }

  /* 失敗の文に足す，今の様子．Actionsの画像とログは，この環境から読めないことがあるので，要点は文に入れる */
  async brief() {
    const over = this.over && await Promise.race([this.over, null]), page = this.page && !this.page.isClosed() ? this.page : null, line = (v) => inspect(v, { breakLength: Infinity, depth: 4 });
    const parts = [
      ['exe', this.pid ? over || `動いている pid ${this.pid}` : '起動していない'],
      ['プロセス', await quiet(async () => line((await this.win('processes')).map((p) => [p.pid, p.name])))],
      ['窓', await quiet(async () => line(await Promise.all((await this.win('windows')).map(async (one) => [one.title, one.class, one.rect.join(), ...(one.hung ? ['応答なし'] : []), ...(one.class === '#32770' ? (await this.win('children', one.hwnd)).map((c) => c.title).filter(Boolean) : [])]))))],
      ['口', await quiet(async () => line((await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json()).map((t) => [t.type, t.url])))],
      ['ステータスバー', page && await quiet(async () => line(await this.status()))],
      ['診断', page && await quiet(async () => line([await this.states(), await this.values()]))],
      ['知らせ', page && await quiet(() => this.page.evaluate(() => `${APP.link.state} ${APP.link.error}`))],
      ['スレッドの場所', this.stacks && !over && !this.before && await quiet(async () => { await this.arm(0.1); await sleep(1500); return this.where(); })], // 閉じようとしたあとなら，もう失敗の文にある
      ['画面の例外', line(this.errors.slice(0, 3)).slice(0, 600)],
      ['台', this.stderr.slice(-600)],
      ['exeの出力', (this.output || '').slice(-600)],
    ];
    return parts.filter(([, text]) => text && text !== '[]').map(([name, text]) => `${name}：${String(text).slice(0, name === 'スレッドの場所' ? 1700 : 700)}`).join('\n');
  }
  async leave(base, error) {
    const [, brief] = [await super.leave(base, error), await this.brief()];
    return brief;
  }
}

module.exports = { threads, ...bench(Exe, FOLDER, { limit: 180000, atOnce: 2 }), sleep, UM, ROOT, Exe, WINDOWS };
