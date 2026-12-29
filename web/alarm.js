/* 診断が悪くなったときの知らせ．いつ知らせるかと，音．画面には触らない．約束は docs/CONTRACT.md の第17節 */
(function (root) {
'use strict';

const LEVEL = { warn: 1, bad: 2 }; // 注意と異常．環境設定の「異常」「異常と注意」と同じ番号
/* 行ごとに，悪い状態が hold だけ続いたら知らせる．注意から異常に変わったら，もう1回．音と点滅は，別々に数える */
class Watch {
  constructor() { this.clear(); }
  clear() { this._since = new Map(); this._told = { sound: new Set(), flash: new Set() }; this._rang = null; }
  /* rowsは UM.diagnose の結果，nowは進むだけの時計[ms]．{sound, flash（off，bad，warn），hold, repeat [s]}
     → sound，flash：今，知らせるか．on：点滅を続けるか（悪い状態が続いている） */
  step(rows, now, { sound, flash, hold, repeat }) {
    const held = [];
    for (const r of rows) for (const level of [1, 2]) {
      const key = r.key + level;
      if (!((LEVEL[r.st] || 0) >= level)) { this._since.delete(key); this._told.sound.delete(key); this._told.flash.delete(key); continue; }
      if (!this._since.has(key)) this._since.set(key, now);
      if (now - this._since.get(key) >= hold * 1000) held.push([key, level]);
    }
    const tell = (what, least) => {
      const told = this._told[what], hit = held.filter(([, level]) => level >= least), fresh = hit.filter(([key]) => !told.has(key));
      for (const [key] of fresh) told.add(key);
      return [hit.length > 0, fresh.length > 0];
    };
    const [loud, ring] = tell('sound', LEVEL[sound]), [on, blink] = tell('flash', LEVEL[flash]);
    const again = loud && repeat > 0 && this._rang !== null && now - this._rang >= repeat * 1000;
    if (ring || again) this._rang = now;
    return { sound: ring || again, flash: blink, on };
  }
}

let audio = null;
/* 短い音を2つ．volumeは%．鳴らせなければ偽．止まっている間に頼んだ音を，あとから鳴らさない */
async function beep(volume) {
  try {
    audio = audio || new root.AudioContext();
    if (audio.state !== 'running' && !(await Promise.race([audio.resume().then(() => true), new Promise((done) => { setTimeout(done, 1000, false); })]))) return false;
    const gain = audio.createGain(), t0 = audio.currentTime + 0.02, v = volume / 100;
    gain.connect(audio.destination);
    gain.gain.setValueAtTime(0, t0);
    for (const at of [t0, t0 + 0.2]) {
      const tone = audio.createOscillator();
      tone.frequency.value = 880;
      tone.connect(gain);
      for (const [level, t] of [[0, at], [v, at + 0.01], [v, at + 0.11], [0, at + 0.12]]) gain.gain.linearRampToValueAtTime(level, t); // 端で「プツッ」と鳴らないように，少しずつ変える
      tone.start(at);
      tone.stop(at + 0.13);
    }
    return true;
  } catch { return false; } // 音を出す装置がないPC
}

const api = { Watch, beep };
if (typeof module !== 'undefined') module.exports = api; else root.ALARM = api;
})(this);
