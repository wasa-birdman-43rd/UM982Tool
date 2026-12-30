// 試験用の代わり．不揮発メモリ（ESP32のPreferences）をまねる．ESPのコンパイルには使わない．
#pragma once
#include <map>
#include <string>

struct Preferences {
  static std::map<std::string, std::string> &flash() { static std::map<std::string, std::string> all; return all; } // 電源を切っても残る
  bool begin(const char *, bool = false) { return true; }
  bool isKey(const char *key) { return flash().count(key) > 0; }
  size_t getBytesLength(const char *key) { return isKey(key) ? flash()[key].size() : 0; }
  size_t getBytes(const char *key, void *p, size_t n) { return isKey(key) ? flash()[key].copy((char *)p, n) : 0; }
  size_t putBytes(const char *key, const void *p, size_t n) { flash()[key].assign((const char *)p, n); return n; }
};
