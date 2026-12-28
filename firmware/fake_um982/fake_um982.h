// 擬似UM982の本体．ESPとPCの両方で使う．約束は docs/CONTRACT.md の第11節．
// Arduinoの機能，new，標準入出力，システムの時計を使わない．C++11．
//
// 答え合わせ用の真値（この式に，種を固定した雑音を足して出す）．Tは，出力の行のUTCの秒（その日の0時から）
//   方位   20 + 40 sin(2πT/90) °   主アンテナから副アンテナへ．真北から時計回り．最大で毎秒2.8°．90秒に2回，真北をまたぐ
//   ピッチ  3 +  5 sin(2πT/60) °   副アンテナが高いと正（正負の向きは推測）．最大で毎秒0.5°
//   基線長 0.500 m
//   主アンテナ 北緯35.2952°，東経136.2461°，標高86.4 m，ジオイド高37.1 m．動かない
// CONFIG HEADING OFFSET の値は，方位とピッチに足して出す．
// 雑音の大きさは，GSTとUNIHEADINGAに出すσと同じ．時刻は，電源を入れたときに kStart から始まる．
//
// 「推測」と書いたところは，実物の行も原文も見つかっていない形（docs/UM982.md）．
//
// メモリーの見積もり（PCの32ビットのコンパイルで測った値．ESPでは測っていない）
//   オブジェクト1つで約2.3 KB．受信の枠1029，送信の行480，命令の行201，設定2組で約460
//   スタックは，一番深いところで約1 KB（命令の写し201，保存の下書き215ほか）．Save の中で使う分は別
//   ヒープは使わない．数を文字にするのも自前．snprintfは，ESPでは小数を書くときにヒープを使うため
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

class FakeUM982 {
public:
  // 出力を渡す関数．pは呼んでいる間だけ有効．1回に1行（CRLFつき）
  typedef void (*Out)(void *ctx, const unsigned char *p, size_t n);
  // 保存した内容を渡す関数．SAVECONFIG，FRESET，信号の組の変更で呼ぶ．nはSAVE_MAX以下
  typedef void (*Save)(void *ctx, const unsigned char *p, size_t n);
  static const size_t SAVE_MAX = 512;

  // 前に保存した内容を戻す．begin()の前に呼ぶ．形が違えば何も変えずにfalse
  bool restore(const unsigned char *p, size_t n);

  // 電源を入れる．now_msは単調に進むmsの時計．baudは，保存した内容がないときの速度．
  // saveがNULLなら，保存は電源を切るまで
  void begin(Out out, void *ctx, uint32_t now_ms, uint32_t baud = 115200, Save save = NULL);

  // PCから届いたバイト列．命令とRTCMが混ざってよい．途中で切れて分かれて届いてもよい
  void input(const unsigned char *p, size_t n, uint32_t now_ms);

  // 10 msに1回以上呼ぶ．時刻が来た出力を出す
  void tick(uint32_t now_ms);

  // 今の通信速度．CONFIG COM1 速度，RESET，FRESET のあとに変わる
  uint32_t baud() const { return cur_.baud[0]; }

  // 次の状態へ．OK，WEAK，NOSLAVE，NOANT，GARBAGE，CUT，MUTE の順に回る
  void nextScenario();

  // 今の状態の名前．上の7つのどれか
  const char *scenario() const { return scenarioName(scn_); }

  // Out の中で使う．渡している行が，周期の出力か．命令への返事と起動の1行ならfalse
  bool periodic() const { return periodic_; }

private:
  // 大文字だけの名前は使わない．ESPやCのヘッダのマクロ（LINE_MAXなど）とぶつかるため
  enum Scenario { kNormal, kWeak, kNoSlave, kNoAnt, kGarbage, kCut, kMute, kScenarios };
  enum Output { kGga, kRmc, kGst, kHeading, kGsv, kGsvh, kAgc, kJam, kOutputs };
  enum Limits {
    kPorts = 3,         // COM1からCOM3．つないでいるのはCOM1
    kCommandMax = 200, // これより長い命令は，返事をせずに捨てる（推測）
    kWordsMax = 8,
    kModeMax = 80,
    kFrameMax = 1029, // RTCMの枠．先頭3，中身1023，検査3
    kLineMax = 480,   // 一番長いのは，200文字の知らない命令への返事で457
    kSatellites = 31,
    kCells = 3 * 8,            // kPorts × kOutputs．周期の欄の数
    kNumbers = kCells + 3 + 4,  // 保存する数．周期，速度，方位の設定
    kSaveSize = 4 + 4 * kNumbers + 2 + kModeMax + 1 + 4
  };
  enum Durations { kBootMs = 2000, kCutMs = 5000, kFrameMs = 200, kFloatMs = 5000, kFixMs = 10000, kLostMs = 10000 };
  static const uint64_t kStart = 1798347600000ULL; // 2026-12-27 05:00:00 UTC．UNIX時刻のms
  static const uint32_t kLeap = 18;                // うるう秒

  struct Config {
    uint32_t period[kPorts][kOutputs]; // ms．0は出さない
    uint32_t baud[kPorts];
    int32_t length, tolerance; // 1/10000 cm．lengthが0なら設定なし
    int32_t offset, pitch;     // 1/10000 °
    uint8_t group[2];
    char mode[kModeMax + 1];
  };
  struct Satellite { char system[3]; uint8_t id, elevation; uint16_t azimuth; int8_t extra; };

  Out out_ = NULL;
  Save save_ = NULL;
  void *ctx_ = NULL;
  uint32_t last_ = 0;   // 前に受け取った now_ms
  uint64_t clock_ = 0;  // 電源を入れてからのms．now_msが一周しても進み続ける
  Config cur_ = Config(), saved_ = Config();
  bool restored_ = false;
  Scenario scn_ = kNormal;
  uint64_t cutEnd_ = 0;
  bool booting_ = false;
  uint64_t bootEnd_ = 0;

