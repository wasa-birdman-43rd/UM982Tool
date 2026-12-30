/* 補正データ（RTCM3）の監視．画面には触らない．約束は docs/CONTRACT.md の第3節．

   枠の形（RTCM 10403 の第4章）
     0xD3 ｜ 0が6ビット ｜ 長さ10ビット ｜ 本体（先頭12ビットが番号） ｜ CRC-24Q 3バイト
   1005の本体（ビット）：番号12，局番号12，年6，系など4，X38，2，Y38，2，Z38．座標は符号つきで0.0001 m */
(function (root) {
'use strict';

const SYNC = 0xd3;
const STALE = 3000; // UM.STALE と同じ．周期の「止まった」の下限[ms]
const WINDOW = 5000; // 流量をならす長さ[ms]
const KEEP = 12; // 周期をならす回数
const SAME = 80; // ms．同じ番号がこれより早く続いたら，同じ回の続き（衛星ごとに1枠の軌道情報，2枠に分かれたMSM）
const ONCE = 30000; // 1回だけ届いた番号を，止まったとみなすまで[ms]．基準局の座標などは，10〜30秒おきが多い

/* ---- CRCと番号の名前 ---- */

const TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i << 16;
  for (let k = 0; k < 8; k++) c = c & 0x800000 ? (c << 1) ^ 0x1864cfb : c << 1;
  return c & 0xffffff;
});
/* CRC-24Q．初期値0，多項式0x1864CFB．末尾の3バイトまで含めて計算すると0になる */
function crc24q(bytes) {
  let c = 0;
  for (const x of bytes) c = ((c << 8) & 0xffffff) ^ TABLE[(c >> 16) ^ x];
  return c;
}

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const TITLES = {
  1001: 'GPS L1観測値', 1002: 'GPS L1観測値（拡張）', 1003: 'GPS L1，L2観測値', 1004: 'GPS L1，L2観測値（拡張）',
  1005: '基準局の座標', 1006: '基準局の座標，アンテナ高', 1007: 'アンテナの型', 1008: 'アンテナの型，製造番号',
  1009: 'GLONASS L1観測値', 1010: 'GLONASS L1観測値（拡張）', 1011: 'GLONASS L1，L2観測値', 1012: 'GLONASS L1，L2観測値（拡張）',
  1013: '配信する番号の一覧', 1019: 'GPS 軌道情報', 1020: 'GLONASS 軌道情報', 1029: '文字列',
  1030: 'GPS ネットワークRTKの残差', 1031: 'GLONASS ネットワークRTKの残差', 1032: '実在の基準局の座標', 1033: '受信機とアンテナの型',
  1041: 'NavIC 軌道情報', 1042: 'BeiDou 軌道情報', 1044: 'QZSS 軌道情報', 1045: 'Galileo 軌道情報（F/NAV）', 1046: 'Galileo 軌道情報（I/NAV）',
  1230: 'GLONASS コードと位相の偏差',
};
const MSM = ['GPS', 'GLONASS', 'Galileo', 'SBAS', 'QZSS', 'BeiDou', 'NavIC']; // 1071から10番ずつ．1の位が種類1〜7
function title(num) {
  const type = num % 10, system = MSM[Math.floor(num / 10) - 107];
  return TITLES[num] || (system && type >= 1 && type <= 7 ? `${system} MSM${type}` : '');
}

/* ---- 座標（WGS84の楕円体．GRS80との差は0.1 mm） ---- */

const AXIS = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), DEG = Math.PI / 180;

function toEcef(lat, lon, h) {
  const p = lat * DEG, l = lon * DEG, n = AXIS / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  return [(n + h) * Math.cos(p) * Math.cos(l), (n + h) * Math.cos(p) * Math.sin(l), (n * (1 - E2) + h) * Math.sin(p)];
}
/* 地心直交座標から緯度，経度[°]，楕円体高[m]．緯度を繰り返しで求める */
function toGeodetic(x, y, z) {
  const r = Math.hypot(x, y);
  let p = Math.atan2(z, r * (1 - E2)), n;
  for (let i = 0; i < 10; i++) {
    n = AXIS / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
    p = Math.atan2(z + E2 * n * Math.sin(p), r);
  }
  n = AXIS / Math.sqrt(1 - E2 * Math.sin(p) ** 2);
  // 極の近くでも割り算が0に近づかない形
  return { lat: p / DEG, lon: Math.atan2(y, x) / DEG, h: r * Math.cos(p) + z * Math.sin(p) - AXIS * AXIS / n };
}
/* 基準局までの水平距離[m]．高さは使わない．楕円体面の2点の弦を，平均の半径で弧に直す */
function distance(station, lat, lon) {
  if (!station || ![station.lat, station.lon, lat, lon].every(Number.isFinite)) return null;
  const a = toEcef(station.lat, station.lon, 0), b = toEcef(lat, lon, 0), mean = 6371000;
  return 2 * mean * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / (2 * mean)));
}

/* bodyのatビット目からsizeビット．38ビットまであるので，掛け算で集める */
function bits(body, at, size, signed) {
  let v = 0;
  for (let i = at; i < at + size; i++) v = v * 2 + ((body[i >> 3] >> (7 - (i & 7))) & 1);
  return signed && v >= 2 ** (size - 1) ? v - 2 ** size : v;
}
/* 1005か1006の本体から基準局の座標．座標が入っていなければ（全部0など）null */
function stationOf(body, t) {
  if (body.length < 19) return null;
  const [x, y, z] = [34, 74, 114].map((at) => bits(body, at, 38, true) / 1e4), at = toGeodetic(x, y, z);
  return Math.abs(at.h) < 100000 ? { id: bits(body, 12, 12), x, y, z, ...at, t } : null;
}

