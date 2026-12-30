// 環境設定「グラフ」の効き目．画面は test/ui/_page.js で開く．期待値は手計算
const { effects } = require('./_run.js');
const { heading, gga, gst, gsv, run, drawing, scale, axis, LAT, LON } = require('./_graph.js');

const at = (layout, pane) => (ui) => ui.ev(([l, p]) => { APP.act('layout', l); if (p) APP.act('show', p); }, [layout, pane]);
/* 時間軸の左端の数字と，枠の右上の字 */
const span = (layout) => ({ value: 20, was: ['-60', '60 s'], now: ['-20', '20 s'], before: at(layout, 'series'), see: async (ui) => [(await axis(ui))[0], await ui.text('#p-series .lk')] });
const bands = (layout, was) => ({ value: ['cn', 'alt', 'hdg'], was, now: ['受信強度', '標高', '方位'], before: at(layout, 'series'), see: (ui) => ui.ev(() => [...document.querySelectorAll('#p-series .band')].sort((a, b) => a.offsetTop - b.offsetTop).map((n) => n.firstChild.textContent)) });

/* 値が1つも動かない1組：方位100°，ピッチ10°，方位のσ 0.5°，ピッチのσ 0.8°，基線長0.5 m，標高86.4 m，水平σ 0.5 m，補正の古さ10 s，受信強度40 dB-Hz */
const SAT = [[1, 10, 40, 40], [2, 40, 160, 40]], SET = [heading(), gga(5, 0, { age: '10.0' }), gst, gsv('GSV', SAT), gsv('GSVH', SAT)];
const only = (key) => async (ui) => { await at('std')(ui); await ui.set('graph.bands.std', [key]); await run(ui, [SET, SET, SET]); };
/* 縦軸の端．目盛りの字が，はじめの自動の並びから，端を決めたときの並びに変わる */
const edge = (key, value, was, now) => ({ value, was: was.split(' '), now: now.split(' '), before: only(key), see: scale });

/* 1 Hzで60点．はじめの28点は90°と110°，あとの32点は100° */
const swing = async (ui) => { await at('std')(ui); await ui.draw(); await run(ui, Array.from({ length: 60 }, (_, i) => [heading({ hdg: i < 28 ? 90 + 20 * (i % 2) : 100 })])); await ui.ev(() => PREFS.touch(['graph.sigma'])); }; // σの計算は1秒に1回．値を入れる前に描いたものを，残さない
/* 横の線の太さ[px]．色の濃さを，縦に足す．10.2°は，目盛り（9.5，10，10.5）の線と重ならない */
const thick = async (ui) => ui.ev(() => {
  const c = document.querySelector('#p-series canvas'), d = c.getContext('2d').getImageData(c.width - 200, 0, 1, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 2] - d[i] > 10) sum += (d[i + 3] / 255) * (180 - d[i]) / 180; // 主の色は #0050b4．地は透明
  return Math.round(sum);
});

/* 衛星3機．主は30，45，40，副は28，39，なし */
const three = async (ui) => { await at('std')(ui); await run(ui, [[gsv('GSV', [[1, 20, 40, 30], [2, 50, 160, 45], [3, 70, 280, 40]]), gsv('GSVH', [[1, 20, 40, 28], [2, 50, 160, 39]])]]); };
const under = async (ui) => (await drawing(ui, 'level')).texts.filter((t) => t.align === 'center').map((t) => t.s);
const numbers = async (ui) => (await under(ui)).filter((s) => /^0\d$/.test(s));
/* 棒の高さ（上限までに対する割合）と，目盛り */
const bars = async (ui) => { const d = await drawing(ui, 'level'), color = await ui.ev(() => PLOT.COLOR.main); return [d.rects.filter((r) => r.color === color).map((r) => (r.h / (d.h - 34 - 20)).toFixed(2)), d.texts.filter((t) => t.align === 'right').map((t) => t.s)]; };
/* 破線の高さ[dB-Hz]と色．目盛りの字の場所から読む */
const guide = async (ui) => {
  const d = await drawing(ui, 'level'), y = (s) => d.texts.find((t) => t.s === s && t.align === 'right').y - 4, per = (y('0') - y('50')) / 50;
  return d.lines.filter((l) => l.dash).filter((_, i) => i % 2).map((l) => [Math.round((y('0') - l.y) / per), l.color]);
};
const rings = async (ui) => { const d = await drawing(ui, 'sky'), big = Math.max(...d.arcs.map((a) => a.r)); return d.arcs.map((a) => (a.r / big).toFixed(3)); };

/* 位置を150点．はじめの50点は単独測位，あとの100点は，その2 m北でRTK Fix．平均は，はじめの点の1.333 m北 */
const spread = (more = {}) => async (ui) => {
  await at('corr')(ui);
  await run(ui, Array.from({ length: 150 }, (_, i) => [i < 50 ? gga(1) : gga(4, 2)]), 100);
  for (const [id, v] of Object.entries(more)) await ui.set(id, v);
  await ui.ev(() => PREFS.touch(['scatter.points'])); // 計算は1秒に1回なので，前の点のものを残さない
};
const base = () => ({ see: (ui) => ui.ev(() => [document.querySelector('tr[data-help="scatter.r50"] td').textContent, document.querySelector('#p-scatter h2 em').textContent]) });
const count = (ui) => ui.text('tr[data-help="scatter.count"] td');
const place = (v) => +v.toFixed(9);

