# 作業の規則

UM982（2アンテナGNSS受信機）の基板をPCでデバッグするツール．名前は「UM-center」（リポジトリの名前は`UM982Tool`のまま）．利用者はWASA 43代 鳥人間電装班．

## 最初に読むもの

1. `docs/HANDOFF.md`：現状と次の作業
2. `docs/SPEC.md`：画面の仕様．「確定」「一旦確定」「未決定」を区別している
3. `docs/PLAN.md`：v1.0までの計画．決定事項，部品の約束，迷ったときの動き方
4. `docs/UI.md`：見た目と言葉の規則
5. `docs/UM982.md`：受信機の書式とコマンド．出典つき

## 構成

部品どうしの約束（関数の名前，引数，単位）は`docs/CONTRACT.md`．

- `web/`：画面．組み立てなしで動く．`index.html`をブラウザで開くと，デモが動く
  - `prefs.js`：環境設定の表．項目，範囲，初期値は，ここの1か所だけ．`units.js`：単位と書式．数を単位つきの字にする所は，全部ここを通す．`prefwin.js`：環境設定の窓
  - `core.js`：受信文字列の解析，診断，設定の命令，デモの偽データ．画面に触らない．Nodeでも動く
  - `rtcm.js`：補正データ（RTCM）の監視．`stats.js`：平均，σ，静止試験，2点の差．どちらも画面に触らない
  - `source.js`：受信元（デモ，ログ，シリアル）の切り替え
  - `help.js`：項目のヘルプと使い方の文．`docs/MANUAL.md`は，これから`tools/manual.js`で作る．手で直さない
  - `shell.js`：メニュー，ツールバー，枠の配置．`plot.js`：グラフの部品．`alarm.js`：診断の音と点滅．`report.js`：報告用の情報．`panes/`：枠の中身．1つの枠に1ファイル
- `app/`：Pythonの側．`main.py`は窓と起動，`api.py`は画面から呼ぶ関数，`link.py`はシリアル通信と記録，`ntrip.py`は補正データの受信，`store.py`は設定の保存，`awake.py`はPCのスリープの防止
- `firmware/`：擬似UM982．本体の`fake_um982.h`は，ESPとPCの両方で使う
- `packaging/`：exeの組み立て，部品の版，版の番号の道具（`version.py`．番号の置き場所は`app/__init__.py`だけ），リリースの道具（`release.py`）と説明のひな形（`release.md`），部品のライセンスの原文（`licenses/`．1部品1ファイル）
- `.github/ISSUE_TEMPLATE/`：不具合の報告のひな形
- `.github/workflows/`：Actionsの仕事．`check.yml`は試験と，配るものの組み立て．`release.yml`は，人が番号を入れて動かし，リリースの下書きを作る
- `tools/`：`check.py`は合格判定，`shots.py`は画面の撮影，`manual.js`は`docs/MANUAL.md`の書き出し，`licenses.py`は`THIRD_PARTY_LICENSES.txt`と`web/licenses.js`の書き出し（どちらも手で直さない）
- `test/`：`python tools/check.py --final`で実行する（Actionsと同じ．試験の飛ばしや残りも失敗にする）．Windowsでは，代わりに`--windows`を付ける．`contract/`は約束，`prefs/`は環境設定（全部の項目の効き目），`ui/`は画面，`e2e/`は通し，`host/`は擬似UM982，`windows/`はexeの試験
- `docs/ui/`：見た目の見本．`docs/images/`：READMEの画像．`python tools/shots.py --readme`で撮り直す

## 守ること

- 「確定」の仕様は，班の担当者の了承なしに変えない．「未決定」を勝手に確定扱いにしない．
- 実機で確かめていないことを「対応済み」と書かない．資料での確認，偽データでの確認，実機での確認を書き分ける．
- 偽データの表示中は，偽データだと画面に出し続ける．
- 解析を直したら，元になった受信文字列を試験に足す．
- `FRESET`，`RESET`，`SAVECONFIG`，`CONFIG SIGNALGROUP`，ファーム更新は，利用者の操作なしに送らない．
- NTRIPのパスワードを，リポジトリ，ログ，設定の書き出しに残さない．
- 解析や診断の規則は，`web/core.js`，`web/rtcm.js`，`web/stats.js` に1つずつ置く．Python側に同じものを作らない．例外は，配信局へ送る位置（GGAの行）の検査だけ（`app/link.py`）．
- 見た目は `docs/UI.md` に従う．
- 試験を消す，飛ばす，条件をゆるめることで通したことにしない．
- 画面と資料の文章は日本語で，句読点は「，．」を使う．
- 作業はブランチで行い，PRで`main`に入れる．

## レビュー

- 差分だけを見る．往復は1〜2回まで．
- 指摘は重大度の高い順に，`重大度｜ファイル:行｜問題｜起きる条件｜直し方` の形で書く．
- 特に見る点：単位と符号（主→副の向き，ピッチの正負），古い値を今の値として表示していないか，途中で切れた行の扱い，通信が途切れたときの復帰，危険なコマンドの確認．
- 指摘を受けた側は，そのまま直さず，各指摘に同意か不同意かと理由を書いてから直す．
