/* 環境設定の表と，検査，保存，書き出し．画面には触らない（Nodeでも動く）．何にも頼らないので，一番先に読む．
   初期値はこの表の1か所にだけ書き，使う側は，使うときに PREFS.get(番号) を読む．約束は docs/CONTRACT.md の第14節

   1行：{ id, group, part, name, type, init, unit, help:{ what, change },
          min, max, step, digits    number．min から step ずつ．digits は，表示で必ず出す小数の桁
          empty: '自動'             number，color，path，key：null（空）を許す．字は，空のときの表示
          choices: [[値, 名前]]     choice，order
          least, must: [値]         order：残す数，外せないもの
          max, pattern, tokens      text：長さ，形（正規表現），必ず入れる語
          cols: [{key,name,max}], most   list：欄と，行の数
          restart: true, when: '次の接続'   すぐには効かないもの
          needs: 'app'              exeでだけ有効
          py: true                  Pythonへ渡す
          local: true               書き出さない
          auto: true                入れると，ツールが自分で接続，送信，記録を始める．読み込みの確認に名前を出す
          also: '…'                 検索だけに使う，ほかの呼び方．下の ALSO で付ける
          with: [{ id, is:[値] }]   どれか1つが合えば効く
          secret: true              報告用の情報に，値を出さない（report.js）
          note: (get) => ''         行に出す注意 }
   値：onoff は真偽，choice は選ぶものの値，number は数，text は文字，color は '#rrggbb'，path は場所，
       order は出すものだけを出す順に並べた配列，key は 'F2' か 'Ctrl+Digit1'，list は [{name, cmd}] */