effects(['graph'], {
  'graph.span.std': span('std'), 'graph.span.head': span('head'), 'graph.span.corr': span('corr'), 'graph.span.conf': span('conf'),
  'graph.bands.std': bands('std', ['方位', 'ピッチ', '基線長', '受信強度']), 'graph.bands.head': bands('head', ['方位', 'ピッチ', '方位のσ', '基線長']),
  'graph.bands.corr': bands('corr', ['解の種類', '補正の古さ', '水平 σ']), 'graph.bands.conf': bands('conf', ['方位', 'ピッチ', '基線長', '受信強度']),
  'graph.width': { value: 3, was: 1, now: 3, before: async (ui) => { await at('std')(ui); await ui.set('graph.bands.std', ['pitch']); await run(ui, Array.from({ length: 60 }, () => [heading({ pitch: 10.2 })])); }, see: thick },
  'graph.sigma': { value: 30, was: 'σ 6.89', now: 'σ30s 0.00', before: swing, see: (ui) => ui.text('#p-series .band small') }, // √(28×10²÷59)＝6.889
  'graph.y.hdg.lo': edge('hdg', 90, '99.5 100.0 100.5', '90 95 100'), 'graph.y.hdg.hi': edge('hdg', 110, '99.5 100.0 100.5', '100 105 110'),
  'graph.y.pitch.lo': edge('pitch', 0, '9.5 10.0 10.5', '0 5 10'), 'graph.y.pitch.hi': edge('pitch', 20, '9.5 10.0 10.5', '10 15 20'),
  'graph.y.hs.lo': edge('hs', 0, '0.45 0.50 0.55', '0.0 0.2 0.4 0.6'), 'graph.y.hs.hi': edge('hs', 1, '0.45 0.50 0.55', '0.4 0.6 0.8 1.0'),
  'graph.y.ps.lo': edge('ps', 0, '0.75 0.80 0.85', '0.0 0.5 1.0'), 'graph.y.ps.hi': edge('ps', 2, '0.75 0.80 0.85', '0.5 1.0 1.5 2.0'),
  'graph.y.len.lo': edge('len', 0, '0.495 0.500 0.505', '0.0 0.2 0.4 0.6'), 'graph.y.len.hi': edge('len', 1, '0.495 0.500 0.505', '0.4 0.6 0.8 1.0'),
  'graph.y.alt.lo': edge('alt', 80, '86.36 86.38 86.40 86.42 86.44', '80 85 90'), 'graph.y.alt.hi': edge('alt', 90, '86.36 86.38 86.40 86.42 86.44', '86 88 90'),
  'graph.y.sh.lo': edge('sh', 0, '0.495 0.500 0.505', '0.0 0.2 0.4 0.6'), 'graph.y.sh.hi': edge('sh', 1, '0.495 0.500 0.505', '0.4 0.6 0.8 1.0'),
  'graph.y.age.lo': edge('age', 0, '9.5 10.0 10.5', '0 5 10'), 'graph.y.age.hi': edge('age', 20, '9.5 10.0 10.5', '10 15 20'),
  'graph.y.cn.lo': edge('cn', 30, '36 38 40 42 44', '30 35 40'), 'graph.y.cn.hi': edge('cn', 50, '36 38 40 42 44', '40 45 50'),
  'graph.least': edge('hdg', 0.1, '99.5 100.0 100.5', '99.95 100.00 100.05'),
  'level.max': { value: 80, was: [['0.55', '0.82', '0.73'], ['0', '10', '20', '30', '40', '50']], now: [['0.38', '0.56', '0.50'], ['0', '10', '20', '30', '40', '50', '60', '70', '80']], before: three, see: bars }, // 30/55，45/55，40/55
  'level.sort': { value: 'cn', was: ['01', '02', '03'], now: ['02', '03', '01'], before: three, see: numbers },
  'level.numbers': { value: false, was: ['01', '28', '02', '39', '03', '—'], now: ['28', '39', '—'], before: three, see: under },
  'level.under': { value: 'diff', was: ['01', '28', '02', '39', '03', '—'], now: ['01', '+2', '02', '+6', '03', '—'], before: three, see: under },
  'level.guide': { value: true, was: [], now: [[35, '#000000']], before: three, see: guide },
  'sky.numbers': { value: false, was: ['G01', 'G02', 'G03'], now: [], before: three, see: async (ui) => (await drawing(ui, 'sky')).texts.map((t) => t.s).filter((s) => /^G/.test(s)).sort() },
  'sky.step': { value: 15, was: ['1.000', '0.667', '0.333'], now: ['1.000', '0.833', '0.667', '0.500', '0.333', '0.167'], before: three, see: rings },
  'sky.mask': { value: 18, was: [], now: [['0.800', '仰角 18°']], before: three, see: async (ui) => { const d = await drawing(ui, 'sky'), text = d.texts.find((t) => t.s.startsWith('仰角')); return d.arcs.filter((a) => a.dash).map((a) => [(a.r / d.arcs[0].r).toFixed(3), text.s]); } }, // (90−18)/90
  'scatter.center': { value: 'first', was: ['0.667', ''], now: ['2.000', '基準　はじめの点'], before: spread(), ...base() },
  'scatter.lat': { value: place(LAT), was: ['0.667', ''], now: ['2.000', '基準　決めた点'], before: spread({ 'scatter.center': 'point', 'scatter.lon': place(LON) }), ...base() },
  'scatter.lon': { value: place(LON), was: ['0.667', ''], now: ['2.000', '基準　決めた点'], before: spread({ 'scatter.center': 'point', 'scatter.lat': place(LAT) }), ...base() },
  'scatter.points': { value: 100, was: '150', now: '100', before: spread(), see: count },
  'scatter.use': { value: 'fix', was: '150', now: '100', before: spread(), see: count },
  'scatter.radius': { value: 2.5, was: '1.5 m', now: '2.5 m', before: spread(), see: async (ui) => { const { texts } = await drawing(ui, 'scatter'), i = texts.findIndex((t) => t.s === '外側の円'); return texts[i - 1].s; } },
});
