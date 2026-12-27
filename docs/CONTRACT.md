# 部品どうしの約束

**以後は変えない．変える必要が出たら結合の担当だけが変え，[DECISIONS.md](DECISIONS.md)に理由を残す．** ほかの担当は，おかしいと思ったところを直さずに報告に書く．

[PLAN.md](PLAN.md)第4節の細部です．並列に作る担当が，互いに話さなくても部品がつながるように，名前，引数，返すもの，単位を決めています．

- 書いていない内側の作りは自由．書いていない公開の関数を，ほかの部品から使わない．
- `test/contract/`が，この文書の試験．印（`todo`，`expectedFailure`）が付いているものは，まだ作っていない部分．作った担当が印を外す．試験の中身は変えない．
- 受信機の書式は[UM982.md](UM982.md)，見た目と言葉は[UI.md](UI.md)．

## 1. 共通

| こと | 決まり |
|---|---|
| 画面のJS | 通常の`<script>`．1ファイルが大域の名前を1つ出し，Nodeでは`module.exports`で同じものを出す |
| 名前 | `core.js`→`UM`，`rtcm.js`→`RTCM`，`stats.js`→`STATS`，`help.js`→`HELP`，`plot.js`→`PLOT`，`source.js`→`SRC`，`shell.js`→`APP` |
| 読む順 | core，rtcm，stats，help，plot，source，shell，`panes/*.js`，最後に`APP.boot()` |
| 時刻`t` | 受信元の時計のms（数値）．単調に進む．壁時計ではない．画面に時刻を出すときは`rx.utc(t)`で直す |
| 古い | 値は，最後の更新から3000 ms**以上**（`UM.STALE`）．衛星は4000 ms以上．画面では`—` |
| 止まった | メッセージとRTCMの周期の表示．最後に届いてから，3000 msと「平均の周期の2.5倍」の**長い方**以上．10秒おきの1005が，値と`—`を繰り返さないため．止まったあとの周期は，数え直す |
| 値がない | JSは`null`，Pythonは`None`．0や空文字で代用しない |
| 受信文字列 | latin-1（1文字＝1バイト）．そのまま文字として画面に出す．`innerHTML`に入れない |
| 単位 | 長さm，角度°，速度m/s，σも同じ．設定の基線長だけcm |
| 方位 | 真北から時計回り，0以上360未満．主アンテナから副アンテナへの向き |
| `error` | 画面にそのまま出せる日本語．何もなければ`''`．パスワードを含めない |

## 2. core.js（`UM`）　担当A

### `new UM.Rx({maxRows})`

`feed(line, t)`は届いた行ごとに呼ぶ．ふつうは1秒に200行まで．×10の再生と，最小化から戻ったときは，まとめて2万行まで来る．描画の側は毎秒10回，読むだけ．返された配列やオブジェクトを書き換えない．

| 名前 | 中身 |
|---|---|
| `feed(line, t)` → 文字列か`null` | その行で最後に正しく読めたものの名前（`GNGGA`，`UNIHEADINGA`，`command`，`CONFIG`，`MODE`など）．何も読めなければ`null` |
| `reset()` | 全部消す．受信元を替えたとき，利用者が接続したとき，ログの位置を移すときに呼ぶ |
| `renew()` | `cfg`，`ver`，`port`，`last`だけを消す．`opens`が変わったときに呼ぶ（別の基板かもしれないため） |
| `clear()` | 「統計を消去」．行数，エラー数，`pos`，`series`だけを消す |
| `note(kind, text, t)` | `raw`に1行足す．送った命令は`note('tx', cmd, t)` |
| `lines`，`bad`，`bytes` | 行数，エラーの行数，バイト数の累計 |
| `last` | 最後に正しい行が届いた`t`．まだなければ`null` |
| `badRate()` | 直近300行のうち，エラーの行の割合（0〜1） |
| `fresh(x, t)` | `x.t`が新しければ`x`，古ければ`null`．**値を出すときは必ずこれを通す** |
| `gga` | `{t,utc,lat,lon,q,n,hdop,alt,age,stn}`．`utc`は`'055234.00'`の形．南緯と西経は負．`q=0`なら`lat,lon,hdop,alt`は`null`．解の種類の欄が0〜8の外なら`q=0`（測位なし）．`n`は，欄が空なら`null` |
| `rmc` | `{t,kt,ms,crs,date}`．`ms`は対地速度[m/s]．有効の欄が`A`でなければ`kt,ms,crs`は`null` |
| `gst` | `{t,lat,lon,alt,h}`．1σ[m]．`h`は水平σ＝√(lat²+lon²) |
| `hdg` | `{t,sol,type,len,hdg,pitch,hs,ps,stn,trk,used,ok}`．`hs,ps`は方位とピッチのσ．`ok`は`SOL_COMPUTED`で，種類が`NONE`でなく，`hs`が0より大きく，基線長，方位，ピッチ，ピッチのσも読めたとき．`ok`でなければ`len,hdg,pitch,hs,ps`は`null` |
| `agc` | `{t,m:[L1,L2,L5],s:[…]}`．`m`が主，`s`が副．負の値は`null` |
| `jam` | `{t,r:[L1,L2,L5],f:[…]}`．`r`は強さ0〜255，`f`は判定．数字の意味は未確認．全部0なら「なし」，ほかは「あり」と出す |
| `ver` | `{t,model,fw,date,sim}`．`sim`は版が`SIM`で始まるか．真なら「擬似UM982」と出し続ける．これだけは`fresh`を通さない |
| `live(ant, t)` | 受信中の衛星`[[key,{sys,id,el,az,cn}],…]`．`ant`は`'m'`か`'s'`．`key`は`'G05'`．衛星系（`UM.SYS`の順），番号の順 |
| `avg(ant, t)` | 平均受信強度．なければ`null` |
| `msgs` | `{名前:{kind,n,t,f,last}}`．`kind`は`'nmea'`か`'uni'`．`f`は最後の中身，`t`は届いた時刻の配列（12個まで），`last`は最後に届いた時刻．命令への返事は入れない．プロトタイプのないオブジェクトなので，`Object.keys`で数える |
| `rate(name, t)` | 周期[Hz]．止まっていれば0（第1節の「止まった」）．GSVは何行に分かれても，信号IDごとの組があっても，1周期を1回と数える |
| `utc(t)` | 受信元の時刻`t`を，その日のUTCのms（0以上86400000未満）に直す．時刻の決まった行がまだなければ`null`．`series`，`pos`の`t`にも使える |
| `raw` | `[{seq,kind,text,t}]`．`kind`は`''`受信，`'rs'`返事，`'er'`読めない，`'tx'`送信．2000件まで．1件は先頭の16384文字まで．`seq`は増え続け，`reset()`でも戻らない |
| `series(key)` | `[[t, 値か null],…]`．600秒ぶん．`null`は線を切る印で，3000 ms以上あいたときも入る |
| `pos` | `[{t,lat,lon,alt,q}]`．測位できたときだけ．3600点まで |
| `rows` | CSV用．同じUTCの値を1行にまとめる．ただし，900 ms以上離れて届いた行は，同じ時刻でも別の行（うるう秒の1秒は，次の日の0秒と同じ時刻になる）．並びは届いた順．列は`UM.COLUMNS`．`maxRows`（既定72000）を超えたら古い方から捨てる |
| `cfg` | `{項目:{value,t,raw}}`．**基板から読めたものだけ．** 項目は`UM.SETTINGS`の`key` |
| `port` | つないでいる基板側のポート（`'COM1'`）．分からなければ`null` |
| `replies` | `[{t,cmd,ok,text}]`．命令への返事．200件まで |

`series`のキー：`hdg pitch hs ps len`（UNIHEADINGA），`alt q age`（GGA），`sh`水平σ（GST），`cm cs`主と副の平均受信強度（GSV，GSVH）．

読み方の決まり