  unsigned char frame_[kFrameMax]; // 0xD3で始まる，RTCMかもしれない部分
  size_t framen_ = 0;
  uint64_t frameTime_ = 0; // 最後の1文字が届いた時刻
  char line_[kCommandMax + 1];
  size_t linen_ = 0;
  bool tooLong_ = false;

  bool corrected_ = false; // 補正データが続いているか
  uint64_t firstFrame_ = 0, lastFrame_ = 0;
  int station_ = -1; // 1005か1006の番号

  uint32_t seed_ = 1;
  float drift_[3]; // 位置の雑音．北，東，上．σが1の，ゆっくり変わる乱数
  uint64_t driftTime_ = 0;

  char tx_[kLineMax];
  size_t txn_ = 0;

  // 表
  static const char *scenarioName(int i) {
    static const char *const names[kScenarios] = {"OK", "WEAK", "NOSLAVE", "NOANT", "GARBAGE", "CUT", "MUTE"};
    return names[i];
  }
  static const char *outputName(int i) {
    static const char *const names[kOutputs] = {"GPGGA", "GPRMC", "GPGST", "UNIHEADINGA", "GPGSV", "GPGSVH", "AGCA", "FREQJAMSTATUSA"};
    return names[i];
  }
  static const Satellite &satellite(int i);
  static bool goodBaud(uint32_t v);
  static Config factory(uint32_t baud);

  // 時間
  void advance(uint32_t now_ms);
  uint64_t nextEpoch() const;
  bool silent() const { return booting_ || scn_ == kCut || scn_ == kMute; }
  void setScenario(Scenario s);
  void restart();
  void bootDone();

  // 受信
  void scan(bool expired);
  void dropFrameBytes(size_t n);
  void rtcm(size_t length);
  void character(unsigned char c);
  void execute();
  bool run(char **w, size_t n);
  bool runConfig(char **w, size_t n);
  bool runOutput(char **w, size_t n);
  bool runUnlog(char **w, size_t n);
  void listConfig();
  void listOutputs(bool loglist);
  static size_t split(char *text, char **w);
  static bool same(const char *a, const char *b) { return strcmp(a, b) == 0; }
  static int outputIndex(const char *name);
  static int portIndex(const char *name);
  static bool decimal(const char *s, int32_t &v);
  static bool integer(const char *s, uint32_t &v);
  void store();
  static size_t pack(const Config &c, unsigned char *p);

  // 値
  uint32_t draw();
  float uniform() { return (float)(draw() >> 8) * (1.0f / 16777216.0f); }
  float normal();
  void moveDrift();
  int quality() const;
  bool seen(const Satellite &s, bool sub) const;
  float strength(const Satellite &s, bool sub);

  // 1行を作る
  void put(char c) { if (txn_ < kLineMax - 2) tx_[txn_++] = c; }
  void put(const char *s) { while (*s) put(*s++); }
  void number(uint64_t v, int width = 1);
  void fixed(double v, int digits);
  void trimmed(int32_t v, int32_t unit); // v / unit を，余分な0を付けずに書く
  void utcTime();
  void header(const char *name);
  void endXor(size_t from); // fromから先のXORを付けて送る
  void endCrc();
  void finish();
  void ok() { reply("OK"); }
  void reply(const char *text);
  void configLine(const char *item);
  bool periodic_ = false; // 周期の出力を作っている間．GARBAGEで化けさせるのもこの間だけ

  void write(int output);
  void position(double &lat, double &lon, double &alt) const;
  void coordinates(double lat, double lon);
  void gga();
  void rmc();
  void gst();
  void gsv(bool sub);
  void heading();
  void agc();
  void jam();
};

// ---- 表 ----

inline const FakeUM982::Satellite &FakeUM982::satellite(int i) {
  // 衛星系，番号，仰角，方位角，受信強度の個体差．主と副は0.5 mしか離れていないので，同じ向きに見える
  static const Satellite list[kSatellites] = {
      {"GP", 2, 41, 58, 1},   {"GP", 5, 67, 312, 0},  {"GP", 7, 18, 84, -1},  {"GP", 13, 53, 215, 1}, {"GP", 15, 34, 268, 0},
      {"GP", 18, 22, 148, 1}, {"GP", 20, 74, 121, 0}, {"GP", 29, 12, 232, 0}, {"GP", 30, 29, 190, -1},
      {"GL", 66, 38, 42, 0},  {"GL", 67, 71, 3, -1},  {"GL", 76, 26, 131, 0}, {"GL", 77, 55, 174, 1}, {"GL", 82, 17, 287, -1},
      {"GA", 3, 46, 102, 1},  {"GA", 8, 15, 252, 0},  {"GA", 13, 62, 283, 1}, {"GA", 15, 31, 164, -1}, {"GA", 21, 24, 69, 0}, {"GA", 27, 58, 318, 0},
      {"GB", 6, 58, 205, 0},  {"GB", 9, 44, 222, -1}, {"GB", 16, 63, 188, 0}, {"GB", 21, 36, 75, 1}, {"GB", 22, 13, 117, 0},
      {"GB", 26, 27, 241, 1}, {"GB", 36, 48, 296, 0}, {"GB", 39, 69, 158, 1},
      {"GQ", 2, 78, 140, 0},  {"GQ", 3, 62, 171, 1},  {"GQ", 7, 48, 196, 0}};
  return list[i];
}

inline bool FakeUM982::goodBaud(uint32_t v) {
  static const uint32_t list[8] = {9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600};
  for (int i = 0; i < 8; i++)
    if (list[i] == v) return true;
  return false;
}

inline FakeUM982::Config FakeUM982::factory(uint32_t baud) {
  Config c = Config();
  c.baud[0] = goodBaud(baud) ? baud : 115200;
  c.baud[1] = c.baud[2] = 115200;
  c.group[0] = 3;
  c.group[1] = 6;
  strcpy(c.mode, "ROVER SURVEY");
  return c;
}

// ---- 起動と時間 ----

