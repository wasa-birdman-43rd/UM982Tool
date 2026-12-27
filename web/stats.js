/* 平均，σ，位置の散らばり，静止試験，2点の差．画面には触らない．約束は docs/CONTRACT.md の第4節．
   骨組み：形だけを返す．中身は担当Fが作る */
(function (root) {
'use strict';

const mean = (v) => null;
const sd = (v) => null;
const circMean = (deg) => null;
const circSd = (deg) => null;
const unwrap = (deg) => [...deg];
const diffDeg = (a, b) => 0;
const percentile = (v, p) => null;
const enu = (ref, p) => ({ e: 0, n: 0, u: null });

const scatter = (pos) => !pos.length ? null : {
  n: pos.length, lat: pos[0].lat, lon: pos[0].lon, alt: pos[0].alt,
  pts: pos.map(({ t, q }) => ({ t, q, e: 0, n: 0, u: null })), r50: null, r95: null,
};
const avgPos = (pos) => null; // {lat,lon,alt,n,se,sn,su,q}
const twoPoint = (a, b) => null; // {e,n,u,h,d,az,sh}

const ITEMS = [['hdg', '方位', '°'], ['pitch', 'ピッチ', '°'], ['len', '基線長', 'm'], ['e', '東西', 'm'], ['n', '南北', 'm'], ['u', '高さ', 'm']];
class Static {
  constructor() { this.on = false; }
  start(t) { this.on = true; }
  add(rx) {}
  stop(t) { this.on = false; }
  result(t) {
    return { on: this.on, dur: 0, lat: null, lon: null, items: ITEMS.map(([key, label, unit]) => ({ key, label, unit, n: 0, mean: null, sd: null, max: null, miss: 0 })) };
  }
}
const staticCsv = (result) => '\ufeff';
const twoPointCsv = (result) => '\ufeff';

const api = { mean, sd, circMean, circSd, unwrap, diffDeg, percentile, enu, scatter, avgPos, twoPoint, Static, staticCsv, twoPointCsv };
if (typeof module !== 'undefined') module.exports = api; else root.STATS = api;
})(this);
