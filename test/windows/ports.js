// 抜き差し，ないCOMポート，切断，つなぎ直し．場面の中身と期待は，Linuxの通し試験と同じもの（test/e2e/_reconnect.js）
'use strict';
const { suite, scene } = require('./_exe.js');

suite(() => { for (const [name, work] of Object.entries(require('../e2e/_reconnect.js'))) scene(name, work); }, 2);
