// 擬似UM982をPCで動かす入れ物．約束は docs/CONTRACT.md の第11節．LinuxとmacOSと，Windows（MinGWのg++）用．
//
//   sim_host --tcp 0            127.0.0.1の空きポートで待つ．READY socket://127.0.0.1:番号
//   sim_host --pty              擬似端末を作る．READY /dev/pts/番号．Windowsにはない
//   sim_host ... --speed 20     時計を20倍にする．0なら，止めたまま始める
//   sim_host ... --scn WEAK     最初の状態
//
// 標準入力に「drop 秒」と書くと，接続を切り，その秒数（実時間）だけつなげなくする．
// 擬似端末では，終わったあとに作り直し，READY をもう一度出す（番号が変わることがある）．
// 「go 秒」と書くと，時計をその秒数だけ一度に進める．間の出力は，1つも抜けない．
// Windowsで標準入力を読むのは，パイプのときだけ．
#ifdef _WIN32
#include <winsock2.h>
#include <windows.h>
#include <mmsystem.h>
#else
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <signal.h>
#include <sys/socket.h>
#include <termios.h>
#include <unistd.h>
#endif
#include <stdlib.h>

#include <cctype>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <random>
#include <string>

#include "fake_um982.h"

namespace {

// 読まれない出力をためる量．超えたら，行ごと捨てる（本物のシリアルと同じく，送る側は待たない）
const size_t WAITING_MAX = 4 << 20;

FakeUM982 fake;
bool pty = false;
int port = -1;       // TCPの番号．擬似端末なら使わない
int door = -1;       // 待ち受け．擬似端末なら使わない
int line = -1;       // つないでいる相手．擬似端末なら，親の側
bool joined = false; // 相手がいるか
std::string waiting; // まだ書けていない出力

[[noreturn]] void fail(const std::string &what) {
  fprintf(stderr, "sim_host：%s\n", what.c_str());
  exit(2);
}

double seconds() {
  return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// ---- OSで違うところ ----
//   prepare    最初に1回
//   nonblock   待たずに読み書きする
//   setup      accept() か socket() で作ったものの用意
//   get，put   通信の読み書き．read() と write() と同じものを返す
//   again      直前の失敗は，今はできないだけか
//   wait       標準入力（typingのとき）とfd（なければ-1）を，どちらかが動くまで待つ．標準入力が動いたら真
//   key        標準入力を読む．閉じていれば0
#ifdef _WIN32

using socklen_t = int;

void prepare() {
  WSADATA data;
  if (WSAStartup(MAKEWORD(2, 2), &data) != 0) fail("Winsockを使えない");
  timeBeginPeriod(1); // 既定では，数msの待ちが約16 msになる
}
std::string reason() { return "Winsockのエラー " + std::to_string(WSAGetLastError()); }
void nonblock(int fd) {
  u_long on = 1;
  ioctlsocket((SOCKET)fd, FIONBIO, &on);
}
void setup(int fd) { nonblock(fd); }
void shut(int fd) { closesocket((SOCKET)fd); }
long get(int fd, char *buffer, size_t size) { return recv((SOCKET)fd, buffer, (int)size, 0); }
long put(int fd, const char *data, size_t size) { return send((SOCKET)fd, data, (int)size, 0); }
bool again() { return WSAGetLastError() == WSAEWOULDBLOCK; }
bool interrupted() { return false; }

// パイプに届いている量．閉じたか，パイプでなければ-1
long typedSize() {
  DWORD size = 0;
  return PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE), NULL, 0, NULL, &size, NULL) ? (long)size : -1;
}
bool wait(bool typing, int fd, int events, int ms) {
  if (typing && typedSize() != 0) return true; // パイプはソケットと一緒に待てないので，先に見る
  WSAPOLLFD line = {(SOCKET)fd, (short)events, 0};
  if (fd < 0) Sleep((DWORD)ms);
  else WSAPoll(&line, 1, ms);
  return false;
}
long key(char *buffer, size_t size) {
  DWORD done = 0;
  return typedSize() > 0 && ReadFile(GetStdHandle(STD_INPUT_HANDLE), buffer, (DWORD)size, &done, NULL) ? (long)done : 0;
}

#else

