"""Windowsの試験の台（test/windows/）のうち，Linuxでも確かめられるところ．"""

import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE / 'windows')]
import _win  # noqa: E402
import run  # noqa: E402

from test.test_check import png  # noqa: E402
from test.needs import ABSENT, WINDOWS  # noqa: E402


class Fake(_win.Processes):
    """決めた一覧を見る．all は {番号: (親, 名前, 作られた時刻)}，orders は {番号: 起動の命令}．"""

    def __init__(self):
        self.all, self.orders = {}, {}
        super().__init__()

    def _keep(self):  # 見るのは，試験が頼んだときだけ
        pass

    def _snapshot(self):
        return {pid: (parent, name) for pid, (parent, name, _) in self.all.items()}

    def _state(self, pid):
        return (self.all[pid][2], '') if pid in self.all else (None, '番号がない')

    def _usage(self, pid):
        return 0, 0

    def _command(self, pid):
        return self.orders.get(pid, '')


class ProcessesTest(unittest.TestCase):
    def names(self, tool):
        return sorted(one['name'] for one in tool.processes())

    def test_number_used_again(self):
        """前に起動したものの番号を，次に起動したものが使い回しても，その子を見失わない．起動と終了をくり返すと起きる．"""
        tool = Fake()
        tool.all = {10: (1, 'exe1', 100), 11: (10, 'child1', 101)}
        tool.follow(10)
        self.assertEqual(self.names(tool), ['child1', 'exe1'])
        tool.all = {10: (1, 'exe2', 200), 12: (10, 'child2', 201), 13: (12, 'web2', 202)}
        tool.follow(10)
        self.assertEqual(self.names(tool), ['child2', 'exe2', 'web2'])

    def test_children_of_a_stranger(self):
        """終わったあとの番号を，別のものが使い回したら，その子は入れない．親が先に終わった子は入れる．"""
        tool = Fake()
        tool.all = {10: (1, 'exe', 100), 11: (10, 'child', 101)}
        tool.follow(10)
        self.assertEqual(self.names(tool), ['child', 'exe'])
        tool.all = {10: (1, 'other', 200), 11: (10, 'child', 101), 12: (10, 'others', 201), 13: (11, 'web', 202)}
        self.assertEqual(self.names(tool), ['child', 'web'])
        del tool.all[10]
        self.assertEqual(self.names(tool), ['child', 'web'])  # 使い回したものが終わっても，その子を入れない

    def test_number_used_again_inside(self):
        """先に終わった子の番号を，同じexeの次の子が使い回しても，その子と，子の子を見失わない．"""
        tool = Fake()
        tool.all = {10: (1, 'exe', 100), 12: (10, 'short', 101)}
        tool.follow(10)
        self.assertEqual(self.names(tool), ['exe', 'short'])
        tool.all = {10: (1, 'exe', 100), 11: (12, 'render', 152), 12: (10, 'web', 150), 13: (12, 'gpu', 151)}  # 子の子は，親の番号より前にも後ろにも並ぶ
        self.assertEqual(self.names(tool), ['exe', 'gpu', 'render', 'web'])
        tool.all = {10: (1, 'exe', 100), 12: (1, 'other', 300), 14: (12, 'others', 301)}  # 関係のないものが使い回したときは，入れない
        self.assertEqual(self.names(tool), ['exe'])

    def test_web_view_whose_parent_was_never_seen(self):
        """exeとWebView2の間のプロセスが，見回りの間に始まって終わっても，WebView2と，その子を見失わない（実行53240193258）．"""
        tool, web = Fake(), 'msedgewebview2.exe'
        order = '"C:\\Program Files (x86)\\msedgewebview2.exe" --embedded-browser-webview=1 --webview-exe-name=UM-center.exe --mojo-named-platform-channel-pipe={}.5.1844674407370955161'.format
        tool.all = {10: (1, 'UM-center.exe', 100), 11: (10, 'UM-center.exe', 101)}
        tool.follow(10)
        self.assertEqual(len(tool.processes()), 2)
        tool.all.update({30: (20, web, 150), 31: (30, web, 151)})  # 20は，一覧に1度も出なかった
        self.assertEqual([one['pid'] for one in tool.processes()], [10, 11])  # 命令を読めない間は，足さない
        tool.orders = {30: order(11), 31: '"msedgewebview2.exe" --type=renderer'}
        self.assertEqual([one['pid'] for one in tool.processes()], [10, 11, 30, 31])
        self.assertEqual(tool.hosts(), [[30, 11]])

        tool.all.update({40: (21, web, 160), 41: (21, web, 90), 42: (21, 'other.exe', 160), 43: (21, web, 160)})
        tool.orders.update({40: order(99), 41: order(11), 42: order(11), 43: order(110)})  # 別のexeのもの，同じ番号を前に使ったexeのもの，WebView2でないもの，番号の始めだけが同じもの
        self.assertEqual([one['pid'] for one in tool.processes()], [10, 11, 30, 31])

    def test_whose(self):
        """子孫でないと言うときの文に足す，その番号の正体と，追っているもの．"""
        tool = Fake()
        tool.all = {10: (1, 'exe', 100), 20: (15, 'other', 90)}
        tool.orders = {20: 'other.exe --a'}
        tool.follow(10)
        want = {'番号': 20, '親': 15, '親の様子': '一覧にない', '名前': 'other', '作られた時刻': 90, '命令': 'other.exe --a', '追っているもの': [[10, 'exe', '動いている', 100]]}
        self.assertEqual(tool.whose(20), want)
        tool.all[15] = (1, 'parent', 80)
        self.assertEqual(tool.whose(20), {**want, '親の様子': 'parent'})
        tool.all[15] = (1, 'later', 400)
        self.assertEqual(tool.whose(20), {**want, '親の様子': '番号を使い回した別のもの（later）'})
        self.assertEqual(tool.whose(None)['名前'], None)