- 途中の`$`か`#`から読み直す．1行に2つの文があれば両方読む．読めなかった部分が少しでもあれば，その行をエラー1件と数える（1行で2件にはしない）．
- 16384文字を超える行は，読まずにエラー1件．`raw`には先頭の16384文字を残す．
- 命令への返事は，先頭の文字を含む検査と含まない検査の，どちらかが合えば読む．ほかの文は1通りだけ．
- 知らない衛星系のGSV，GSVHは，同じ名前が2回届いてから`live`と`series`に入れる．化けた行の検査が，偶然合うことがあるため．`msgs`には1回目から入る．
- `$devicename,…`と，`UNILOGLIST`の`*XX`のない行は，エラーに数えない．`UNILOGLIST`に`*XX`があって合わなければ，エラー．
- 範囲外の値（緯度90°超，分が60以上，仰角90°超，方位角360°超，受信強度99超など）は`null`．
- `cfg`は，命令に`OK`が返ったら，その命令で変わる項目を消す（読み直すまで`—`）．`RESET`，`FRESET`，信号の組の`OK`と，`$devicename`で全部消す．
- `UNILOGLIST`は，数の行と行数が合ってから`cfg`に入れる．載っていない出力は0．出力のポートが2つ以上あり，つないでいるポートが分からないときは入れない．

### そのほか

| 名前 | 中身 |
|---|---|
| `diagnose(rx, {now,state,since,base,corr,ended})` | 6行の配列．下の表．`state`，`since`，`ended`は`APP.link`のもの．`base`はツールバーの基線長[m]か`null`．`corr`は，受信元が`serial`のときだけ`APP.corr`，ほかは`null` |
| `baseDiff(hdg, base)` | 基線長の差`{diff,over}`．`diff`は**受信機の計算値−ツールバーの値**[m]で，0.1 mmに丸めてある．`over`は3 cmを超えたか．解がないとき，`base`が`null`のときは`null`．方位の枠の黄色もこれで決める |
| `lineTime(line)` | その日のUTCでのms（0以上86400000未満）．GGA，RMC，GSTと，Unicoreのヘッダ（うるう秒を引く）．時刻がない，`UNKNOWN`，検査が合わない行は`null` |
| `hms(ms)` | `utc()`の値を`'14:18:49.3'`の形にする．一番近い0.1秒に丸め，`23:59:59.9`を超えない．`null`なら`'—'` |
| `csv(rows)` | CSVの文字列．先頭にBOM，改行はCRLF，1行目は列名と単位．値がなければ空欄 |
| `SETTINGS` | `[{key,group,label,unit,type,options,min,max,step}]`．`type`は`select`（`options`は`[[値,表示],…]`），`number`，`read`（読むだけ） |
| `values(cfg)` | `{項目:値}`にしたもの |
| `commands(now, next)` | `{list:[命令],need:[項目]}`．どちらも`{項目:値}`．変えた分だけ．`need`は，1つの命令に並ぶ相手の値が分からず，命令を作れない項目 |
| `valid(key, value)` | 送ってよい値か |
| `danger(cmd)` | `null`か`{name,text,restart}`．`FRESET`，`RESET`，`SAVECONFIG`，`CONFIG SIGNALGROUP`．`restart`は，基板が再起動するか（`SAVECONFIG`だけ偽）．大文字小文字と空白の数によらない |
| `exportConfig(values)` | 設定ファイルの文字列．1行1命令．`#`の行は注釈．危険な命令は，信号の組のほかは出さない |
| `importConfig(text)` | `{values,ignored:[読まなかった行]}`．値を返すだけで，何も送らない |
| `OUTPUTS`，`BASIC`，`READ` | `[[命令名,説明,既定の周期s],…]`，「基本の出力を始める」で送る命令，「今の設定を読む」で送る命令 |
| `fieldNames(name, f)` | 中身の列の名前．`f`と同じ長さ．分からない欄は「14番目」の形．出典がなく推測で付けた名前は，後ろに「（推測）」 |
| `QUAL`，`SYS`，`ST`，`TH`，`COLUMNS`，`STALE` | 解の種類の名前，衛星系の順と名前，状態の名前，しきい値（仮），CSVの列，3000 |
| `nmea(b)`，`uni(b)`，`reply(text)` | 検査の値を付けた行を作る（試験と擬似データ用） |

項目（`key`）：`OUT.GPGGA`のような`OUT.命令名`（周期[s]，0は出さない），`HEADING.LENGTH`と`HEADING.TOL`（cm），`HEADING.OFFSET`と`HEADING.PITCH`（°），`MODE`（`'ROVER SURVEY'`），`SIGNALGROUP`（`'3 6'`），`COM1`〜`COM3`（読むだけ）．

### 診断の6行

`{key,title,st,text,fix,note}`．`st`は`ok 正常`，`warn 注意`，`bad 異常`，`off —`．`text`は値の欄，`fix`は処置，`note`はステータスバーの文．`warn`と`bad`には`fix`と`note`が必ずある．ステータスバーには，上から最初の`bad`，なければ最初の`warn`を出す．

| `key` | `bad` | `warn` | `ok` |
|---|---|---|---|
| `link` 通信 | `state`が`lost`（切断），3000 ms以上，正しい行がない（受信なし） | 直近300行のエラーが2%を超える | `0 / 2404`（エラー / 行数） |
| `main` 主アンテナ | 衛星なし | 平均35 dB-Hz未満，10機未満 | `31 機　40 dB-Hz` |
| `fix` 測位 | `q=0` | GGAが古い | `単独測位` |
| `sub` 副アンテナ | 主アンテナと同じ | 同じ | 同じ |
| `heading` 方位 | 解なし | UNIHEADINGAが古い，基線長の差が3 cmを超える，σが1.0°を超える | `144.3°　σ 0.21°` |
| `corr` 補正データ | `corr.state`が`lost` | `open`なのに解に使われていない（`corr.bytes`か`corr.rate`が0なら「受信待ち」，流れていれば「解に未使用」） | `q`が2，4，5．値は古さ |

- 通信が`bad`のとき，つないでから最初の行を待つ間，`state`が`closed`（未接続）か`opening`（接続中）のときは，ほかの5行が`off`．
- 受信が始まってから（3000 ms以上途切れたら，戻ってから）まだ1度も届いていない項目は，`off`の「受信待ち」．待つのは，主アンテナと副アンテナが4秒，測位と方位が3秒まで．衛星0機の行や，解のない行が届いたら，すぐ判定する．
- 終わったログ（`ended`）は，`link`の`text`が「再生終了」で，6行とも`off`．
- 境目は「超える」「未満」のとおり．差がちょうど3.0 cm，σがちょうど1.0°なら正常．

### `new UM.Demo({start})`

`step(0.05)`は50 ms進めて行の配列を返す．`command(text)`は返事の行の配列を返す．`scn`は状態で，`ok weak noslave noant garbage cut mute rtk`．`per`は出力の周期．`SIM WEAK`のような命令でも変わる．型番`UM982`，版`SIM-DEMO`．`RESET`，`FRESET`，信号の組を変えたあとは，擬似UM982と同じく2秒黙り（その間の命令は捨てる），`$devicename,COM1*67`を1行出す．

## 3. rtcm.js（`RTCM`）　担当D

| 名前 | 中身 |
|---|---|
| `crc24q(bytes)` | CRC-24Q（多項式0x1864CFB，初期値0）．整数 |
| `fromBase64(s)` | `Uint8Array` |
| `title(num)` | 番号の内容（`1074`→`'GPS MSM4'`）．知らない番号は`''` |
| `new Monitor()` | `push(bytes, t)`，`reset()`．断片のまま渡してよい |
| `bytes`，`frames`，`bad`，`last` | 受け取ったバイト数，正しい枠の数，CRCエラーの数，最後に正しい枠が届いた`t`か`null` |
| `rate(t)` | 直近5秒の平均[B/s] |
| `list(t)` | `[{num,title,n,bad,period,rate,last}]`．番号の小さい順．`period`は平均の周期[s]，`rate`はその逆数[Hz]で，止まっていれば0（第1節の「止まった」）．1回だけなら`null`と0 |
| `station` | 1005か1006から`{id,x,y,z,lat,lon,h,t}`か`null`．`h`は楕円体高[m] |
| `distance(station, lat, lon)` | 基準局までの水平距離[m]．分からなければ`null` |
| `stopped(row, t)` | `list`の1行が止まっているか．RTCMの枠とメッセージの木が，灰色にするかを決める．1回だけ届いた番号は，周期が分からないので30秒まで待つ |

`push`はふつう毎秒20回まで．途中で切れた枠，間に混じった文字，長さの欄の異常のあと，次の正しい枠から読み直す．CRCが合わない枠の番号は，先に正しく届いた番号と同じときだけ`list`の`bad`に数える．

## 4. stats.js（`STATS`）　担当F