/* ---- 監視 ---- */

/* buf[i]の0xD3から始まる枠の全長．枠でなければ-1，長さの欄がまだなければ0 */
function sizeAt(buf, i) {
  if (i + 1 < buf.length && buf[i + 1] & 0xfc) return -1;
  return i + 2 < buf.length ? 6 + (((buf[i + 1] & 3) << 8) | buf[i + 2]) : 0;
}
/* buf[i]から，CRCの合う枠が全部そろっていれば全長．なければ0 */
function goodAt(buf, i) {
  const n = sizeAt(buf, i);
  return n > 0 && i + n <= buf.length && crc24q(buf.subarray(i, i + n)) === 0 ? n : 0;
}
function nextGood(buf, i) {
  while ((i = buf.indexOf(SYNC, i)) >= 0 && !goodAt(buf, i)) i++;
  return i;
}

const period = (a) => (a.length < 2 ? 0 : (a[a.length - 1] - a[0]) / (a.length - 1)); // 平均の周期[ms]
const pause = (ms) => Math.max(STALE, 2.5 * ms); // これだけあいたら，止まったとみなす[ms]

class Monitor {
  constructor() { this.reset(); }
  reset() {
    Object.assign(this, { bytes: 0, frames: 0, bad: 0, last: null, station: null });
    this._rest = new Uint8Array(0); // まだ枠になっていない分
    this._skip = 0; // 壊れた枠の範囲の残り．この中の0xD3は，別の壊れた枠として数えない
    this._flow = []; // [t, バイト数]
    this._nums = new Map(); // 番号 → {n, bad, last, time:MSMの時刻, t:[届いた時刻．同じ回の続きは除く]}
  }

  push(bytes, t) {
    this.bytes += bytes.length;
    this._flow.push([t, bytes.length]);
    while (this._flow.length && this._flow[0][0] <= t - WINDOW) this._flow.shift();
    const buf = new Uint8Array(this._rest.length + bytes.length);
    buf.set(this._rest);
    buf.set(bytes, this._rest.length);
    const end = this._read(buf, t);
    this._skip = Math.max(0, this._skip - end);
    this._rest = buf.slice(end);
  }

  /* bufを読み，読み終えた位置を返す．残りは続きが来てから読み直す */
  _read(buf, t) {
    let i = 0;
    while ((i = buf.indexOf(SYNC, i)) >= 0) {
      const size = sizeAt(buf, i), good = goodAt(buf, i);
      if (good) {
        this._good(buf.subarray(i + 3, i + good - 3), t);
        i += good;
        this._skip = 0;
      } else if (size < 0) i++;
      else {
        /* 続きを待つか，壊れているか．待つ間に後ろで正しい枠がそろったら，途中で切れた枠と分かる．
           長さの欄が化けていても，最大の1029バイトまで待たずに済む */
        const whole = size > 0 && i + size <= buf.length, next = whole ? 0 : nextGood(buf, i + 1);
        if (next < 0) return i;
        if (i >= this._skip) {
          this._broken(buf.subarray(i + 3, whole ? i + size - 3 : next));
          this._skip = i + size;
        }
        i++;
      }
    }
    return buf.length;
  }

  _good(body, t) {
    this.frames++;
    this.last = t;
    if (body.length < 2) return; // 長さ0の枠は，間を埋めるだけのもの
    const num = bits(body, 0, 12);
    const m = this._nums.get(num) || { n: 0, bad: 0, last: null, t: [] };
    this._nums.set(num, m);
    const time = title(num).includes('MSM') ? bits(body, 24, 30) : 0; // 回線が遅れて，時刻の違うMSMがまとまって届いたら，別の回と数える
    const more = m.last !== null && t - m.last < SAME && time === m.time;
    if (m.t.length > 1 && t - m.last >= pause(period(m.t))) m.t = []; // 止まったあとは数え直す
    m.n++;
    m.last = t;
    m.time = time;
    if (!more) m.t.push(t);
    if (m.t.length > KEEP) m.t.shift();
    if (num === 1005 || num === 1006) this.station = stationOf(body, t);
  }

  _broken(body) {
    this.bad++;
    const m = body.length < 2 ? null : this._nums.get(bits(body, 0, 12));
    if (m) m.bad++;
  }

  rate(t) {
    return this._flow.reduce((sum, [at, n]) => (at > t - WINDOW && at <= t ? sum + n : sum), 0) / (WINDOW / 1000);
  }

  list(t) {
    return [...this._nums].sort(([a], [b]) => a - b).map(([num, m]) => {
      const ms = period(m.t);
      return { num, title: title(num), n: m.n, bad: m.bad, period: ms ? ms / 1000 : null, rate: ms && t - m.last < pause(ms) ? 1000 / ms : 0, last: m.last };
    });
  }
}

/* list()の1行が，止まっているか．1回だけ届いたものは，30秒までは止まったとみなさない */
const stopped = (row, t) => !row.rate && (row.period != null || t - row.last >= ONCE);

const api = { Monitor, crc24q, fromBase64, title, distance, stopped };
if (typeof module !== 'undefined') module.exports = api; else root.RTCM = api;
})(this);