(function (root) {
'use strict';

const GROUPS = [['start', '起動と接続'], ['out', '基本の出力'], ['look', '見た目'], ['fmt', '単位と書式'], ['graph', 'グラフ'], ['diag', '診断'],
  ['rec', '記録'], ['console', 'コンソール'], ['corr', '補正データ'], ['key', 'キー'], ['test', '試験']];

/* 分類ごとに，表と，項目の間の検査 { ids, ok(get), why, mend(get) }．並びは画面の並び．part ごとに15行まで
   why は，合わない理由（文字か，(get, 番号) => 文字）．mend は，合わない組を読んだときに使う値 {番号:値}．なければ全部を初期値にする */

/* ==== 起動と接続 ==== */
const startOn = (id, part, name, help, more) => ({ id, group: 'start', part, name, type: 'onoff', init: false, help, ...more });
const startRetry = [{ id: 'link.retry', is: [true] }];
const start = [
  startOn('start.connect', '起動', '前回のポートへ自動で接続', { what: 'ツールを開いたとき，前にツールバーで選んだポートにつなぐ．そのポートがなければ，つながない．' }, { restart: true, needs: 'app', auto: true }),
  startOn('start.wait', '起動', '前回のポートを待って接続', { what: 'ツールを開いたときに前回のポートがなければ，現れるまで1秒ごとに探してつなぐ．つながらなかったときも，やり直す．', change: '接続のボタンを押すか，ポートを選ぶか，ログを開くとやめる' }, { restart: true, needs: 'app', auto: true, with: [{ id: 'start.connect', is: [true] }] }),
  { id: 'start.layout', group: 'start', part: '起動', name: '起動時の配置', type: 'choice', init: 'last', choices: [['last', '前回'], ['std', '標準'], ['head', '方位'], ['corr', '補正'], ['conf', '設定']], restart: true, needs: 'app',
    help: { what: 'ツールを開いたときに出す，枠の配置．「前回」は，前に使っていた配置．' } },
  startOn('window.restore', '起動', '窓の大きさと位置の復元', { what: '閉じたときの窓の大きさと位置で開く．画面を外していて見えない所になるときは，見える所に戻す．', change: '入れてから閉じたときの大きさと位置を，次に開くときに使う' }, { restart: true, needs: 'app' }),
  startOn('window.max', '起動', '最大化で起動', { what: 'いつも，窓を画面いっぱいにして開く．' }, { restart: true, needs: 'app' }),
  startOn('start.basic', '接続したとき', '接続したら基本の出力を始める', { what: 'つないで，基板の版が分かったら，「基本の出力」で選んだ出力を1回だけ頼む．基板に前からあった周期は，この値になる．保存はしない．', change: '「再起動」や「初期化」のあとでは送らない' }, { needs: 'app', auto: true, when: '次の接続' }),
  startOn('start.again', '接続したとき', '再接続でも基本の出力を始める', { what: '線が抜けて，自動でつなぎ直したときも，基本の出力を頼む．その間に基板が起動し直して，出力が消えていても，また始まる．' }, { needs: 'app', auto: true, when: '次の再接続', with: [{ id: 'start.basic', is: [true] }] }),
  startOn('start.record', '接続したとき', '接続したら記録を始める', { what: 'つないだら，自動で記録を始める．止めるときは，記録のボタンを押す．' }, { needs: 'app', auto: true, when: '次の接続' }),
  { id: 'link.bauds', group: 'start', part: '通信', name: '自動判定で試す速度と順番', type: 'order', init: [115200, 460800, 230400, 921600, 57600, 38400, 19200, 9600], least: 1, unit: 'bps', needs: 'app', py: true, when: '次の自動判定',
    choices: [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600].map((v) => [v, String(v)]),
    help: { what: '通信速度が「自動」のとき，上から順に試す．1つに約1秒かかる．', change: '外した速度の基板には，つながらない' } },
  startOn('link.retry', '通信', '切れたときの再接続', { what: '線が抜けたとき，自動でつなぎ直す．切ると，切れたまま待つので，切断してから，もう一度つなぐ．' }, { init: true, needs: 'app', py: true }),
  { id: 'link.retryGap', group: 'start', part: '通信', name: '再接続の間隔', type: 'number', init: 1, min: 0.5, max: 10, step: 0.5, unit: 's', needs: 'app', py: true, with: startRetry,
    help: { what: '線が抜けたとき，つなぎ直しを試す間隔．長くすると，挿し直してから戻るまでが遅くなる．' } },
  startOn('link.ask', '通信', '記録中の切断の確認', { what: '記録している間に切断するか，ログを開くとき，先に確認を出す．切断すると，記録も終わるため．' }, { needs: 'app' }),
  { id: 'link.play', group: 'start', part: '通信', name: 'ログを開いたときの倍率', type: 'choice', init: 1, choices: [[1, '1'], [2, '2'], [5, '5'], [10, '10']], unit: '倍', when: '次に開くログ',
    help: { what: 'ログを開いたとき，はじめに使う再生の速さ．1倍が，記録したときの速さ．' } },
  { id: 'quit.ask', group: 'start', part: '通信', name: '終了の確認', type: 'choice', init: 'off', choices: [['off', 'なし'], ['rec', '記録中'], ['open', '接続中と記録中']], needs: 'app', py: true,
    help: { what: '窓を閉じるときに，確認を出す場面．「記録中」は，記録している間だけ．Windowsを終了するときは，出さない．' } },
];
const startRules = [];

/* ==== 基本の出力 ==== */
/* 値は1秒あたりの回数．0は頼まない．命令にするのは core.js の UM.basic() */
const outTimes = [[0, '頼まない'], [0.5, '0.5'], [1, '1'], [2, '2'], [5, '5'], [10, '10'], [20, '20']];
const outRate = (id, name, init, cmd, what, more) => ({ id, group: 'out', part: '1秒あたりの回数', name, type: 'choice', init, choices: outTimes, unit: 'Hz', when: '次に始めるとき', help: { what: `\`${cmd}\`．${what}「頼まない」でも，出ている出力は止まらない．` }, ...more });
const out = [
  outRate('out.gga', '位置', 5, 'GPGGA', '位置，解の種類，補正の古さ．'),
  outRate('out.rmc', '速度，日付', 1, 'GPRMC', '対地速度と日付．'),
  outRate('out.gst', '位置のσ', 1, 'GPGST', '受信機が見積もった，位置のばらつき．'),
  outRate('out.heading', '方位，ピッチ', 10, 'UNIHEADINGA', '20 Hzは，「信号の組」によっては出ない．'),
  outRate('out.gsv', '衛星（主）', 1, 'GPGSV', '主の衛星で，量が多い．'),
  outRate('out.gsvh', '衛星（副）', 1, 'GPGSVH', '副の衛星で，量が多い．'),
  outRate('out.agc', '増幅度', 1, 'AGCA', '電波を増幅する量．'),
  outRate('out.jam', '妨害電波', 1, 'FREQJAMSTATUSA', '1 Hzだけ選べる．', { choices: outTimes.filter(([v]) => v === 0 || v === 1) }),
];
const outRules = [];

/* ==== 見た目 ==== */
const LOOKS = '配色か相手の色と見分けにくい色は使わず，配色の色で出す．';
const look = [
  { id: 'look.theme', group: 'look', part: '色', name: '配色', type: 'choice', init: 'std', choices: [['std', '標準'], ['high', '高コントラスト'], ['dark', '暗い']],
    help: { what: '画面の色の組．高コントラストは，明るい所でも見分けやすい濃い色で，暗いは，暗い所でまぶしくない色．窓の一番上の帯は，Windowsの色のまま．' } },
  { id: 'look.main', group: 'look', part: '色', name: '主アンテナの色', type: 'color', init: null, empty: '配色に合わせる',
    help: { what: `主アンテナの値，グラフの線，印の色．\`#\`と，赤，緑，青を2桁ずつの16進で書く．${LOOKS}` } },
  { id: 'look.sub', group: 'look', part: '色', name: '副アンテナの色', type: 'color', init: null, empty: '配色に合わせる',
    help: { what: `副アンテナの値，グラフの線，印の色．\`#\`と，赤，緑，青を2桁ずつの16進で書く．${LOOKS}` } },
  { id: 'look.text', group: 'look', part: '字と行', name: '文字の大きさ', type: 'number', init: 12, min: 10, max: 18, step: 1, unit: 'px',
    help: { what: '画面の字の大きさ．行，線の間，図も同じ比で変わる．窓が小さいときは，全部が入る大きさで止まる．', change: '大きくすると，1度に見える値と線の細かさが減る' } },
  { id: 'look.row', group: 'look', part: '字と行', name: '表の行の高さ', type: 'number', init: 19, min: 17, max: 30, step: 1, unit: 'px',
    help: { what: '診断，測位，設定などの表と，メッセージの一覧の，1行の高さ．方位の枠の値，コンソール，環境設定の行は変わらない．', change: '高くすると押しやすいが，1度に見える行が減る' } },
  { id: 'look.font', group: 'look', part: '字と行', name: '画面の書体', type: 'choice', init: 'std', choices: [['std', '標準'], ['Meiryo UI', 'Meiryo UI'], ['BIZ UDPGothic', 'BIZ UDPゴシック'], ['MS UI Gothic', 'MS UI Gothic']],
    help: { what: '画面と図の字の形．標準は`Yu Gothic UI`．PCにない書体を選ぶと，標準の書体で出る．' } },
  { id: 'look.mono', group: 'look', part: '字と行', name: 'コンソールの書体', type: 'choice', init: 'std', choices: [['std', '標準'], ['Cascadia Mono', 'Cascadia Mono'], ['Courier New', 'Courier New'], ['BIZ UDGothic', 'BIZ UDゴシック'], ['MS Gothic', 'MS ゴシック']],
    help: { what: 'コンソールと命令の字の形．標準は`Consolas`．PCにない書体を選ぶと，標準の書体で出る．' } },
  { id: 'look.toolbar', group: 'look', part: '出す項目', name: 'ツールバーに出す項目', type: 'order', init: ['record', 'log', 'pause', 'layout', 'base'], choices: [['record', '記録'], ['log', 'ログの操作'], ['pause', '一時停止'], ['layout', '配置'], ['base', '基線長']],
    help: { what: 'ツールバーに出すものと，左からの並び．接続，ポート，通信速度は外せず，「ログの操作」は，外していてもログを開いている間は出る．外しても，キーと，入れてある基線長は効く．' } },
  { id: 'look.status', group: 'look', part: '出す項目', name: 'ステータスバーに出す項目', type: 'order', init: ['model', 'lines', 'last', 'diag'], choices: [['model', '型番'], ['lines', '行数とエラー'], ['last', '最終受信'], ['diag', '診断の要点'], ['fix', '解の種類'], ['age', '補正の古さ'], ['hdg', '方位'], ['clock', '時刻']],
    help: { what: 'ステータスバーに出すものと，左からの並び．接続，一時停止，記録，知らせ，「偽データ」などの値の出どころは外せない．入りきらない字は，終わりが「…」になる．' } },
  { id: 'look.rate', group: 'look', part: '動き', name: '描画の回数', type: 'choice', init: 10, choices: [[2, '2'], [5, '5'], [10, '10'], [20, '20']], unit: '回/s',
    help: { what: '枠の中を，1秒に何回描き直すか．受信と記録の速さは変わらない．位置の散らばりとσは，いつも1秒に1回．', change: '少なくするとPCの負担が減り，値が替わるのは遅れる' } },
  { id: 'look.hints', group: 'look', part: '動き', name: 'ヒントを出す', type: 'onoff', init: true,
    help: { what: 'カーソルを乗せたときに，項目の説明を出すかどうか．「ヘルプ」メニューの「ヒントを出す」と同じもの．止めても，グラフの値は出る．' } },
  { id: 'look.delay', group: 'look', part: '動き', name: 'ヒントが出るまでの時間', type: 'number', init: 500, min: 100, max: 3000, step: 100, unit: 'ms',
    help: { what: 'カーソルを乗せてから，説明かグラフの値が出るまでの時間．1000 msで1秒．' } },
  { id: 'look.say', group: 'look', part: '動き', name: '知らせを残す時間', type: 'number', init: 6, min: 3, max: 60, step: 1, unit: 's',
    help: { what: 'ステータスバーに出る，操作の結果や，できなかった理由を消すまでの時間．' } },
];
const lookRules = [];

/* ==== 単位と書式 ==== */
const digits = (id, part, name, init, min, max, help) => ({ id, group: 'fmt', part, name, type: 'number', init, min, max, step: 1, unit: '桁', help });
const fmt = [
  { id: 'fmt.time', group: 'fmt', part: '時刻と位置', name: '時刻', type: 'choice', init: 'utc', choices: [['utc', 'UTC'], ['jst', '日本時間']],
    help: { what: '画面とCSVの時刻．日本時間は，UTCに9時間を足したもの．届いた文字列と，記録したログは，UTCのまま．', change: 'CSVの日付の列も，日本の日付になる' } },
  { id: 'fmt.latlon', group: 'fmt', part: '時刻と位置', name: '緯度経度の形', type: 'choice', init: 'deg', choices: [['deg', '度'], ['dm', '度分'], ['dms', '度分秒']],
    help: { what: '画面の緯度と経度の書き方．南緯と西経は，どの形でも負の数．CSVは，計算に使えるように，いつも度の小数．' } },
  digits('fmt.latlonDigits', '時刻と位置', '緯度経度の細かさ', 8, 4, 9, { what: '度の小数の桁の数．4桁で約11 m，8桁で約1 mm．度分では2桁，度分秒では4桁少なくなる．' }),
  { id: 'fmt.height', group: 'fmt', part: '時刻と位置', name: '高さの基準', type: 'choice', init: 'msl', choices: [['msl', '標高'], ['ell', '楕円体高']],
    help: { what: '標高は平均海面からの高さ．楕円体高は，標高に受信機のジオイド高を足したもので，実機で確かめていない．ジオイド高が届かなければ「—」になる．' } },
  digits('fmt.heightDigits', '時刻と位置', '高さの桁', 2, 0, 4, { what: '測位，時系列，位置の散らばりの，高さの小数の桁の数．高さの単位は，いつもm．' }),
  { id: 'fmt.heading', group: 'fmt', part: '角度', name: '方位の範囲', type: 'choice', init: '360', choices: [['360', '0〜360°'], ['180', '±180°']],
    help: { what: '方位の書き方．±180°では，北から東回りが正，西回りが負．衛星の方位角は，いつも0〜360°．' } },
  digits('fmt.angleDigits', '角度', '方位とピッチの桁', 1, 0, 3, { what: '方位の枠，時系列，診断の，方位とピッチの小数の桁の数．CSVの桁は変わらない．' }),
  digits('fmt.sigmaDigits', '角度', '角度のσの桁', 2, 1, 4, { what: '方位の枠，時系列，診断に出る，受信機が見積もったσの小数の桁の数．受信機の値は小数4桁．' }),
  digits('fmt.testAngleDigits', '角度', '静止試験と2点の差の角度の桁', 3, 1, 4, { what: '静止試験と2点の差の枠に出る，角度の小数の桁の数．CSVの桁は変わらない．' }),
  { id: 'fmt.speed', group: 'fmt', part: '速度と長さ', name: '速度の単位', type: 'choice', init: 'ms', choices: [['ms', 'm/s'], ['kmh', 'km/h'], ['kt', 'kt']],
    help: { what: '対地速度の単位．画面とCSVに効く．ktは1時間に1852 m進む速さ．' } },
  digits('fmt.speedDigits', '速度と長さ', '速度の桁', 2, 0, 3, { what: '測位の枠の，対地速度の小数の桁の数．CSVの桁は変わらない．' }),
  { id: 'fmt.length', group: 'fmt', part: '速度と長さ', name: '長さの単位', type: 'choice', init: 'm', choices: [['m', 'm'], ['cm', 'cm'], ['mm', 'mm']],
    help: { what: '画面とCSVの，基線長，水平σ，東西と南北などの単位．高さはいつもm，診断の基線長の差はいつもcm．' } },
  digits('fmt.lengthDigits', '速度と長さ', '長さの桁（mのとき）', 3, 2, 4, { what: '測位，方位，時系列，位置の散らばりの，長さの小数の桁の数．cmでは2桁，mmでは3桁少なくなる．' }),
  digits('fmt.testLengthDigits', '速度と長さ', '静止試験と2点の差の長さの桁（mのとき）', 4, 3, 5, { what: '静止試験と2点の差の枠に出る，長さと高さの小数の桁の数．長さは，cmでは2桁，mmでは3桁少なくなる．' }),
  digits('fmt.cnDigits', 'そのほか', '平均受信強度の桁', 0, 0, 1, { what: '診断と時系列の，平均の受信強度の小数の桁の数．衛星ごとの値は，受信機が整数で出す．' }),
  { id: 'fmt.csv', group: 'fmt', part: 'そのほか', name: 'CSVの時刻と単位', type: 'choice', init: 'same', choices: [['same', '画面と同じ'], ['fixed', 'UTCとm']],
    help: { what: '「画面と同じ」は，この分類で選んだ時刻，単位，高さ，方位の範囲．「UTCとm」は，いつもUTC，m，m/s，標高，0〜360°．' } },
];
const fmtRules = [];

/* ==== グラフ ==== */
const LAYS = [['std', '標準'], ['head', '方位'], ['corr', '補正'], ['conf', '設定']]; // 配置（shell.js の LAYOUTS）
const SPANS = [[10, '10 s'], [20, '20 s'], [30, '30 s'], [60, '60 s'], [120, '2 min'], [300, '5 min'], [600, '10 min']];
const BANDS = [['hdg', '方位'], ['pitch', 'ピッチ'], ['hs', '方位のσ'], ['ps', 'ピッチのσ'], ['len', '基線長'], ['alt', '高さ'], ['sh', '水平 σ'], ['q', '解の種類'], ['age', '補正の古さ'], ['cn', '受信強度']]; // series.js の段
const FIRST = { std: ['hdg', 'pitch', 'len', 'cn'], head: ['hdg', 'pitch', 'hs', 'len'], corr: ['q', 'age', 'sh'], conf: ['hdg', 'pitch', 'len', 'cn'] };
/* 縦軸の下の端と上の端．空は自動 */
const SCALE = 'ここはいつもm．目盛りは，今の長さの単位で出る';
const axis = (part, key, name, unit, min, max, step, change) => [['lo', '下端', '下'], ['hi', '上端', '上']].map(([k, end, side]) => ({ id: `graph.y.${key}.${k}`, group: 'graph', part, name: `${name}の${end}`, type: 'number', init: null, empty: '自動', min, max, step, unit, ...(key === 'alt' && { secret: true }),
  help: { what: `時系列の「${name}」の，縦軸の${side}の端．空なら，出ている値に合わせる．範囲の外は，段の端に▲か▼が出る．`, change } }));
const EDGES = [
  ...axis('縦軸，角度', 'hdg', '方位', '°', -180, 360, 0.1, '北をまたぐ範囲は，−10〜10のように入れる'),
  ...axis('縦軸，角度', 'pitch', 'ピッチ', '°', -90, 90, 0.1),
  ...axis('縦軸，角度', 'hs', '方位のσ', '°', 0, 180, 0.01),
  ...axis('縦軸，角度', 'ps', 'ピッチのσ', '°', 0, 180, 0.01),
  ...axis('縦軸，ほか', 'len', '基線長', 'm', 0, 100, 0.001, SCALE),
  ...axis('縦軸，ほか', 'alt', '高さ', 'm', -500, 10000, 0.01, '標高と楕円体高の，出ている方に効く'),
  ...axis('縦軸，ほか', 'sh', '水平 σ', 'm', 0, 1000, 0.001, SCALE),
  ...axis('縦軸，ほか', 'age', '補正の古さ', 's', 0, 3600, 0.1),
  ...axis('縦軸，ほか', 'cn', '受信強度', 'dB-Hz', 0, 99, 1),
];
const POINT = [{ id: 'scatter.center', is: ['point'] }];
const PLACE = '「書き出す」のファイルにも入る．場所を知られたくなければ，空にしてから書き出す';
const lacks = (get) => (get('scatter.center') === 'point' && (get('scatter.lat') === null || get('scatter.lon') === null) ? '緯度と経度の両方が必要' : '');
const graph = [
  ...LAYS.map(([id, name]) => ({ id: `graph.span.${id}`, group: 'graph', part: '時系列', name: `時系列の幅，${name}`, type: 'choice', init: 60, choices: SPANS,
    help: { what: `配置「${name}」の，時系列の左端から右端までの時間．`, change: '時系列の枠の右上で選んでも，同じ値が変わる' } })),
  ...LAYS.map(([id, name]) => ({ id: `graph.bands.${id}`, group: 'graph', part: '時系列', name: `段の種類と順番，${name}`, type: 'order', init: FIRST[id], choices: BANDS, least: 1,
    help: { what: `配置「${name}」の時系列に出す段と，上からの順番．`, change: '段を増やすと1つが低くなり，目盛りの数字とσが減る．図の右クリックで選んでも，同じ値が変わる' } })),
  { id: 'graph.width', group: 'graph', part: '時系列', name: '時系列の線の太さ', type: 'number', init: 1, min: 0.5, max: 4, step: 0.5, unit: 'px',
    help: { what: '時系列の折れ線の太さ．', change: '太くすると，日なたや縮めた画像で見やすい．細かい揺れは，つぶれて見えなくなる' } },
  { id: 'graph.sigma', group: 'graph', part: '時系列', name: 'σの計算範囲', type: 'choice', init: 'span', choices: [['span', '図の幅と同じ'], ...SPANS.filter(([s]) => s !== 20)],
    help: { what: '時系列の右の欄のσ（ばらつき）を，新しい何秒の値で計算するか．', change: '受信機が見積もったσは変わらない．段が低いと，σは出ない' } },
  ...EDGES,
  { id: 'graph.least', group: 'graph', part: '縦軸，ほか', name: '自動の縦軸の最小の幅', type: 'number', init: 1, min: 0, max: 10, step: 0.1, unit: '倍',
    help: { what: '自動の縦軸を，どこまで細かくするか．1は標準（方位1°，基線長1 cm，高さ5 cmなど）で，その何倍かを入れる．0は，限りなし．', change: '小さくすると細かい揺れが見え，大きくすると目立たなくなる' } },
  { id: 'level.max', group: 'graph', part: '衛星レベル', name: '縦軸の上限', type: 'number', init: 55, min: 40, max: 99, step: 1, unit: 'dB-Hz',
    help: { what: '衛星レベルの図の，上の端の受信強度．', change: '下げると，棒の差が大きく見える．上限を超えた棒は，上の端で止まる' } },
  { id: 'level.sort', group: 'graph', part: '衛星レベル', name: '衛星の並び順', type: 'choice', init: 'id', choices: [['id', '番号'], ['cn', '強い順（主）'], ['el', '仰角の高い順'], ['diff', '主と副の差の大きい順']],
    help: { what: '衛星系（GPSなど）ごとの，棒の並び．差の順では，片方だけで受けている衛星が先頭．', change: '強さと差の順では，棒が入れ替わる' } },
  { id: 'level.numbers', group: 'graph', part: '衛星レベル', name: '衛星レベルの番号', type: 'onoff', init: true, help: { what: '棒の下に，衛星の番号を出す．切っても，棒に乗せると番号が出る．' } },
  { id: 'level.under', group: 'graph', part: '衛星レベル', name: '番号の下の値', type: 'choice', init: 'sub', choices: [['sub', '副'], ['main', '主'], ['diff', '主と副の差'], ['off', 'なし']],
    help: { what: '番号の下に出す受信強度 [dB-Hz]．「主と副の差」は，主から副を引いた値．', change: '副の線だけが悪いと，差がどの衛星でも同じだけ大きくなる' } },
  { id: 'level.guide', group: 'graph', part: '衛星レベル', name: 'しきい値の線', type: 'onoff', init: false,
    help: { what: '診断の「平均受信強度の下限」の高さに，破線を引く．主と副の値が同じなら1本，違えば，主と副の色で1本ずつ．', change: '下限は「診断」の分類で変える．0と，縦軸の上限を超えるものは，線を引かない' } },
  { id: 'sky.numbers', group: 'graph', part: '衛星配置', name: '衛星配置の番号', type: 'onoff', init: true, help: { what: '印の横に，衛星の番号を出す．切っても，印に乗せると番号が出る．' } },
  { id: 'sky.step', group: 'graph', part: '衛星配置', name: '仰角の円の間隔', type: 'choice', init: 30, choices: [[10, '10°'], [15, '15°'], [30, '30°'], [45, '45°']], help: { what: '衛星配置の円を，仰角（見上げる角度）の何度おきに引くか．外の円は，いつも地平線．' } },
  { id: 'sky.mask', group: 'graph', part: '衛星配置', name: '仰角の目安の線', type: 'number', init: 0, min: 0, max: 60, step: 1, unit: '°',
    help: { what: '衛星配置に，この仰角の破線の円を引く．機体や建物で隠れる高さを入れると，見えにくい衛星が分かる．0は，引かない．', change: '目安の線だけで，使う衛星は変わらない' } },
  { id: 'scatter.center', group: 'graph', part: '位置の散らばり', name: '基準点', type: 'choice', init: 'mean', choices: [['mean', '平均'], ['first', 'はじめの点'], ['point', '決めた点']], note: lacks,
    help: { what: '図の中心．50%と95%も，ここからのずれ．「はじめの点」は，接続か「統計を消去」のあとの最初の点．', change: '「決めた点」に正しい位置を入れると，誤差が分かる' } },
  { id: 'scatter.lat', group: 'graph', part: '位置の散らばり', name: '決めた点の緯度', type: 'number', init: null, empty: 'なし', min: -90, max: 90, step: 1e-9, unit: '°', with: POINT, note: lacks, help: { what: '基準点の緯度．度の小数で入れ，南緯は負の数．', change: PLACE } },
  { id: 'scatter.lon', group: 'graph', part: '位置の散らばり', name: '決めた点の経度', type: 'number', init: null, empty: 'なし', min: -180, max: 180, step: 1e-9, unit: '°', with: POINT, note: lacks, help: { what: '基準点の経度．度の小数で入れ，西経は負の数．', change: PLACE } },
  { id: 'scatter.points', group: 'graph', part: '位置の散らばり', name: '点の数', type: 'number', init: 3600, min: 100, max: 20000, step: 100, unit: '点',
    help: { what: 'ためておく位置の数．新しいものから，この数まで．1 Hzなら，3600点で1時間．', change: '減らすと，古い点はすぐ消えて戻らない．増やすと，これから届く点からたまる' } },
  { id: 'scatter.use', group: 'graph', part: '位置の散らばり', name: '使う解', type: 'choice', init: 'any', choices: [['any', '全部'], ['dgnss', 'DGNSS以上'], ['float', 'RTK Float以上'], ['fix', 'RTK Fix']],
    help: { what: 'ためた位置のうち，図と計算に使う解の種類．', change: '「RTK Fix」では，測り始めの粗い位置が，50%と95%に混ざらない' } },
  { id: 'scatter.radius', group: 'graph', part: '位置の散らばり', name: '外側の円の半径', type: 'number', init: null, empty: '自動', min: 0.005, max: 1000, step: 0.001, unit: 'm',
    help: { what: '図の外側の円の半径．空なら，全部の点が入る大きさ．図に入らない点は「範囲外」として数を出す．', change: '決めておくと，条件を変えた2回を，同じ縮尺で比べられる' } },
];
const graphRules = EDGES.filter((_, i) => i % 2 === 0).map(({ id }, i) => { // 下端と上端の組
  const lo = id, hi = EDGES[2 * i + 1].id, turn = lo.startsWith('graph.y.hdg.') ? 360 : Infinity, wide = (get) => get(hi) - get(lo) > turn;
  return { ids: [lo, hi], ok: (get) => get(lo) === null || get(hi) === null || (get(lo) < get(hi) && !wide(get)), why: (get) => (wide(get) ? '下端から上端まで360°まで' : '下端が上端以上') };
});

/* ==== 診断 ==== */
const limit = (id, name, unit, init, min, max, step, help, more) => ({ id, group: 'diag', part: 'しきい値', name, type: 'number', init, min, max, step, unit, help, ...more });
const use = (id, name, what) => ({ id, group: 'diag', part: '見る項目', name: `${name}を診断する`, type: 'onoff', init: true, help: { what } });
const ALARM = [['off', 'なし'], ['bad', '異常'], ['warn', '異常と注意']], SOUND = { id: 'diag.sound', is: ['bad', 'warn'] }, FLASH = { id: 'diag.flash', is: ['bad', 'warn'] };
const diag = [
  limit('diag.silent', '受信なしとみなす時間', 's', 3, 1, 30, 0.5, { what: '正しい行がこれだけ届かなければ，通信を「異常」（受信なし）にする．値が「—」になる時間（3秒，衛星は4秒）は変わらない．', change: '短くすると，1 Hzの基板で「受信なし」が出たり消えたりする' }),
  limit('diag.bad', '読めない行の割合の上限', '%', 2, 0.5, 50, 0.5, { what: '新しい{diag.badLines}行のうち，読めない行がこれを超えたら，通信を「注意」にする．', change: '大きくすると，化けた行が増えても気づきにくい' }),
  limit('diag.badLines', '割合を数える行数', '行', 300, 100, 3000, 100, { what: '読めない行の割合を，新しい何行で数えるか．', change: '大きくすると割合の揺れは小さくなるが，通信が直っても「注意」が長く残る' }),
  limit('diag.cnMain', '主 平均受信強度の下限', 'dB-Hz', 35, 0, 60, 1, { what: '主アンテナの受信強度の平均がこれより小さければ，主アンテナを「注意」にする．0では見ない．' }),
  limit('diag.cnSub', '副 平均受信強度の下限', 'dB-Hz', 35, 0, 60, 1, { what: '副アンテナの受信強度の平均がこれより小さければ，副アンテナを「注意」にする．0では見ない．' }),
  limit('diag.satMain', '主 衛星数の下限', '機', 10, 0, 60, 1, { what: '主アンテナで受けている衛星がこれより少なければ，主アンテナを「注意」にする．1機もなければ，この値によらず「異常」．' }),
  limit('diag.satSub', '副 衛星数の下限', '機', 10, 0, 60, 1, { what: '副アンテナで受けている衛星がこれより少なければ，副アンテナを「注意」にする．1機もなければ，この値によらず「異常」．' }),
  limit('diag.sigma', '方位のσの上限', '°', 1, 0.05, 30, 0.05, { what: '方位のσ（受信機が見積もったばらつき）がこれを超えたら，方位を「注意」にする．', change: '小さくすると，よい受信でも「注意」が出やすい' }, { digits: 1 }),
  limit('diag.len', '基線長の差の上限', 'cm', 3, 0.1, 100, 0.1, { what: '計算で出たアンテナの間隔と，巻尺の値の差がこれを超えたら，方位を「注意」にする．方位の枠の「差」も黄色になる．', change: '大きくすると，間違った方位に気づきにくい' }),
  limit('diag.age', '解に使う補正の古さの上限', 's', 15, 1, 600, 1, { what: '解に使われている補正データの古さがこれを超えたら，補正データを「注意」にする．', change: '大きくすると，補正データが止まったことに気づくのが遅れる' }),
  use('diag.useMain', '主アンテナ', '切ると，診断の「主アンテナ」の行が「対象外」になり，知らせも出ない．'),
  use('diag.useFix', '測位', '切ると，診断の「測位」の行が「対象外」になり，知らせも出ない．'),
  use('diag.useSub', '副アンテナ', '切ると，診断の「副アンテナ」の行が「対象外」になり，知らせも出ない．主アンテナだけをつないで試すときに使う．'),
  use('diag.useHeading', '方位', '切ると，診断の「方位」の行が「対象外」になり，知らせも出ない．主アンテナだけをつないで試すときに使う．'),
  use('diag.useCorr', '補正データ', '切ると，診断の「補正データ」の行が「対象外」になり，知らせも出ない．'),
  { id: 'diag.fixLevel', group: 'diag', part: '見る項目', name: '要る解の種類', type: 'choice', init: 'any', choices: [['any', '測位していればよい'], ['dgnss', 'DGNSS以上'], ['float', 'RTK Float以上'], ['fix', 'RTK Fix']],
    help: { what: '解の種類がこれに届かなければ，測位を「注意」にする．', change: '上げると，解が落ちたときに気づける' } },
  { id: 'diag.headingInt', group: 'diag', part: '見る項目', name: '方位の整数解を求める', type: 'onoff', init: false,
    help: { what: '入れると，方位の解の種類が整数解（名前の終わりが`_INT`）でなければ，方位を「注意」にする．', change: '受信の弱い所では，「注意」が出やすい' } },
  { id: 'diag.sound', group: 'diag', part: '知らせ', name: '音で知らせる', type: 'choice', init: 'off', choices: ALARM,
    help: { what: '診断の行が新しく悪くなったら，短い音を2つ鳴らす．最小化していても，表示の一時停止中でも鳴る．' } },
  { id: 'diag.volume', group: 'diag', part: '知らせ', name: '音の大きさ', type: 'number', init: 50, min: 5, max: 100, step: 5, unit: '%', help: { what: '知らせの音の大きさ．PCの音量にも従う．' }, with: [SOUND] },
  { id: 'diag.repeat', group: 'diag', part: '知らせ', name: '音の繰り返し', type: 'number', init: 0, min: 0, max: 60, step: 1, unit: 's', help: { what: '悪い状態が続く間，この間隔で音を鳴らす．0は，悪くなったときの1回だけ．' }, with: [SOUND] },
  { id: 'diag.flash', group: 'diag', part: '知らせ', name: '窓の点滅', type: 'choice', init: 'off', choices: ALARM,
    help: { what: '診断の行が新しく悪くなったら，タスクバーのボタンを点滅させる．悪い間は，ステータスバーの診断の知らせも1秒おきに反転する．' } },
  { id: 'diag.hold', group: 'diag', part: '知らせ', name: '知らせるまでの時間', type: 'number', init: 2, min: 0, max: 30, step: 0.5, unit: 's', help: { what: '悪い状態がこれだけ続いたら，音と点滅で知らせる．一瞬の途切れで知らせないため．' }, with: [SOUND, FLASH] },
];
const diagRules = [];

/* ==== 記録 ==== */
/* CSVの列．[rowsの欄, 名前]．並びは core.js の COLUMNS と同じ（test/prefs/rec.test.js が見る） */
const CSV = [['utc', '時刻'], ['q', '解'], ['lat', '緯度'], ['lon', '経度'], ['alt', '高さ'], ['n', '使用衛星'], ['hdop', 'HDOP'], ['sn', '緯度σ'], ['se', '経度σ'], ['su', '高さσ'], ['v', '対地速度'], ['crs', '進路'], ['age', '補正の古さ'],
  ['hdg', '方位'], ['pitch', 'ピッチ'], ['hs', '方位σ'], ['ps', 'ピッチσ'], ['len', '基線長'], ['type', '方位の解'], ['cm', '主 平均受信強度'], ['cs', '副 平均受信強度'], ['date', '日付']];
const app = { py: true, needs: 'app' }; // Pythonの側で使う
/* ファイル名の形．Windowsで使えない文字，知らない {…}，端の空白と点，CONやCOM1などの予約された名前を断る */
const LOG_NAME = String.raw`(?![ .])(?!(?:[Cc][Oo][Nn]|[Pp][Rr][Nn]|[Aa][Uu][Xx]|[Nn][Uu][Ll]|[Cc][Oo][Nn](?:[Ii][Nn]|[Oo][Uu][Tt])\$|(?:[Cc][Oo][Mm]|[Ll][Pp][Tt])[0-9¹²³]|\{port\})\s*\.)(?:\{(?:date|time|port)\}|[^\\\/:*?"<>|\{\}])+(?<![ .])`;
const rec = [
  { id: 'rec.folder', group: 'rec', part: 'ファイル', name: '保存先', type: 'path', init: null, empty: 'ドキュメント\\UM-center', local: true, when: '次の記録', ...app,
    help: { what: '記録のファイルを置くフォルダ．使えないときは，はじめの場所に書いて知らせる．このPCだけの設定で，環境設定のファイルには入らない．' } },
  { id: 'rec.name', group: 'rec', part: 'ファイル', name: 'ファイル名の形', type: 'text', init: 'um982_{date}_{time}', max: 60, pattern: LOG_NAME, shape: '使えない名前か文字', tokens: ['{date}', '{time}'], when: '次のファイル', ...app,
    help: { what: '`{date}`は年月日，`{time}`は時分秒，`{port}`はポート名に替わる．日付と時刻は，前の記録に上書きしないために要る．後ろに`.log`が付く．' } },
  { id: 'rec.split', group: 'rec', part: 'ファイル', name: '分ける大きさ', type: 'number', init: 90, min: 1, max: 90, step: 1, unit: 'MB', ...app,
    help: { what: '記録がこの大きさを超えたら，次の行から新しいファイルに分ける．このソフトで開けるのは100 MBまでなので，90より大きくはできない．' } },
  { id: 'rec.splitTime', group: 'rec', part: 'ファイル', name: '分ける時間', type: 'number', init: 0, min: 0, max: 720, step: 1, unit: '分', ...app,
    help: { what: '1つのファイルに書き始めてからこの時間がたったら，次の行から新しいファイルに分ける．0は，時間では分けない．' } },
  { id: 'rec.limit', group: 'rec', part: '記録中', name: '自動で止める時間', type: 'number', init: 0, min: 0, max: 1440, step: 1, unit: '分', when: '次の記録', needs: 'app',
    help: { what: '記録を始めてからこの時間がたったら，止める．止めたあとは，ステータスバーに黄色で「自動停止」と時刻が出る．0は，止めない．' } },
  { id: 'rec.free', group: 'rec', part: '記録中', name: '空き容量の警告', type: 'number', init: 0, min: 0, max: 100000, step: 100, unit: 'MB', ...app,
    help: { what: '記録中に，保存先の空きがこれより少なくなったら，ステータスバーの「記録」を黄色にして，空きの大きさを出す．0は，見ない．' } },
  { id: 'rec.awake', group: 'rec', part: '記録中', name: 'スリープの防止', type: 'choice', init: 'off', choices: [['off', 'なし'], ['rec', '記録中'], ['link', '接続中']], ...app,
    help: { what: '選んだ間，PCが自動でスリープするのを防ぐ．画面が消えるのは防がない．ふたを閉じたときと，電源ボタンを押したときは，防げない．', change: '電池の減りが早くなる' } },
  { id: 'csv.cols', group: 'rec', part: 'CSV', name: '時刻ごとのCSVの列', type: 'order', init: CSV.map(([k]) => k), choices: CSV, must: ['utc'], when: '次の書き出し',
    help: { what: '「ファイル」メニューの「CSVで書き出す」で出す列と，その順．時刻は外せない．静止試験と2点の差のCSVは変わらない．' } },
  { id: 'csv.sep', group: 'rec', part: 'CSV', name: 'CSVの区切り', type: 'choice', init: 'comma', choices: [['comma', 'コンマ'], ['tab', 'タブ'], ['semi', 'セミコロン']], when: '次の書き出し',
    help: { what: 'CSVの値と値の間に入れる文字．どのCSVにも効く．ファイルの名前は，どれでも`.csv`．', change: 'コンマのほかでは，そのままでは開けないソフトがある' } },
];
const recRules = [];

/* ==== コンソール ==== */
const consoles = [
  { id: 'console.keep', group: 'console', part: '受信文字列', name: '残す行数', type: 'number', init: 2000, min: 200, max: 10000, step: 100, unit: '行',
    help: { what: '「停止」したときに，さかのぼって見られる行の数．記録したログとCSVの行は変わらない．', change: '増やすと，次に届く行からたまる．「停止」と絞り込みは遅くなる' } },
  { id: 'console.show', group: 'console', part: '受信文字列', name: '流しているときの行数', type: 'number', init: 200, min: 50, max: 1000, step: 50, unit: '行',
    help: { what: '止めずに流している間，枠の中に置いておく行の数．' } },
  { id: 'console.time', group: 'console', part: '受信文字列', name: '時刻の表示', type: 'choice', init: 'off', choices: [['off', '出さない'], ['clock', '時刻'], ['gap', '前の行からの間隔（ms）']],
    help: { what: '行の頭に，PCに届いた時刻か，上に出ている行からの間隔を付ける．間隔では，出力の抜けと遅れが分かる．まとめて届いた行は，同じ時刻になる．' } },
  { id: 'console.wrap', group: 'console', part: '受信文字列', name: '長い行の折り返し', type: 'onoff', init: false,
    help: { what: '枠より長い行を，折り返して全部出す．一番上の行は，途中で切れることがある．' } },
  { id: 'console.color', group: 'console', part: '受信文字列', name: '色分け', type: 'choice', init: 'std', choices: [['std', '標準'], ['rs', '命令と返事の行も'], ['er', 'エラーだけ']],
    help: { what: '標準は，出力の名前に色を付け，エラーの行を赤い地にする．「命令と返事の行も」は，送った命令と基板の返事の地にも色を付ける．エラーの赤い地は，なくせない．' } },
  { id: 'console.filter', group: 'console', part: '受信文字列', name: 'はじめの絞り込み', type: 'choice', init: 'all', choices: [['all', 'すべて'], ['nmea', 'NMEA'], ['uni', 'Unicore'], ['rs', '命令と返事'], ['er', 'エラー']],
    help: { what: '起動したときに，コンソールに出す行の種類．', change: '今の絞り込みも替わる．枠の見出しで選び直せる' } },
  { id: 'console.hide', group: 'console', part: '受信文字列', name: '出さない出力', type: 'text', init: '', max: 200, pattern: '[A-Za-z0-9 ]*', shape: '英数字と空白だけ',
    help: { what: 'コンソールに出さない出力の名前．空白で区切る．`GSV`は，`GPGSV`など，終わりが同じもの全部に当たる．', change: '受信と記録は続く．名前での絞り込みと，エラー，命令，返事には効かない' } },
  { id: 'console.stopOnError', group: 'console', part: '受信文字列', name: '読めない行で止める', type: 'onoff', init: false,
    help: { what: '読めない行が届いたら，コンソールを「停止」にする．化けた行と，その前の行を見て，線の接触か通信速度の違いかを見分ける．', change: '止まるのは表示だけで，受信と記録は続く' } },
  { id: 'console.history', group: 'console', part: '命令', name: '履歴の数', type: 'number', init: 100, min: 10, max: 1000, step: 10, unit: '個',
    help: { what: '入力欄の`↑`で呼び出せる，前に送った命令の数．履歴は，終了すると消える．' } },
  { id: 'console.macros', group: 'console', part: '命令', name: 'よく使う命令', type: 'list', init: [], cols: [{ key: 'name', name: '名前', max: 20 }, { key: 'cmd', name: '命令', max: 200, pattern: '[ -~]+' }], most: 20,
    help: { what: '登録すると，入力欄の左に「命令」が出る．選ぶと入力欄に入り，`Enter`か「送信」で送る．初期化，再起動，保存，信号の組は，先に確認が出る．', change: 'ファイルに残るので，パスワードを含む命令は入れない' } },
];
const consoleRules = [];

/* ==== 補正データ ==== */
const corr = [
  { id: 'corr.retryMin', group: 'corr', part: '接続', name: 'つなぎ直しの間隔，はじめ', type: 'number', init: 1, min: 1, max: 60, step: 1, unit: 's', ...app,
    help: { what: '補正データが切れてから，最初につなぎ直すまでの時間．続けて失敗すると，2倍ずつ長くなる．', change: '短くすると早く戻るが，配信局には続けてつなぎに行くことになる' } },
  { id: 'corr.retryMax', group: 'corr', part: '接続', name: 'つなぎ直しの間隔，最長', type: 'number', init: 15, min: 1, max: 300, step: 1, unit: 's', ...app,
    help: { what: 'つなぎ直しの間隔は，これより長くはならない．「はじめ」より短くはできない．' } },
  { id: 'corr.silence', group: 'corr', part: '接続', name: '無音で切るまで', type: 'number', init: 30, min: 10, max: 300, step: 1, unit: 's', ...app,
    help: { what: '配信局から何も届かないまま，この時間がたったら，切ってつなぎ直す．2台目のシリアルとファイルでは使わない．', change: '補正データの間隔より短くすると，切れてばかりになる' } },
  { id: 'corr.answer', group: 'corr', part: '接続', name: '配信局の返事を待つ時間', type: 'number', init: 10, min: 5, max: 60, step: 1, unit: 's', when: '次の接続', ...app,
    help: { what: '配信局の最初の返事を待つ時間．過ぎたら，つなぎ直す．「配信局の一覧」では使わない．' } },
  { id: 'corr.gga', group: 'corr', part: '位置と古さ', name: '位置の送信間隔の初期値', type: 'choice', init: 0, choices: [[0, '送らない'], [1, '1'], [5, '5'], [10, '10'], [30, '30'], [60, '60']], unit: 's',
    help: { what: 'はじめに欄に入れておく値．「送らない」のほかでは，配信局へ自分の位置を送る．', change: '自分で変えた欄は替わらない．接続中は，切ったあとに替わる' } },
  { id: 'corr.old', group: 'corr', part: '位置と古さ', name: '届いた補正データの古さの注意', type: 'number', init: 0, min: 0, max: 120, step: 1, unit: 's',
    help: { what: '最後に届いてからこの時間がたったら，補正データの枠の「配信局」と「PC」の行を黄色にする．0は，黄色にしない．診断の「解に使う補正の古さ」とは別．' } },
];
const corrRules = [{ ids: ['corr.retryMin', 'corr.retryMax'], ok: (get) => get('corr.retryMin') <= get('corr.retryMax'), why: '「はじめ」が「最長」より長い' }];

/* ==== キー ==== */
const keys = (part, list) => list.map(([id, name, init, what, change]) => ({ id: `key.${id}`, group: 'key', part, name, type: 'key', init, empty: 'なし', help: { what, change } }));
const key = [
  ...keys('はじめからあるキー', [
    ['manual', '使い方', 'F1', '使い方を開く．カーソルを乗せた項目があれば，その説明の所が開く．'],
    ['connect', '接続，切断', 'F2', '選んだポートの基板につなぐ．つないでいる間に押すと切る．'],
    ['record', '記録開始，停止', 'F3', '届いた文字列の記録を始める．もう一度押すと止める．'],
    ['basic', '基本の出力を始める', 'F5', '画面で使う出力を基板に頼む．押すと，すぐ基板へ送る．'],
    ['pause', '表示の一時停止', 'Space', '表示を止める．もう一度押すと，今の値に戻る．`Space`のときだけ，文字の入力中は効かない．'],
    ['layout1', '配置，標準', 'Ctrl+Digit1', '標準の配置に替える．'],
    ['layout2', '配置，方位', 'Ctrl+Digit2', '方位の配置に替える．'],
    ['layout3', '配置，補正', 'Ctrl+Digit3', '補正の配置に替える．'],
    ['layout4', '配置，設定', 'Ctrl+Digit4', '設定の配置に替える．'],
    ['console', 'コンソールの入力欄へ', 'Ctrl+KeyL', 'コンソールの枠を出し，命令の入力欄へ移る．'],
    ['prefs', '環境設定', 'Ctrl+Comma', 'この窓を開く．', '「なし」にしても，「ファイル」メニューから開ける'],
  ]),
  ...keys('足せるキー', [
    ['logOpen', 'ログを開く', null, '記録したファイルを選んで，再生する．今の接続は切れる．'],
    ['csv', 'CSVで書き出す', null, '時刻ごとに1行の表を，ファイルに書き出す．'],
    ['configOpen', '設定ファイルを開く', null, 'ファイルの値を，設定の枠の「新しい値」に入れる．基板には送らない．'],
    ['configSave', '設定ファイルを保存', null, '設定の枠の「今の値」を，ファイルに書き出す．'],
    ['read', '今の設定を読む', null, '基板から，版，モード，設定，出力の一覧を読む．基板の設定は変わらない．'],
    ['maximize', '枠の最大化', null, '選んでいる枠を，窓いっぱいに広げる．もう一度押すと戻る．'],
    ['layoutReset', '配置を初期状態に戻す', null, '今の配置の，枠の大きさと中身を，はじめの状態に戻す．'],
    ['clear', '統計を消去', null, '行数，エラー数，時系列，位置の散らばりを消し，数え直す．', '確認は出ない．記録とCSVは消えない'],
    ['step', '1行送り', null, 'ログを止めて，次の1行だけを読む．ログを開いているときだけ効く．'],
    ['corr', '補正データの接続，切断', null, '補正データの枠の設定で受け取りを始める．つないでいる間に押すと切る．'],
  ]),
];
/* 同じキーを2つに割り当てない．読んだ値が重なっていれば，表で前にあるものを生かし，あとのものは初期値，それも使われていれば「なし」 */
const keyRules = [{
  ids: key.map((x) => x.id),
  ok: (get) => { const all = key.map((x) => get(x.id)).filter((v) => v !== null); return new Set(all).size === all.length; },
  why: (get, id) => { const twin = key.find((x) => x.id !== id && get(x.id) !== null && get(x.id) === get(id)); return `${twin ? twin.name : 'ほかのキー'}と重なり`; },
  mend: (get) => {
    const used = new Set(), late = key.filter((x) => { const v = get(x.id), twice = v !== null && used.has(v); used.add(v); return twice; });
    return Object.fromEntries(late.map((x) => { const v = used.has(x.init) ? null : x.init; used.add(v); return [x.id, v]; }));
  },
}];

/* ==== 試験 ==== */
const test = [
  { id: 'test.staticStop', group: 'test', part: '自動で止める', name: '静止試験を自動で止める時間', type: 'number', init: 0, min: 0, max: 240, step: 0.5, unit: '分',
    help: { what: '静止試験を，最初の行からこの時間で止める．0は，止めない．ログの再生では，記録の中の時間で測る．', change: '条件を変えて比べるときは，長さをそろえる' } },
  { id: 'test.pointStop', group: 'test', part: '自動で止める', name: '2点の差を自動で止める時間', type: 'number', init: 0, min: 0, max: 3600, step: 1, unit: 's',
    help: { what: '点Aと点Bを，それぞれ最初の点からこの時間で止める．0は，止めない．ログの再生では，記録の中の時間で測る．', change: '点Aと点Bの長さがそろう．止め忘れて動かした分も混ざらない' } },
];
const testRules = [];

/* ==== 表はここまで ==== */
const ITEMS = [start, out, look, fmt, graph, diag, rec, consoles, corr, key, test].flat();
const RULES = [startRules, outRules, lookRules, fmtRules, graphRules, diagRules, recRules, consoleRules, corrRules, keyRules, testRules].flat();
/* 画面に出ていない，ほかの呼び方．番号の始まりで付ける．検索だけに使う */
const ALSO = {
  'start.connect': '自動接続', 'start.basic': '自動送信', 'start.record': '自動記録', 'link.bauds': 'ボーレート 通信速度', 'link.retry': 'リトライ 自動再接続', 'link.play': '再生速度',
  'look.theme': 'テーマ ダークモード ライト 夜 背景 黒 白', 'look.main': 'カラー', 'look.sub': 'カラー', 'look.text': '文字サイズ フォントサイズ 拡大 縮小 ズーム', 'look.row': '行間', 'look.font': 'フォント 文字の形', 'look.mono': 'フォント 文字の形 等幅',
  'look.rate': '更新 リフレッシュ FPS', 'look.hints': 'ツールチップ', 'look.delay': 'ツールチップ', 'look.say': '通知 メッセージ', 'look.toolbar': 'ボタン',
  'fmt.time': 'JST 日本標準時 タイムゾーン', 'fmt.height': 'ジオイド', 'fmt.sigmaDigits': '標準偏差', 'graph.span': '横軸 時間軸', 'graph.y': 'Y軸 スケール', 'graph.width': '線幅', 'graph.sigma': '標準偏差',
  'level.numbers': '衛星番号 PRN', 'level.max': 'Y軸 スケール', 'sky.numbers': '衛星番号 PRN', 'sky.mask': 'マスク', 'scatter.center': '原点 中心', 'diag.sound': 'アラーム 警報', 'diag.volume': 'アラーム 警報 音量', 'diag.repeat': 'アラーム 警報', 'diag.flash': 'アラーム 警報 通知', 'diag.hold': 'アラーム 警報',
  rec: 'ログ', 'csv.cols': '項目 並び順', 'csv.sep': 'TSV 区切り文字 カンマ', console: '端末', 'console.macros': 'マクロ 定型 コマンド', corr: 'NTRIP RTCM', key: 'ショートカット ホットキー キーボード', test: 'タイマー',
};
for (const x of ITEMS) x.also = Object.keys(ALSO).filter((k) => x.id === k || x.id.startsWith(`${k}.`)).map((k) => ALSO[k]).join(' ');
const table = new Map(ITEMS.map((x) => [x.id, x]));
const item = (id) => table.get(id); // Mapなので，'__proto__' などで，ほかの物を拾わない

/* ---- キー ----
   e.code の名前で持つ．字は，その場所のキーに書いてあるもの */
const CODES = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: ':', BracketLeft: '@', BracketRight: '[', Backslash: ']', Minus: '-', Equal: '^', Backquote: '半角／全角', Space: 'Space', Enter: 'Enter', Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown' };
const keyName = (code) => (Object.hasOwn(CODES, code) ? CODES[code] : /^F([1-9]|1[0-2])$/.test(code) ? code : (/^(?:Key([A-Z])|Digit(\d))$/.exec(code) || []).slice(1).find(Boolean) || '');
const keyText = (v) => (v == null ? 'なし' : v.split('+').map((s, i, a) => (i < a.length - 1 ? s : keyName(s))).join('+'));
/* 使えない理由．使えれば '' */
function badKey(v) {
  const m = /^((?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?)(\w+)$/.exec(v), code = m && m[2], ctrl = m && m[1].includes('Ctrl'), alt = m && m[1].includes('Alt');
  if (!m || !keyName(code)) return '使えないキー';
  if (ctrl && alt) return 'Ctrl+Altは使えない'; // 右のAltの字と重なる
  if (alt && /^Key[FVRCAWH]$/.test(code)) return 'メニューのキー'; // shell.js の MENUS の文字
  if (/^F1[02]$/.test(code) || (alt && code === 'F4')) return 'Windowsが使うキー';
  if (ctrl && !alt && /^Key[ACVXYZ]$/.test(code)) return '文字の編集に使うキー';
  if (/^F\d+$/.test(code) || v === 'Space') return '';
  if (/^(Enter|Space|Insert|Delete|Home|End|PageUp|PageDown)$/.test(code)) return '画面の操作に使うキー';
  return ctrl || alt ? '' : 'CtrlかAltが必要';
}

/* ---- 検査．画面の入力，保存した設定，読み込んだファイルが，全部ここを通る ---- */
const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const NG = (why) => ({ ok: false, why }), OK = { ok: true, why: '' };
const places = (v) => { const [a, e] = String(v).split('e-'); return ((a.split('.')[1] || '').length) + (+e || 0); }; // 小数の桁
/* 計算の端数を除いた数（0.1×3 を 0.3 にする） */
const tidy = (x, v) => +(x.min + Math.round((v - x.min) / x.step) * x.step).toFixed(Math.max(places(x.step), places(x.min)));
const range = (x) => `${x.min}〜${x.max}${x.unit ? ` ${x.unit}` : ''}`;
const control = /[\u0000-\u001f\u007f\u2028\u2029]/;
const TYPES = {
  onoff: (x, v) => (typeof v === 'boolean' ? OK : NG('入か切')),
  choice: (x, v) => (x.choices.some(([k]) => k === v) ? OK : NG('選ぶものにない値')),
  number: (x, v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < x.min || v > x.max) return NG(range(x));
    return Math.abs(tidy(x, v) - v) <= 1e-9 ? OK : NG(`${x.step}きざみ`);
  },
  text: (x, v) => {
    if (typeof v !== 'string' || control.test(v) || !v.isWellFormed()) return NG('使えない文字');
    if (v.length > x.max) return NG(`${x.max}文字まで`);
    if (x.pattern && !new RegExp(`^(?:${x.pattern})$`, 'u').test(v)) return NG(x.shape || '使えない文字');
    const lack = (x.tokens || []).find((s) => !v.includes(s));
    return lack ? NG(`${lack} が必要`) : OK;
  },
  color: (x, v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/.test(v) ? OK : NG('#と16進の6桁')),
  path: (x, v) => (typeof v === 'string' && v && v.length <= 1000 && !control.test(v) ? OK : NG('使えない場所')),
  order: (x, v) => {
    if (!Array.isArray(v) || v.some((k) => !x.choices.some(([c]) => c === k)) || new Set(v).size !== v.length) return NG('選ぶものにない並び');
    if (v.length < (x.least || 0)) return NG(`${x.least}つ以上`);
    const lack = (x.must || []).find((k) => !v.includes(k));
    return lack === undefined ? OK : NG(`${x.choices.find(([c]) => c === lack)[1]}は外せない`);
  },
  key: (x, v) => { const why = typeof v === 'string' ? badKey(v) : '使えないキー'; return why ? NG(why) : OK; },
  list: (x, v) => {
    if (!Array.isArray(v) || !v.every((r) => plainObject(r) && Object.keys(r).length === x.cols.length)) return NG('表の形が不正');
    if (v.length > x.most) return NG(`${x.most}行まで`);
    for (const r of v) for (const c of x.cols) {
      const s = Object.hasOwn(r, c.key) ? r[c.key] : null;
      if (typeof s !== 'string' || control.test(s) || !s.isWellFormed()) return NG(`${c.name}　使えない文字`);
      if (!s.trim()) return NG(`${c.name}　空`);
      if (s.length > c.max) return NG(`${c.name}　${c.max}文字まで`);
      if (c.pattern && !new RegExp(`^(?:${c.pattern})$`, 'u').test(s)) return NG(`${c.name}　使えない文字`);
    }
    return OK;
  },
};
/* その値だけを見る．項目の間の検査は set がする */
function check(id, v) {
  const x = item(id);
  if (!x) return NG('ない項目');
  return v === null && x.empty !== undefined ? OK : TYPES[x.type](x, v);
}

/* ---- 値 ---- */
let mine = new Map(); // 初期値から変えたもの
let kept = new Map(); // 読めなかった値と，知らない番号．保存するときに，そのまま書き戻す
let forced = new Map(); // 項目の間の検査に合わず，初期値でも利用者の値でもない値で動いているもの
const bound = new Map(), listeners = [];

/* 表にない番号は，書き間違いなので例外 */
function need(id) { const x = item(id); if (!x) throw new Error(`環境設定にない番号：${id}`); return x; }
function value(x) {
  if (bound.has(x.id)) { const v = bound.get(x.id).get(); return v !== undefined && check(x.id, v).ok ? v : x.init; }
  return mine.has(x.id) ? mine.get(x.id) : forced.has(x.id) ? forced.get(x.id) : x.init;
}
const get = (id) => value(need(id)); // 配列は，書き換えない
const changed = (id) => { const x = need(id); return !same(value(x), x.init); };

/* idsの値を next(id) に替えたとき，合わない検査の理由．合えば '' */
function clash(ids, next) {
  for (const r of RULES) {
    const hit = r.ids.find((id) => ids.includes(id));
    if (hit === undefined) continue;
    const look = (id) => (ids.includes(id) ? next(id) : get(id));
    if (!r.ok(look)) return typeof r.why === 'function' ? r.why(look, hit) : r.why;
  }
  return '';
}
function tell(ids) { if (ids.length) for (const f of [...listeners]) f(ids); }
function put(x, v) {
  kept.delete(x.id);
  forced.delete(x.id);
  if (bound.has(x.id)) bound.get(x.id).set(v);
  else if (same(v, x.init)) mine.delete(x.id);
  else mine.set(x.id, v);
}
/* 今，その値にできるか．項目の間の検査も見る */
function fits(id, v) {
  const r = check(need(id).id, v), why = r.ok ? clash([id], () => v) : r.why;
  return why ? NG(why) : OK;
}
function set(id, v) {
  const x = need(id), r = fits(id, v);
  if (!r.ok) return r;
  const to = x.type === 'number' && v !== null ? tidy(x, v) : v !== null && typeof v === 'object' ? structuredClone(v) : v;
  const was = value(x), stale = kept.has(id);
  put(x, to);
  if (!same(was, to) || stale) tell([id]); // 同じ値でも，読めなかった値を捨てたら，保存がいる
  return OK;
}
function back(ids) {
  const why = clash(ids, (id) => item(id).init);
  if (why) return NG(why);
  const moved = ids.filter((id) => changed(id) || kept.has(id));
  for (const id of moved) put(item(id), item(id).init);
  tell(moved);
  return OK;
}
const reset = (id) => back([need(id).id]);
/* 分類を渡さなければ全部．知らない番号の値は，新しい版のものなので残す */
const resetAll = (group) => back(ITEMS.filter((x) => !group || x.group === group).map((x) => x.id));

/* 項目の間の検査に合わない組を直す．mapの中身を書き換え，使わなくなった番号と，代わりの値を返す */
function mend(map) {
  const dropped = new Set(), instead = new Map();
  const now = (id) => (instead.has(id) ? instead.get(id) : bound.has(id) && map === mine ? get(id) : map.has(id) ? map.get(id) : need(id).init);
  for (const r of RULES) {
    if (r.ok(now)) continue;
    const better = r.mend ? r.mend(now) : {};
    for (const id of r.ids) {
      const x = item(id), want = Object.hasOwn(better, id) && check(id, better[id]).ok ? better[id] : r.mend ? now(id) : x.init;
      if (same(now(id), want)) continue;
      if (map.delete(id)) dropped.add(id);
      if (same(want, x.init)) instead.delete(id); else instead.set(id, want);
    }
    if (!r.ok(now)) for (const id of r.ids) { if (map.delete(id)) dropped.add(id); instead.delete(id); } // 直しても合わなければ，全部を初期値に
  }
  return { dropped, instead };
}
/* 番号ごとに見て，使えるものと使えないものに分ける */
function sort(from) {
  const good = new Map(), bad = [], unknown = [];
  for (const id of Object.keys(plainObject(from) ? from : {})) {
    const x = item(id);
    if (!x) unknown.push(id);
    else if (!check(id, from[id]).ok) bad.push(id);
    else if (!same(from[id], x.init)) good.set(id, structuredClone(from[id]));
  }
  return { good, bad, unknown };
}
const nameOf = (id) => item(id)?.name || id;

/* 保存した値を入れる．起動のとき1回．使えない値と知らない番号は，使わずに持ち越す．{bad:[名前], unknown:数} */
function load(saved) {
  const { good, bad, unknown } = sort(saved);
  for (const id of bound.keys()) good.delete(id); // 置き場所がほかにある項目は，ここに書かれていても使わない
  mine = good;
  const raw = new Map([...good, ...bad.map((id) => [id, saved[id]]), ...unknown.map((id) => [id, saved[id]])]), { dropped, instead } = mend(mine);
  forced = instead;
  kept = new Map([...bad.filter((id) => !bound.has(id)), ...dropped, ...unknown].map((id) => [id, raw.get(id)]));
  return { bad: [...bad, ...dropped].map(nameOf), unknown: unknown.length };
}
/* 保存するもの：変えたものと，持ち越しているもの */
const saved = () => Object.fromEntries([...ITEMS.filter((x) => mine.has(x.id)).map((x) => [x.id, structuredClone(mine.get(x.id))]), ...kept]);
/* Pythonへ渡すもの：初期値と違う，使える値だけ */
const forPython = () => Object.fromEntries(ITEMS.filter((x) => x.py && changed(x.id)).map((x) => [x.id, structuredClone(value(x))]));

/* ---- 書き出しと読み込み ---- */
const KIND = 'UM-center 環境設定', FORM = 1;
function exportText(version) {
  const mineOnly = ITEMS.filter((x) => !x.local && !forced.has(x.id) && changed(x.id));
  return `${JSON.stringify({ kind: KIND, form: FORM, version, prefs: Object.fromEntries(mineOnly.map((x) => [x.id, value(x)])) }, null, 1)}\n`;
}
/* 読むだけで，まだ変えない．{ok, why, changes:[番号], bad:[名前], apply()}．apply() で，ファイルにない項目も初期値へ戻す */
function importText(text) {
  let file;
  try { file = JSON.parse(String(text).replace(/^\ufeff/, '')); } catch { file = null; }
  if (!plainObject(file) || file.kind !== KIND || !plainObject(file.prefs)) return { ...NG('環境設定のファイルではない'), changes: [], bad: [] };
  const all = ITEMS.filter((x) => !x.local), { good, bad, unknown } = sort(file.prefs);
  for (const x of ITEMS) if (x.local && good.delete(x.id)) bad.push(x.id); // このPCだけのもの
  const whole = new Map(good);
  for (const x of ITEMS) if (x.local && !same(value(x), x.init)) whole.set(x.id, value(x));
  const { dropped, instead } = mend(whole), to = (x) => (instead.has(x.id) ? instead.get(x.id) : whole.has(x.id) ? whole.get(x.id) : x.init), changes = all.filter((x) => !same(value(x), to(x))).map((x) => x.id);
  return { ok: true, why: '', changes, bad: [...bad, ...[...dropped].filter((id) => good.has(id)), ...unknown].map(nameOf), apply() {
    const moved = all.filter((x) => changes.includes(x.id) || kept.has(x.id));
    for (const x of moved) put(x, to(x));
    tell(moved.map((x) => x.id));
  } };
}

/* ---- 表示の字 ---- */
/* 数は，要る桁だけ出す．digits があれば，それより短くしない */
const number = (x, v) => v.toFixed(Math.max(places(v), x.digits || 0));
function text(id, v = get(id)) {
  const x = need(id), pick = (k) => (x.choices.find(([c]) => c === k) || [0, String(k)])[1];
  if (v === null) return x.empty || '—';
  if (x.type === 'onoff') return v ? '入' : '切';
  if (x.type === 'number') return number(x, v);
  if (x.type === 'choice') return pick(v);
  if (x.type === 'order') return v.map(pick).join('，') || 'なし';
  if (x.type === 'key') return keyText(v);
  if (x.type === 'list') return v.length ? `${v.length} 件` : 'なし';
  return v || 'なし';
}
const label = (id) => keyText(get(id));

const api = { GROUPS, ITEMS, RULES, item, get, check, fits, set, reset, resetAll, changed, load, saved, forPython, exportText, importText, text, label, range, keyText,
  on: (f) => { listeners.push(f); },
  bind: (id, at) => { need(id); bound.set(id, at); }, // 値の置き場所が，ほかにある項目 {get, set}
  touch: (ids) => tell(ids.filter((id) => { need(id); return true; })) }; // bindの項目が，ほかの入口から変わった
if (typeof module !== 'undefined') module.exports = api; else root.PREFS = api;
})(this);
