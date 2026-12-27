// 擬似UM982（ESP32，ESP32-S3）．UM982のふりをする偽物．使い方は firmware/README.md
//
// 通信はUART0．S3の基板では「UART」側の端子につなぐ．S3内蔵のUSBは，速度に関係なくつながってしまうので使わない．
// 「USB CDC On Boot」の設定によらず，いつもUART0を使うように，SerialではなくSerial0と書く．
// BOOTボタン（GPIO0）を押すと，次の状態へ進む．
//
// RAMの見積もり：本体 約2.3 KB，UARTの受信と送信のバッファ 4 KBずつ（ヒープ．起動のときに1回だけ）．
// スタックは loopTask の8 KBのうち，本体が約1 KB，読み取りのバッファが256バイト（起動のときだけ512）．
#include <Arduino.h>
#include <Preferences.h>

#include "fake_um982.h"

static const int kButton = 0;
static const uint32_t kBounce = 30; // ms．これより短い変化は，チャタリングとみなす
static const size_t kRxSize = 4096;
static const size_t kTxSize = 4096; // 1秒おきの出力は，約2.2 KBと，1行ごとの見出し28バイトがまとまって入る
static const int kFifo = 128;       // UARTのFIFO．送信バッファの空きが0のとき，availableForWrite()はこちらの空きを返す

static FakeUM982 fake;
static Preferences memory; // 不揮発メモリ．SAVECONFIGの中身を，電源を切っても残す
static uint32_t uartSpeed = 0; // 今のUARTの速度

// CONFIG COM1 やRESETで変わった速度に合わせる．前の速度で出した行を，送り終えてから変える
static void followBaud() {
  if (fake.baud() == uartSpeed) return;
  Serial0.flush();
  uartSpeed = fake.baud();
  Serial0.updateBaudRate(uartSpeed);
}

static void sendLine(void *, const unsigned char *p, size_t n) {
  followBaud();
  // 速度が足りないときは，周期の出力を行ごと捨てる．待つと遅れがたまり，UNLOGも効かなくなるため
  if (fake.periodic() && Serial0.availableForWrite() < (int)n + kFifo) return;
  Serial0.write(p, n);
}

static void saveConfig(void *, const unsigned char *p, size_t n) { memory.putBytes("config", p, n); }

// 押したときに1回だけtrue
static bool pressed() {
  static bool last = false, stable = false;
  static uint32_t since = 0;
  const uint32_t now = millis();
  const bool down = digitalRead(kButton) == LOW;
  if (down != last) {
    last = down;
    since = now;
  }
  if (down == stable || now - since < kBounce) return false;
  stable = down;
  return down;
}

void setup() {
  pinMode(kButton, INPUT_PULLUP);
  memory.begin("um982", false);
  unsigned char data[FakeUM982::SAVE_MAX];
  const size_t n = memory.isKey("config") ? memory.getBytesLength("config") : 0;
  if (n > 0 && n <= sizeof data && memory.getBytes("config", data, n) == n) fake.restore(data, n);
  fake.begin(sendLine, NULL, millis(), 115200, saveConfig);
  uartSpeed = fake.baud();
  Serial0.setRxBufferSize(kRxSize); // begin()の前に呼ぶ決まり
  Serial0.setTxBufferSize(kTxSize);
  Serial0.begin(uartSpeed);
}

void loop() {
  fake.tick(millis());
  unsigned char data[256];
  const int ready = Serial0.available();
  if (ready > 0) {
    const size_t n = Serial0.read(data, ready < (int)sizeof data ? (size_t)ready : sizeof data);
    fake.input(data, n, millis());
  }
  followBaud();
  if (pressed()) fake.nextScenario();
  delay(1);
}