`null`の入った配列では，`null`を除いて計算する．

| 名前 | 中身 |
|---|---|
| `mean(v)`，`sd(v)` | 平均，標本標準偏差（n−1）．0点の平均，2点未満のσは`null` |
| `circMean(deg)`，`circSd(deg)` | 0°と360°をまたぐ角度用．平均は0以上360未満．σは，平均からの差を`sd`と同じ式（n−1）で計算したもの．0°と180°のように打ち消し合って向きが決まらないときは，どちらも`null` |
| `unwrap(deg)` | 段差のない列にする．最初の値はそのまま．`null`は`null`のまま |
| `diffDeg(a, b)` | a−b．−180より大きく180以下 |
| `percentile(v, p)` | `p`は0〜100．並べた値の間は直線でつなぐ |
| `enu(ref, p)` | `{e,n,u}`[m]．`ref`と`p`は`{lat,lon,alt}`．`e`，`n`は，WGS84の楕円体の上（高さ0）の距離と方位から作る．接平面への投影ではない．`u`は**標高の差**`p.alt−ref.alt`で，どちらかがなければ`null` |
| `scatter(pos)` | `{n,lat,lon,alt,pts:[{t,e,n,u,q}],r50,r95}`．中心は平均位置．`r50`，`r95`は中心からの水平距離[m]の50%と95%．0点なら`null` |
| `avgPos(pos)` | `{lat,lon,alt,n,se,sn,su,q}`．東西，南北，高さのσ[m]．`q`は全部同じならその値，混ざっていれば`null`．0点なら`null` |
| `twoPoint(a, b)` | `a`，`b`は`avgPos`の結果．`{e,n,u,h,d,az,sh}`．aから見たb．`h`水平距離，`d`距離（`h`と`u`の2乗和の平方根．`u`が`null`なら`null`），`az`方位（`h`が0なら`null`），`sh`は2点の水平σの2乗和の平方根 |
| `new Static()` | `start(t)`，`add(rx)`，`stop(t)`，`result(t)` |
| `staticCsv(result, source)` | `UM.csv`と同じ形（BOM，CRLF，列名と単位の行のあとに値）．`source`があれば，1行目に`受信元,名前`を足す．名前は`APP.sourceName()` |
| `twoPointCsv(result, source, {a,b})` | 同じ．`a`と`b`（`avgPos`の結果）があれば，1行あけて，点ごとの点数，解，緯度，経度，標高，σを足す．解は`UM.csv`と同じ数字で，混ざっていれば「混在」 |

- `add`は，`rx.feed()`が名前を返すたびに呼ぶ．`rx.gga`と`rx.hdg`のうち，前に見たものと別のオブジェクトになっているものだけを取り込む（1行に2つの文があると，`feed`は後ろの名前しか返さないため，名前では見分けない）．`start`の前と`stop`のあと，`t`が`start`より前の値は無視する．届いた時刻は`rx.gga.t`と`rx.hdg.t`，受信機の時刻は，その場で呼んだ`rx.utc(t)`（行が届いた直後なら，その行に書かれた時刻になる）．
- `result(t)`は`{on,dur,lat,lon,items}`．`dur`は経過秒．`lat`，`lon`は平均位置．`items`は`{key,label,unit,n,mean,sd,max,miss}`を`hdg 方位`，`pitch ピッチ`，`len 基線長`，`e 東西`，`n 南北`，`u 高さ`の順．1秒に1回呼ぶ．
- `max`は平均からの差の絶対値の最大．`e`と`n`の`mean`は`null`（平均位置が基準のため）．`u`の`mean`は標高の平均．
- `miss`は欠落の数．解のない回と，間隔が周期（間隔の中央値）の1.5倍を超えたところの抜けた回数（間隔÷周期を四捨五入して1を引く）を足す．2回届くまでと，周期が0のときは，解のない回だけ．
- 間隔は，受信機の時刻の差で数える（何行かまとまって届いても，欠落にしないため）．受信機の時刻がないとき，戻ったとき，届いた時刻の差より3秒を超えて進んだとき（ログの縮めた空白など）は，届いた時刻の差．
- 開始から最初の1回までと，最後の1回から停止（続けている間は`t`）までは，届いた時刻で同じように数える．ただし，まとまって届く間隔の1.5倍までは，欠落にしない．
- 途中で出力の周期を変えると，全体の中央値で数えるので，欠落の数は乱れる．

## 5. source.js（`SRC`）　段階0ではデモだけ．ログとシリアルは結合の担当

```
受信元 = { kind:'demo'|'log'|'serial', name, sim, start()→Promise<{ok,error}>, stop()→Promise, send(text)→Promise<{ok,error}>, onLines(lines, t) }
```

- 使う側が`onLines`に関数を入れてから`start()`を呼ぶ．行が0本でもおよそ50 msごとに呼び，時計を進める．到着時刻が違う行は，時刻ごとに分けて呼ぶ．`stop()`を呼んだあとは呼ばない．
- 受信元を替えるときは，`await src.stop()`のあとで次の`start()`を呼ぶ．
- `sim`は，中身から偽データと分かっているか．デモは真．ログは，作るときに全文から版の行を探し，1つでも`SIM`で始まる版があれば真（途中から再生しても分かるように）．シリアルは偽で，`rx.ver.sim`で見分ける．
- 最後の引数の`{now}`で時計を差し替えられ，`tick()`で1回分を手で進められる（試験用）．`tick()`は，デモ，ログ，`poller`にある．

`SRC.demo({scn,now,start})`．`source.machine.scn`で状態を変えられる．

### `SRC.log(text, name, {now})`

ほかに`pause()`，`resume()`，`step()`（1行送り），`seek(0〜1)`，`speed`（1，2，5，10），`state`，`rows()`を持つ．

- `state`は`{pos,total,playing,ended}`で，`pos`と`total`は行の数．`send`は`{ok:false,error:'再生中は送れません'}`．`seek`の前に，使う側が`rx.reset()`を呼ぶ．
- `UM.lineTime`に合わせて流し，`onLines`の`t`もログの中の時刻と同じ間隔で進む（5倍速なら5倍で進む）．止めている間は進まない．終わったあとは，一時停止と倍率によらず，時計だけが実時間で進む．
- 時刻のない行は，前の行と同時とみなす．ただし，時刻のある行がまだ1つもない間と，時刻のない行が200行を超えて続いたところは，1秒200行の間隔とする（時刻が決まる前の記録が，一瞬で終わらないように）．
- 前より3秒を超えて先の時刻は，3秒後とみなす（途切れた記録で，何分も待たないように．その間に古い値は`—`になる）．前より3秒以内の過去の時刻は，前と同時とみなす．それより前に戻ったら，前と同時とみなして，そこから数え直す．半日より大きく戻ったら，0時をまたいだとみなす．
- `seek`は，移した先から610秒前までか3万行前までの，多い方（12万行まで）から，待たずに`onLines`で流し直す（グラフと散らばりを作り直すため）．それより前の版，返事，設定は，先にまとめて渡す．`state.pos`はすぐ移した先になり，戻り値の`Promise`は流し終わったら解決する（待たなくてよい）．`t`は位置を戻しても戻らず，流し直した長さだけ先へ進む．3万行を超える記録では，行数とエラー数は，流し直した分だけになる．
- 最初の行が`$`か`#`で始まらなければ捨てる（`link.py`と同じ．それが唯一の行なら残す）．空のファイルは，`start()`が`{ok:false,error:'○○は空'}`を返す．
- `rows()`は，全部の行を新しい`UM.Rx`（`maxRows:Infinity`）に流した`rows`の`Promise`．再生の位置によらない．CSVの書き出しに使う．画面が止まらないように，区切って読む．

### `SRC.poller(api, {now})`と`SRC.serial(poller, port, baud)`

**`api.poll()`を呼ぶのは`poller`だけ．** `api`があれば，`APP.boot`が`poller`を1つ作り，受信元の種類によらず，起動から終了まで動かし続ける（基板につながずに補正データだけをつないでも，状態が見えるように）．

| 名前 | 中身 |
|---|---|
| `start()`，`stop()` | 50 msごとの問い合わせを始める，やめる |
| `tick()` → `Promise` | 1回ぶん．前の返事を待っている間は，何もせずに戻る |
| `onStatus(p)` | 毎回，`poll()`の結果を渡す．行と補正データは，下の2つで受け取る |
| `onRtcm(bytes, t)` | 補正データの写し．受け取った塊ごとに，その到着時刻を付けて呼ぶ |

