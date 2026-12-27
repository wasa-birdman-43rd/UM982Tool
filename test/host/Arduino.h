// 試験用の代わり．fake_um982.ino をPCで動かすために，使う分だけをまねる．ESPのコンパイルには使わない．
#pragma once
#include <stddef.h>
#include <stdint.h>

#include <deque>
#include <string>
#include <utility>
#include <vector>

// 名前がぶつかると困る，本物のマクロ
#define PI 3.1415926535897932384626433832795
#define LOW 0x0
#define HIGH 0x1
#define INPUT_PULLUP 0x05
#define word(...) makeWord(__VA_ARGS__)
#define bit(b) (1UL << (b))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define lowByte(w) ((uint8_t)((w)&0xff))
#define highByte(w) ((uint8_t)((w) >> 8))
#define sq(x) ((x) * (x))
#define constrain(amt, low, high) ((amt) < (low) ? (low) : ((amt) > (high) ? (high) : (amt)))
#define radians(deg) ((deg)*DEG_TO_RAD)
#define degrees(rad) ((rad)*RAD_TO_DEG)

extern uint32_t boardTime; // ms
extern bool boardButton;   // 押しているか
void wait(double ms);      // 時計を進める

inline unsigned long millis() { return boardTime; }
inline void delay(uint32_t ms) { wait(ms); }
inline void pinMode(uint8_t, uint8_t) {}
inline int digitalRead(uint8_t) { return boardButton ? LOW : HIGH; }

// 送る側だけは，本物の作りをまねる（コア3.3.13のesp32-hal-uart.cと，ESP-IDF 5.5のuart.cを読んで書いた）．
// 送信バッファの先に，128文字のFIFOがある．バッファは，1行ごとに28文字ぶんの見出しも使う．空きが足りなければ，write()は待つ
struct HardwareSerial {
  struct Line { int left, cost; };
  unsigned long baud = 0;
  int size = 0, used = 0;                                  // 送信バッファの大きさと，使っている量
  double fifo = 0;                                         // FIFOに残っている文字数
  std::deque<Line> queue;                                  // FIFOへ移していない行
  bool garbled = false;                                    // 送り終える前に速度を変えた
  std::string incoming;                                    // PCから届いた文字
  std::vector<std::pair<unsigned long, std::string>> sent; // 速度と，送った文字
  void refill() {
    while (fifo <= 127 && !queue.empty()) {
      Line &line = queue.front();
      const int n = line.left < 128 - (int)fifo ? line.left : 128 - (int)fifo;
      fifo += n;
      if (line.left -= n) break;
      used -= line.cost;
      queue.pop_front();
    }
  }
  void step(double ms) { // 1文字は10ビット．残りが10文字になるまで，FIFOは足されない
    fifo -= ms * (double)baud / 10000;
    if (fifo < 0) fifo = 0;
    if (fifo <= 10) refill();
  }
  size_t setRxBufferSize(size_t n) { return n; }
  size_t setTxBufferSize(size_t n) { size = (int)n; return n; }
  void begin(unsigned long speed) { baud = speed; }
  void updateBaudRate(unsigned long speed) { garbled = garbled || fifo > 0 || !queue.empty(); baud = speed; }
  void flush() { while (fifo > 0 || !queue.empty()) wait(1); }
  int available() { return (int)incoming.size(); }
  int availableForWrite() { // バッファの空きが0なら，0ではなくFIFOの空きを返す
    const int room = size - used - 28;
    return room > 0 ? room : 128 - (int)fifo;
  }
  size_t read(uint8_t *p, size_t n) {
    n = incoming.copy((char *)p, n);
    incoming.erase(0, n);
    return n;
  }
  size_t write(const uint8_t *p, size_t n) {
    const Line line = {(int)n, (int)n + 28};
    while (used + line.cost > size) wait(1);
    used += line.cost;
    queue.push_back(line);
    if (fifo <= 10) refill();
    sent.emplace_back(baud, std::string((const char *)p, n));
    return n;
  }
};
extern HardwareSerial Serial0;