inline void FakeUM982::begin(Out out, void *ctx, uint32_t now_ms, uint32_t baud, Save save) {
  if (!restored_) saved_ = factory(baud);
  restored_ = false;
  cur_ = saved_;
  out_ = out;
  ctx_ = ctx;
  save_ = save;
  last_ = now_ms;
  clock_ = driftTime_ = 0;
  scn_ = kNormal;
  booting_ = corrected_ = tooLong_ = false;
  station_ = -1;
  framen_ = linen_ = txn_ = 0;
  seed_ = 20261227;
  for (int i = 0; i < 3; i++) drift_[i] = normal();
}

inline void FakeUM982::tick(uint32_t now_ms) {
  if (out_) advance(now_ms);
}

// now_msまで進め，その間に来た時刻の仕事を，時刻の順に行う．間が長くあいても抜かさない
inline void FakeUM982::advance(uint32_t now_ms) {
  const uint32_t passed = now_ms - last_; // 一周しても正しい
  if (passed == 0 || passed > 0x7FFFFFFFu) return; // 戻った時計は無視する
  last_ = now_ms;
  const uint64_t end = clock_ + passed;
  for (;;) {
    enum { kNoEvent, kEpoch, kBoot, kCutEnd, kFrameEnd } what = kNoEvent;
    uint64_t at = end;
    // 同じ時刻なら，周期の出力が先．だから，clock_までの周期の出力は，いつも済んでいる
    const uint64_t next = silent() ? UINT64_MAX : nextEpoch();
    if (next <= end) { what = kEpoch; at = next; }
    if (booting_ && bootEnd_ <= end && (what == kNoEvent || bootEnd_ < at)) { what = kBoot; at = bootEnd_; }
    if (scn_ == kCut && cutEnd_ <= end && (what == kNoEvent || cutEnd_ < at)) { what = kCutEnd; at = cutEnd_; }
    if (framen_ && frameTime_ + kFrameMs <= end && (what == kNoEvent || frameTime_ + kFrameMs < at)) { what = kFrameEnd; at = frameTime_ + kFrameMs; }
    clock_ = at;
    switch (what) {
      case kNoEvent: return;
      case kEpoch:
        moveDrift();
        for (int i = 0; i < kOutputs; i++)
          if (cur_.period[0][i] && (kStart + at) % cur_.period[0][i] == 0) write(i);
        break;
      case kBoot: bootDone(); break;
      case kCutEnd: setScenario(kNormal); break;
      case kFrameEnd: scan(true); break;
    }
  }
}

// 次に周期の出力を出す時刻．どの周期も，UTCで割り切れる時刻にそろえる
inline uint64_t FakeUM982::nextEpoch() const {
  uint64_t next = UINT64_MAX;
  for (int i = 0; i < kOutputs; i++) {
    const uint32_t period = cur_.period[0][i];
    if (!period) continue;
    const uint64_t at = ((kStart + clock_) / period + 1) * period - kStart;
    if (at < next) next = at;
  }
  return next;
}

inline void FakeUM982::setScenario(Scenario s) {
  scn_ = s;
  if (s == kCut) cutEnd_ = clock_ + kCutMs;
}

inline void FakeUM982::nextScenario() { setScenario((Scenario)((scn_ + 1) % kScenarios)); }

inline void FakeUM982::restart() {
  booting_ = true;
  bootEnd_ = clock_ + kBootMs;
}

inline void FakeUM982::bootDone() {
  booting_ = false;
  cur_ = saved_; // 通信速度もここで変わる
  corrected_ = false;
  if (silent()) return;
  put("$devicename,COM1");
  endXor(0);
}

// ---- 受信 ----

inline void FakeUM982::input(const unsigned char *p, size_t n, uint32_t now_ms) {
  if (!out_) return;
  advance(now_ms);
  for (size_t i = 0; i < n; i++) {
    if (!framen_ && p[i] != 0xD3) { character(p[i]); continue; }
    frame_[framen_++] = p[i]; // 枠の長さに届くとscan()が必ず減らすので，あふれない
    frameTime_ = clock_;
    scan(false);
  }
}

inline void FakeUM982::dropFrameBytes(size_t n) {
  framen_ -= n;
  memmove(frame_, frame_ + n, framen_);
}

// frame_の先頭から，枠か命令として読む．枠の続きを待つなら戻る．expiredなら待たずにあきらめる
inline void FakeUM982::scan(bool expired) {
  while (framen_) {
    size_t skip = 0;
    while (skip < framen_ && frame_[skip] != 0xD3) character(frame_[skip++]);
    if (skip) { dropFrameBytes(skip); continue; }
    bool bad = framen_ >= 2 && (frame_[1] & 0xFC); // 長さの上の6ビットは0のはず
    if (!bad) {
      const size_t length = framen_ >= 3 ? (size_t)(frame_[1] << 8 | frame_[2]) : 0;
      if (framen_ < 3 || framen_ < length + 6) {
        if (!expired) return;
      } else {
        uint32_t crc = 0; // CRC-24Q．検査の値まで入れると0になる
        for (size_t i = 0; i < length + 6; i++) {
          crc ^= (uint32_t)frame_[i] << 16;
          for (int k = 0; k < 8; k++) crc = crc & 0x800000 ? (crc << 1 ^ 0x1864CFB) & 0xFFFFFF : crc << 1;
        }
        if (crc == 0) {
          character(0xD3); // 枠の前にたまっていた文字を捨てる
          rtcm(length);
          dropFrameBytes(length + 6);
          continue;
        }
      }
    }
    character(0xD3); // 枠ではなかった．2バイト目から読み直す
    dropFrameBytes(1);
  }
}

inline void FakeUM982::rtcm(size_t length) {
  if (!corrected_ || clock_ - lastFrame_ >= kLostMs) {
    corrected_ = true;
    firstFrame_ = clock_;
    station_ = -1;
  }
  lastFrame_ = clock_;
  if (length < 3) return;
  const int type = frame_[3] << 4 | frame_[4] >> 4;
  if (type == 1005 || type == 1006) station_ = (frame_[4] & 15) << 8 | frame_[5];
}