- 1回の中では，`onStatus`，`onRtcm`，今の`SRC.serial`の`onLines`の順に呼ぶ．
- `poll()`が失敗したら（例外か`ok:false`），前の結果の`state`を`lost`に（`closed`なら`closed`のまま），`error`を日本語の理由に，行と補正データを空に替え，`now`を自分の時計で進めたものとして扱う．古い値が残らないように，`onLines([], t)`も呼ぶ．
- `poll()`の返事が500 msより遅れている間は，前の結果のまま，時計だけを進めて`onStatus`と`onLines([], t)`を呼ぶ．遅れて届いた返事で，時計を戻さない．
- 問い合わせている間に受信元が替わったら，その返事の状態と行は捨てる（`onStatus`も呼ばない）．補正データの写しは渡す．
- `SRC.serial`の`start()`は`api.open`を，`stop()`は`api.close`を呼び，終わってから戻る．`send(text)`は`api.write`．画面は，この3つを直接呼ばない．
- `start()`より前の接続で届いた行は渡さない（`opens`で見分ける）．

## 6. shell.js（`APP`）と画面　担当E

| 名前 | 中身 |
|---|---|
| `APP.boot({source,api})` | 画面を作る．URLの`#`に`app`があれば`pywebviewready`を待って`api`を使う．なければデモで始める |
| `APP.pane({id,title,mount(el),draw(rx,t)})` | 枠の登録．`panes/*.js`が読み込み時に呼ぶ |
| `APP.rx`，`APP.t` | `UM.Rx`，受信元の今の時刻 |
| `APP.mon`，`APP.tc` | `RTCM.Monitor`と，その今の時刻（最後の`poll()`の`now`）．`APP.t`とは別の時計なので，`mon.list()`と`mon.rate()`には`APP.tc`を渡す |
| `APP.src`，`APP.api`，`APP.poller` | 今の受信元．第7節の関数と，第5節の`poller`．ブラウザで開いたときは，あとの2つが`null` |
| `APP.link` | `{kind,name,state,opens,port,baud,since,error,dropped,ended}`．`state`は第8節と同じ．デモとログは，動いている間が`open`．ログが最後まで来たら`closed`で，`ended`が真 |
| `APP.rec`，`APP.corr` | `{on,path,bytes}`．第9節の状態（接続していなければ`{state:'closed',…}`） |
| `APP.sim` | 相手の基板が擬似UM982と分かっているか．下の「偽データの表示」 |
| `APP.base` | ツールバーの基線長[m]．空なら`null` |
| `APP.set`，`APP.save()` | 保存する設定（第10節），保存 |
| `APP.frozen` | 表示の一時停止．止めるのは描画だけ．止めている間はステータスバーに「一時停止」．ログでは使わない |
| `APP.send(text)` → `Promise` | 今の受信元へ送り，`rx.note('tx',…)`で残す．続けて呼ばれたら，前の送信が終わってから渡す．待っている間に受信元が替われば，送らずに`ok:false`，`error:'切断'` |
| `APP.run(cmds)` → `Promise<[{cmd,ok,text}]>` | 1つずつ送り，`rx.replies`に同じ命令の返事が来るか1秒たってから次を送る．返事がなければ`ok:false`，`text:'返事なし'`．同時に呼ばれたら順番に行う．再起動する命令は下の「再起動」 |
| `APP.ask(text, yes)` → `Promise<boolean>` | 確認．既定は「やめる」 |
| `APP.act(name, …)` | メニュー，ツールバー，キーから呼ぶ操作．名前の一覧は`shell.js`の先頭に書く |
| `APP.on(event, fn)` | 知らせを受ける．下の表 |
| `APP.tip(el, fn)` | 図の中の場所ごとのヒント．`fn(x,y)`は`null`，`{help:番号}`，`{title,rows:[[名前,値],…]}`のどれか．Tabで移ったときは，場所の値ではなく，その枠のヘルプ（`枠のid.pane`）を出す |
| `APP.text(el, s)`，`APP.say(text)` | 変わったときだけ書き換える．ステータスバーへの短い知らせ |
| `APP.manualAt` | 「使い方」で最初に見せる番号．見せるたびに`layout`が来る |
| `APP.corrConfig` | 補正データの接続の設定（第9節の`config`．パスワードを含むので，保存しない）．補正データの枠が入れる．欄が足りない間は`null`で，そのとき「接続」は，枠を出して`corr`の`'lack'`を送るだけ |
| `APP.sourceName()` | 今の値の出どころの名前．「偽データ」，「擬似UM982」，ポート名，ログの名前（擬似UM982の記録なら，後ろに「　擬似UM982」） |

`APP.on`で受けるもの

| `event` | 引数 | いつ |
|---|---|---|
| `line` | 名前，`t` | 1行読めた．`feed`が`null`を返した行では呼ばない |
| `status` | | `APP.link.state`が変わった |
| `layout` | | 枠の並びか大きさが変わった |
| `reset` | | `rx.reset()`のあと |
| `source` | | 値の出どころが別のものになった（種類，ログの名前，偽物か本物か）．前の受信元でためた結果は，ここで捨てる |
| `corr` | `'state'`，`'list'`，`'setup'`，`'lack'` | 補正データの状態が変わった，一覧を取る，設定の欄へ移る，足りない欄へ移る |
| `config` | `{values,ignored}` | 設定ファイルを読んだ．中身は`UM.importConfig`の結果 |
| `load` | | 保存した設定を読み終えた |

枠を作るときに使う補助

| 名前 | 中身 |
|---|---|
| `APP.el(tag, 属性, …中身)`，`APP.svg(…)` | 要素を作る |
| `APP.num(値, 桁)` | 小数の文字．`null`なら`—` |
| `APP.clock(t)` | `APP.tc`の時計の`t`を，PCの時計の時刻（UTC）の文字にする |
| `APP.rich(文)` | バッククォートの中を等幅にした要素の並び |
| `APP.popup(項目, 場所)` | 選ぶ一覧．項目は`{label,key,help,check,off,run}`か`null`（区切り） |
| `APP.limit(項目, 範囲)` | 入れた値が範囲外だと知らせる．範囲が空なら，その知らせを消す |
| `APP.titles()` | 枠の`[id, 題]`の並び |
| `APP.call(名前, …引数)` | 第7節の関数を呼ぶ．例外も`{ok:false,error}`にする |
| `APP.order(題, 命令)` | `APP.run`で送り，結果をステータスバーに出す |
| `APP.saveCsv(種類, 文字列)` | 名前に種類と日時を付けて保存する．偽の値なら，名前に`_sim`も付ける |
| `APP.saveFile(名前, 文字列)`，`APP.openFile(kind)` | ファイルの保存と，開く．ブラウザではブラウザの機能で代える |

- 枠のid：`message`メッセージ，`diag`診断，`level`衛星レベル，`series`時系列，`console`コンソール，`heading`方位，`sky`衛星配置，`nav`測位，`corr`補正データ，`rtcm`RTCM，`scatter`位置の散らばり，`static`静止試験，`twopoint`2点の差，`config`設定，`fields`メッセージの中身，`manual`使い方．
- 配置のid：`std`標準，`head`方位，`corr`補正，`conf`設定．
- 枠どうしは直接呼び合わない．`draw`は毎秒10回まで，見えている枠だけ．重い計算（`STATS.scatter`，`Static.result`）は毎秒1回まで．

### 時計

- `APP.t`は，`onLines`が渡す`t`．**受信元がない間（切断したあとも）と，つなぐ途中は，`shell.js`が`performance.now()`の経過ぶん進める．** 止まった受信元の値が，今の値として残らないようにするため（3秒で全部`—`になる）．
- `lost`の間も，`onLines([], t)`が来るので進む．止まるのは，ログの一時停止だけ．終わったログの時計は，受信元が進め続ける（値は3秒で`—`になる）．
- 3000 msで消すのは，今の値として読むもの．「メッセージの中身」は，周期が数えられる間（第1節の「止まった」まで）は残し，1回しか届かない`VERSIONA`は，ずっと残す．
- 時刻を出すところ：時系列と散らばりのヒントは`UM.hms(rx.utc(t))`．RTCMの「最後に届いた時刻」は，PCの時計で，`Date.now()−(APP.tc−last)`を`UM.hms`と同じUTCの形にしたもの（基板につながずに補正データだけを見ることがあるため）．

