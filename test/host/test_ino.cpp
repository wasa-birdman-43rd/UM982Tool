// fake_um982.ino の試験．Arduinoの代わり（Arduino.h，Preferences.h）を使ってPCで動かす．
// 本物のESPでの動きは，これでは確かめられない．
#include <cstdio>

#include "Arduino.h"

uint32_t boardTime = 0;
bool boardButton = false;
HardwareSerial Serial0;
void wait(double ms) {
  boardTime += (uint32_t)ms;
  Serial0.step(ms);
}

#include "fake_um982.ino"

static int failures = 0;
#define CHECK(ok) check((ok), __LINE__, #ok)
static void check(bool ok, int line, const char *text) {
  if (ok) return;
  failures++;
  printf("%d行目：%s\n", line, text);
}

static void run(uint32_t ms) {
  for (const uint32_t start = boardTime; boardTime - start < ms;) loop();
}
static std::string take() { // 送った文字全部
  std::string s;
  for (const auto &x : Serial0.sent) s += x.second;
  Serial0.sent.clear();
  return s;
}
static std::string ask(const std::string &command) {
  Serial0.incoming += command + "\r\n";
  run(300);
  return take();
}
static bool has(const std::string &s, const std::string &part) { return s.find(part) != std::string::npos; }

int main() {
  setup();
  run(5000);
  CHECK(Serial0.sent.empty() && Serial0.baud == 115200);
  CHECK(ask("MODE").compare(0, 32, "$command,MODE,response: OK*5D\r\n#") == 0);

  // OKは前の速度，次の返事は新しい速度
  Serial0.incoming = "CONFIG COM1 230400\r\nMODE\r\n";
  run(100);
  CHECK(Serial0.sent.size() == 3 && Serial0.sent[0].first == 115200 && Serial0.sent[1].first == 230400 && Serial0.baud == 230400);
  take();

  // 保存していないので，RESETで115200に戻ってから1行出る
  Serial0.incoming = "RESET\r\n";
  run(2100);
  CHECK(Serial0.sent.size() == 2 && Serial0.sent[0].first == 230400 && Serial0.sent[1].first == 115200);
  CHECK(has(take(), "$devicename,COM1*67\r\n"));

  // 電源を入れ直しても，保存したものは残る
  ask("GPGGA 0.2");
  ask("CONFIG COM1 460800");
  Serial0.baud = 460800;
  ask("SAVECONFIG");
  ask("UNLOG");
  setup();
  CHECK(Serial0.baud == 460800);
  run(1001); // 起動から1.0秒の分まで
  CHECK(Serial0.sent.size() == 5 && has(take(), "$GNGGA,"));
  Preferences::flash()["config"][20] ^= 1; // 壊れていたら工場出荷
  setup();
  run(1000);
  CHECK(Serial0.baud == 115200 && Serial0.sent.empty());

  // ボタン．30 msより短い揺れは無視し，押しっぱなしでも1つだけ進む
  const auto state = [] { return std::string(fake.scenario()); };
  const auto push = [](bool down, uint32_t ms) { boardButton = down; run(ms); };
  for (int i = 0; i < 20; i++) { push(true, 10); push(false, 10); }
  run(100);
  CHECK(state() == "OK");
  for (int i = 0; i < 5; i++) { push(true, 5); push(false, 5); }
  push(true, 3000);
  CHECK(state() == "WEAK");
  for (int i = 0; i < 5; i++) { push(false, 5); push(true, 5); }
  push(false, 1000);
  CHECK(state() == "WEAK");
  for (const char *name : {"NOSLAVE", "NOANT", "GARBAGE", "CUT", "MUTE", "OK"}) {
    push(true, 50);
    push(false, 50);
    CHECK(state() == name);
  }

  // 速度が足りなくても，命令が効く．捨てるのは行ごとで，半分の行は出さない
  for (const char *c : {"GPGGA 0.05", "UNIHEADINGA 0.05", "GPGSV 0.05", "GPGSVH 0.05"}) ask(c);
  ask("CONFIG COM1 9600");
  uint32_t longest = 0; // 周期の出力のために，送信バッファが空くのを待たない
  for (const uint32_t start = boardTime; boardTime - start < 60000;) {
    const uint32_t before = boardTime;
    loop();
    if (boardTime - before > longest) longest = boardTime - before;
  }
  CHECK(longest <= 2);
  size_t bytes = 0;
  for (const auto &x : Serial0.sent) {
    bytes += x.second.size();
    CHECK(x.second.size() > 10 && x.second.compare(x.second.size() - 2, 2, "\r\n") == 0);
  }
  CHECK(bytes > 50000 && bytes < 65000); // 毎秒960文字まで
  take();
  for (int i = 0; i < 10; i++) { // 途中で切れた枠のあとの命令は，200 ms待ってから受ける．そのときも返事は捨てない
    Serial0.incoming = std::string("\xD3\0\x10", 3) + "MODE\r\n";
    run(1000);
    const std::string s = take();
    CHECK(has(s, "$command,MODE,response: OK*5D\r\n") && has(s, "#MODE,"));
  }
  const uint32_t before = boardTime;
  Serial0.incoming = "UNLOG\r\n";
  while (!has(take(), "$command,UNLOG,response: OK*01") && boardTime - before < 10000) loop();
  CHECK(boardTime - before < 1000); // 返事が送信バッファに入るまで．4 KBが出ていくのに，このあと約4秒かかる
  run(6000);
  take();
  run(5000);
  CHECK(Serial0.sent.empty());
  CHECK(!Serial0.garbled); // 速度は，送り終えてから変える

  printf(failures ? "失敗 %d件\n" : "全部合格\n", failures);
  return failures ? 1 : 0;
}