class RunTest(unittest.TestCase):
    def test_tidy_removes_only_what_the_test_made(self):
        with tempfile.TemporaryDirectory() as name:
            logs = Path(name) / 'UM-center'
            self.assertEqual(run.tidy(logs, run.listing(logs), logs.is_dir()), [])  # 記録のフォルダがまだない
            logs.mkdir()
            (logs / 'um982_old.log').write_text('前からあった')
            before = run.listing(logs)
            (logs / 'um982_new.log').write_text('試験の記録')
            self.assertEqual(run.tidy(logs, before, True), ['um982_new.log'])
            self.assertEqual([path.name for path in logs.iterdir()], ['um982_old.log'])
            (logs / 'um982_old.log').unlink()
            (logs / 'um982_new.log').write_text('試験の記録')
            run.tidy(logs, set(), False)  # 試験の前になかったフォルダは，空なら消す
            self.assertFalse(logs.exists())

    def test_each_failure_has_its_own_reason(self):
        script = (
            "const { describe, it } = require('node:test');\n"
            "describe('組', () => { for (const x of ['一', '二']) it(x, () => { throw new Error(`理由${x}` + 'あ'.repeat(3000)); }); it('三', () => {}); });\n"
        )
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / 'a.js'
            path.write_text(script, encoding='utf-8')
            out = run.check.run('a', ['node', '--test-reporter=spec', path]).out
        found = run.failures(out)
        self.assertEqual([name for name, _ in found], ['一', '二'], out)
        for (name, body), text in zip(found, map(run.cut, (body for _, body in found))):
            self.assertIn(f'理由{name}', text)
            self.assertLess(len(text.encode()), 4000)
        self.assertRegex(','.join(run.passes(out)), r'^三 [\d.]+秒$')

    def test_skipped_tests_fail(self):
        """飛ばしたもの，todo，1件もないものは，落ちたものがなくても失敗にする．"""
        head = "const { describe, it } = require('node:test');\n"
        cases = (
            ("it('a', () => {});", []),
            ("it('a', () => {}); it.skip('b', () => {}); it.todo('c');", ['skip 1，todo 1 が残っている']),
            ("describe.skip('組', () => { it('a', () => {}); });", ['skip 1 が残っている']),
            ("describe('組', () => {});", ['試験が1件もない']),
            ("it('a', () => { throw new Error('理由'); }); it.skip('b', () => {});", ['Error: 理由', 'skip 1 が残っている']),
        )
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / 'a.js'
            for text, want in cases:
                with self.subTest(text):
                    path.write_text(head + text, encoding='utf-8')
                    found = run.faults(run.check.run('a.js', ['node', '--test-reporter=spec', path]))
                    self.assertEqual(len(found), len(want), found)
                    for (where, body), reason in zip(found, want):
                        self.assertTrue(where.startswith('a.js'), where)
                        self.assertIn(reason, body)

    def test_every_photo_is_there(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            good = png([(0, [bytes([shade] * 3) for shade in range(0, 200, 10)])] * 20)
            want = {f'connect-{one}.png' for one in run.PHOTOS['connect']} | {f'rig-{one}.png' for one in run.PHOTOS['rig']}
            for one in want:
                (folder / one).write_bytes(good)
            self.assertEqual(run.photo_faults(folder, {'connect', 'rig', 'close'}, windows=True), [])
            (folder / 'connect-OK.png').unlink()
            (folder / 'look-std.png').write_bytes(good)
            self.assertEqual(run.photo_faults(folder, {'connect', 'rig'}, windows=True), ['connect-OK.png：画像がない', 'look-std.png：photos.json にない'])
            self.assertEqual(run.photo_faults(folder / 'なし', {'files', 'rig'}, windows=False), [])  # 本物の窓は，Linuxでは撮れない
        self.assertEqual(sum(map(len, run.PHOTOS.values())), 35)
        scripts = {path.name.partition('.')[0] for path in run.HERE.glob('*.js')}
        self.assertLessEqual(set(run.PHOTOS), scripts)

    def test_notes_are_split(self):
        lines = [f'{i} ' + 'あ' * 300 for i in range(20)]
        found = list(run.pages(lines))
        self.assertEqual('\n'.join(found).split('\n'), lines)
        self.assertLess(max(len(page.encode()) for page in found), 4000)


@unittest.skipIf(WINDOWS, ABSENT + 'sh，sleep，/proc')  # Windowsの側は，test/windows/connect.js が確かめる
class ProcessTest(unittest.TestCase):
    def parent(self, win):
        """sleepを起動した親．標準入力を閉じると，親だけが終わる．"""
        parent = subprocess.Popen(['sh', '-c', 'sleep 60 & read x'], stdin=subprocess.PIPE)
        end = time.monotonic() + 20
        while (parent.pid, 'sleep') not in win._snapshot().values() and time.monotonic() < end:
            time.sleep(0.02)
        return parent

    def test_orphans_are_found_and_only_ours_are_killed(self):
        other = subprocess.Popen(['sleep', '60'])
        win = _win.make()
        parent = self.parent(win)
        try:
            win.follow(parent.pid)
            end = time.monotonic() + 20
            while len(win._runs[-1]) < 2 and time.monotonic() < end:  # こまめに見る側が，子を見つけるまで
                time.sleep(0.02)
            parent.communicate()  # 先に終わる親．子だけが残る
            self.assertEqual([one['name'] for one in win.processes()], ['sleep'])
            self.assertEqual(list(win.commands().values()), ['sleep 60'])
            win.kill()
            self.assertEqual(win.processes(), [])
            self.assertIsNone(other.poll())
            os.kill(other.pid, 0)
        finally:
            other.kill()
            other.wait()

    def test_what_became_of_each_process(self):
        """窓が見つからないときの文に足す，プロセスの様子．"""
        win = _win.make()
        parent = self.parent(win)
        try:
            self.assertEqual(win._fates(), [])  # まだ何も追っていない
            win.follow(parent.pid)
            self.assertEqual([rest for _, *rest in win._fates()], [['sh', '動いている'], ['sleep', '動いている']])
            parent.communicate()
            self.assertEqual([rest for _, *rest in win._fates()], [['sh', '番号がない'], ['sleep', '動いている']])
        finally:
            win.end()

    def test_a_list_that_cannot_be_read_is_not_an_empty_list(self):
        win, real = _win.make(), _win.Linux._snapshot
        child = subprocess.Popen(['sleep', '60'])
        try:
            win.follow(child.pid)
            with mock.patch.object(_win.Linux, '_snapshot', side_effect=OSError('読めない')):
                self.assertRaises(OSError, win.processes)
                time.sleep(0.5)  # こまめに見る側は，止まらない
            self.assertIn('読めない', win._missed)
            self.assertEqual([one['pid'] for one in win.processes()], [child.pid])
            with mock.patch.object(_win.Linux, '_snapshot', autospec=True, side_effect=real) as look:
                time.sleep(0.5)
                self.assertTrue(look.called)
        finally:
            win.end()
            child.wait()


if __name__ == '__main__':
    unittest.main()
