// 擬似UM982の本体．ESPとPCの両方で使う．約束は docs/CONTRACT.md の第11節．
// Arduinoの機能，new，標準入出力，システムの時計を使わない．C++11．
// 宣言だけ．中身は担当Cが作る．
#pragma once
#include <stddef.h>
#include <stdint.h>

class FakeUM982 {
public:
  // 出力を渡す関数．pは呼んでいる間だけ有効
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
  uint32_t baud() const;

  // 次の状態へ．OK，WEAK，NOSLAVE，NOANT，GARBAGE，CUT，MUTE の順に回る
  void nextScenario();

  // 今の状態の名前．上の7つのどれか
  const char *scenario() const;
};