inline void FakeUM982::character(unsigned char c) {
  if (c == '\r' || c == '\n') {
    if (linen_ && !tooLong_) execute();
    linen_ = 0;
    tooLong_ = false;
  } else if (c < 0x20 || c > 0x7E) {
    linen_ = 0;
    tooLong_ = false;
  } else if (linen_ < kCommandMax) {
    line_[linen_++] = (char)c;
  } else {
    tooLong_ = true;
  }
}

// ---- 命令 ----

// 空白で区切り，大文字にする．kWordsMaxより多ければ kWordsMax + 1 を返す
inline size_t FakeUM982::split(char *text, char **w) {
  size_t n = 0;
  for (char *p = text; *p; p++) {
    if (*p >= 'a' && *p <= 'z') *p = (char)(*p - 32);
    if (*p == ' ') { *p = 0; continue; }
    if (p != text && p[-1]) continue;
    if (n == kWordsMax) return kWordsMax + 1;
    w[n++] = p;
  }
  return n;
}

inline void FakeUM982::execute() {
  line_[linen_] = 0;
  char text[kCommandMax + 1];
  memcpy(text, line_, linen_ + 1);
  char *w[kWordsMax];
  const size_t n = split(text, w);
  if (n == 0 || booting_ || scn_ == kCut) return;
  if (scn_ == kMute && !(n == 2 && same(w[0], "SIM") && same(w[1], "OK"))) return;
  if (n > kWordsMax || !run(w, n)) reply(NULL);
}