void prepare() { signal(SIGPIPE, SIG_IGN); }
std::string reason() { return strerror(errno); }
void nonblock(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK); }
void setup(int fd) {
  fcntl(fd, F_SETFD, FD_CLOEXEC);
  nonblock(fd);
}
void shut(int fd) { close(fd); }
long get(int fd, char *buffer, size_t size) { return read(fd, buffer, size); }
long put(int fd, const char *data, size_t size) { return write(fd, data, size); }
bool again() { return errno == EAGAIN || errno == EWOULDBLOCK; }
bool interrupted() { return errno == EINTR; }
bool wait(bool typing, int fd, int events, int ms) {
  pollfd list[2];
  nfds_t count = 0;
  if (typing) list[count++] = {STDIN_FILENO, POLLIN, 0};
  if (fd >= 0) list[count++] = {fd, (short)events, 0};
  const int ready = poll(list, count, ms);
  return typing && ready > 0 && list[0].revents;
}
long key(char *buffer, size_t size) { return read(STDIN_FILENO, buffer, size); }

#endif

// ---- 擬似端末 ----
#ifdef _WIN32

long peerBaud() { return 0; }
bool openPty() { return false; }
bool present() { return false; }
void drain() {}

#else

// 相手の通信速度．分からなければ0
long peerBaud() {
  static const struct { speed_t code; long value; } list[] = {
      {B9600, 9600},     {B19200, 19200},   {B38400, 38400},
#ifdef B57600
      {B57600, 57600},   {B115200, 115200}, {B230400, 230400},
#endif
#ifdef B460800
      {B460800, 460800}, {B921600, 921600},
#endif
  };
  termios mode;
  if (tcgetattr(line, &mode) != 0) return 0;
  for (const auto &item : list)
    if (item.code == cfgetospeed(&mode)) return item.value;
  return 0;
}

bool openPty() {
  line = posix_openpt(O_RDWR | O_NOCTTY | O_CLOEXEC);
  if (line < 0) return false;
  const char *name = grantpt(line) == 0 && unlockpt(line) == 0 ? ptsname(line) : NULL;
  const int child = name ? open(name, O_RDWR | O_NOCTTY | O_CLOEXEC) : -1;
  if (child < 0) {
    close(line);
    line = -1;
    return false;
  }
  // 相手が設定する前に出した文字が，エコーで返ってこないように．速度は，つないだ相手が決める
  termios mode;
  tcgetattr(child, &mode);
  cfmakeraw(&mode);
  cfsetspeed(&mode, B115200);
  tcsetattr(child, TCSANOW, &mode);
  close(child); // 一度開いて閉じると，相手がいないことがPOLLHUPで分かる
  nonblock(line);
  printf("READY %s\n", name);
  fflush(stdout);
  return true;
}

// 相手がいるか．開いている相手がいない間だけ，POLLHUPになる
bool present() {
  pollfd state = {line, POLLIN, 0};
  poll(&state, 1, 0);
  return !(state.revents & POLLHUP);
}

// 相手が読まなかった分を捨てる
void drain() { tcflush(line, TCOFLUSH); }

#endif

// ---- 開く，閉じる ----

// 速度が合わないときの化け方．本物は文字数も変わるが，ここでは1文字を1文字に化けさせる
void garbleIfMismatched(std::string &data) {
  static std::mt19937 random(982);
  if (!pty || peerBaud() == (long)fake.baud()) return;
  for (char &c : data) c = (char)random();
}

void leave() {
  joined = false;
  waiting.clear();
  if (!pty && line >= 0) {
    shut(line);
    line = -1;
  }
}

bool openDoor() {
  door = (int)socket(AF_INET, SOCK_STREAM, 0);
  if (door < 0) return false;
#ifndef _WIN32 // Windowsでは，付けなくても開き直せる．付けると，使用中の番号まで開けてしまう
  int on = 1;
  setsockopt(door, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on); // 止めてすぐ，同じ番号で起動し直せるように
#endif
  setup(door);
  sockaddr_in at = {};
  at.sin_family = AF_INET;
  at.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  at.sin_port = htons((uint16_t)port);
  socklen_t size = sizeof at;
  if (bind(door, (sockaddr *)&at, size) != 0 || listen(door, 4) != 0 || getsockname(door, (sockaddr *)&at, &size) != 0) {
    shut(door);
    door = -1;
    return false;
  }
  port = ntohs(at.sin_port);
  return true;
}

// ---- 出力 ----

void out(void *, const unsigned char *p, size_t n) {
  if (!joined || waiting.size() > WAITING_MAX) return;
  std::string data((const char *)p, n);
  garbleIfMismatched(data);
  waiting += data;
}

void flushWaiting() {
  while (joined && !waiting.empty()) {
    const long n = put(line, waiting.data(), waiting.size());
    if (n > 0) {
      waiting.erase(0, (size_t)n);
    } else if (n < 0 && interrupted()) {
      continue;
    } else {
      if (!again()) leave();
      return;
    }
  }
}

// ---- 入力 ----

