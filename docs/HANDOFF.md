# Claude Codeへの移行手順

exeを作るところまでは**クラウド**で進め，ESPや実機をつなぐ段階で**手元のWindows**に移ります．

## 1. クラウドで始める

PCのブラウザなら[claude.ai/code](https://claude.ai/code)，スマホならClaudeアプリから始められます．

1. GitHubとの接続を求められたら，`wasa-birdman-43rd`に[Claude GitHub App](https://github.com/apps/claude)を入れ，`UM982Tool`を許可します．非公開のリポジトリなので必要です．
2. リポジトリに`UM982Tool`を選びます．
3. 次の文を送ります．

```text
ultracode: use a workflow. docs/PLAN.md の計画どおりに，段階0から段階6まで進めて，UM982Toolのv1.0を完成させてください．

【最初に読むもの】
AGENTS.md，docs/PLAN.md，docs/UI.md，docs/SPEC.md，docs/UM982.md を全部．docs/ui/mock.png と docs/ui/help.png も開いて見る．

【進め方】
- 段階ごとに別のワークフローにする．「次へ進む条件」を満たしてから次へ進む．
- 段階0で，中身が空のexeをGitHub ActionsのWindowsで起動させる．ここを後回しにしない．
- 段階1は，docs/PLAN.md 第3節の担当ごとに，別々のworktreeで並列に作る．担当外のファイルは触らない．
- 段階が終わるたびに，コミットしてpushし，docs/PROGRESS.md に結果を書く．
- 途中で私に確認しない．迷ったら docs/PLAN.md の第8節に従い，docs/DECISIONS.md か docs/OPEN.md に残して進む．

【画面】
- 見た目は docs/ui/mock.png が基準．今の web/index.html の見た目は引き継がない．docs/UI.md の「やらないこと」を守る．
- どの項目も，カーソルを乗せると，何を表すか，変えると何が起きるかが出るようにする．仕様は docs/UI.md の「項目のヘルプ」．文は初めて触る班員が分かる言葉で書き，根拠のない目安の数字は書かない．
- 段階3で，4つの配置の画像を自分で開いて見本と見比べ，違うところを直す．

【検証】
- 段階5は，作った担当とは別のエージェントが，docs/PLAN.md 第7節の観点ごとに調べる．見つけた問題は，別のエージェントが再現してから直す．
- 試験を消す，飛ばす，条件をゆるめる，期待値を出力に合わせることで，通したことにしない．
- 実機で確かめていないことを「対応済み」と書かない．

【してはいけないこと】
main へのマージ，タグ，リリースの公開．試験から外部の配信局やサーバーへの接続．

【最後に】
docs/PLAN.md の「最後の報告」をまとめる．できていない項目は，できていないと書く．
```

4. 止まっていたら，「docs/PROGRESS.md を見て，続きから進めて」と送ります．

### 始める前に知っておくこと

- `ultracode`は多数のエージェントを同時に使うため，普通に頼むより使用量がかなり多くなります．
- クラウドでは，使用量の上限に当たると，そのときのエージェントは失敗します．上限が戻ってから，続きを頼んでください．
- 上限が戻ったあとに自動で再開してほしい場合は，手元のPCのターミナルか，デスクトップ版のCodeタブで動かします．PCとアプリは開いたままにします．第3節の準備をして，同じ文を送ってください．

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
| 1 v1.0 | `docs/PLAN.md`の段階0〜6 | クラウド | 完成の定義11項目がそろい，exeを受け取れる |
| 2 手元での確認 | `docs/PLAN.md`第9節の表を上から | 手元 | 実機で方位とFixを確かめ，ログを試験に足す |
| 3 見直し | 実機で分かったことの反映 | どちらでも | しきい値と`docs/UM982.md`が実測に基づく |

## 5. 現状

| 項目 | 内容 |
|---|---|
| 確認できた範囲 | 自動試験11件．Chrome（Linux）での表示，窓の移動，設定の送信，記録と再生．いずれも偽データ |
| 未確認 | 実機との通信，Windowsでの表示，コマンドが実機で受理されるか，診断のしきい値 |
| 既知の不具合 | `docs/PLAN.md`第5節の8件 |
| 次に行う作業 | v1.0をClaude Codeで始める |
