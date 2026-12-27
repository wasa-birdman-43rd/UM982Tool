"""tools/check.py の試験．小さな作り物のリポジトリを作り，合格と失敗を見分けるかを確かめる．"""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / 'tools'))
import check  # noqa: E402

NODE_OK = "require('node:test')('a', () => {});\n"
NODE_BAD = "require('node:test')('壊れた試験', () => { throw new Error('理由 50%'); });\n"
NODE_TODO = "require('node:test')('a', {todo: true}, () => { throw new Error('まだ'); });\n"
PY = 'import unittest\nclass T(unittest.TestCase):\n'
PY_OK = PY + '    def test_a(self): pass\n'
PY_BAD = PY + "    def test_a(self): self.fail('だめ')\n"
PY_LEFT = PY + (
    "    @unittest.skip('あとで')\n    def test_a(self): pass\n"
    '    @unittest.expectedFailure\n    def test_b(self): self.fail()\n'
)
CPP_OK = 'int main() { return 0; }\n'
CPP_BAD = 'int main() { return 3; }\n'
SHOT = "require('fs').writeFileSync(process.argv[2] + '/a.png', 'x');\n"

EVERYTHING = {
    'test/a.test.js': NODE_OK,
    'test/test_a.py': PY_OK,
    'test/contract/test_b.py': PY_OK,
    'test/host/test_a.cpp': CPP_OK,
    'test/host/server.cpp': CPP_OK,
    'test/e2e/a.js': "process.exit(require('fs').existsSync('build/host/server') ? 0 : 1);\n",
    'test/e2e/b.py': 'pass\n',
    'tools/shots.js': SHOT,
}


class CheckTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def check(self, tree, *options, actions=False, **more):
        for name, text in tree.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')
        env = dict(os.environ, PYTHONUTF8='1', **more)
        env.pop('GITHUB_ACTIONS', None)
        if actions:
            env['GITHUB_ACTIONS'] = 'true'
        done = subprocess.run(
            [sys.executable, str(ROOT / 'tools/check.py'), '--root', str(self.root), *options],
            capture_output=True, text=True, encoding='utf-8', env=env, timeout=120,
        )
        return done.returncode, done.stdout + done.stderr

    def test_everything_passes_with_final(self):
        code, out = self.check(EVERYTHING, '--final')
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count('：合格（'), 5, out)

    def test_missing_parts_pass_only_without_final(self):
        code, out = self.check({'test/a.test.js': NODE_OK})
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count('まだない'), 4, out)
        code, out = self.check({}, '--final')
        self.assertEqual(code, 1, out)
        self.assertIn('2 Pythonの試験：失敗．まだない', out)

    def test_failure_stops_the_rest(self):
        code, out = self.check({**EVERYTHING, 'test/b.test.js': NODE_BAD})
        self.assertEqual(code, 1, out)
        self.assertIn('壊れた試験', out)
        self.assertNotIn('2 Python', out)

    def test_each_step_fails(self):
        broken = {
            2: {'test/contract/test_b.py': PY_BAD},
            3: {'test/host/test_a.cpp': CPP_BAD},
            4: {'test/e2e/b.py': 'raise SystemExit(1)\n'},
            5: {'tools/shots.js': '// 何も撮らない\n'},
        }
        for number, tree in broken.items():
            with self.subTest(step=number):
                code, out = self.check(tree, '--only', str(number))
                self.assertEqual(code, 1, out)
                self.assertIn(f'{number} {check.STEPS[number][0]}：失敗', out)

    def test_e2e_scripts_run_at_once(self):
        wait = (
            "const fs = require('fs'); fs.writeFileSync('ME', '');\n"
            "const end = Date.now() + 20000; (function look() { if (fs.existsSync('YOU')) return; if (Date.now() > end) process.exit(1); setTimeout(look, 20); })();\n"
        )
        tree = {f'test/e2e/{me}.js': wait.replace('ME', me).replace('YOU', you) for me, you in ('ab', 'ba')}
        code, out = self.check(tree, '--only', '4')
        self.assertEqual(code, 0, out)

    def test_compile_error_fails(self):
        code, out = self.check({'test/host/server.cpp': 'int main() { return x; }\n'}, '--only', '3')
        self.assertEqual(code, 1, out)
        self.assertIn('error:', out)

    @unittest.skipIf(os.name == 'nt', '偽のコンパイラはシェルの台本')
    def test_compile_does_not_touch_the_old_program(self):
        """作っている途中のものが，動かしているほかの試験から見えると，「Text file busy」で落ちる．"""
        fake = self.root / 'fake'  # 最後の引数に書いてから，前に作ったものの中身を seen に写すコンパイラ
        fake.write_text('#!/bin/sh\nfor out; do :; done\necho new > "$out"\ncat build/host/server > seen\nexit $FAIL\n', encoding='utf-8')
        fake.chmod(0o755)
        program = self.root / 'build/host/server'
        program.parent.mkdir(parents=True)
        for fail, left in (('1', 'old\n'), ('0', 'new\n')):
            program.write_text('old\n')
            os.utime(program, (0, 0))
            code, out = self.check({'test/host/server.cpp': CPP_OK}, '--only', '3', CXX=str(fake), FAIL=fail)
            self.assertEqual(code, int(fail), out)
            self.assertEqual(((self.root / 'seen').read_text(), program.read_text()), ('old\n', left))
            self.assertEqual([path.name for path in program.parent.iterdir()], ['server'])

    def test_same_name_in_two_folders_runs_once_each(self):
        tree = {'test/__init__.py': '', 'test/contract/__init__.py': '', 'test/test_a.py': PY_OK, 'test/contract/test_a.py': PY_OK}
        code, out = self.check(tree, '--only', '2')
        self.assertEqual(code, 0, out)
        self.assertIn('（2本，試験 2件，', out)
        code, out = self.check({'test/contract/test_a.py': PY_BAD}, '--only', '2')  # どちらも，自分のファイルを読む
        self.assertEqual(code, 1, out)
        self.assertIn('---- test/contract/test_a.py', out)
        self.assertNotIn('---- test/test_a.py', out)

    def test_empty_python_test_fails(self):
        code, out = self.check({'test/test_a.py': '# 試験が1つもない\n'}, '--only', '2')
        self.assertEqual(code, 1, out)

    def test_leftovers_fail_only_with_final(self):
        code, out = self.check({'test/a.test.js': NODE_TODO, 'test/test_a.py': PY_LEFT}, '--only', '1,2')
        self.assertEqual(code, 0, out)
        self.assertIn('残り todo 1', out)
        self.assertIn('残り skip 1，expectedFailure 1', out)
        for number in ('1', '2'):
            code, out = self.check({}, '--only', number, '--final')
            self.assertEqual(code, 1, out)
            self.assertIn('が残っている', out)

    def test_annotation_only_in_actions(self):
        code, out = self.check({'test/a.test.js': NODE_BAD}, '--only', '1')
        self.assertNotIn('::error', out)
        code, out = self.check({}, '--only', '1', actions=True)
        lines = [line for line in out.splitlines() if line.startswith('::error title=')]
        self.assertEqual(len(lines), 1, out)
        self.assertIn('理由 50%25', lines[0])
        self.assertIn('%0A', lines[0])

    def test_wrong_step_is_an_error(self):
        for only in ('6', 'x'):
            code, _ = self.check({}, '--only', only)
            self.assertEqual(code, 2)


class DigestTest(unittest.TestCase):
    def test_long_output_keeps_failed_names_and_tail(self):
        out = '✖ 最初の失敗\n' + 'x' * 60 + '\n' * 2 + ('途中\n' * 4000) + '最後の行'
        text = check.digest(out)
        self.assertLess(len(text), 7000)
        self.assertTrue(text.startswith('✖ 最初の失敗'))
        self.assertTrue(text.endswith('最後の行'))

    def test_timeout_is_a_failure(self):
        result = check.run('長い命令', [sys.executable, '-c', 'import time; print("a", flush=True); time.sleep(60)'], timeout=1)
        self.assertFalse(result.ok)
        self.assertIn('1秒で終わらない', result.out)


if __name__ == '__main__':
    unittest.main()
