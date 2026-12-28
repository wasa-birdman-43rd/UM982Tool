// 擬似UM982の本体の試験．検査の値，時刻，真値は，本体とは別にここで計算する．
// 期待する行は，docs/UM982.md の例か，手で計算したもの．
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <random>
#include <set>
#include <string>
#include <vector>

#include "fake_um982.h"

using std::string;
using Lines = std::vector<string>;

static int failures = 0;
#define CHECK(ok, ...) check((ok), __LINE__, #ok, ##__VA_ARGS__)
static void check(bool ok, int line, const char *text, const string &more = "") {
  if (ok) return;
  if (++failures <= 40) printf("%d行目：%s  %s\n", line, text, more.c_str());
}
static void equal(const string &got, const string &want, int line) { check(got == want, line, "同じはず", "\n  期待 " + want + "\n  結果 " + got); }
#define EQUAL(got, want) equal((got), (want), __LINE__)

// ---- 検査の計算 ----

static string xorSum(const string &s) {
  unsigned x = 0;
  for (unsigned char c : s) x ^= c;
  char out[3];
  snprintf(out, sizeof out, "%02X", x);
  return out;
}
static string crc32(const string &s) { // 表を使う．本体は1ビットずつ
  static uint32_t table[256];
  if (!table[1])
    for (uint32_t i = 0; i < 256; i++) {
      uint32_t c = i;
      for (int k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
      table[i] = c;
    }
  uint32_t crc = 0;
  for (unsigned char c : s) crc = table[(crc ^ c) & 255] ^ (crc >> 8);
  char out[9];
  snprintf(out, sizeof out, "%08x", crc);
  return out;
}
static string reply(const string &s) { return s + "*" + xorSum(s); } // 先頭の文字も含める
static string okay(const string &command) { return reply("$command," + command + ",response: OK"); }

// 周期の出力の1行が正しいか
static bool valid(const string &line) {
  const size_t star = line.rfind('*');
  if (line.empty() || star == string::npos) return false;
  const string body = line.substr(1, star - 1), sum = line.substr(star + 1);
  return line[0] == '$' ? sum == xorSum(body) : line[0] == '#' && sum == crc32(body);
}

// ---- RTCM ----

static string frame(const string &body) {
  string s = "\xD3";
  s += (char)(body.size() >> 8);
  s += (char)(body.size() & 255);
  s += body;
  uint32_t crc = 0;
  for (unsigned char c : s) { // CRC-24Q．割り算の形．本体とは書き方を変えてある
    for (int k = 7; k >= 0; k--) {
      const uint32_t top = (crc >> 23 ^ (uint32_t)(c >> k)) & 1;
      crc = (crc << 1 & 0xFFFFFF) ^ (top ? 0x864CFBu : 0);
    }
  }
  for (int k = 16; k >= 0; k -= 8) s += (char)(crc >> k & 255);
  return s;
}
static string rtcm(int type, size_t extra = 20, int station = 0) {
  string body(3 + extra, '\0');
  body[0] = (char)(type >> 4);
  body[1] = (char)((type & 15) << 4 | station >> 8);
  body[2] = (char)(station & 255);
  return frame(body);
}
// RTCMの規格の1005の例．基準局2003
static const string STATION("\xD3\x00\x13\x3E\xD7\xD3\x02\x02\x98\x0E\xDE\xEF\x34\xB4\xBD\x62\xAC\x09\x41\x98\x6F\x33\x36\x0B\x98", 25);

// ---- 動かす道具 ----

struct Rig {
  FakeUM982 fake;
  uint32_t now;
  Lines lines;
  std::vector<uint32_t> times;  // 行が出た時刻
  std::vector<uint32_t> speeds; // そのときの baud()
  std::vector<string> saved;

  static void out(void *ctx, const unsigned char *p, size_t n) {
    Rig &r = *(Rig *)ctx;
    const string s((const char *)p, n);
    // 1回に1行，CRLFつき
    CHECK(n > 2 && s.substr(n - 2) == "\r\n" && s.find_first_of("\r\n") == n - 2, s);
    r.lines.push_back(s.substr(0, n - 2));
    r.times.push_back(r.now);
    r.speeds.push_back(r.fake.baud());
  }
  static void save(void *ctx, const unsigned char *p, size_t n) {
    CHECK(n <= FakeUM982::SAVE_MAX);
    ((Rig *)ctx)->saved.push_back(string((const char *)p, n));
  }
  explicit Rig(uint32_t start = 1000, const string &before = "", uint32_t baud = 115200, bool keep = true) : now(start) {
    if (!before.empty()) CHECK(fake.restore((const unsigned char *)before.data(), before.size()));
    fake.begin(out, this, now, baud, keep ? save : NULL);
  }
  Rig(const Rig &) = delete;
  void bytes(const string &s) { fake.input((const unsigned char *)s.data(), s.size(), now); }
  void run(uint32_t ms, uint32_t step = 10) {
    for (uint32_t left = ms; left;) {
      const uint32_t d = left < step ? left : step;
      now += d;
      left -= d;
      fake.tick(now);
    }
  }
  Lines take() {
    Lines l;
    l.swap(lines);
    times.clear();
    speeds.clear();
    return l;
  }
  // 命令を1つ送って，その場の返事を返す
  Lines ask(const string &command) {
    take();
    bytes(command + "\r\n");
    return take();
  }
};

static string join(const Lines &l) {
  string s;
  for (const string &x : l) s += x + "|";
  return s;
}
static std::vector<string> cut(const string &s, char mark = ',') {
  std::vector<string> out(1);
  for (char c : s)
    if (c == mark) out.push_back("");
    else out.back() += c;
  return out;
}
// 中身の欄．$ならコンマで区切った全部，#なら;のあと
static std::vector<string> fields(const string &line) {
  const size_t from = line.find(';'), star = line.rfind('*');
  return cut(line.substr(from == string::npos ? 1 : from + 1, star - (from == string::npos ? 1 : from + 1)));
}
// 名前がnameで終わる行．GSVで，GSVHは拾わない
static Lines only(const Lines &all, const string &name) {
  Lines l;
  for (const string &s : all) {
    const size_t comma = s.find(',');
    if (comma != string::npos && comma >= name.size() && s.compare(comma - name.size(), name.size(), name) == 0) l.push_back(s);
  }
  return l;
}
static long gpsMs(const string &unicore) { return atol(cut(unicore)[5].c_str()); }
static double utcSeconds(const string &nmea) {
  const string t = cut(nmea)[1];
  return atoi(t.substr(0, 2).c_str()) * 3600 + atoi(t.substr(2, 2).c_str()) * 60 + atof(t.substr(4).c_str());
}
static double degrees(const string &v) { // ddmm.mmmm
  const double x = atof(v.c_str()), d = floor(x / 100);
  return d + (x - d * 100) / 60;
}

struct Sat { int elevation, azimuth, strength; };
static std::map<string, Sat> satellites(const Lines &all, const string &name) {
  std::map<string, Sat> out;
  for (const string &line : only(all, name)) {
    const std::vector<string> f = fields(line);
    CHECK(f.size() % 4 == 1, line); // 名前，数3つ，4つずつ，信号ID
    for (size_t i = 4; i + 4 < f.size(); i += 4)
      out[line.substr(1, 2) + f[i]] = {atoi(f[i + 1].c_str()), atoi(f[i + 2].c_str()), atoi(f[i + 3].c_str())};
  }
  return out;
}
static double average(const std::map<string, Sat> &all) {
  double sum = 0;
  for (const auto &s : all) sum += s.second.strength;
  return all.empty() ? 0 : sum / (double)all.size();
}

static const char *const BASIC[] = {"GPGGA 0.2", "GPRMC 1", "GPGST 1", "UNIHEADINGA 0.1", "GPGSV 1", "GPGSVH 1", "AGCA 1", "FREQJAMSTATUSA 1"};
static void basic(Rig &r) {
  for (const char *c : BASIC) EQUAL(join(r.ask(c)), okay(c) + "|");
}

// ---- 試験 ----

static void testSums() { // この試験の計算が，資料の実例と合うか
  CHECK(valid("#UNIHEADINGA,89,GPS,FINE,2251,168052600,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.3718,67.0255,-0.7974,0.0000,0.8065,3.3818,\"999\",31,21,21,18,3,01,3,f3*ece5bb07"));
  CHECK(valid("$GPGSV,2,1,08,03,29,287,33,04,14,313,23,32,37,141,44,31,65,039,46,1*63"));
  EQUAL(okay("MODE"), "$command,MODE,response: OK*5D");
  EQUAL(frame(STATION.substr(3, 19)), STATION);
}

static void testReplies() {
  Rig r;
  r.run(60000);
  CHECK(r.lines.empty()); // 頼まれるまで何も出さない
  // 資料の例のとおりの返事
  Lines l = r.ask("MODE");
  EQUAL(l.at(0), "$command,MODE,response: OK*5D");
  // 05:01:00 UTC の日曜．GPS時刻は18秒進む．1980-01-06から2451週
  EQUAL(l.at(1), reply("#MODE,89,GPS,FINE,2451,18078000,0,0,18,11;MODE ROVER SURVEY,"));
  CHECK(l.size() == 2);
  EQUAL(join(r.ask("badResponse")), "$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40|");
  EQUAL(join(r.ask("VERSIONA")), okay("VERSIONA") + "|" +
        "#VERSIONA,89,GPS,FINE,2451,18078000,0,0,18,11;\"UM982\",\"SIM-ESP32\",\"-\",\"-\",\"-\",\"2026/12/27\"*" + // 引用符が付く（コマンドの資料の7.3.1の例）
        crc32("VERSIONA,89,GPS,FINE,2451,18078000,0,0,18,11;\"UM982\",\"SIM-ESP32\",\"-\",\"-\",\"-\",\"2026/12/27\"") + "|");
  l = r.ask("version");
  EQUAL(l.at(0), okay("version"));
  CHECK(valid(l.at(1)) && l[1].compare(0, 9, "#VERSION,") == 0, l[1]);
  EQUAL(join(r.ask("config")),
        "$command,config,response: OK*54|$CONFIG,COM1,CONFIG COM1 115200*23|$CONFIG,COM2,CONFIG COM2 115200*23|$CONFIG,COM3,CONFIG COM3 115200*23|"
        "$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6*01|$CONFIG,HEADING,CONFIG HEADING FIXLENGTH*6F|" + reply("$CONFIG,HEADING,CONFIG HEADING OFFSET 0 0") + "|");
  EQUAL(join(r.ask("UNILOGLIST")), "$command,UNILOGLIST,response: OK*4A|#UNILOGLIST,89,GPS,FINE,2451,18078000,0,0,18,11;|0|");
  EQUAL(join(r.ask("UNLOG")), "$command,UNLOG,response: OK*01|");
  EQUAL(join(r.ask("SAVECONFIG")), "$command,SAVECONFIG,response: OK*55|");

  // 知らない命令と，形の合わない命令．空白は，送ったまま
  for (const char *bad : {"SIM NAI", "SIM", "SIM OK OK", "BESTNAVA 1", "GPGGA", "GPGGA 0", "GPGGA 0.0499", "GPGGA 3600.1", "GPGGA abc", "GPGGA COM4 1", "GPGGA COM1 1 1",
                          "GLGGA 1", "MODE FAST", "MODE ROVER *", "CONFIG COM1", "CONFIG COM1 12345", "CONFIG COM1 115201", "CONFIG COM4 9600", "CONFIG COM1 115200 7 N 1",
                          "CONFIG SIGNALGROUP", "CONFIG SIGNALGROUP 3", "CONFIG SIGNALGROUP 3 x", "CONFIG HEADING", "CONFIG HEADING OFFSET 181 0", "CONFIG HEADING OFFSET 0 -91",
                          "CONFIG HEADING LENGTH -1 2", "CONFIG HEADING LENGTH 50 -1", "CONFIG HEADING LENGTH 5 2 1", "CONFIG HEADING LENGTH 99999999999999999999 1", "CONFIG X", "SAVECONFIG 1", "RESET 1",
                          "UNLOG GPGGA 1", "UNLOG COM1 GPGGA 1", "VERSIONA 1", "  two  spaces ", "a b c d e f g h i j k"}) {
    string upper = bad;
    for (char &c : upper) c = (char)toupper(c);
    EQUAL(join(r.ask(bad)), reply(string("$command,") + bad + ",response: PARSING FAILD NO MATCHING FUNC  " + upper) + "|");
  }
  CHECK(r.saved.size() == 1 && r.fake.baud() == 115200); // どれも効いていない
  EQUAL(r.ask("UNILOGLIST").at(2), "0");
}

static void testLineReading() {
  Rig r;
  const string ok = okay("MODE");
  const auto count = [&](const string &s) {
    r.bytes(s);
    int n = 0;
    for (const string &l : r.take()) n += l == ok;
    return n;
  };
  CHECK(count("MODE\r\n") == 1 && count("MODE\r") == 1 && count("MODE\n") == 1);
  CHECK(count("MODE\nMODE\rMODE\r\n") == 3);
  r.bytes("\r\n\n\r   \r\n");
  CHECK(r.take().empty()); // 空の行には何も返さない
  CHECK(count("MO") == 0 && count("DE") == 0 && count("\r") == 1);
  CHECK(count("\x80\xFFxyz\x01MODE\r\n") == 1); // 表示できない文字で，ためた分を捨てる
  CHECK(count("junk\tMODE\r\n") == 1);
  // 200文字までは，そのまま返す．それより長い行は，何もせずに捨てる
  const string longest(200, 'q');
  EQUAL(join(r.ask(longest)), reply("$command," + longest + ",response: PARSING FAILD NO MATCHING FUNC  " + string(200, 'Q')) + "|");
  CHECK(r.ask(longest + "q").empty());
  CHECK(r.ask("MODE " + string(5000, ' ')).empty());
  CHECK(count(string(100000, 'x') + "\r\nMODE\r\n") == 1);
}

static void testSettings() {
  Rig r;
  const auto line = [&](const string &want) {
    const Lines l = r.ask("CONFIG");
    for (const string &s : l)
      if (s == reply(want)) return true;
    printf("%s\n", join(l).c_str());
    return false;
  };
  EQUAL(join(r.ask("config heading length 50.25 2")), okay("config heading length 50.25 2") + "|");
  CHECK(line("$CONFIG,HEADING,CONFIG HEADING LENGTH 50.25 2"));
  r.ask("CONFIG HEADING LENGTH 0 0"); // 0で既定に戻る
  CHECK(line("$CONFIG,HEADING,CONFIG HEADING FIXLENGTH"));
  r.ask("CONFIG HEADING LENGTH 50.5 2.0");
  r.ask("CONFIG HEADING FIXLENGTH");
  CHECK(line("$CONFIG,HEADING,CONFIG HEADING FIXLENGTH"));
  r.ask("CONFIG HEADING OFFSET -179.9 -0.05");
  CHECK(line("$CONFIG,HEADING,CONFIG HEADING OFFSET -179.9 -0.05"));
  r.ask("CONFIG COM2 9600 8 n 1");
  CHECK(line("$CONFIG,COM2,CONFIG COM2 9600") && r.fake.baud() == 115200);
  for (const char *mode : {"MODE ROVER UAV", "MODE BASE TIME 60", "MODE BASE -1280206.5680 -4716804.4030 4086665.4840"}) {
    EQUAL(r.ask(mode).at(0), okay(mode));
    const string l = r.ask("MODE").at(1);
    CHECK(l.find(string(";") + mode + ",*") != string::npos, l);
  }
}

static void testBaud() {
  Rig r;
  for (const char *speed : {"9600", "19200", "38400", "57600", "230400", "460800", "921600", "115200"}) {
    const uint32_t before = r.fake.baud();
    r.bytes(string("CONFIG COM1 ") + speed + "\r\n");
    CHECK(r.speeds.size() == 1 && r.speeds[0] == before); // 前の速度でOK
    CHECK(r.fake.baud() == (uint32_t)atol(speed));
    r.take();
  }
  CHECK(Rig(0, "", 460800).fake.baud() == 460800);
  CHECK(Rig(0, "", 12345).fake.baud() == 115200);
  // 保存していなければRESETで戻る．速度は $devicename の前に変わる
  r.bytes("CONFIG COM1 230400\r\nRESET\r\n");
  CHECK(r.fake.baud() == 230400);
  r.take();
  r.run(1990);
  CHECK(r.lines.empty());
  r.run(10);
  EQUAL(join(r.lines), "$devicename,COM1*67|");
  CHECK(r.speeds.at(0) == 115200 && r.fake.baud() == 115200);
}

static void testOutputs() { // 名前，並び，検査，時刻
  Rig r;
  basic(r);
  r.run(20000);
  const Lines all = r.lines;
  std::map<long, Lines> cycles; // GPS時刻[ms]ごと
  for (const string &s : all) {
    CHECK(valid(s), s);
    cycles[s[0] == '#' ? gpsMs(s) : -1].push_back(s);
  }
  for (size_t i = 0; i < all.size(); i++) { // 1回の周期の行は，頼んだ時刻に出て，同じ時刻を持つ
    const double since = (r.times[i] - 1000) / 1000.0; // 電源を入れてから．始まりは05:00:00 UTC
    if (all[i][0] == '#') CHECK(fabs(gpsMs(all[i]) / 1000.0 - 18 - 18000 - since) < 1e-6, all[i]);
    else if (all[i].find("GSV") == string::npos) CHECK(fabs(utcSeconds(all[i]) - 18000 - since) < 1e-6, all[i]);
  }
  CHECK(only(all, "GGA").size() == 100 && only(all, "UNIHEADINGA").size() == 200 && only(all, "RMC").size() == 20 && only(all, "GST").size() == 20);
  CHECK(only(all, "AGCA").size() == 20 && only(all, "FREQJAMSTATUSA").size() == 20);
  for (const char *system : {"GP", "GL", "GA", "GB", "GQ"})
    for (const char *kind : {"GSV", "GSVH"}) {
      int first = 0;
      for (const string &s : only(all, string(system) + kind)) first += fields(s)[2] == "1";
      CHECK(first == 20, string(system) + kind);
    }
  // GGAとRMCの位置は同じ．日付は2026-12-27
  const std::vector<string> g = fields(only(all, "GGA").at(4)), m = fields(only(all, "RMC").at(0));
  CHECK(g.size() == 15 && m.size() == 14 && g[1] == m[1] && g[2] == m[3] && g[4] == m[5], only(all, "RMC")[0]);
  CHECK(g[1] == "050001.00" && m[9] == "271226" && g[3] == "N" && g[5] == "E" && g[13] == "" && g[14] == "");
  CHECK(fields(only(all, "GST").at(0)).size() == 9 && fields(only(all, "UNIHEADINGA").at(0)).size() == 17);
  // 20 Hzの時刻と，端数の周期
  r.ask("UNLOG");
  r.ask("GNGGA 0.125");
  r.run(1000);
  const Lines l = r.take();
  CHECK(l.size() == 8 && cut(l[0])[1] == "050020.125" && cut(l[7])[1] == "050021.00", join(l));
}

static void testSameTime() { // 枠をあきらめる時刻と，周期の出力が重なっても，どちらも行う
  Rig r;
  r.ask("GPGGA 0.1");
  r.run(100);
  r.take();
  r.bytes(string("\xD3\0\x13MODE\r\n", 9));
  r.run(200, 200);
  const Lines l = r.take();
  CHECK(l.size() == 4 && cut(l[0])[1] == "050000.20" && cut(l[1])[1] == "050000.30" && l[2] == okay("MODE"), join(l));
  r.run(100);
  CHECK(r.take().size() == 1);
}

static void testTruth() { // 位置と方位の答え合わせ．式は fake_um982.h の先頭
  Rig r;
  for (const char *c : {"UNIHEADINGA 0.1", "GPGGA 1", "CONFIG HEADING OFFSET -30 1.5"}) r.ask(c);
  r.run(600000);
  const double turn = 2 * M_PI;
  double sh = 0, sp = 0, sl = 0, sh2 = 0, sp2 = 0, top = -99, low = 99;
  int n = 0, wraps = 0;
  double before = -1, beforeH = 0, beforeP = 0;
  for (const string &s : only(r.lines, "UNIHEADINGA")) {
    const std::vector<string> f = fields(s);
    const double t = gpsMs(s) / 1000.0 - 18;
    const double h = 20 + 40 * sin(turn * t / 90), p = 3 + 5 * sin(turn * t / 60);
    double dh = atof(f[3].c_str()) - (h - 30);
    dh -= 360 * floor(dh / 360 + 0.5);
    const double dp = atof(f[4].c_str()) - (p + 1.5), heading = atof(f[3].c_str());
    CHECK(f[0] == "SOL_COMPUTED" && f[1] == "NARROW_INT" && heading >= 0 && heading < 360, s);
    CHECK(fabs(dh) < 0.9 && fabs(dp) < 1.8 && fabs(atof(f[2].c_str()) - 0.5) < 0.01, s);
    if (before >= 0) CHECK(fabs(h - beforeH) <= 5 * (t - before) && fabs(p - beforeP) <= 5 * (t - before)); // 毎秒5°まで
    if (before >= 0 && fabs(heading - low) > 300) wraps++;
    low = heading;
    top = fmax(top, fabs(p));
    before = t; beforeH = h; beforeP = p;
    sh += dh; sp += dp; sl += atof(f[2].c_str()); sh2 += dh * dh; sp2 += dp * dp;
    n++;
  }
  CHECK(n == 6000 && top <= 10 && wraps > 5);
  CHECK(fabs(sh / n) < 0.02 && fabs(sp / n) < 0.04 && fabs(sl / n - 0.5) < 0.0005);
  CHECK(fabs(sqrt(sh2 / n) - 0.2) < 0.02 && fabs(sqrt(sp2 / n) - 0.4) < 0.04); // 出しているσと同じ
  double e = 0, north = 0, up = 0;
  const Lines gga = only(r.lines, "GGA");
  for (const string &s : gga) {
    const std::vector<string> f = fields(s);
    north += pow((degrees(f[2]) - 35.2952) * 110946, 2);
    e += pow((degrees(f[4]) - 136.2461) * 90959, 2);
    up += pow(atof(f[9].c_str()) - 86.4, 2);
  }
  const double c = (double)gga.size(); // 時定数10秒なので，独立な点は約30．ゆるめに見る
  CHECK(fabs(sqrt(north / c) - 0.6) < 0.25 && fabs(sqrt(e / c) - 0.5) < 0.2 && fabs(sqrt(up / c) - 1.1) < 0.45, std::to_string(sqrt(north / c)));
}

// 状態ごとの値．PLAN第4節の診断の表のとおりになる条件
static void testScenarios() {
  Rig r;
  basic(r);
  const struct { const char *name; bool main, sub; } list[] = {{"OK", 1, 1}, {"WEAK", 1, 1}, {"NOSLAVE", 1, 0}, {"NOANT", 0, 1}, {"OK", 1, 1}};
  for (const auto &s : list) {
    EQUAL(join(r.ask(string("SIM ") + s.name)), okay(string("SIM ") + s.name) + "|");
    EQUAL(r.fake.scenario(), s.name);
    r.run(5000);
    const Lines all = r.take();
    const string name = s.name;
    for (const string &l : all) CHECK(valid(l), l);
    const auto main = satellites(all, "GSV"), sub = satellites(all, "GSVH");
    CHECK(main.empty() == !s.main && sub.empty() == !s.sub, name);
    CHECK(only(all, "GPGSV").size() >= 5 && only(all, "GPGSVH").size() >= 5); // 0機でも行は出る
    if (s.main) CHECK(main.size() == 31 && average(main) >= 38, name + std::to_string(average(main)));
    if (s.sub) CHECK(sub.size() >= 10 && (name == "WEAK" ? average(sub) < 33 && average(sub) > 20 : average(sub) >= 37), name + std::to_string(average(sub)));
    for (const auto &x : sub) { // 主と副で同じ向き
      if (!s.main) break;
      CHECK(main.count(x.first) && main.at(x.first).elevation == x.second.elevation && main.at(x.first).azimuth == x.second.azimuth, x.first);
      CHECK(x.second.elevation > 0 && x.second.elevation <= 90 && x.second.azimuth < 360);
    }
    for (const string &l : only(all, "GGA")) {
      const std::vector<string> f = fields(l);
      CHECK(f[6] == (s.main ? "1" : "0") && atoi(f[7].c_str()) == (int)main.size(), l);
      // 測位前の実例（docs/UM982.md）と，時刻と検査のほかは同じ
      if (!s.main) EQUAL(l.substr(0, 7) + "181535.00" + l.substr(16, l.size() - 18), "$GNGGA,181535.00,,,,,0,00,9999.0,,,,,,*");
    }
    for (const string &l : only(all, "RMC")) CHECK(fields(l)[2] == (s.main ? "A" : "V") && fields(l)[9] == "271226" && fields(l).size() == 14, l);
    for (const string &l : only(all, "GST")) CHECK(fields(l).size() == 9 && fields(l)[6].empty() == !s.main, l);
    for (const string &l : only(all, "UNIHEADINGA")) {
      const std::vector<string> f = fields(l);
      const double sigma = atof(f[6].c_str()), gap = fabs(atof(f[2].c_str()) - 0.5);
      CHECK(f.size() == 17);
      if (!s.main || !s.sub) {
        CHECK(l.find(";INSUFFICIENT_OBS,NONE,0.0000,0.0000,0.0000,0.0000,0.0000,") != string::npos, l);
        continue;
      }
      CHECK(f[0] == "SOL_COMPUTED" && atoi(f[9].c_str()) == (int)sub.size() && atoi(f[10].c_str()) <= atoi(f[9].c_str()) && atoi(f[12].c_str()) <= atoi(f[11].c_str()), l);
      if (name == "WEAK") CHECK(f[1] == "L1_FLOAT" && sigma > 1.0 && gap > 0.03, l);
      else CHECK(f[1] == "NARROW_INT" && sigma > 0 && sigma < 0.5 && gap < 0.02, l);
    }
    for (const string &l : only(all, "AGCA")) {
      const std::vector<string> f = fields(l);
      CHECK(f.size() == 10 && (f[0] == "-1") == !s.main && (f[5] == "-1") == !s.sub, l);
    }
  }
  // ボタンの順
  for (const char *name : {"WEAK", "NOSLAVE", "NOANT", "GARBAGE", "CUT", "MUTE", "OK"}) {
    r.fake.nextScenario();
    EQUAL(r.fake.scenario(), name);
  }
}

// 組み合わせ．再起動，状態の切り替え，端の値
static void testCombined() {
  Rig r;
  basic(r);
  r.ask("SAVECONFIG");
  r.ask("CONFIG HEADING OFFSET 180 89"); // ピッチは90°を超えない．方位は0以上360未満
  r.run(60000);
  bool top = false;
  for (const string &s : only(r.take(), "UNIHEADINGA")) {
    const double heading = atof(fields(s)[3].c_str()), pitch = atof(fields(s)[4].c_str());
    CHECK(heading >= 0 && heading < 360 && pitch <= 90 && pitch > 80, s);
    top = top || pitch == 90;
  }
  CHECK(top);
  // 再起動の間にボタンでMUTEにすると，起動の1行も出さない．通信速度は保存したものに戻る
  r.ask("CONFIG COM1 9600");
  r.ask("RESET");
  for (int i = 0; i < 6; i++) r.fake.nextScenario();
  EQUAL(r.fake.scenario(), "MUTE");
  r.run(10000);
  CHECK(r.lines.empty() && r.fake.baud() == 115200, join(r.lines));
  EQUAL(join(r.ask("SIM OK")), okay("SIM OK") + "|");
  // 文字化けの間の再起動も，返事と起動の1行は化けない
  r.ask("SIM GARBAGE");
  EQUAL(join(r.ask("RESET")), okay("RESET") + "|");
  r.run(2000);
  EQUAL(join(r.take()), "$devicename,COM1*67|");
  // ボタンで一回りしてCUTに戻ったら，5秒は数え直す
  r.ask("SIM CUT");
  r.run(4000);
  for (int i = 0; i < 7; i++) r.fake.nextScenario();
  r.run(4900);
  EQUAL(r.fake.scenario(), "CUT");
  r.run(200);
  EQUAL(r.fake.scenario(), "OK");
  // 1時間や1分を割り切らない周期でも抜けない
  r.ask("UNLOG");
  for (const uint32_t period : {70, 700, 7000, 13000}) {
    r.ask("AGCA " + std::to_string(period / 1000.0));
    r.run(period * 50);
    const Lines l = r.take();
    CHECK(l.size() == 50, std::to_string(l.size()));
    for (size_t i = 1; i < l.size(); i++) CHECK(gpsMs(l[i]) - gpsMs(l[i - 1]) == (long)period, l[i]);
  }
}

static void testCutMuteGarbage() {
  Rig r;
  r.ask("AGCA 0.1");
  r.run(1005);
  r.take();
  EQUAL(join(r.ask("sim cut")), okay("sim cut") + "|");
  r.run(2000);
  CHECK(r.ask("MODE").empty() && r.ask("SIM OK").empty() && r.ask("CONFIG COM1 9600").empty()); // 返事もせず，効きもしない
  r.run(2990);
  CHECK(r.lines.empty());
  EQUAL(r.fake.scenario(), "CUT");
  r.run(205); // 6.005秒に終わったので，6.1秒と6.2秒の2行
  EQUAL(r.fake.scenario(), "OK");
  CHECK(r.lines.size() == 2 && r.fake.baud() == 115200); // 溜めておいて一度に出したりしない
  // MUTE
  EQUAL(join(r.ask("SIM MUTE")), okay("SIM MUTE") + "|");
  r.run(60000);
  for (const char *c : {"MODE", "SIM WEAK", "UNLOG", "FRESET", "nani"}) CHECK(r.ask(c).empty());
  CHECK(r.lines.empty());
  EQUAL(join(r.ask("sim ok")), okay("sim ok") + "|");
  r.run(1000);
  CHECK(r.take().size() == 10);
  // GARBAGE．決まった部分の文字が，約3%化ける
  r.ask("SIM GARBAGE");
  r.run(1000000);
  long bad = 0, total = 0, broken = 0;
  const string head = "#AGCA,89,GPS,FINE,2451,";
  for (const string &s : r.lines) {
    for (size_t i = 0; i < head.size(); i++) bad += s.at(i) != head[i];
    for (unsigned char c : s) CHECK(c > ' ' && c < 0x7F);
    total += (long)head.size();
    broken += !valid(s);
  }
  const double rate = (double)bad / (double)total;
  CHECK(r.lines.size() == 10000 && rate > 0.027 && rate < 0.033, std::to_string(rate));
  CHECK(broken > 8000);
  // 命令への返事は化けない
  r.ask("UNLOG");
  for (int i = 0; i < 100; i++) {
    const Lines l = r.ask("VERSIONA");
    CHECK(l.size() == 2 && l[0] == okay("VERSIONA") && valid(l[1]));
    for (const string &s : r.ask("CONFIG")) CHECK(s == reply(s.substr(0, s.size() - 3)));
  }
}

// GGAの解，古さ，基準局ID
struct Fix { string q, age, station; };
static Fix fix(Rig &r) {
  const Lines l = only(r.lines, "GGA");
  if (l.empty()) return {"なし", "", ""};
  const std::vector<string> f = fields(l.back());
  return {f[6], f[13], f[14]};
}

static void testCorrection() {
  Rig r;
  r.ask("GPGGA 0.1");
  // t=0から1秒ごと．5秒めの枠でFloat，10秒めの枠でFix
  for (int t = 0; t <= 12; t++) {
    r.bytes(rtcm(1074, 100));
    if (t % 5 == 0) r.bytes(STATION);
    r.run(500);
    const Fix f = fix(r);
    EQUAL(f.q, t < 5 ? "1" : t < 10 ? "5" : "4");
    EQUAL(f.age, t < 5 ? "" : "0.5");
    EQUAL(f.station, t < 5 ? "" : "2003");
    r.run(500);
  }
  for (const string &s : only(r.lines, "GGA")) CHECK(valid(s), s);
  // 最後の枠から10秒で単独測位．最後の枠は1.0秒前
  r.run(8900);
  EQUAL(fix(r).q, "4");
  EQUAL(fix(r).age, "9.9");
  r.run(100);
  EQUAL(fix(r).q, "1");
  EQUAL(fix(r).age + fix(r).station, "");
  // 間が10秒未満なら続き，10秒なら始めから．1005だけでも数える
  r.bytes(STATION);
  r.run(9990);
  r.bytes(STATION);
  r.run(110);
  EQUAL(fix(r).q, "5");
  r.run(9890);
  r.bytes(rtcm(1006, 20, 7)); // ちょうど10秒あき．基準局が変わった
  r.run(5000);
  EQUAL(fix(r).q, "1");
  r.bytes(rtcm(1074));
  r.run(100);
  EQUAL(fix(r).q, "5");
  EQUAL(fix(r).station, "0007");
  // 主アンテナがなければ測位なし．RESETで補正は始めから
  r.ask("SIM NOANT");
  r.run(100);
  EQUAL(fix(r).q, "0");
  r.ask("SIM OK");
  r.ask("SAVECONFIG");
  r.ask("RESET");
  r.run(2100);
  EQUAL(fix(r).q, "1");
  for (int i = 0; i < 2; i++) { // 新しい続きに1005が来るまで，番号は空
    r.bytes(rtcm(1074));
    r.run(5000);
  }
  EQUAL(fix(r).q, "5");
  EQUAL(fix(r).station, "");
}

// 解の種類ごとに，GSTのσ（緯度，経度，高さの順）と，出てくる位置のばらつきが合うか．RMCの記号はNMEAの決まり
static void testAccuracy() {
  Rig r;
  for (const char *c : {"GPGGA 1", "GPGST 1", "GPRMC 1", "FREQJAMSTATUSA 1"}) r.ask(c);
  const auto feed = [&](int seconds) {
    for (int t = 0; t < seconds; t++) {
      r.bytes(STATION);
      r.run(1000);
    }
  };
  double before = 1e9; // 前の種類の，南北のσ
  const struct { const char *q, *mode; int wait, rounds, seconds; } list[] = {{"1", "A", 0, 1, 3000}, {"5", "F", 6, 1000, 4}, {"4", "R", 11, 1, 3000}};
  for (const auto &x : list) {
    double sum[3] = {}, sigma[3] = {};
    int n = 0;
    for (int round = 0; round < x.rounds; round++) { // Floatは5秒でFixに変わるので，やり直しながら集める
      r.run(10000); // 補正が切れて，単独測位に戻る
      feed(x.wait);
      r.take();
      if (x.wait) feed(x.seconds);
      else r.run((uint32_t)x.seconds * 1000);
      const Lines all = r.take();
      for (const string &s : only(all, "GGA")) {
        const std::vector<string> f = fields(s);
        CHECK(f[6] == x.q, s);
        sum[0] += pow((degrees(f[2]) - 35.2952) * 110946, 2);
        sum[1] += pow((degrees(f[4]) - 136.2461) * 90959, 2);
        sum[2] += pow(atof(f[9].c_str()) - 86.4, 2);
        n++;
      }
      for (const string &s : only(all, "GST"))
        for (int i = 0; i < 3; i++) sigma[i] = atof(fields(s)[6 + i].c_str());
      for (const string &s : only(all, "RMC")) CHECK(fields(s)[12] == x.mode, s);
      for (const string &s : only(all, "FREQJAMSTATUSA")) CHECK((fields(s)[0] == "SINGLE") == (*x.q == '1'), s);
    }
    CHECK(n == x.rounds * x.seconds && sigma[2] > sigma[0] && sigma[2] > sigma[1] && sigma[0] < before / 2, x.q); // 高さが一番悪く，種類が進むほど良い
    for (int i = 0; i < 3; i++) {
      const double ratio = sqrt(sum[i] / n) / sigma[i];
      CHECK(ratio > 0.8 && ratio < 1.2, string(x.q) + "の" + std::to_string(i) + "番目 " + std::to_string(ratio));
    }
    before = sigma[0];
  }
}

// 5秒おいた2つの枠でFloatになれば，どちらも数えられたと分かる
static bool counted(const string &data, bool slow = false) {
  Rig r;
  r.ask("GPGGA 1");
  const auto feed = [&] {
    if (!slow) return r.bytes(data);
    for (char c : data) {
      r.bytes(string(1, c));
      r.run(1);
    }
  };
  feed();
  r.run(7000);
  feed();
  r.run(1000);
  return fix(r).q == "5";
}

static void testFrames() {
  const string good = rtcm(1074, 300);
  CHECK(counted(good) && counted(good, true) && counted(STATION) && counted(rtcm(1077, 1020)) && counted(frame("")));
  CHECK(!counted("") && !counted("\xD3"));
  for (size_t i = 0; i < STATION.size(); i++) { // どのビットが化けても数えない．途中で切れても数えない
    for (int k = 0; k < 8; k++) {
      string bad = STATION;
      bad[i] = (char)(bad[i] ^ 1 << k);
      CHECK(!counted(bad), std::to_string(i));
    }
    CHECK(!counted(STATION.substr(0, i)));
    CHECK(counted(STATION.substr(0, i) + STATION), std::to_string(i)); // 途中で切れて，すぐ次の枠が来た
    CHECK(counted("\xD3" + STATION.substr(0, i) + STATION, true), std::to_string(i));
  }
  // 長さの欄の上位6ビットが0でなければ，枠ではない．検査が合っていても
  string wide = "\xD3\x04";
  wide += '\0';
  CHECK(!counted(wide + string(1024 + 3, '\0')));
  CHECK(counted("\xD3\xD3\xD3" + STATION));

  // 命令と混ざる
  Rig r;
  const auto has = [&](const string &data) {
    r.take();
    r.bytes(data);
    const Lines l = r.take();
    int n = 0;
    for (const string &s : l) n += s == okay("MODE");
    return n;
  };
  CHECK(has("MODE\r\n" + good + "MODE\r\n" + STATION + "MODE\r\n") == 3);
  CHECK(has("jun" + STATION + "MODE\r\n") == 1); // 枠の前に残っていた文字は捨てる
  CHECK(has("\xD3\x7FMODE\r\n") == 1);           // 枠でないとすぐ分かる
  // 途中で切れた枠のあとの命令は，200 ms待ってから受ける．待ち始めは最後の文字から
  for (size_t i = 1; i < good.size(); i += 7) {
    CHECK(has(good.substr(0, i)) == 0);
    r.run(200);
    CHECK(r.take().empty());
    CHECK(has("MODE\r\n") == 1, std::to_string(i));
  }
  r.bytes(good.substr(0, 50));
  r.run(150);
  CHECK(has("\r\nMODE\r\n") == 0); // まだ枠の続きかもしれない
  r.run(190);
  CHECK(r.take().empty());
  r.run(10);
  CHECK(r.take().size() == 2); // 読み直したところにあった命令
  r.bytes("\xD3");
  r.run(1000, 1000); // tick()の間があいても同じ
  CHECK(has("MODE\r\n") == 1);
  r.bytes("\xD3");
  r.now += 200; // tick()が来なくても，input()で気づく
  CHECK(has("MODE\r\n") == 1);
  // 切れた枠に命令が続き，長さがそろって検査が合わなかったときも，命令を受ける
  CHECK(has(string("\xD3\x00\x05", 3) + "ab\r\nMODE\r\nMODE\r\n") == 2);
  // 199 msまでの間なら，続きとみなす．本当に数えられたかはFloatで見る
  Rig s;
  s.ask("GPGGA 1");
  for (int i = 0; i < 2; i++) {
    s.bytes(STATION.substr(0, 10));
    s.run(199);
    s.bytes(STATION.substr(10));
    s.run(6000);
  }
  EQUAL(fix(s).q, "5");
}

static void testUnlog() {
  Rig r;
  basic(r);
  r.ask("GNGST COM2 0.5");
  r.ask("GPGSV COM3 10");
  Lines l = r.ask("UNILOGLIST");
  EQUAL(join(Lines(l.begin() + 2, l.end())),
        "10|GPGGA COM1 0.2|GPRMC COM1 1|GPGST COM1 1|UNIHEADINGA COM1 0.1|GPGSV COM1 1|GPGSVH COM1 1|AGCA COM1 1|FREQJAMSTATUSA COM1 1|GPGST COM2 0.5|GPGSV COM3 10|");
  const auto names = [&] { // 5秒の間に出た種類
    r.take();
    r.run(5000);
    std::set<string> found;
    for (const string &s : r.take()) found.insert(s[0] == '#' ? cut(s)[0].substr(1) : cut(s)[0].substr(3));
    string all;
    for (const string &s : found) all += s + " ";
    return all;
  };
  EQUAL(names(), "AGCA FREQJAMSTATUSA GGA GST GSV GSVH RMC UNIHEADINGA ");
  EQUAL(join(r.ask("unlog gngga")), okay("unlog gngga") + "|"); // GNで止めても，GPで止めても同じ
  EQUAL(join(r.ask("UNLOG COM1 GPGSV")), okay("UNLOG COM1 GPGSV") + "|");
  EQUAL(names(), "AGCA FREQJAMSTATUSA GST GSVH RMC UNIHEADINGA ");
  r.ask("UNLOG COM2 GPRMC"); // COM2の分だけ
  r.ask("UNLOG BESTNAVA");
  EQUAL(names(), "AGCA FREQJAMSTATUSA GST GSVH RMC UNIHEADINGA ");
  EQUAL(join(r.ask("UNLOG")), okay("UNLOG") + "|");
  EQUAL(names(), "");
  l = r.ask("UNILOGLIST");
  EQUAL(join(Lines(l.begin() + 2, l.end())), "2|GPGST COM2 0.5|GPGSV COM3 10|");
  r.ask("GPGGA 1");
  r.ask("UNLOG COM1");
  EQUAL(names(), "");
  r.ask("GPGGA COM1 1"); // 周期の変え直し
  r.ask("GPGGA 0.5");
  r.run(5000);
  CHECK(r.take().size() == 10);
}

static string configOf(Rig &r) {
  Lines l = r.ask("CONFIG"), m = r.ask("UNILOGLIST");
  m.erase(m.begin(), m.begin() + 2); // OKと，時刻の入った行
  return join(l) + join(m) + fields(r.ask("MODE").at(1))[0];
}

static void testSave() {
  string factory, kept, data;
  {
    Rig r;
    factory = configOf(r);
    for (const char *c : {"GPGGA 0.2", "GPGSV COM2 5", "CONFIG HEADING LENGTH 50 2", "CONFIG HEADING OFFSET -90 1.25", "MODE ROVER UAV", "CONFIG COM3 9600", "CONFIG COM1 460800"}) r.ask(c);
    kept = configOf(r);
    CHECK(r.saved.empty());
    r.ask("SAVECONFIG");
    CHECK(r.saved.size() == 1);
    data = r.saved.at(0);
    // 保存のあとの変更は，RESETで消える
    for (const char *c : {"UNLOG", "GPRMC 1", "MODE BASE TIME 60", "CONFIG COM1 9600", "CONFIG HEADING LENGTH 0 0"}) r.ask(c);
    EQUAL(join(r.ask("RESET")), "$command,RESET,response: OK*0B|");
    CHECK(r.ask("MODE").empty()); // 再起動の間の命令は捨てる
    r.run(1999);
    CHECK(r.ask("CONFIG").empty() && r.lines.empty() && r.fake.baud() == 9600);
    r.run(1001);
    CHECK(r.lines.size() == 6 && r.lines[0] == "$devicename,COM1*67" && only(r.lines, "GGA").size() == 5, join(r.lines)); // 保存した出力がすぐ始まる
    CHECK(r.fake.baud() == 460800);
    EQUAL(configOf(r), kept);
    CHECK(r.saved.size() == 1);
  }
  { // 電源を切っても残る
    Rig r(5, data, 9600);
    CHECK(r.fake.baud() == 460800);
    r.run(1000);
    CHECK(r.lines.size() == 5 && only(r.lines, "GGA").size() == 5, join(r.lines)); // 起動のとき，ほかには何も出さない
    EQUAL(configOf(r), kept);
    r.ask("RESET");
    r.run(2000);
    EQUAL(configOf(r), kept);
    // FRESETは，工場出荷に戻して，それを保存する
    EQUAL(join(r.ask("FRESET")), "$command,FRESET,response: OK*4D|");
    CHECK(r.saved.size() == 1);
    r.run(2000);
    EQUAL(join(r.take()), "$devicename,COM1*67|");
    CHECK(r.fake.baud() == 115200);
    r.run(5000);
    CHECK(r.lines.empty());
    EQUAL(configOf(r), factory);
    Rig again(5, r.saved.back(), 9600);
    CHECK(again.fake.baud() == 115200);
    EQUAL(configOf(again), factory);
  }
  { // 信号の組が変わったら，それだけを保存して再起動．保存していないほかの設定は消える．同じなら何もしない
    Rig r;
    r.ask("CONFIG HEADING OFFSET 45 0");
    EQUAL(join(r.ask("CONFIG SIGNALGROUP 3 6")), okay("CONFIG SIGNALGROUP 3 6") + "|");
    CHECK(r.saved.empty() && !r.ask("MODE").empty());
    EQUAL(join(r.ask("CONFIG SIGNALGROUP 4 5")), okay("CONFIG SIGNALGROUP 4 5") + "|");
    CHECK(r.saved.size() == 1 && r.ask("MODE").empty());
    r.run(2000);
    EQUAL(join(r.take()), "$devicename,COM1*67|");
    const string c = configOf(r);
    CHECK(c.find("SIGNALGROUP 4 5*05|") != string::npos && c.find("OFFSET 0 0*") != string::npos, c);
    Rig again(5, r.saved.at(0));
    EQUAL(configOf(again), c);
  }
  { // saveがなくても，電源を切るまではRESETで戻る
    Rig r(5, "", 115200, false);
    r.ask("GPGGA 1");
    r.ask("SAVECONFIG");
    r.ask("UNLOG");
    r.ask("RESET");
    r.run(3000);
    CHECK(only(r.lines, "GGA").size() == 1);
    r.fake.begin(Rig::out, &r, r.now); // 電源を入れ直す
    EQUAL(configOf(r), factory);
  }
  // 壊れた内容は受けない．前の内容も変えない
  FakeUM982 f;
  const auto restore = [&](const string &s) { return f.restore((const unsigned char *)s.data(), s.size()); };
  CHECK(restore(data));
  CHECK(!restore("") && !f.restore(NULL, 0) && !restore(data.substr(1)) && !restore(data + "x") && !restore(string(512, '\0')));
  for (size_t i = 0; i < data.size(); i++) {
    string bad = data;
    bad[i] = (char)(bad[i] ^ 0x10);
    CHECK(!restore(bad), std::to_string(i));
  }
  Rig sink;
  f.begin(Rig::out, &sink, 0);
  CHECK(f.baud() == 460800);
}

// 20 Hzで1時間．tick()の間はまちまちでも，1つも抜けない
static void testHour() {
  struct Count {
    long lines = 0, bad = 0, heading = 0, gga = 0, gaps = 0, lastMs = -1;
    double lastUtc = -1;
    size_t bytes = 0;
    static void out(void *ctx, const unsigned char *p, size_t n) {
      Count &c = *(Count *)ctx;
      const string s((const char *)p, n - 2);
      c.lines++;
      c.bytes += n;
      c.bad += !valid(s);
      if (s.compare(0, 13, "#UNIHEADINGA,") == 0) {
        const long ms = gpsMs(s);
        c.gaps += c.lastMs >= 0 && ms - c.lastMs != 50;
        c.lastMs = ms;
        c.heading++;
      } else if (s.compare(0, 7, "$GNGGA,") == 0) {
        const double t = utcSeconds(s);
        c.gaps += c.lastUtc >= 0 && fabs(t - c.lastUtc - 0.05) > 1e-6;
        c.lastUtc = t;
        c.gga++;
      }
    }
  } c;
  static FakeUM982 fake;
  fake.begin(Count::out, &c, 0);
  const string start = "UNIHEADINGA 0.05\r\nGPGGA 0.05\r\nGPRMC 0.05\r\nGPGST 1\r\nGPGSV 1\r\nGPGSVH 1\r\nAGCA 1\r\nFREQJAMSTATUSA 1\r\n";
  fake.input((const unsigned char *)start.data(), start.size(), 0);
  c = Count();
  std::mt19937 random(1);
  const string frames = STATION + rtcm(1074, 200);
  for (uint32_t t = 0, next = 0; t < 3600000;) {
    t += random() % 500 == 0 ? 700 + random() % 700 : 1 + random() % 15; // ときどき大きく遅れる
    if (t > 3600000) t = 3600000;
    if (t >= next) { // 補正データも流し続ける
      fake.input((const unsigned char *)frames.data(), frames.size(), t);
      next += 1000;
    }
    fake.tick(t);
  }
  CHECK(c.heading == 72000 && c.gga == 72000 && c.gaps == 0 && c.bad == 0, std::to_string(c.heading));
  CHECK(c.lines == 3 * 72000 + 3600 * (3 + 2 * 10), std::to_string(c.lines)); // GSVは9，5，6，8，3機なので10行
  printf("20 Hz 1時間：%ld行，毎秒%zuバイト\n", c.lines, c.bytes / 3600);
}

static void testClockWrap() {
  // 一周をまたいで，周期，再起動，枠の待ち，補正の古さが続く
  Rig r(0xFFFFFFFFu - 6999);
  r.ask("GPGGA 0.1");
  r.ask("SAVECONFIG");
  r.bytes(STATION);
  r.run(6000);
  r.bytes(STATION);
  r.run(2000); // 一周した
  CHECK(r.now == 1000 && r.lines.size() == 80);
  EQUAL(fix(r).q, "5");
  EQUAL(fix(r).age, "2.0");
  Rig s(0xFFFFFFFFu - 99);
  s.ask("RESET");
  s.run(1999);
  CHECK(s.lines.empty());
  s.run(1);
  EQUAL(join(s.lines), "$devicename,COM1*67|");
  Rig f(0xFFFFFFFFu - 99);
  f.bytes(string("\xD3\0", 2)); // 続きのMが長さの欄に見えるので，枠かもしれない
  f.run(199);
  f.bytes("MODE\r\n");
  CHECK(f.take().empty());
  f.run(200);
  CHECK(f.take().size() == 2);
  // 50日を通して，1時間ごとの出力が1つも抜けない．日付も進む
  Rig d(123456789);
  d.ask("GPRMC 3600");
  for (int i = 0; i < 50; i++) d.run(86400000, 9973);
  const Lines l = d.take();
  CHECK(l.size() == 1200, std::to_string(l.size()));
  for (size_t i = 0; i < l.size(); i++) {
    const std::vector<string> x = fields(l[i]);
    char want[32];
    const int hour = 5 + 1 + (int)i, day = 27 + hour / 24; // 12月27日から数えた日
    const int month = day <= 31 ? 12 : day <= 62 ? 1 : 2, date = day <= 31 ? day : day <= 62 ? day - 31 : day - 62;
    snprintf(want, sizeof want, "%02d0000.00 %02d%02d%02d", hour % 24, date, month, day <= 31 ? 26 : 27);
    EQUAL(x[1] + " " + x[9], want);
  }
  // 戻った時計は無視して，止まらない
  Rig b(1000);
  b.ask("GPGGA 0.1");
  b.fake.tick(500);
  b.run(1000);
  CHECK(b.lines.size() == 10);
}

static void testNoise() { // でたらめな入力で壊れない．同じ入力なら同じ出力
  Lines first;
  for (int round = 0; round < 2; round++) {
    Rig r;
    basic(r);
    std::mt19937 random(5);
    const string words[] = {"MODE", "CONFIG", "UNLOG", "GPGGA", " ", "0.1", "COM1", "\r\n", "\xD3", "HEADING", "RESET", "SIM", "GARBAGE", "OK", "-", "9999999999", STATION};
    for (int i = 0; i < 60000; i++) {
      const uint32_t x = random();
      r.bytes(x % 3 ? words[x / 3 % 17] : string(1 + x / 7 % 5, (char)(x >> 24)));
      r.run(x % 5);
      if (r.lines.size() > 3000) r.lines.erase(r.lines.begin(), r.lines.end() - 1000);
    }
    r.run(300);
    if (round) CHECK(first == r.lines && !first.empty());
    first = r.lines;
    r.run(8000); // CUTか再起動の途中かもしれない
    r.bytes("\r\nSIM OK\r\nUNLOG\r\n");
    EQUAL(r.ask("MODE").at(0), okay("MODE"));
  }
  FakeUM982 quiet; // begin()の前に呼ばれても落ちない
  quiet.tick(5);
  quiet.input((const unsigned char *)"MODE\r\n", 6, 5);
  EQUAL(quiet.scenario(), "OK");
}

int main() {
  const struct { const char *name; void (*test)(); } tests[] = {
      {"検査の計算", testSums}, {"返事", testReplies}, {"行の読み方", testLineReading}, {"設定", testSettings}, {"通信速度", testBaud},
      {"出力の形と時刻", testOutputs}, {"同じ時刻", testSameTime}, {"真値との差", testTruth}, {"状態", testScenarios}, {"無音と文字化け", testCutMuteGarbage}, {"組み合わせ", testCombined}, {"補正", testCorrection}, {"解の種類と誤差", testAccuracy},
      {"RTCMの枠", testFrames}, {"出力の停止", testUnlog}, {"保存と復元", testSave}, {"20 Hzで1時間", testHour}, {"時計の一周", testClockWrap}, {"でたらめな入力", testNoise}};
  for (const auto &t : tests) {
    const int before = failures;
    t.test();
    printf("%s %s\n", failures == before ? "合格" : "失敗", t.name);
  }
  printf(failures ? "失敗 %d件\n" : "全部合格\n", failures);
  return failures ? 1 : 0;
}
