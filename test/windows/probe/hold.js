// 一時的な調査．共有なしで開いたファイルを，nodeが読めるか．一番前の窓は何か
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { execFileSync, spawn } = require('node:child_process');
const at = path.join(fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), '鳥人間 電装-')), 'つかんだまま.bin');
fs.writeFileSync(at, 'x');
const held = spawn('python', ['-X', 'utf8', '-c', `
import sys,time; sys.path.insert(0,'test/windows'); import _win; win=_win.make(); win.hold(sys.argv[1]); print('held',win._held,flush=True)
print('前',win.front(),[(o['title'],o['class'],o['pid']) for o in win.windows(True)],flush=True)
time.sleep(6)`, at], { stdio: ['pipe', 'pipe', 'inherit'] });
held.stdout.on('data', (d) => console.log(String(d)));
const got = {};
const timer = setInterval(() => { let r; try { fs.readFileSync(at); r = '読めた'; } catch (e) { r = e.code; } got[r] = (got[r] || 0) + 1; }, 20);
setTimeout(() => { clearInterval(timer); console.log('RESULT hold node', process.version, process.env.ImageOS, process.env.ImageVersion, JSON.stringify(got)); process.exit(0); }, 6000);
