# Claude Codeへの移行手順

exeを作るところまでは**クラウド**で進め，ESPや実機をつなぐ段階で**手元のWindows**に移ります．

## 1. クラウドで始める

PCのブラウザなら[claude.ai/code](https://claude.ai/code)，スマホならClaudeアプリから始められます．

1. GitHubとの接続を求められたら，`wasa-birdman-43rd`に[Claude GitHub App](https://github.com/apps/claude)を入れ，`UM982Tool`を許可します．非公開のリポジトリなので必要です．
2. リポジトリに`UM982Tool`を選びます．
3. 次の文を送ります．

```text
AGENTS.md，docs/PLAN.md，docs/SPEC.md，docs/UM982.md を読んでください．
docs/PLAN.md の第6節にある PR 1，2，3 を順に実装してください．

- PRは1つずつ出し，前のPRの自動試験が通ってから次へ進む．PR 2 は PR 1 のブランチから，PR 3 は PR 2 のブランチから切ってよい．
- mainへのマージは私がする．
- 構想どおりにできない点が見つかったら，勝手に変えず，理由と代案をPRに書いて止まる．
- GitHub Actionsが失敗したら，原因を直して通るまで続ける．
- 最後に，exeのダウンロード場所，ESPへの書き込み方，実機で確かめる項目をまとめる．
```

4. PRができたら，「このPRを見張って，CIの失敗とレビューの指摘を直して」と頼めます（Claude GitHub Appが必要です）．

詳しくは[クラウドでの使い方](https://code.claude.com/docs/en/claude-code-on-the-web)にあります．

## 2. exeを受け取る

1. GitHubの`Actions`を開き，最後に成功した実行から，成果物のexeをダウンロードします．
2. 署名がないので，初回にWindowsの警告が出ることがあります．自分のリポジトリで組み立てたものだと確かめてから開いてください．

## 3. 手元のWindowsで続ける

COMポートを使う確認は，クラウドではできません．WSLではなくPowerShellを使います．WSL2からはCOMポートを直接使えないためです．

1. [Git for Windows](https://git-scm.com/downloads/win)，[Node.js](https://nodejs.org/) 22以降，[Python](https://www.python.org/downloads/) 3.12を入れます．
2. Claude Codeを入れ，PowerShellを開き直します．

   ```powershell
   irm https://claude.ai/install.ps1 | iex
   ```

3. リポジトリを開きます．

   ```powershell
   git clone https://github.com/wasa-birdman-43rd/UM982Tool.git
   cd UM982Tool
   node --test
   claude
   ```

`node --test`は，今の版で11件すべて成功するのが正常です．規則が読まれているかは，起動後に`/context all`で確かめられます．

導入でつまずいたら，[公式の手順](https://code.claude.com/docs/en/quickstart)を見てください．

## 4. 作業の段階

| 段階 | 作るもの | 場所 | 完了の条件 |
|---|---|---|---|
| 0 画面 | 試作の構成 | 済み | 一旦確定（2026-12-27） |
| 1 通信，擬似UM982，exe | `docs/PLAN.md`のPR 1〜3 | クラウド | Windows上の自動試験が通り，exeを受け取れる |
| 2 擬似UM982での確認 | ESPに書き込み，exeからつなぐ | 手元 | `docs/PLAN.md`第6節の表どおりに診断が出る |
| 3 実機での確認 | `docs/UM982.md`の確認表を埋める．実機のログを試験に足す | 手元 | 屋外で90°回して，方位も90°変わる |
| 4 補正データ | NTRIPか自前の基準局 | 未定 | FloatからFixに変わり，古さが表示される |

## 5. 現状

| 項目 | 内容 |
|---|---|
| 確認できた範囲 | 自動試験11件．Chrome（Linux）での表示，窓の移動，設定の送信，記録と再生．いずれも偽データ |
| 未確認 | 実機との通信，Windowsでの表示，コマンドが実機で受理されるか，診断のしきい値 |
| 既知の不具合 | `docs/PLAN.md`第3節の6件 |
| 次に行う作業 | 段階1をクラウドのClaude Codeで始める |