// 知っている命令なら，OKを返してから行い，trueを返す
inline bool FakeUM982::run(char **w, size_t n) {
  if (same(w[0], "SIM")) {
    for (int i = 0; n == 2 && i < kScenarios; i++)
      if (same(w[1], scenarioName(i))) { ok(); setScenario((Scenario)i); return true; }
    return false;
  }
  if (same(w[0], "CONFIG")) return runConfig(w, n);
  if (same(w[0], "UNLOG")) return runUnlog(w, n);
  if (same(w[0], "MODE") && n > 1) {
    // 組み合わせまでは調べない．基準局にしても，出す値は変えない
    if (!same(w[1], "ROVER") && !same(w[1], "BASE")) return false;
    char mode[kModeMax + 1];
    size_t length = 0;
    for (size_t i = 1; i < n; i++) {
      if (i > 1 && length < kModeMax) mode[length++] = ' ';
      for (const char *p = w[i]; *p; p++) {
        const bool good = (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '.' || *p == '-' || *p == '+';
        if (!good || length == kModeMax) return false;
        mode[length++] = *p;
      }
    }
    mode[length] = 0;
    ok();
    memcpy(cur_.mode, mode, length + 1);
    return true;
  }
  if (n > 1) return runOutput(w, n);
  if (same(w[0], "MODE")) { // 検査は，先頭の#を含めたXOR
    ok();
    header("MODE");
    put("MODE ");
    put(cur_.mode);
    put(',');
    endXor(0);
  } else if (same(w[0], "VERSIONA") || same(w[0], "VERSION")) {
    ok();
    header(w[0]);
    put("\"UM982\",\"SIM-ESP32\",\"-\",\"-\",\"-\",\"2026/12/27\""); // 実物も引用符つき
    endCrc();
  } else if (same(w[0], "UNILOGLIST")) {
    ok();
    listOutputs(false);
  } else if (same(w[0], "LOGLIST")) { // マニュアルにない命令．1行目に，つないでいるポートが入る
    ok();
    listOutputs(true);
  } else if (same(w[0], "SAVECONFIG")) {
    saved_ = cur_;
    store();
    ok();
  } else if (same(w[0], "RESET")) {
    ok();
    restart();
  } else if (same(w[0], "FRESET")) {
    saved_ = factory(115200);
    store();
    ok();
    restart();
  } else {
    return false;
  }
  return true;
}

inline bool FakeUM982::runConfig(char **w, size_t n) {
  if (n == 1) { ok(); listConfig(); return true; }
  const int port = portIndex(w[1]);
  if (port >= 0) { // CONFIG COM1 230400，CONFIG COM1 230400 8 N 1
    uint32_t speed;
    const bool tail = n == 6 && same(w[3], "8") && same(w[4], "N") && same(w[5], "1");
    if ((n != 3 && !tail) || !integer(w[2], speed) || !goodBaud(speed)) return false;
    ok(); // 前の速度で返す（推測）
    cur_.baud[port] = speed;
    return true;
  }
  if (same(w[1], "SIGNALGROUP") && n == 4) { // 使えない組は調べない．組で出力の上限は変えない
    uint32_t a, b;
    if (!integer(w[2], a) || !integer(w[3], b) || a > 9 || b > 9) return false;
    const bool changed = a != cur_.group[0] || b != cur_.group[1];
    cur_.group[0] = (uint8_t)a;
    cur_.group[1] = (uint8_t)b;
    if (changed) { memcpy(saved_.group, cur_.group, sizeof saved_.group); store(); } // 自動で保存されるのは，信号の組だけ
    ok();
    if (changed) restart();
    return true;
  }
  if (!same(w[1], "HEADING")) return false;
  if (n == 3 && same(w[2], "FIXLENGTH")) { ok(); cur_.length = cur_.tolerance = 0; return true; }
  int32_t a, b = 0;
  if (n < 4 || n > 5 || !decimal(w[3], a) || (n == 5 && !decimal(w[4], b))) return false;
  if (same(w[2], "LENGTH")) { // 許容差を省いたら0（推測）．長さが0なら既定に戻る
    if (a < 0 || b < 0) return false;
    ok();
    cur_.length = a;
    cur_.tolerance = a ? b : 0;
    return true;
  }
  if (same(w[2], "OFFSET")) { // ピッチを省いたら0（推測）
    if (a < -1800000 || a > 1800000 || b < -900000 || b > 900000) return false;
    ok();
    cur_.offset = a;
    cur_.pitch = b;
    return true;
  }
  return false;
}

// GPGGA 0.2，GPGGA COM1 0.2．ポートを省くとCOM1
inline bool FakeUM982::runOutput(char **w, size_t n) {
  const int output = outputIndex(w[0]), port = n == 3 ? portIndex(w[1]) : 0;
  int32_t seconds;
  if (output < 0 || port < 0 || n > 3 || !decimal(w[n - 1], seconds)) return false;
  if (seconds < 500 || seconds > 36000000) return false;
  ok();
  cur_.period[port][output] = (uint32_t)(seconds + 5) / 10;
  return true;
}

// UNLOG，UNLOG COM1，UNLOG 名前，UNLOG COM1 名前．ポートを省くとCOM1だけ（SparkFunのdisableOutput()の注釈）
inline bool FakeUM982::runUnlog(char **w, size_t n) {
  const int given = n > 1 ? portIndex(w[1]) : -1, port = given < 0 ? 0 : given;
  const size_t name = given < 0 ? 1 : 2;
  if (n > name + 1) return false;
  const int output = n > name ? outputIndex(w[name]) : -1;
  ok(); // 出していない名前や，知らない名前でもOK（推測）
  for (int i = 0; i < kOutputs; i++)
    if (n == name || i == output) cur_.period[port][i] = 0;
  return true;
}

inline int FakeUM982::portIndex(const char *name) {
  return strncmp(name, "COM", 3) == 0 && name[3] >= '1' && name[3] <= '3' && !name[4] ? name[3] - '1' : -1;
}

// NMEAは，GPの代わりにGNで頼んでもよい
inline int FakeUM982::outputIndex(const char *name) {
  const bool gn = name[0] == 'G' && name[1] == 'N';
  for (int i = 0; i < kOutputs; i++) {
    const char *known = outputName(i);
    if (same(name, known) || (gn && known[0] == 'G' && known[1] == 'P' && same(name + 2, known + 2))) return i;
  }
  return -1;
}

// 小数を1/10000の整数で読む．5桁目からは捨てる
inline bool FakeUM982::decimal(const char *s, int32_t &v) {
  const bool minus = *s == '-';
  if (*s == '-' || *s == '+') s++;
  int32_t x = 0;
  int places = -1; // 小数点のあとの桁数．まだなら-1
  bool any = false;
  for (; *s; s++) {
    if (*s == '.' && places < 0) { places = 0; continue; }
    if (*s < '0' || *s > '9') return false;
    any = true;
    if (places >= 4) continue;
    if (places >= 0) places++;
    if (x > 100000000) return false; // 1万まで
    x = x * 10 + (*s - '0');
  }
  if (!any) return false;
  for (int i = places < 0 ? 0 : places; i < 4; i++) {
    if (x > 100000000) return false;
    x *= 10;
  }
  if (x > 100000000) return false;
  v = minus ? -x : x;
  return true;
}

inline bool FakeUM982::integer(const char *s, uint32_t &v) {
  v = 0;
  const char *p = s;
  for (; *p; p++) {
    if (*p < '0' || *p > '9' || p - s >= 9) return false;
    v = v * 10 + (uint32_t)(*p - '0');
  }
  return p != s;
}

// HEADINGの行の形は推測．終わりの印はない
inline void FakeUM982::listConfig() {
  char port[] = "COM1";
  for (int i = 0; i < kPorts; i++) {
    port[3] = (char)('1' + i);
    configLine(port);
    number(cur_.baud[i]);
    endXor(0);
  }
  configLine("SIGNALGROUP");
  number(cur_.group[0]);
  put(' ');
  number(cur_.group[1]);
  endXor(0);
  configLine("HEADING");
  if (cur_.length) {
    put("LENGTH ");
    trimmed(cur_.length, 10000);
    put(' ');
    trimmed(cur_.tolerance, 10000);
  } else {
    put("FIXLENGTH");
  }
  endXor(0);
  configLine("HEADING");
  put("OFFSET ");
  trimmed(cur_.offset, 10000);
  put(' ');
  trimmed(cur_.pitch, 10000);
  endXor(0);
}

inline void FakeUM982::listOutputs(bool loglist) {
  if (loglist) {
    const uint64_t gps = kStart + clock_ - 315964800000ULL + kLeap * 1000;
    put("<LOGLIST COM1 11 89.000000 FINE ");
    number(gps / 604800000);
    put(' ');
    number(gps % 604800000 / 1000);
    put('.');
    number(gps % 1000 * 1000, 6);
    put(" 0 18 11");
  } else header("UNILOGLIST");
  finish();
  int count = 0;
  for (int i = 0; i < kCells; i++) count += cur_.period[i / kOutputs][i % kOutputs] != 0;
  if (loglist) put("<\t");
  number((uint64_t)count);
  finish();
  for (int i = 0; i < kPorts; i++) {
    for (int k = 0; k < kOutputs; k++) {
      if (!cur_.period[i][k]) continue;
      if (loglist) put("<\t");
      put(outputName(k));
      put(" COM");
      put((char)('1' + i));
      put(' ');
      trimmed((int32_t)cur_.period[i][k], 1000);
      finish();
    }
  }
}

// ---- 保存 ----
// 形：UMS1，周期[ms]24個，速度3個，方位の設定4個，信号の組2バイト，モード81バイト，そこまでのCRC-32．数は4バイトで下位から

inline uint32_t fakeUm982Crc(const char *p, size_t n) { // UnicoreのCRC-32．初期値0，最後の反転なし
  uint32_t crc = 0;
  for (size_t i = 0; i < n; i++) {
    crc ^= (unsigned char)p[i];
    for (int k = 0; k < 8; k++) crc = crc >> 1 ^ (crc & 1 ? 0xEDB88320u : 0);
  }
  return crc;
}

inline size_t FakeUM982::pack(const Config &c, unsigned char *p) {
  size_t n = 0;
  uint32_t v[kNumbers];
  size_t count = 0;
  for (int i = 0; i < kCells; i++) v[count++] = c.period[i / kOutputs][i % kOutputs];
  for (int i = 0; i < kPorts; i++) v[count++] = c.baud[i];
  v[count++] = (uint32_t)c.length;
  v[count++] = (uint32_t)c.tolerance;
  v[count++] = (uint32_t)c.offset;
  v[count++] = (uint32_t)c.pitch;
  memcpy(p, "UMS1", 4);
  n = 4;
  for (size_t i = 0; i < count; i++)
    for (int k = 0; k < 32; k += 8) p[n++] = (unsigned char)(v[i] >> k);
  p[n++] = c.group[0];
  p[n++] = c.group[1];
  memset(p + n, 0, sizeof c.mode);
  memcpy(p + n, c.mode, strlen(c.mode));
  n += sizeof c.mode;
  const uint32_t crc = fakeUm982Crc((const char *)p, n);
  for (int k = 0; k < 32; k += 8) p[n++] = (unsigned char)(crc >> k);
  return n;
}

inline void FakeUM982::store() {
  if (!save_) return;
  static_assert((int)kCells == (int)kPorts * (int)kOutputs, "欄の数");
  static_assert((size_t)kSaveSize <= SAVE_MAX, "保存の大きさ");
  unsigned char data[kSaveSize];
  save_(ctx_, data, pack(saved_, data));
}

inline bool FakeUM982::restore(const unsigned char *p, size_t n) {
  if (!p || n != kSaveSize || memcmp(p, "UMS1", 4) != 0) return false;
  uint32_t v[kNumbers], crc = 0;
  for (size_t i = 0; i < kNumbers; i++) {
    v[i] = 0;
    for (size_t k = 0; k < 4; k++) v[i] |= (uint32_t)p[4 + i * 4 + k] << (8 * k);
  }
  for (size_t k = 0; k < 4; k++) crc |= (uint32_t)p[n - 4 + k] << (8 * k);
  if (crc != fakeUm982Crc((const char *)p, n - 4)) return false;
  Config c = Config();
  size_t i = 0;
  for (int k = 0; k < kCells; k++, i++) {
    if (v[i] && (v[i] < 50 || v[i] > 3600000)) return false;
    c.period[k / kOutputs][k % kOutputs] = v[i];
  }
  for (int k = 0; k < kPorts; k++, i++) {
    if (!goodBaud(v[i])) return false;
    c.baud[k] = v[i];
  }
  c.length = (int32_t)v[i++];
  c.tolerance = (int32_t)v[i++];
  c.offset = (int32_t)v[i++];
  c.pitch = (int32_t)v[i++];
  c.group[0] = p[4 + 4 * kNumbers];
  c.group[1] = p[4 + 4 * kNumbers + 1];
  memcpy(c.mode, p + 4 + 4 * kNumbers + 2, kModeMax); // 最後の1文字は0のまま
  saved_ = c;
  restored_ = true;
  return true;
}

// ---- 値 ----

inline uint32_t FakeUM982::draw() { // xorshift32
  seed_ ^= seed_ << 13;
  seed_ ^= seed_ >> 17;
  seed_ ^= seed_ << 5;
  return seed_;
}

inline float FakeUM982::normal() { // 平均0，σが1．±4.3を超えない
  float sum = -3;
  for (int i = 0; i < 6; i++) sum += uniform();
  return sum * 1.41421356f;
}

inline void FakeUM982::moveDrift() { // 時定数10秒でゆっくり変わる
  const float keep = expf(-(float)(clock_ - driftTime_) / 10000.0f), add = sqrtf(1 - keep * keep);
  driftTime_ = clock_;
  for (int i = 0; i < 3; i++) drift_[i] = drift_[i] * keep + normal() * add;
}

// GGAの測位の種類．10秒の途切れで単独測位に戻るのは，試験を短くするための簡略化
inline int FakeUM982::quality() const {
  if (scn_ == kNoAnt) return 0;
  if (!corrected_ || clock_ - lastFrame_ >= kLostMs) return 1;
  const uint64_t held = lastFrame_ - firstFrame_;
  return held >= kFixMs ? 4 : held >= kFloatMs ? 5 : 1;
}

inline bool FakeUM982::seen(const Satellite &s, bool sub) const {
  if (!sub) return scn_ != kNoAnt;
  return scn_ != kNoSlave && (scn_ != kWeak || s.elevation > 30);
}

// 受信強度[dB-Hz]．低い衛星ほど弱い．副は1 dB低い．WEAKの副はさらに14 dB低い
inline float FakeUM982::strength(const Satellite &s, bool sub) {
  float v = 31 + 18 * sinf(s.elevation * 0.01745329f) + s.extra + 0.5f * normal();
  if (sub) v -= scn_ == kWeak ? 15 : 1;
  return v;
}

// ---- 1行を作る ----

inline void FakeUM982::number(uint64_t v, int width) {
  char digits[20];
  int n = 0;
  do { digits[n++] = (char)('0' + v % 10); v /= 10; } while (v);
  while (width-- > n) put('0');
  while (n) put(digits[--n]);
}

inline void FakeUM982::fixed(double v, int digits) {
  uint64_t scale = 1;
  for (int i = 0; i < digits; i++) scale *= 10;
  const uint64_t x = (uint64_t)((v < 0 ? -v : v) * (double)scale + 0.5);
  if (v < 0 && x) put('-');
  number(x / scale);
  if (!digits) return;
  put('.');
  number(x % scale, digits);
}

inline void FakeUM982::trimmed(int32_t v, int32_t unit) {
  if (v < 0) { put('-'); v = -v; }
  number((uint64_t)(v / unit));
  int32_t rest = v % unit;
  if (rest) put('.');
  while (rest) {
    unit /= 10;
    put((char)('0' + rest / unit));
    rest %= unit;
  }
}

inline void FakeUM982::utcTime() { // hhmmss.ss
  const uint32_t ms = (uint32_t)((kStart + clock_) % 86400000);
  number(ms / 3600000, 2);
  number(ms / 60000 % 60, 2);
  number(ms / 1000 % 60, 2);
  put('.');
  if (ms % 10) number(ms % 1000, 3);
  else number(ms % 1000 / 10, 2);
}

// Unicoreのヘッダ．時刻はGPS時刻
inline void FakeUM982::header(const char *name) {
  const uint64_t gps = kStart + clock_ - 315964800000ULL + kLeap * 1000;
  put('#');
  put(name);
  put(",89,GPS,FINE,");
  number(gps / 604800000);
  put(',');
  number(gps % 604800000);
  put(",0,0,");
  number(kLeap);
  put(",11;");
}

inline void FakeUM982::endXor(size_t from) {
  unsigned char x = 0;
  for (size_t i = from; i < txn_; i++) x ^= (unsigned char)tx_[i];
  put('*');
  put("0123456789ABCDEF"[x >> 4]);
  put("0123456789ABCDEF"[x & 15]);
  finish();
}

inline void FakeUM982::endCrc() {
  const uint32_t crc = fakeUm982Crc(tx_ + 1, txn_ - 1);
  put('*');
  for (int k = 28; k >= 0; k -= 4) put("0123456789abcdef"[crc >> k & 15]);
  finish();
}

inline void FakeUM982::finish() {
  if (periodic_ && scn_ == kGarbage) {
    for (size_t i = 0; i < txn_; i++) {
      if (draw() % 100 >= 3) continue;
      const char c = (char)('!' + draw() % 94);
      tx_[i] = c != tx_[i] ? c : c == '~' ? '!' : (char)(c + 1);
    }
  }
  tx_[txn_++] = '\r'; // put()が2文字ぶん残している
  tx_[txn_++] = '\n';
  const size_t n = txn_;
  txn_ = 0;
  out_(ctx_, (const unsigned char *)tx_, n);
}

// 命令への返事．textがNULLなら，知らない命令への返事
inline void FakeUM982::reply(const char *text) {
  put("$command,");
  put(line_);
  put(",response: ");
  if (text) {
    put(text);
  } else {
    put("PARSING FAILD NO MATCHING FUNC  ");
    for (const char *p = line_; *p; p++) put(*p >= 'a' && *p <= 'z' ? (char)(*p - 32) : *p);
  }
  endXor(0);
}

inline void FakeUM982::configLine(const char *item) {
  put("$CONFIG,");
  put(item);
  put(",CONFIG ");
  put(item);
  put(' ');
}

// ---- 周期の出力 ----

inline void FakeUM982::write(int output) {
  periodic_ = true;
  switch (output) {
    case kGga: gga(); break;
    case kRmc: rmc(); break;
    case kGst: gst(); break;
    case kHeading: heading(); break;
    case kGsv: gsv(false); break;
    case kGsvh: gsv(true); break;
    case kAgc: agc(); break;
    case kJam: jam(); break;
  }
  periodic_ = false;
}

// 位置のσ[m]．北，東，上
inline const float *fakeUm982Sigma(int quality) {
  static const float single[3] = {0.60f, 0.50f, 1.10f}, floating[3] = {0.15f, 0.12f, 0.25f}, fix[3] = {0.008f, 0.007f, 0.015f};
  return quality == 4 ? fix : quality == 5 ? floating : single;
}

inline void FakeUM982::position(double &lat, double &lon, double &alt) const {
  const float *sigma = fakeUm982Sigma(quality());
  lat = 35.2952 + (double)(drift_[0] * sigma[0]) / 110946.0; // この緯度での1°の長さ[m]
  lon = 136.2461 + (double)(drift_[1] * sigma[1]) / 90959.1;
  alt = 86.4 + (double)(drift_[2] * sigma[2]);
}

inline void FakeUM982::coordinates(double lat, double lon) { // ddmm.mmmmmmmm,N,dddmm.mmmmmmmm,E
  const uint64_t degree = 6000000000ULL; // 1° ＝ 60分．分の1e-8を1とする
  const uint64_t a = (uint64_t)(lat * (double)degree + 0.5), b = (uint64_t)(lon * (double)degree + 0.5);
  number(a / degree, 2);
  number(a % degree / 100000000, 2);
  put('.');
  number(a % 100000000, 8);
  put(",N,");
  number(b / degree, 3);
  number(b % degree / 100000000, 2);
  put('.');
  number(b % 100000000, 8);
  put(",E");
}

inline void FakeUM982::gga() {
  const int q = quality();
  put("$GNGGA,");
  utcTime();
  if (!q) { // 測位前の形
    put(",,,,,0,00,9999.0,,,,,,");
    endXor(1);
    return;
  }
  double lat, lon, alt;
  position(lat, lon, alt);
  put(',');
  coordinates(lat, lon);
  put(',');
  number((uint64_t)q);
  put(',');
  int used = 0; // 仰角10°以上
  for (int i = 0; i < kSatellites; i++) used += satellite(i).elevation >= 10;
  number((uint64_t)used, 2);
  put(",0.6,");
  fixed(alt, 4);
  put(",M,37.1000,M,");
  if (q > 1) fixed((double)(clock_ - lastFrame_) / 1000, 1);
  put(',');
  if (q > 1 && station_ >= 0) number((uint64_t)station_, 4);
  endXor(1);
}

inline void FakeUM982::rmc() {
  const int q = quality();
  put("$GNRMC,");
  utcTime();
  if (q) {
    double lat, lon, alt;
    position(lat, lon, alt);
    put(",A,");
    coordinates(lat, lon);
    put(',');
    fixed(fabsf(normal()) * 0.02f, 3); // 止まっているので，速さは雑音だけ．進路は空
    put(",,");
  } else {
    put(",V,,,,,,,");
  }
  // 日付．1970年からの日数を年月日に直す
  const uint32_t days = (uint32_t)((kStart + clock_) / 86400000) + 719468; // 0000年3月1日から
  const uint32_t era = days / 146097, day = days % 146097;
  const uint32_t year = (day - day / 1460 + day / 36524 - day / 146096) / 365;
  const uint32_t rest = day - (365 * year + year / 4 - year / 100), m = (5 * rest + 2) / 153;
  const uint32_t month = m < 10 ? m + 3 : m - 9;
  number(rest - (153 * m + 2) / 5 + 1, 2);
  number(month, 2);
  number((year + era * 400 + (month <= 2)) % 100, 2);
  put(",,,");
  put(q == 4 ? 'R' : q == 5 ? 'F' : q ? 'A' : 'N');
  put(",V");
  endXor(1);
}

inline void FakeUM982::gst() { // 測位なしのとき値を空にするのは推測．2番目（RMS）の値も推測
  const int q = quality();
  put("$GNGST,");
  utcTime();
  if (q) {
    const float *sigma = fakeUm982Sigma(q);
    put(",0.60,");
    fixed(sigma[0], 3); // 長軸．南北の方が大きいので，向きは0°
    put(',');
    fixed(sigma[1], 3);
    put(",0.0");
    for (int i = 0; i < 3; i++) {
      put(',');
      fixed(sigma[i], 3);
    }
  } else {
    put(",,,,,,,");
  }
  endXor(1);
}

// 衛星系ごとに，4機ずつの組．信号はL1だけ．信号IDは，GPSの例が1，Galileoの7はNMEAの表からの推測
inline void FakeUM982::gsv(bool sub) {
  for (int from = 0, to; from < kSatellites; from = to) {
    const char *system = satellite(from).system;
    int count = 0;
    for (to = from; to < kSatellites && same(satellite(to).system, system); to++) count += seen(satellite(to), sub);
    const int groups = count ? (count + 3) / 4 : 1;
    int next = from;
    for (int group = 1; group <= groups; group++) {
      put('$');
      put(system);
      put(sub ? "GSVH," : "GSV,");
      number((uint64_t)groups);
      put(',');
      number((uint64_t)group);
      put(',');
      number((uint64_t)count, 2);
      for (int filled = 0; next < to && filled < 4; next++) {
        const Satellite &s = satellite(next);
        if (!seen(s, sub)) continue;
        filled++;
        put(',');
        number(s.id, 2);
        put(',');
        number(s.elevation, 2);
        put(',');
        number(s.azimuth, 3);
        put(',');
        number((uint64_t)(strength(s, sub) + 0.5f), 2);
      }
      put(same(system, "GA") ? ",7" : ",1");
      endXor(1);
    }
  }
}

inline void FakeUM982::heading() {
  header("UNIHEADINGA");
  if (scn_ == kNoSlave || scn_ == kNoAnt) { // 6番目までは実例の形．その先は推測
    put("INSUFFICIENT_OBS,NONE,0.0000,0.0000,0.0000,0.0000,0.0000,0.0000,\"\",0,0,0,0,0,00,0,0");
    endCrc();
    return;
  }
  const bool weak = scn_ == kWeak;
  const uint32_t ms = (uint32_t)((kStart + clock_) % 86400000);
  const double turn = 6.283185307179586;
  const float sigma = weak ? 1.8f : 0.2f; // 0.5 mで0.2°は，横に約2 mm
  double angle = 20 + 40 * sin(turn * (ms % 90000) / 90000) + (double)(sigma * normal()) + cur_.offset / 1e4;
  double pitch = 3 + 5 * sin(turn * (ms % 60000) / 60000) + (double)(2 * sigma * normal()) + cur_.pitch / 1e4;
  // WEAKの4.5 cmのずれは，雑音の分（最大1.3 cm）を引いても3 cmを超える
  const double length = weak ? 0.455 + 0.003 * (double)normal() : 0.5 + 0.0015 * (double)normal();
  while (angle < 0) angle += 360;
  const uint32_t rounded = (uint32_t)(angle * 1e4 + 0.5) % 3600000; // 360.0000とは出さない
  if (pitch > 90) pitch = 90;
  if (pitch < -90) pitch = -90;
  int common = 0, used = 0, second = 0; // 両方で受けている数，そのうち仰角15°以上，GLONASSを除いた数
  for (int i = 0; i < kSatellites; i++) {
    const Satellite &s = satellite(i);
    if (!seen(s, true)) continue;
    common++;
    if (s.elevation < 15) continue;
    used++;
    second += !same(s.system, "GL");
  }
  const float wobble = 1 + 0.05f * normal(); // 0.78から1.22
  put("SOL_COMPUTED,");
  put(weak ? "L1_FLOAT," : "NARROW_INT,"); // L1_FLOATの綴りは推測
  fixed(length, 4);
  put(',');
  fixed(rounded / 1e4, 4);
  put(',');
  fixed(pitch, 4);
  put(",0.0000,");
  fixed(sigma * wobble, 4);
  put(',');
  fixed(2 * sigma * wobble, 4);
  put(",\"999\",");
  number((uint64_t)common); // 4つの数の意味は推測
  put(',');
  number((uint64_t)used);
  put(',');
  number((uint64_t)used);
  put(',');
  number((uint64_t)second);
  put(",3,01,3,f3");
  endCrc();
}

// 増幅度．つながっていないアンテナの−1は推測（110くらいまで上がるという資料もある）
inline void FakeUM982::agc() {
  static const uint8_t first[3] = {41, 39, 44}, second[3] = {42, 40, 44}, weak[3] = {63, 61, 66};
  header("AGCA");
  for (int ant = 0; ant < 2; ant++) {
    const bool none = scn_ == (ant ? kNoSlave : kNoAnt);
    const uint8_t *base = !ant ? first : scn_ == kWeak ? weak : second;
    for (int i = 0; i < 3; i++) {
      if (none) put("-1");
      else number((uint64_t)(base[i] + normal() + 0.5f));
      put(',');
    }
    put(ant ? "-1,-1" : "-1,-1,");
  }
  endCrc();
}

// 妨害電波．欄の並びはdocs/UM982.md（原文は未確認）．測位の種類は，SINGLEのほかは推測
inline void FakeUM982::jam() {
  static const uint8_t base[3] = {22, 18, 25};
  const int q = quality();
  header("FREQJAMSTATUSA");
  put(q == 4 ? "NARROW_INT" : q == 5 ? "NARROW_FLOAT" : q ? "SINGLE" : "NONE");
  for (int i = 0; i < 3; i++) {
    put(',');
    number((uint64_t)(base[i] + 2 * normal() + 0.5f));
    put(",0");
  }
  put(",0,0");
  endCrc();
}
