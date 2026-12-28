# ここからの進め方

作るところまではクラウドで進めました．ここから先は，実物をつないで確かめる作業が中心で，手元のWindowsで行います．

| したいこと | 読むところ |
|---|---|
| 今どこまでできているかを知る | [第1節](#1-今の状態) |
| exeで，ESPや実機をつないで確かめる | [第2節](#2-手元で確かめる)．開発の用意は要らない |
| 手元のWindowsで，ツールを直す | [第3節](#3-手元のwindowsで続ける) |
| 実機の記録を，試験に足す | [第4節](#4-実機の記録を試験に足す) |
| クラウドで続きを頼む | [第5節](#5-クラウドで続ける) |
| `main`に入れて，班員に配る | [第6節](#6-リリースを出す)．スマホのブラウザからでもできる |

## 1. 今の状態

2026-12-28の時点です．段階ごとの結果は[PROGRESS.md](PROGRESS.md)に書き足していきます．

| もの | 今 |
|---|---|
| コード | ブランチ`v1`．`main`へのPRは[#4](https://github.com/wasa-birdman-43rd/UM982Tool/pull/4)．まだ入れていないので，**`main`は古い試作のまま** |
| exe | GitHub Actionsの成果物．受け取り方は[README](../README.md#1-受け取る)．リリースは，下書きを作るジョブまでできている．出し方は[第6節](#6-リリースを出す) |
| 確かめた範囲 | 偽データだけ（デモ，擬似UM982，試験用の配信局）．LinuxとActionsのWindows Server 2025の自動試験 |
| 実機，本物のCOMポート，本物の配信局，Windows 10と11のPC，ESPの基板 | **1つも確かめていない** |
| 次にすること | PR #4を`main`に入れ，`v1.0.0-rc.1`を出し（[第6節](#6-リリースを出す)），手元で確かめる（[第2節](#2-手元で確かめる)） |
| 残っていること，決めたこと | [OPEN.md](OPEN.md)，[DECISIONS.md](DECISIONS.md) |

昌樹さんが決めるまで，今のままにしてあること（くわしくは[OPEN.md](OPEN.md)）：

- 通信速度が115200以外のとき，記録しながら「初期化」すると，記録がそこで終わる．続けるか，終わったことを出し続けるか（段階2の表）．
- 補正データは，RTCMだけを基板へ渡す．ほかの形式も使いたいか（段階5の表）．
- 枠の置き場所が，[SPEC.md](SPEC.md)の窓の表と3つ違う．このままでよければ，SPECを合わせる（段階5の表）．

## 2. 手元で確かめる

要るのはWindowsのPCと`UM982Tool.exe`だけです．確かめることは，[PLAN.mdの第9節の表](PLAN.md#9-手元で確かめること)を上から順に進めます．

| 相手 | 表の順 | 用意 |
|---|---|---|
| PCだけ | 1 | exeを[受け取る](../README.md#1-受け取る) |
| ESPの擬似UM982 | 2，15〜17，7．13，14，20も，ESPでできる | [firmware/README.md](../firmware/README.md#できあがったファイルを書き込む)の手順で，できあがったファイルをESPに書き込む |
| 実機 | 3から先．18は，4と一緒にできる | 順3は，[UM982.mdの確認表](UM982.md#実機で確かめること)を印刷するか，横に開いておく |

擬似UM982は，私たちの理解をそのまま写したものです．ESPで全部うまくいっても，実機で動く証拠にはなりません．

### はじめて実機につなぐとき

基板の元の設定と，基板がはじめに出す文字列を残すために，次の順で行います．

1. ポートを選び，`F2`でつなぐ．
2. すぐに`F3`を押し，記録を始める．
3. `Ctrl+4`で設定の配置にし，「読む」を押す．読むだけで，基板の設定は変わらない．
4. 「ファイルに保存」を押し，元の設定をファイルに残す．「—」の項目は，ファイルに入らない．画面の写しも撮っておく．
5. ここまで済んでから，`F5`を押したり，設定を変えたりする．`F5`は，前からの出力の周期を書き換える．

設定を変えても，「基板に保存」を押すまでは，電源を入れ直すと元に戻ります．「信号の組」だけは，送ると基板が自動で保存します．どちらも資料の記述で，実機では確かめていません．**「基板に保存」は，今の設定の全部を保存し，前の内容を上書きします．`F5`で変えた周期も入ります．** 戻すときは，4のファイルを「ファイルを開く」で入れ，「送る」，「基板に保存」の順に押します．ファイルに入るのは，設定の枠にある項目だけなので，ほかの設定は，2の記録に残った基板の返事を見て戻します．

### 結果の残し方

- 記録（`ドキュメント\UM982Tool`の`um982_年月日_時分秒.log`）を，試したことごとに分けて残す．何を試したかと，ステータスバーに出るファームの版を，メモに書く．
- 思ったとおりでも，違っていても，メモと記録を[第4節](#4-実機の記録を試験に足す)の形で試験に入れる．
- 確かめた項目は，[UM982.md](UM982.md#実機で確かめること)の印を付け，[OPEN.md](OPEN.md)の行を片づけ，[PROGRESS.md](PROGRESS.md)に「実機」と書く．メモを渡して，Claudeに頼めばよい．

### exeが14日で消えていたら

[リリースのページ](https://github.com/wasa-birdman-43rd/UM982Tool/releases)に版があれば，そこから受け取れます．なければ，次のように作り直します．

[`check`の実行の一覧](https://github.com/wasa-birdman-43rd/UM982Tool/actions/workflows/check.yml)で，一番上の成功した実行を開き，`Re-run all jobs`を押すと，30分ほどで作り直されます．ESP用の`fake-um982`も，一緒に作り直されます．押せるのは，実行から30日までです．`v1`を`main`に入れたあとは，一覧の右の`Run workflow`でも作れます．どちらも，まだ試していません．

## 3. 手元のWindowsで続ける

### 3.1 入れるもの

1. [Git for Windows](https://git-scm.com/downloads/win)
2. [Node.js](https://nodejs.org/) 22以降．Actionsの試験は22で動かしている
3. [Python 3.12.10](https://www.python.org/downloads/release/python-31210/)の「Windows installer (64-bit)」．exeと同じ3.12にそろえる．3.12のこれより新しい版には，インストーラーがない
4. Claude Code．スタートメニューからPowerShellを開き，次を打つ

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

入れ終わったら，PowerShellを開き直します．WSLは使いません．WSL2からは，COMポートをそのまま使えないためです．

### 3.2 はじめの1回

PowerShellに，上から順に貼ります．はじめの`clone`で，GitHubへのログインの窓が出たら，ブラウザでログインします．

```powershell
cd $HOME
git clone https://github.com/wasa-birdman-43rd/UM982Tool.git
cd UM982Tool
git switch v1
```

`git switch v1`は，`v1`を`main`に入れるまでの間だけ要ります．

続けて，Pythonの部品を入れます．

```powershell
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install --no-deps -r packaging/requirements-windows.txt
.venv\Scripts\python -m pip check
```

最後に`No broken requirements found.`と出れば，そろっています．

試験を動かします．

```powershell
.venv\Scripts\python tools/check.py --windows --only 1
```

最後の行に「合格」と出れば，用意は終わりです．「動かしていないファイル」の一覧は，Windowsでは動かさない画面の試験で，失敗ではありません．

ツールをソースのまま起動します．

```powershell
.venv\Scripts\python -m app.main
```

窓が開いたら，ポートの欄で「デモ」を選び，`F2`を押して，値が動くことを見ます．`web/`や`app/`を直したら，窓を閉じて，同じ命令で起動し直すだけで試せます．

コミットするPCがはじめてなら，名前とメールアドレスを1回だけ決めます．

```powershell
git config --global user.name "GitHubのユーザー名"
git config --global user.email "GitHubに登録したメールアドレス"
```

### 3.3 作業のたびに

```powershell
cd $HOME\UM982Tool
git switch v1
git pull
git switch -c fix-pitch
claude
```

`v1`を`main`に入れたあとは，2行目を`git switch main`にします．`fix-pitch`は作業の名前で，毎回，半角で別の名前を付けます．`claude`のはじめての起動では，ブラウザでログインします．Claudeには，たとえば次のように頼みます．

```text
AGENTS.md と docs/HANDOFF.md を読んで．実機で，副アンテナを上げるとピッチが負になった．
記録は，ドキュメントの UM982Tool\um982_20270110_101500.log．
第4節の手順で試験に足して，資料と画面の文も合わせて直して．終わったら check.py を通して．
```

直したら，PRを出す前に試験を通します．

| 命令 | 動くもの |
|---|---|
| `node --test test/core.test.js` | 受信文字列の解析だけ．数秒 |
| `.venv\Scripts\python tools/check.py --windows --only 1` | 解析，計算，再生の試験．十数秒 |
| `.venv\Scripts\python tools/check.py --windows` | 上に加えて，通信，保存，補正データの試験．g++が要る |

- g++は，擬似UM982をその場でコンパイルするのに使います．入れていないPCでは，`test/contract/test_fake.py`と`test/test_check.py`が，「g++ を起動できない」が元で落ちます．要るときは，[WinLibs](https://winlibs.com/)などのMinGW-w64を入れ，その`bin`フォルダをPATHに足します．
- 画面の試験，exeの組み立て，ESPのコンパイル，配るもののまとめは，PRに積むとGitHub Actionsが行います．手元で全部を動かす必要はありません．
- 画面の見た目が変わったら，READMEの画像も撮り直します．撮るのはクラウドかLinuxだけです（`python tools/shots.py --readme`）．古いままでも，試験は落ちません．
- `web/help.js`（ヘルプと使い方の文）を直したら，`node tools/manual.js`で`docs/MANUAL.md`を作り直し，一緒にコミットします．忘れると，PRの試験が落ちます．手元の`check.py --windows`では，この試験は動きません．合っているかは，`node tools/manual.js --check`で見られます．
- `test/windows/run.py`（exeの画面の試験）は，手元では動かしません．本物の`ドキュメント\UM982Tool`を使い，試験の間に増えた記録を消すので，同時に取った記録まで消えます．

PRは，`v1`を`main`に入れるまでは`v1`に向けて，そのあとは`main`に向けて出します．

## 4. 実機の記録を試験に足す

擬似UM982と試験は，同じ資料から作ったので，同じ思い違いをしているかもしれません．実機の行を試験に入れると，それが見つかります．

### 4.1 記録の扱い

- **記録には，位置，日時，基板の番号が入っています．公開のリポジトリ，掲示板，SNSに置かないでください．**
- このリポジトリは非公開ですが，1度入れたものは，消しても履歴に残ります．**記録を丸ごと入れず，要る行だけを試験に写します．** 位置の入る行（GGA，RMC，GLL，GNS，`BESTNAVA`，`AGRICA`など）は，位置を替えてから入れます．
- `test/`の外の`*.log`はgitが無視しますが，`test/`の中は無視しません．記録を`test/`に置かないでください．
- 元の記録は，`ドキュメント\UM982Tool`と，もう1か所に残します．
- クラウドのClaudeに記録を渡すと，位置も渡ります．手元のClaudeに読ませるか，要る行だけを渡します．

### 4.2 行を選ぶ

1. ツールの「ファイル」メニューの「ログを開く」で記録を開き，倍率を×10にして，終わりまで流す．
2. ステータスバーの「エラー」を見る．0でなければ，読めなかった行がある．下の命令で，全部を書き出す．
3. 記録をメモ帳で開き，要る行を探す．`#`か`$`から，行の終わりまでをそのまま写す．

読めなかった行は，リポジトリのフォルダで次を打つと，行の番号と一緒に，全部並びます．終わりの`"記録.log"`は，記録の場所に替えます．

```powershell
node -e "const U=require('./web/core.js'),r=new U.Rx();require('fs').readFileSync(process.argv[1],'latin1').split('\n').forEach((s,i)=>{const n=r.bad;r.feed(s,i);if(r.bad>n)console.log(i+1,s.trim())})" "記録.log"
```

画面のコンソールで「すべて」を「エラー」に替えても見られますが，残るのは新しい2000行（基本の出力で約50秒ぶん）だけです．それより前の行は，流れて消えています．

はじめに入れたい行は，次のとおりです．

| 行 | 分かること |
|---|---|
| ツールが読めなかった行のうち，途中で切れたり化けたりしていないもの | 知らない形，間違った理解 |
| `#UNIHEADINGA`．解があるときと，ないとき | 方位，ピッチ，解の書き方 |
| `#VERSIONA`，`#AGCA`，`#FREQJAMSTATUSA` | 資料に実例がなかった行 |
| `$CONFIG,`で始まる行 | 設定の読み取り |
| `#UNILOGLIST`から，一覧の終わりまで．続けて`<LOGLIST`があれば，それも | 出力の一覧の読み取り．つないでいるポート |
| `$command,`で始まる行のうち，`OK`でないもの | 断りの返事の形 |
| `GSV`と`GSVH`．GPSのほかの衛星系も | 衛星の番号の付き方 |

### 4.3 試験に書く

足すのは`test/core.test.js`の一番下です．上の方にある`EXAMPLES`の表には足しません．数や順番を見ている試験があり，関係のない試験が落ちるためです．

はじめの1回は，次をそのまま貼り，行と値を，自分の記録のものに替えます．下の行と値は書き方の見本で，擬似UM982が出したものです．

```js
/* ======== 実機の行 ========
   基板の記録から，そのまま写した行．位置の入る行は，位置だけを替えて，下の別の試験に書く */
const RECORDED=[ // [行，日付とファームの版，読めたときの名前]
  ['#UNIHEADINGA,89,GPS,FINE,2451,18021200,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.5009,28.9539,4.4080,0.0000,0.2022,0.4044,"999",31,29,29,24,3,01,3,f3*fa5ed3f2','2027-01-10 R4.10Build00000','UNIHEADINGA'],
  ['$command,VERSIONA,response: OK*45','2027-01-10 R4.10Build00000','command'],
];
test('実機の行：全部読める．検査の値は別の計算でも合う',()=>{
  for(const [line,from,name] of RECORDED){
    const r=new U.Rx();
    A.ok(sound(line),from);
    A.deepEqual([r.feed(line,1000),r.bad],[name,0],from);
  }
});
test('実機の値：方位',()=>{
  const {hdg}=feed(RECORDED[0][0]);
  A.deepEqual(pick(hdg,'ok','len','hdg','pitch','hs','ps','used'),[true,0.5009,28.9539,4.408,0.2022,0.4044,29]);
});
test('実機の行：GGA．位置だけを替えた',()=>{
  const r=feed(nmeaOf('GNGGA,050003.20,3517.71200000,N,13614.76600000,E,1,31,0.6,86.5992,M,37.1000,M,,'));
  A.deepEqual([r.bad,...pick(r.gga,'q','n','hdop','alt','age')],[0,1,31,0.6,86.5992,null]);
});
test('実機の行：出力の一覧．はじめから終わりまでを，続けて読む',()=>{
  const list=[ // 2027-01-10 R4.10Build00000
    '#UNILOGLIST,89,GPS,FINE,2451,18020405,0,0,18,11;','4','GPGGA COM1 0.2','UNIHEADINGA COM1 0.1','GPGSV COM1 1','GPGGA COM2 1',
    '<LOGLIST COM1 11 89.000000 FINE 2451 18021.006000 0 18 11','<\t4','<\tGPGGA COM1 0.2','<\tUNIHEADINGA COM1 0.1','<\tGPGSV COM1 1','<\tGPGGA COM2 1',
  ];
  const r=feed(...list);
  A.deepEqual([r.bad,cfgOf(r)],[0,outs({GPGGA:0.2,UNIHEADINGA:0.1,GPGSV:1})]); // COM1につないだとき．書いていない出力は「出さない」
});
```

- **`RECORDED`の表に足せるのは，`*`と検査の値で終わる行だけです．** `#UNILOGLIST`と続きの行は，1行では読めないので，表に入れず，上の「出力の一覧」の形にします．`<\t`の`\t`は，記録ではタブです．
- 2回目からは，`RECORDED`の表に1行ずつ足し，値も確かめたいものだけ，試験を1つ足します．
- **値の期待は，写した行を目で読んで書きます．** ツールの画面や，試験の失敗の文に出た値を写すと，ツールの間違いに気づけません．
- 位置を替えるときは，緯度と経度を`3517.71200000,N,13614.76600000,E`にします．検査の値が合わなくなるので，`nmeaOf`に，先頭の`$`と，`*`から後ろを除いて渡します．`#`で始まる行なら`uniOf`です．どちらも，このファイルの上の方にあります．
- 行の中に`'`があるとき（`can't`など）は，行を`"`で囲みます．

### 4.4 確かめる

```powershell
node --test test/core.test.js
.venv\Scripts\python tools/check.py --windows --only 1
```

`✖`が出なければ，今のツールで読めています．出たときは，写し間違いでないことを見てから，`web/core.js`を直します．試験の行や期待を，ツールの出力に合わせて変えません．直し方が決まらなければ，[OPEN.md](OPEN.md)に，行と起きたことを書きます．

続けて，次を合わせます．

- [UM982.md](UM982.md)の当てはまる行に，実機で確かめたことと，ファームの版を書く．「実機で確かめること」の印も付ける．
- 実機の形が擬似UM982と違っていたら，擬似UM982も直す．直すファイルの一覧は，[OPEN.md](OPEN.md)の段階5の表の「擬似UM982とデモの初期状態と返事が，実物（原文）と違うところ」にある．
- 境目の値を変えるときは，根拠にした記録と値を[SPEC.md](SPEC.md)に書く．

終わったら，コミットしてPRを出します．`git status`で，記録のファイルが混ざっていないことを見てから行います．

```powershell
git status
git add test/core.test.js web/core.js docs
git commit -m "実機の行を試験に足す"
git push -u origin HEAD
```

## 5. クラウドで続ける

COMポートを使わない作業は，クラウドでも続けられます．PCのブラウザなら[claude.ai/code](https://claude.ai/code)，スマホならClaudeアプリから，`UM982Tool`を選んで始めます．`v1`を`main`に入れるまでは，ブランチに`v1`を選びます．

頼み方の例です．

```text
AGENTS.md と docs/HANDOFF.md を読んで，docs/OPEN.md の段階6の表の「ESPがないと」の行を片づけて．socket:// のアドレスを入れる欄を足す．
迷ったら PLAN の第8節に従い，docs/DECISIONS.md か docs/OPEN.md に残して進める．
main へのマージ，タグ，リリースの公開はしない．
終わったら，できたこと，できていないこと，何で確かめたかを分けて報告して．
```

```text
docs/OPEN.md の段階5の表の「枠の置き場所」は，今のままでよい．SPEC の窓の表を合わせて，OPEN の行を片づけて．
```

- 途中で止まっていたら，「`docs/PROGRESS.md`を見て，続きから進めて」と送ります．
- クラウドでできないのは，COMポート，実機，Windowsの画面での確認です．Windowsの試験は，PRに積むとActionsが行います．
- Actionsは，1回のpushで，Linuxが約10分，Windowsが約16〜19分，ESPが約2分かかります．そのあとに，配るもののまとめが続きます．非公開のリポジトリでは使える時間に上限があり，Windowsは2倍で数えるので，まとめてpushするように頼みます．
- クラウドの会話を手元で続けるときは，手元のリポジトリのフォルダで`claude --teleport`を打ち，一覧から選びます．くわしくは[公式の説明](https://code.claude.com/docs/en/claude-code-on-the-web)にあります．

## 6. リリースを出す

**「Run workflow」のボタンは，`release.yml`が`main`に入ってから出ます．** 先に[6.1](#61-mainに入れる)でPRを入れます．

要るのは，このリポジトリに書き込めるGitHubのアカウントと，ブラウザだけです．スマホでもできます．ボタンが見当たらないときは，ブラウザのメニューで「PC版サイト」に替えます．

この節の操作は，まだ1つも試していません．GitHubの画面の言葉は，画面を見て確かめたものではないので，違うことがあります．試験と組み立ては，PRの上で動く`check`と同じものです．

### 6.1 mainに入れる

はじめの1回だけです．

1. [PR #4](https://github.com/wasa-birdman-43rd/UM982Tool/pull/4)を開く．「Ready for review」のボタンがあれば，押して下書きから外す．
2. 下の方の「checks」が全部緑であることを見る．
3. 「Merge pull request」，「Confirm merge」の順に押す．

### 6.2 下書きを作る

1. [`release`の実行の一覧](https://github.com/wasa-birdman-43rd/UM982Tool/actions/workflows/release.yml)を開き，「Run workflow」を押す．
2. ブランチは`main`のまま，番号の欄に`v1.0.0-rc.1`と半角で入れ，緑の「Run workflow」を押す．
3. 一覧に「release v1.0.0-rc.1」が出る．終わるまで約30分（`check`の時間からの見込み）．画面は閉じてよい．
4. 緑のチェックが付いたら，下書きができている．赤い×なら，[6.4](#64-止まったとき)を見る．

| 番号 | 意味 |
|---|---|
| `v1.0.0-rc.1`，`v1.0.0-rc.2` | 試しの版．GitHubでは「Pre-release」の印が付く |
| `v1.0.0` | 正式な版．はじめは`-rc`を配り，[第9節の表](PLAN.md#9-手元で確かめること)を進めてから出す |

動かした時点の`main`から作ります．番号を書き込むのは，Actionsが動かしている写しの中だけで，リポジトリの`app/__init__.py`は変わりません．

### 6.3 下書きを見て，公開する

1. [リリースのページ](https://github.com/wasa-birdman-43rd/UM982Tool/releases)を開く．一番上に，「Draft」の印が付いた「UM982Tool v1.0.0-rc.1」がある．下書きは，書き込める人にしか見えない．
2. 「Assets」に，次の4つがあることを見る．「Source code」が並んでいたら，それはGitHubが付けるもの．

   | ファイル | 中身 |
   |---|---|
   | `UM982Tool.exe` | ツール |
   | `fake_um982-esp32.bin` | 擬似UM982．ESP32用 |
   | `fake_um982-esp32s3.bin` | 擬似UM982．ESP32-S3用 |
   | `SHA256SUMS.txt` | 上の3つのSHA-256 |

3. WindowsのPCがあれば，`UM982Tool.exe`を受け取って開き，「ヘルプ」の「版の情報」が`1.0.0-rc.1`であることを見る．PCが手元になければ，公開したあとでよい．`-rc`の版は，そのためのもの．
4. 鉛筆の印（Edit）を押し，説明の「変更点」を，この版のものに書き換える．はじめての版なら，そのままでよい．
5. 「Set as a pre-release」に印が付いていることを見て（`-rc`の版だけ），「Publish release」を押す．ここで番号のタグが付き，班員にも見えるようになる．

READMEの「[1. 受け取る](../README.md#1-受け取る)」は，直さなくてよい形にしてあります．やめるときは，公開せずに，下書きをごみ箱の印で消します．

公開したあとで悪いところが見つかったら，直してから，次の番号（`v1.0.0-rc.2`）で始めから出します．同じ番号は使い回しません．

### 6.4 止まったとき

止まった実行を開くと，下の「Annotations」に理由が出ます．

| 理由 | すること |
|---|---|
| 「版の番号の形が違う」 | 半角で，`v1.0.0`か`v1.0.0-rc.1`の形に直し，始めから動かす |
| 「動かしたブランチが」 | `main`を選び，始めから動かす |
| 「タグがもうある」「リリースがもうある」 | 次の番号で，始めから動かす |
| 「下書きがもうある」「下書きが途中まで残っていることがある」 | リリースのページで，その番号の下書きを消し，止まった実行の「Re-run failed jobs」を押す．試験と組み立ては，やり直さない |
| `linux`，`windows`，`esp`，`package`のどれかの失敗 | 「Re-run failed jobs」を1回押す．また落ちたら，注釈の文をClaudeに渡して頼む |

### 6.5 次の版のために

- 正式な版を出したら，`app/__init__.py`の番号を，次に作る版の`-dev`（例：`1.1.0-dev`）に直すPRを出す．自動では変わらない．
- 説明のひな形は`packaging/release.md`．実機で確かめた項目は，「実機で未確認の項目」から消す．
- `main`に入れたら，資料の「`v1`に替える」「`main`は古い試作」の文を消す（[OPEN.md](OPEN.md)の段階6の表）．