### つなぐ，途切れる，つなぎ直す

1. 接続：前の受信元を`await stop()`，`rx.reset()`，`APP.frozen`を戻す，`start()`．`start()`が失敗したら，返った`error`を`APP.link.error`に入れ，次に接続するまで残す（`poll()`の`state`が`closed`の間は，`poll()`の`error`で上書きしない）．F2は，`opening`の間も切断として働く．
2. `opens`が変わったら，`rx.renew()`，`since`を今の`t`にし，`VERSIONA`を1回送る．デモは，始めたときに1回送る．
3. `rx.ver`がなく，正しい行が届いている間は，3秒おきに`VERSIONA`を送り直す．1つの接続で10回まで．
4. 記録を始めたときも`VERSIONA`を送る（ログに版が残り，再生でも偽データと分かる）．

**利用者の操作なしに送ってよい命令は，`VERSIONA`だけ．**

- `APP.link.error`は，ステータスバーのポートの欄に出す．`APP.corr.error`は，補正データの枠の表の下に出す．
- 起動時にポートを選んでおく決まりは第10節．自動では接続しない．
- 補正データ：`corr_open`を呼ぶ**直前**に`APP.mon.reset()`．返事を待ってからでは，先に届いた枠まで消える．受信元を替えても`APP.mon`は消さない．`APP.corr`が`closed`に変わったあとも，`error`は次の接続まで残す．

### 再起動

`APP.run`は，`UM.danger(cmd).restart`が真の命令に`OK`が返ったら，次の命令の前に，基板が戻るのを待つ．

- `OK`の1秒後から，1秒おきに`VERSIONA`を送り，版の行が来たら次へ進む．15秒来なければ，残りを送らずに`ok:false`，`text:'応答なし'`とする．再起動の途中に送った命令は，消えることがあるため．
- `FRESET`では，基板の通信速度が115200に戻る．受信元が`serial`で，`APP.link.baud`が115200でなければ，待つ前に，同じポートを115200でつなぎ直す．続きは，つなぎ直した受信元へ送る．

設定を送ったあとは，`UM.READ`を送って読み直す．`APP.run([...命令, ...UM.READ])`でよい．危険な命令（`UM.danger`）は，コンソールからのもの以外，先に`APP.ask`を通す．

### 偽データの表示

ステータスバーに必ず出す．何かの操作や一時停止で消えないこと．

| 受信元 | 出すもの |
|---|---|
| `demo` | 偽データ |
| `log` | 再生．`src.sim`か`rx.ver.sim`が真なら「再生　擬似UM982」 |
| `serial` | `APP.sim`が真なら「擬似UM982」 |

`APP.sim`は，版の行が読めるたびに`rx.ver.sim`を入れる．`renew()`では変えない（途切れたあと，次の版が読めるまで表示を残す）．利用者が接続か切断をしたら偽に戻す（`FRESET`のあとの自動のつなぎ直しでは戻さない）．

### 操作と受信元

| 操作 | デモ，シリアル | ログ |
|---|---|---|
| 一時停止，Space | `APP.frozen`の切り替え | `src.pause()`と`src.resume()`．終わっていれば`seek(0)`から |
| 再生 | 表示の一時停止をやめる | `src.resume()`．終わっていれば`seek(0)`から |
| 1行送り，倍率，位置のつまみ | 使えない | `src.step()`，`src.speed`，`rx.reset()`のあと`src.seek()` |
| 命令の送信，設定 | `APP.send`，`APP.run` | 使えない |
| CSVで書き出す | `rx.rows` | `await src.rows()` |
| 記録，F3 | `serial`が`open`のときだけ | 使えない |

- Spaceは，ボタンに焦点があるときも一時停止に効く．ボタンはEnterで押す．入力欄の中では，ふつうの空白．
- 使えない操作は，押せなくする．位置のつまみは，ツールバーの倍率の右に置く．
- `APP.api`がないとき（ブラウザで開いたとき）は，ポート，記録，補正データの接続，終了も押せない．版は`—`．ファイルを開く，保存するは，ブラウザの機能で代える．
- 終了：`await APP.save()`のあと`api.quit()`．版の情報：`api.info()`の`version`．

### 枠の細部（UI.mdに書いていないこと）

| 枠 | 決まり |
|---|---|
| 時系列 | 右のσは，画面に出ている時間（既定60秒）のばらつき．方位は`STATS.circSd`，ピッチ，基線長，標高は`STATS.sd`．ほかの段には出さない．方位の枠のσ（受信機の見積もり）とは別のもの |
| 時系列 | 図の上の右クリックか，図に移ってEnterで，出す段を選ぶ：方位，ピッチ，方位のσ，ピッチのσ，基線長，標高，水平σ，解の種類，補正の古さ，受信強度．はじめに出す段は，標準の配置では見本の4段，ほかはUI.mdの表．選んだ段も次回に引き継ぐ |
| 方位 | 一番下に「相対」[°]の行と「0にする」のボタン．押したときの方位からの差（`STATS.diffDeg`）．押すまでは`—`．差の行は`UM.baseDiff` |
| 補正データ | 4行の表は下の表．その下に「基準局まで」[km]（`RTCM.distance`）と，`APP.corr.error`．基板につないでいないために送れないとき（`未接続`）だけは，配信局のことと紛れないように「基板：未接続」と出す |
| 2点の差 | 点Aと点Bに，それぞれ「開始」「停止」．その間の`line`のたびに，枠が`rx.gga`（`q`が1以上で，前と別のもの）を自分でためて，`STATS.avgPos`に渡す（`rx.pos`は3600点までで，統計の消去でも消えるので使わない）．表は，点ごとの点数，解（種類が混ざれば「混在」），緯度，経度，標高，σと，差の東西，南北，高さ，水平距離，距離，方位，水平σ．2点を同時には測らない．書き出しは`STATS.twoPointCsv` |
| 静止試験 | `line`のたびに`Static.add(rx)`．書き出しは`STATS.staticCsv`．今の受信元から1行も届かないうちに始めたら，最初の行から測る（それまでは`APP.t`が前の受信元の時計のことがある） |
| 静止試験，2点の差 | 結果は`source`で消す．ログの位置を移したときは，測っている途中のものをそこで止め，測り終えたものは残す．CSVの受信元は，測ったときの名前（切ったあとに書き出しても変わらない）．点Aと点Bで違えば，「，」でつなぐ |
| 設定 | 送ったあとに読み直した値が，送った値と違えば，`OK`が返っていても「反映なし」とし，変えた印を残す |
| 設定 | つないでいて，まだ1つも読んでいない間は，見出しを「今の値　未読」にする．ファイルに保存できるのは，つないでいて（`link.state`が`open`），今の値があり，送っている途中でないとき |
| メッセージ | NMEAの知らない名前は，2回届いてから木に出す |
| メッセージの中身 | 名前の分からない欄は，番号の列と同じ数字を並べず，`—`とする．多すぎて出さない欄があれば，最後の行に「ほか N欄」 |
| 衛星レベル | 衛星系の名前が，その組の幅に入らなければ，頭の1文字（`G R E C J I`）にする |
| 衛星配置 | 番号は，印，目盛りの字，ほかの番号に重ならないところにだけ書く．書いていない番号は，乗せると出る |
| 位置の散らばり | 目盛りは3〜5本で，間隔は1，2，5の並び．数字は円の上に書かず，図の上の左右の隅に「円の間隔」と「外側の円」を出す |
| ステータスバー | 取りこぼし（`APP.link.dropped`）は，0より大きいときだけ，エラーの隣に出す |

補正データの4行

| 行 | 状態 | 量 | 古さ[s] |
|---|---|---|---|
| 配信局 | `APP.corr.state`：未接続，接続中，受信中，切断 | `corr.rate`[B/s] | `corr.age` |
| PC | `mon.bad`が0なら「正常」，ほかは「CRCエラー 3」．何も届いていなければ`—` | `mon.frames`[枠] | `(APP.tc−mon.last)/1000` |
| UM982 | `corr.state`が`open`のとき，`corr.error`があれば「送れない」，なければ`sent`があるとき「送信中」．ほかは`—` | `corr.sent`[B] | `corr.sent_age` |
| 解 | `UM.QUAL[gga.q]` | `gga.n`[機] | `gga.age` |

