/* 補正データ（RTCM3）の監視．画面には触らない．約束は docs/CONTRACT.md の第3節．
   骨組み：形だけを返す．中身は担当Dが作る */
(function (root) {
'use strict';

const crc24q = (bytes) => 0; // CRC-24Q．初期値0，多項式0x1864CFB
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const title = (num) => ''; // 1074 → 'GPS MSM4'

class Monitor {
  constructor() { this.reset(); }
  reset() { Object.assign(this, { bytes: 0, frames: 0, bad: 0, last: null, station: null }); }
  push(bytes, t) { this.bytes += bytes.length; }
  rate(t) { return 0; } // B/s
  list(t) { return []; } // [{num,title,n,bad,period,rate,last}]
}
const distance = (station, lat, lon) => null; // m

const api = { Monitor, crc24q, fromBase64, title, distance };
if (typeof module !== 'undefined') module.exports = api; else root.RTCM = api;
})(this);
