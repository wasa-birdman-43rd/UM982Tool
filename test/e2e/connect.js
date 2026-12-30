// ポートを選んでつなぎ，出力を始め，診断がPLAN第4節の表のとおりになるまで．場面の中身は _connect.js
'use strict';
const { suite, scene } = require('./_kit.js');

suite(() => { for (const [name, work] of Object.entries(require('./_connect.js'))) scene(name, work); });