- 「配信局」の行は，2台目のシリアル，ファイルでも同じ．状態の言葉は，`closed`，`connecting`，`open`，`lost`の順．
- `open`で`corr.rate`が0なら，「受信中」ではなく「受信待ち」．そのうち，NTRIPで位置を送る設定なのに，まだ1バイトも届かず，測位もしていないなら「位置待ち」．
- 「PC」の行は，1029バイト（枠の最大）を超えて届いているのに枠が1つも見つからなければ，黄色の「RTCMなし」（通信速度の間違いなど）．
- 流れていない間（`open`でないか，`corr.rate`が0）は，「PC」と「UM982」の行を灰色にする．「解」は，GGAが届いていなければ灰色．

### ヘルプ（`HELP`）　仕組みはE，文は段階3でJ

`HELP = {'heading.sigma':{title,what,guide,change,src}}`．なければ書かない欄は省く．番号は`枠のid.項目`．枠そのものは`枠のid.pane`．枠のほかは`tool.*`，`menu.*`，`status.*`．命令とメッセージの名前は，半角のバッククォートで囲むと等幅になる．

使い方（F1，ヘルプメニュー）は，枠`manual`に，`HELP`の中身を並べたもの．

- `manual.*`は，つなぎ方などの章：`{title,text:[段落,…]}`．書いた順に先頭へ並べ，そのあとに枠ごとの項目を並べる．
- F1は，今の項目のところまで送る．Escで元の枠に戻る．
- `docs/MANUAL.md`は，段階6で`web/help.js`から作る．画面は`MANUAL.md`を読まない（exeに入れるのは`web/`だけのため）．

## 7. api.py（画面から呼ぶ関数）　結合の担当

公開するのは次の関数だけ．JSからは`Promise`で返る．例外は外へ出さず`{ok:false,error}`にする．

`Api(link, corr, store, window)`．`window`は窓の操作：`save(name)`→ファイルの場所か`''`，`open(kind)`→ファイルの場所か`''`，`quit()`．試験では，どれも偽物を渡す．

| 関数 | 返すもの |
|---|---|
| `info()` | `{version}`．`app/__init__.py`の版 |
| `quit()` | `{ok,error}`．窓を閉じる．返事が画面に届かないことがあるので，JSは待たない |
| `ports()` | `[{device,name,id}]` |
| `open(port, baud)`，`close()` | `{ok,baud,error}`，`{ok,error}` |
| `write(text)` | `{ok,error}`．終わりにCRLFを付ける．latin-1で表せない文字と，改行などの制御文字があれば送らない（確認を通っていない2つ目の命令が混ざらないように） |
| `poll()` | 第8節の`poll()`に，`corr`（第9節の状態）と`rtcm`（写し．`[[到着時刻ms, base64],…]`）を足したもの |
| `record(on)` | `{ok,path,bytes,error}` |
| `corr_open(config)`，`corr_close()`，`corr_list(config)` | `{ok,error}`，`{ok,error}`，`{ok,error,list}` |
| `load()`，`save(settings)` | 設定（なければ`{}`），`{ok,error}` |
| `save_file(name, text)` | `{ok,path,text,error}`．保存先を選ぶ窓を出し，UTF-8で書く．やめたら`ok:false`，`error:''` |
| `open_file(kind)` | 同じ．`kind`は`log`（latin-1で読む），`config`（UTF-8），`rtcm`（読まずに`path`だけ返す）．`log`と`config`は100 MBまで |

**pywebviewは，呼び出しごとに別のスレッドで動かす．** 続けて呼んだものが，呼んだ順に動くとは限らない．

- JSは，同じ組（`open`と`close`，`corr_open`と`corr_close`，`save`，`write`，`poll`）を，前の`Promise`が終わってから呼ぶ．例外は，判定中の`open`をやめる`close`だけ．
- Python側の部品（`Link`，`Corr`，`Store`）は，どの関数を同時に呼ばれてもよいように，中で錠をかける．
- 窓が閉じたら，`corr.close()`，`link.close()`のあと`os._exit`で終わる．返事を待つスレッドが残ると，プロセスとCOMポートが残るため．
- 最小化で画面のタイマーが間引かれると，50 msごとに取れなくなる．WebView2の起動引数で止め，段階4のWindowsで間隔を測る（効くかは未確認）．30 MBのログを開く試験も，そこで行う．
- 環境変数`UM982TOOL_DEBUG_PORT`に1024〜65535の番号を入れて起動したときだけ，WebView2の遠隔操作の口を127.0.0.1に開く（段階4の画面の試験用）．

## 8. link.py（`Link`）　担当B

| 関数 | 返すもの |
|---|---|
| `ports()` | `[{device,name,id}]`．`id`は`'VID:PID:シリアル番号'`（16進4桁ずつ，大文字）．なければ`''` |
| `open(port, baud)` | `{ok,baud,error}`．`baud`は整数か`'auto'`．`socket://`も開ける．開いていれば先に閉じる．失敗したら`closed`に戻り，理由は返り値だけに入れる |
| `close()`，`write(bytes)` | `{ok,error}` |
| `poll()` | `{state,opens,port,baud,lines,t,now,dropped,error,rec}` |
| `record(on, folder)` | `{ok,path,bytes,error}`．ファイル名は`um982_年月日_時分秒.log`．なければフォルダを作る |
| `last_gga` | 最後に届いたGGAの行（`bytes`，改行なし）．まだないとき，届いてから`GGA_KEEP`（10秒）を過ぎたときは`None`．古い位置を配信局へ送り続けないため |

状態

- `state`は`closed`，`opening`，`open`，`lost`．`opening`は`open()`が戻るまでの間で，`port`は開くポート，`baud`は試している速度．
- `lost`は開いたあとに途切れた状態．1秒ごとに，前と同じ速度で開き直す．`close()`するまで続ける．速度の判定はやり直さない．
- `opens`は開いた回数．`open()`でも開き直しでも1増える．減らない．
- `lost`の間の`record(True)`は`ok:false`．記録中の`record(True)`は，今の記録をそのまま返す．
- 開き直しは，同じ名前のポートを先に試す．`id`で別の名前へ移るのは，`id`にシリアル番号があるとき，または，途切れたあとに現れたポートで同じ`id`が1つだけのとき．シリアル番号のない変換ICは，同じ部品なら`id`が同じになり，隣の別の機器を開いてしまうため．つないでいる間に並んで見えていた，同じ`id`のポートには，どちらのときも移らない（番号が全部同じ変換ICがあるため）．移ったら`port`を新しい名前にする．ポートは自分の`ports()`で探す（試験で差し替える）．

受信

- `lines`は前の`poll()`から届いた行．改行（CRLF，LF）を除いた文字列．空の行は入れない．`t`は同じ長さで，各行の到着時刻[ms]．`now`は同じ時計（`now_ms()`）の今．
- 開き直しの前と後の行を，1回の`poll()`に混ぜない．前の接続の行が残っていれば，それだけを，`state`を`lost`，`opens`，`port`，`baud`を前の接続の値にして返す．
- `close()`と`open()`は，取られていない前の行を捨てる．
- `maxlines`（既定20000）を超えたら古い方から捨て，`dropped`に**`open()`してからの累計**を入れる．自動の開き直しでは0に戻さない．
- 開いた直後と，つなぎ直した直後の最初の行は，`$`か`#`で始まらなければ捨てる．改行が来ないまま20000バイトたまったら，そこで1行にする．
- 記録は，捨てた断片も含めて受信したままのバイト列．`rec`は`{on,path,bytes}`．途切れても同じファイルに続ける．`close()`で終わる．`open`でなければ`record(True)`は`ok:false`．書けなくなったら，記録を止めて`error`に入れる．

送信と，開き方