// 相手がいるかを調べる
void look() {
  if (pty) {
    if (line < 0) return;
    const bool now = present();
    if (joined && !now) leave();
    if (!joined && now) {
      drain();
      joined = true;
    }
  } else if (!joined && door >= 0) {
    line = (int)accept(door, NULL, NULL);
    if (line < 0) return;
    const int on = 1;
    setsockopt(line, IPPROTO_TCP, TCP_NODELAY, (const char *)&on, sizeof on);
    setup(line);
    joined = true;
  }
}

void readLine(uint32_t now) {
  char buffer[65536];
  while (line >= 0) {
    const long n = get(line, buffer, sizeof buffer);
    if (n > 0) {
      std::string data(buffer, (size_t)n);
      garbleIfMismatched(data);
      fake.input((const unsigned char *)data.data(), data.size(), now);
    } else if (n < 0 && interrupted()) {
      continue;
    } else {
      // 0かエラーなら切れた．擬似端末の切れたかどうかは look() が決める
      if (!pty && (n == 0 || !again())) leave();
      return;
    }
  }
}

} // namespace

int main(int argc, char **argv) {
  double speed = 1;
  std::string scenario = "OK";
  bool chosen = false;
  for (int i = 1; i < argc; i++) {
    const std::string name = argv[i];
    if (name == "--pty") {
#ifdef _WIN32
      fail("--pty はWindowsにはない");
#endif
      pty = chosen = true;
      continue;
    }
    if (i + 1 == argc) fail(name + " が分からないか，値がない");
    const char *value = argv[++i];
    char *end = NULL;
    if (name == "--tcp") {
      const long number = strtol(value, &end, 10);
      if (end == value || *end || number < 0 || number > 65535) fail(std::string("--tcp の番号が正しくない：") + value);
      port = (int)number;
      chosen = true;
    } else if (name == "--speed") {
      speed = strtod(value, &end);
      if (end == value || *end || !(speed >= 0 && speed <= 1000)) fail(std::string("--speed が正しくない：") + value);
    } else if (name == "--scn") {
      scenario = value;
      for (char &c : scenario) c = (char)toupper((unsigned char)c);
    } else {
      fail("知らない引数：" + name);
    }
  }
  if (!chosen || (pty && port >= 0)) fail("--tcp 番号 か --pty のどちらかを付ける");
  prepare();

  const double started = seconds();
  double ahead = 0; // go で進めた分[ms]
  const auto clock = [&] { return (uint32_t)(uint64_t)((seconds() - started) * 1000 * speed + ahead); };
  fake.begin(out, NULL, clock());
  for (int i = 0; scenario != fake.scenario(); i++) {
    if (i == 7) fail("知らない状態：" + scenario);
    fake.nextScenario();
  }

  if (!(pty ? openPty() : openDoor())) fail("開けない：" + reason());
  if (!pty) {
    printf("READY socket://127.0.0.1:%d\n", port);
    fflush(stdout);
  }

  bool typing = true; // 標準入力が開いているか
  std::string typed;
  double reopen = 0; // drop の終わる時刻．0なら，切っていない
  const int pause = speed > 2 ? 1 : 5; // ms

  for (;;) {
    if (wait(typing, joined ? line : door, joined && !waiting.empty() ? POLLIN | POLLOUT : POLLIN, pause)) {
      char buffer[256];
      const long n = key(buffer, sizeof buffer);
      if (n > 0) typed.append(buffer, (size_t)n);
      else if (n == 0 || !interrupted()) typing = false;
    }
    for (size_t end; (end = typed.find('\n')) != std::string::npos; typed.erase(0, end + 1)) {
      double length;
      if (sscanf(typed.substr(0, end).c_str(), "go %lf", &length) == 1 && length >= 0) {
        ahead += length * 1000;
        continue;
      }
      if (sscanf(typed.substr(0, end).c_str(), "drop %lf", &length) != 1 || !(length >= 0)) {
        fprintf(stderr, "sim_host：知らない入力：%s\n", typed.substr(0, end).c_str());
        continue;
      }
      int &open = pty ? line : door; // 待ち受けを先に閉じる．逆だと，切れたのを見た相手が，閉じる前につなぎ直せる
      if (open >= 0) shut(open);
      open = -1;
      leave();
      reopen = seconds() + length;
    }
    if (reopen > 0 && seconds() >= reopen && (pty ? openPty() : openDoor())) reopen = 0; // 開けなければ，次の回でもう一度

    // 時刻は読む前に決める．読んでいる間に止められても，届いていた続きを「途切れた」とみなさないように
    const uint32_t now = clock();
    if (reopen == 0) look();
    readLine(now);
    fake.tick(now);
    flushWaiting();
  }
}
