// 試験用の代わり．fake_um982.ino をPCで動かすために，使う分だけをまねる．ESPのコンパイルには使わない．
#pragma once
#include <stddef.h>
#include <stdint.h>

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

// 送る速さだけは，本物らしくする．バッファがいっぱいなら，write()は空くまで待つ
struct HardwareSerial {
  unsigned long baud = 0;
  size_t room = 128;
  double waiting = 0;                                      // まだ送っていない文字
  std::string incoming;                                    // PCから届いた文字
  std::vector<std::pair<unsigned long, std::string>> sent; // 速度と，送った文字
  size_t setRxBufferSize(size_t n) { return n; }
  size_t setTxBufferSize(size_t n) { return room = n; }
  void begin(unsigned long speed) { baud = speed; }
  void updateBaudRate(unsigned long speed) { baud = speed; }
  void flush() { while (waiting > 0) wait(1); }
  int available() { return (int)incoming.size(); }
  int availableForWrite() { return (int)(room - (size_t)waiting); }
  size_t read(uint8_t *p, size_t n) {
    n = incoming.copy((char *)p, n);
    incoming.erase(0, n);
    return n;
  }
  size_t write(const uint8_t *p, size_t n) {
    while (waiting + (double)n > (double)room) wait(1);
    waiting += (double)n;
    sent.emplace_back(baud, std::string((const char *)p, n));
    return n;
  }
};
extern HardwareSerial Serial0;