- `write`は，1回ぶんを，ほかの`write`に割り込ませない．命令と補正データが別のスレッドから来る．
- 開くときは，DTRとRTSを立てない（`do_not_open=True`で作り，`dtr`と`rts`を偽にしてから開く）．ESP32の基板には，この2本でリセットがかかるものがあるため．
- `'auto'`は，ポートを1回だけ開き，`BAUDS`の順に速度を変えて聞く．正しい形の行（`$`か`#`で始まり，表示できるASCIIだけで，`*`と16進2桁か8桁で終わる）が来たら決まり．0.5秒のうちに正しい形の行が来なければ（無言でも，RTCMや文字化けだけでも），`VERSIONA`を1回送って返事を待つ．検査の値は計算しない．どれも合わなければ`ok:false`．
- 判定で送るのは`\r\nVERSIONA\r\n`．前の速度で送った文字が，基板の入力欄にゴミとして残っていることがあるので，先に改行で区切る．
- 1つの速度に最大1.2秒，全体で12秒以内．判定の間に`close()`が来たら，1秒以内にやめ，`open()`は`{ok:false,baud:null,error:''}`を返す．判定に使った行は`lines`に入れない．`socket://`は速度がないので，判定せずに115200を返す．
- `error`の例：`COM3を開けません．ほかのソフトが使用中`，`COM3がありません`，`COM3から応答なし．通信速度，ケーブル，電源`，`COM3が切れました．再接続待ち`．

## 9. ntrip.py（`Corr`）　担当D

```
Corr(sink, gga)      sink(bytes)→{ok,error}　gga()→bytes か None
config = {kind:'ntrip', host, port, mount, user, password, gga}      ggaは送る間隔[s]．0なら送らない
       | {kind:'serial', device, baud}
       | {kind:'file', path, rate, loop}                            rateは流す速さ[B/s]
```

| 関数 | 返すもの |
|---|---|
| `open(config)`，`close()` | `{ok,error}`．`open`は待たずに戻る．設定の間違いは，返り値と`poll()`の`error`の両方に入れる |
| `list(config)` | `{ok,error,list:[{mount,name,format,nav,lat,lon}]}`．`lat`，`lon`は数か`None`．10秒で打ち切る |
| `poll()` | `(状態, [(到着時刻ms, bytes),…])`．2つ目は前の`poll()`からの写しで，時計は`link.now_ms()`と同じ．たまって1 MBを超えたら古い方から捨てる |

状態は`{state,kind,name,bytes,sent,rate,age,sent_age,error}`．`name`はマウントポイントかポートかファイル名，`bytes`は受け取った量，`sent`は基板へ書けた量，`rate`は直近5秒の平均[B/s]．`age`は最後に受け取ってから，`sent_age`は最後に基板へ書けてからの秒で，まだなければ`None`．

| `state` | 意味 |
|---|---|
| `closed` | つないでいない．ファイルを流し終えたとき（`error`は`''`），まだ1バイトも受け取らないうちの，認証の失敗と，マウントポイントがないとき（`error`に理由）も |
| `connecting` | `open()`のあとの，最初の1回を試している間だけ |
| `open` | つながった．まだ何も届いていなくても |
| `lost` | 切れた，または最初の接続に失敗した．つなぎ直しを試している間も，つながるまで`lost`のまま．2台目のシリアルが開けないときも同じ |

- 受け取ったら，画面を待たずに`sink`へ渡す．**RTCMの枠の途中で切って渡さない．** 命令がそこへ割り込むと，枠も命令も壊れるため．見るのは`0xD3`と長さの欄（上位6ビットが0）だけで，番号とCRCは読まない．枠でないものはそのまま流し，0.2秒続きが来なければ，途中でも流す．
- `sink`が失敗しても受信は続け，`error`に入れる．次に成功したら消す．
- 基板へ書けずにたまるのは32 KBまで．超えたら，古い枠から捨てて`error`に入れる（古い補正は役に立たないため）．ファイルは，捨てずに待つ．
- 切れたら，1，2，4，8，15秒と間を空けてつなぎ直す．**認証の失敗と，マウントポイントがないときは繰り返さない．** ただし，`open()`のあとに1バイトでも受け取っていれば続ける（基準局が一時的に落ちただけのときに，補正が切れたままにならないため．`state`は`lost`，`error`は理由）．
- 接続してから最初の返事まで`ANSWER`（10秒），つながったあと1バイトも来ないまま`SILENCE`（30秒．NTRIPだけ）で，切れたとみなす．どちらもクラスの値で，試験では縮める．`gga`が0より大きく，その接続でまだ位置を送れず，1バイトも来ていない間は，`SILENCE`で切らない（`state`は`open`，`error`は`''`）．無音は，最初に位置を送ったときから数える．
- `gga()`が`None`の間は，1秒ごとに見る．取れたらすぐ送り，あとは間隔どおり．基準点を作る配信局は，GGAが来るまで流さないため．
- 位置が空か，解の種類が0のGGAは，配信局へ送らず，まだないものとして扱う．この判定は`ntrip.py`に置く．Python側で受信文字列の欄を読むのは，ここだけ．
- 配信局はNTRIP 1（`ICY 200 OK`）と2（`HTTP/1.1`，`chunked`）の両方に対応する．TLSには対応しない．
- 返事の種類が書かれていなくても，本体が`SOURCETABLE`，`STR;`，`CAS;`，`NET;`のどれかで始まれば，配信局の一覧とみなし，基板へ流さない（マウントポイントがないとき，として扱う）．
- `host`は，文字，数字，`.`，`-`，`_`だけ．前の`http://`と`ntrip://`は取る．コロンのあるもの（ポート番号，IPv6の番号，`名前:パスワード@`）は「書式が不正」とし，**入力した文字を`error`に写さない．** 配信局が返した文も写さない．

## 10. store.py（`Store`）　結合の担当

`Store(folder)`の`load()`は設定の`dict`，`save(settings)`は`{ok,error}`．名前に`pass`か`pw`を含む欄は，どの深さでも保存しない．`host`の欄に`@`か`:`があれば，空にして保存する（`名前:パスワード@アドレス`と書く人がいるため．つながらない形なので，失うものはない）．別の名前で書いてから置き換える．壊れたファイルは`settings.broken.json`に移し，`{}`を返す．

```
{ version:1, port:{device,id}, baud:'auto'|整数, base:m|null, hints:true, layout:'std', layouts:{…}, corr:{passwordを除いたconfig} }
```

- `layouts`の中身はEが決める．欄の名前に`pass`と`pw`を使わない（保存されないため）．
- `APP.save()`は設定が変わるたびに呼び，500 ms以内にまとめて1回書く．閉じるときの保存だけに頼らない．
- 起動時のポート：名前と`id`の両方が合うもの．なければ，同じ`id`が1つだけならそれ．ほかは選ばない．

## 11. 擬似UM982（`firmware/`，`test/host/`）　担当C

本体は`firmware/fake_um982/fake_um982.h`の`FakeUM982`．ほかに`fake_um982.ino`（ESP32とESP32-S3．BOOTボタンで`nextScenario()`），`test/host/test_fake.cpp`（本体の試験），`test/host/sim_host.cpp`（PC用の入れ物）．

`sim_host`の引数

| 引数 | 働き |
|---|---|
| `--tcp 番号` | 127.0.0.1のその番号で待つ．0なら空きポート．最初の1行に`READY socket://127.0.0.1:番号`を出す．切れても次の接続を待つ．止めてすぐ同じ番号で起動し直せる |
| `--pty` | 擬似端末を作る．`READY /dev/pts/番号`．相手の通信速度が`baud()`と違うと，**両方の向きの**文字を化けさせる．PCから来た文字も，捨てずに化けさせて渡す |
| `--speed N` | 時計をN倍にする |
| `--scn WEAK` | 最初の状態．`OK WEAK NOSLAVE NOANT GARBAGE CUT MUTE`の7つ（デモの`rtk`はない．補正データを流せば，FloatとFixになる） |

標準入力に`drop 秒`と書くと，接続を切り，その秒数（実時間）だけ待ち受けも閉じる．本体は動いたまま（抜き差しの代わり）．`--pty`では，擬似端末を閉じ，そのあと作り直して，`READY`をもう一度出す（番号は変わることがある）．標準入力が閉じても動き続ける．

返事（検査は先頭の`$`か`#`を含むXOR）．つないでいるポートは`COM1`．命令は大文字でも小文字でも受け，行の終わりはCRかLFかCRLF．空の行には何も返さない．200文字を超える命令は，返事をせずに捨てる．

