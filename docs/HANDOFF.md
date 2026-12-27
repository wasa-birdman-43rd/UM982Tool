# Claude Codeへの移行手順

## 1. 準備（初回だけ）

Windowsで，WSLではなくPowerShellを使います．WSL2からはCOMポートを直接使えず，exeの組み立てもWindows上で行うためです．

1. [Git for Windows](https://git-scm.com/downloads/win)，[Node.js](https://nodejs.org/) 22以降，[Python](https://www.python.org/downloads/)を入れます．
2. Claude Codeを入れます．

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

3. PowerShellを開き直し，`claude --version`で版が出ることを確かめます．

導入でつまずいたら，[公式の手順](https://code.claude.com/docs/en/quickstart)を見てください．

## 2. リポジトリを開く

```powershell
git clone https://github.com/wasa-birdman-43rd/UM982Tool.git
cd UM982Tool
node --test
start web\index.html
claude
```

- 非公開のリポジトリなので，cloneでGitHubへのログインを求められます．
- `node --test`は11件すべて成功するのが正常です．
- `claude`の初回起動では，ブラウザでのログインを求められます．
- 規則は`CLAUDE.md`から`AGENTS.md`を読み込む形にしてあります．起動後に`/context all`で，両方が読まれているか確かめられます．

## 3. 最初に送る文

```text
AGENTS.md，docs/HANDOFF.md，docs/SPEC.md，docs/UM982.md を読んで，現状を5行以内でまとめてください．
そのあと「段階1」の実装計画を出してください．私が了承するまでコードは変えないでください．
```

## 4. 作業の段階

上から順に進めます．画面の過不足を先に決めておくと，手戻りが減ります．

| 段階 | 作るもの | 完了の条件 |
|---|---|---|
| 0 画面の確定 | `docs/SPEC.md`の「提案」と「未決定」を決める | 「提案」が「確定」に移っている |
| 1 実機との通信 | ポート一覧，接続，切断，送受信，通信速度の自動判定 | `VERSIONA`の返事が表示され，USBを抜き差ししても復帰する |
| 2 実機での確認 | `docs/UM982.md`の確認表を埋める．実機のログを試験に足す | 屋外で90°回して，方位も90°変わる |
| 3 exe化 | Windowsで動く1つのファイル | Pythonの入っていないPCで起動する |
| 4 補正データ | NTRIPか自前の基準局 | FloatからFixに変わり，古さが表示される |

### 段階1の進め方の案

- 通信はPython（pyserial），表示はpywebviewで`web/index.html`を開く形を提案しています．未決定なので，着手前に決めてください．
- Pythonの役割は「行に区切ってJavaScriptへ渡す」と「文字列を書き込む」だけにします．解析は`web/core.js`に任せます．
- `web/ui.js`では，`tick()`が`demo.step()`の行を`feed()`へ流しています．ここを「受信元」として切り出し，デモ，ログ，シリアルを差し替えられるようにします．
- 命令は`send()`が`demo.command()`へ渡しています．ここも同じ受信元に向けます．
- 時計は，今はデモ用に50 msずつ進めています．シリアルでは実時間を使ってください．
- 通信速度の自動判定は，115200，460800，230400，921600の順に`VERSIONA`を送り，CRCの合う返事が来た速度を選びます．
- 書体はGoogle Fontsから読んでいます．屋外で使うため，exe化の前に同梱してください．

## 5. 現状

| 項目 | 内容 |
|---|---|
| 対象と版 | このリポジトリの最初のコミット |
| 確認できた範囲 | 自動試験11件．Chrome（Linux）での表示，窓の移動，設定の送信，記録と再生．いずれも偽データ |
| 未確認 | 実機との通信，Windowsでの表示，コマンドが実機で受理されるか，診断のしきい値 |
| 次に行う作業 | 段階0：画面と項目の過不足を決める |