| 送る | 返す |
|---|---|
| 知っている命令 | `$command,送ったままの命令,response: OK*XX` |
| 知らない命令 | `$command,送ったままの命令,response: PARSING FAILD NO MATCHING FUNC  大文字にした命令*XX`（空白2つ）．`GPGGA`のように周期のない出力の命令も，これ |
| `VERSIONA`，`VERSION` | `OK`のあと`#VERSIONA,…;UM982,SIM-ESP32,-,-,-,2026/12/27*CRC`（`VERSION`なら`#VERSION`） |
| `MODE` | `OK`のあと`#MODE,…;MODE ROVER SURVEY,*XX`（2桁） |
| `CONFIG` | `OK`のあと`$CONFIG,項目,CONFIG 項目 値*XX`を並べる．`COM1`〜`COM3`，`SIGNALGROUP`，`HEADING`2行（`LENGTH 50 2`か`FIXLENGTH`と，`OFFSET 0 0`）．終わりの印はない |
| `UNILOGLIST` | `OK`のあと，`#UNILOGLIST,…;`（検査なし），数，`GPGGA COM1 0.2`の形の行 |
| `GPGGA 0.2`，`GPGGA COM1 0.2` | その周期で出す．`GNGGA`のように`GN`で頼んでも同じ．0.05〜3600秒．`COM2`，`COM3`を指定したものは，一覧に載せるだけで出さない |
| `UNLOG`，`UNLOG 名前`，`UNLOG COM1 名前` | 止める |
| `CONFIG HEADING LENGTH / OFFSET`，`CONFIG SIGNALGROUP`，`MODE …` | 覚える．`OFFSET`は出す方位とピッチに足す．信号の組が変わったら，保存して再起動 |
| `CONFIG COM1 230400` | 前の速度で`OK`を返してから，速度を変える．8通りの速度のほかはエラー |
| `SAVECONFIG`，`RESET`，`FRESET` | 出力，設定，速度を保存する．保存したものに戻して再起動．工場出荷に戻して再起動（出力なし，115200，信号の組`3 6`） |
| `SIM 名前` | 状態を変える．`MUTE`の間は`SIM OK`だけを受ける |

起動と保存

- `begin()`のあとは，頼まれるまで何も出さない．保存した出力があれば，それをすぐ出し始める．
- 再起動（`RESET`，`FRESET`，信号の組）は，`OK`を返してから2秒黙り，`$devicename,COM1*67`を1行出す．黙っている間に届いた命令は捨てる．`SIM`の状態は変わらない．速度は，この1行の前に変える．
- 保存したものは，`begin()`に渡した`save`で外へ出し，次の起動で`restore()`から戻す．`.ino`は不揮発メモリ（`Preferences`）に置く．実物と同じく，USBを抜いて電源が切れても設定が残るようにするため．`sim_host`では使わないので，`test_fake.cpp`で確かめる．

出すもの

- GGA，RMC，GST，GSV，GSVH（GPS，GLONASS，Galileo，BeiDou，QZSS），UNIHEADINGA，AGCA，FREQJAMSTATUSA．書式，欄の並び，検査は[UM982.md](UM982.md)．真の基線長は0.500 m，真のピッチは±10°以内．方位とピッチの変化は毎秒5°まで．位置は北緯35.2952°，東経136.2461°の近く（デモと同じ）．1回の周期の行は，同じ時刻を持つ．頼まれた周期を抜かさない（`--speed 20`でも）．
- 状態ごとの値は，`UM.diagnose`がPLANの表のとおりになるように決める．`WEAK`は副の平均が35 dB-Hz未満，基線長が0.500 mから3 cmを超えてずれ，方位のσが1.0°を超える．解の種類は`L1_FLOAT`（綴りは未確認．ツールは種類の名前で判断しない）．`NOSLAVE`は副の衛星が0機で`INSUFFICIENT_OBS`．`NOANT`は主の衛星が0機で`q=0`と`INSUFFICIENT_OBS`．
- `GARBAGE`は，周期つきの出力の文字の約3%が化ける．命令への返事と版の行は化けさせない（状態を戻せるように．デモも同じ）．`CUT`は，`OK`を返してから5秒だけ無音で，返事もせず，そのあと`OK`に戻る．

届いた文字の読み方

- 命令の行に集めるのは`0x20`〜`0x7E`だけ．ほかの文字が来たら，ためた分を捨てる．
- RTCMは，CRC-24Qが合った枠だけを数える．長さの欄の上位6ビットが0でなければ，枠とみなさない．枠の途中で200 ms続きが来ないとき（`tick()`でも見る）と，CRCが合わないときは，その枠をあきらめ，2バイト目から読み直す．読み直したところにある命令も受ける．枠の途中に割り込んだ命令には，返事をしなくてよい．
- 枠が届き続けて5秒でFloat（`q=5`），さらに5秒でFix（`q=4`）．間が10秒未満なら，続いているとみなす．最後の枠から10秒で単独測位．GGAの古さは最後の枠からの秒，基準局IDは1005か1006の番号（4桁）．

## 12. 試験

- 全部まとめて`python tools/check.py`．1つずつなら`node --test ファイル`と`python -m unittest test.test_link`の形．外部の部品を増やさない．外部のサーバーと実在のポートにつながない．
- 1ファイルは30秒以内に終わらせる．長く待つものは，時計を渡すか，待つ秒数を縮めて早送りする．
- 通し試験は`test/e2e/`．1つずつなら`node test/e2e/connect.js`．土台は`_kit.js`（使い方は先頭）と`_bridge.py`．本物の部品と画面をつなぎ，偽物は，pywebviewの代わりのHTTPと，窓の操作だけ．1ファイル60秒以内．同時に動かすので，ポートの番号を決め打ちしない．失敗したら，画面の写しと値を`artifacts/e2e/`に残す．
- 撮影は`python tools/shots.py`（`check.py`の段5）．撮るものは`tools/shots.js`の表`SHOTS`に1行ずつ書き，`artifacts/shots/`に置く．段5は，表の画像が全部あり，どれも1色でないことを確かめる．
- 見本との照合は`test/ui/mock.test.js`．`docs/ui/mock.html`と同じ偽データで動かし，画素で比べる．`docs/ui/mock.html`を直したら，この試験の書き換えの文字列も見る．
- 画面の番号（`data-help`）を足すか消すかしたら，`web/help.js`の文も合わせる．合っていないと`test/help.test.js`が落ちる．
- `--speed`で速くなるのは，擬似UM982の時計だけ．ツールの「3秒で古い」，周期の表示，配信局の間隔は実時間のまま．無音と古さの試験は`--speed 1`で行う．補正データを早送りするときは，`Caster`の`period`も倍率ぶん短くする．
- 試験用の配信局は`test/caster.py`（担当D）．`Caster(port,mode,version,user,password,period,gga)`をコードからも命令からも使える．形はファイルの先頭にある．最初の1行に`READY 127.0.0.1:ポート`．`gga`が真なら，位置（GGA）が1つ届くまで補正データを流さない．マウントポイントは`TEST`．基準局の座標は北緯35.3200°，東経136.2800°，楕円体高130 mで，擬似UM982から約4.1 km．

## 13. 担当とファイル

`test/contract/`の試験で，約束と違うと思ったものは，直さずに報告に書く．

| 担当 | 作るファイル | 使ってよいほかの部品 |
|---|---|---|
| A 解析 | `web/core.js`，`test/core.test.js`，`test/contract/core.test.js`の印 | なし |
| B 通信 | `app/link.py`，`test/test_link.py`，`test/contract/test_link.py`の印 | なし |
| C 擬似UM982 | `firmware/`，`test/host/`，`test/contract/test_fake.py`の印 | なし |
| D 補正データ | `web/rtcm.js`，`app/ntrip.py`，`test/caster.py`，`test/rtcm.test.js`，`test/test_ntrip.py`，`test/contract/`の`rtcm.test.js`，`test_ntrip.py`，`test_caster.py`の印 | `app.link.now_ms` |
| E 画面 | `web/index.html`，`web/style.css`，`web/shell.js`，`web/plot.js`，`web/panes/`，`test/ui/`．`web/ui.js`を消す | `UM`，`RTCM`，`STATS`，`HELP`，`SRC`（形だけのものは，試験の中で偽物に差し替える） |
| F 統計 | `web/stats.js`，`test/stats.test.js`，`test/contract/stats.test.js`の印 | なし（`rx`は`{gga,hdg}`の偽物で試す） |
| 結合 | `web/source.js`，`app/main.py`，`app/store.py`，`app/api.py`，`packaging/`，`.github/`，`tools/check.py`，`test/e2e/`，残りの印，この文書 | 全部 |
| J ヘルプの文 | `web/help.js`，`test/help.test.js`（段階3） | 全部 |
