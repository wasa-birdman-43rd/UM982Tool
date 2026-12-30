"""app/api.py の約束（docs/CONTRACT.md 第7節）．作った担当（結合）が expectedFailure の印を外す．"""

import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app import __version__  # noqa: E402
from app.api import Api  # noqa: E402

NAMES = {
    'ports', 'open', 'close', 'write', 'poll', 'record',
    'corr_open', 'corr_close', 'corr_list', 'load', 'save', 'save_file', 'open_file', 'info', 'quit',
    'prefs', 'flash', 'browse', 'machine',
}  # fmt: skip
OK = {'ok': True, 'error': ''}


class FakeLink:
    def __init__(self):
        self.calls = []

    def ports(self):
        return [{'device': 'COM3', 'name': 'USB-SERIAL', 'id': '1A86:7523:'}]

    def open(self, port, baud):
        self.calls.append(('open', port, baud))
        return {'ok': True, 'baud': 115200, 'error': ''}

    def close(self):
        return OK

    def write(self, data):
        self.calls.append(('write', data))
        return OK

    def record(self, on, folder=None):
        self.calls.append(('record', on, bool(folder)))
        return {'ok': True, 'path': 'a.log', 'bytes': 0, 'error': ''}

    def poll(self):
        return {
            'state': 'open', 'opens': 1, 'port': 'COM3', 'baud': 115200, 'lines': ['a'], 't': [1.0], 'now': 2.0,
            'dropped': 0, 'error': '', 'rec': {'on': False, 'path': '', 'bytes': 0},
        }  # fmt: skip


class FakeCorr:
    state = {
        'state': 'open', 'kind': 'ntrip', 'name': 'TEST', 'bytes': 4, 'sent': 4,
        'rate': 1.0, 'age': 0.1, 'sent_age': 0.1, 'error': '',
    }  # fmt: skip

    def open(self, config):
        return OK

    def close(self):
        return OK

    def list(self, config):
        return {**OK, 'list': []}

    def poll(self):
        return dict(self.state), [(1.5, b'\xd3\x00\x13'), (1.75, b'\xff')]


class FakeStore:
    def load(self):
        return {'version': 1}

    def save(self, settings, before):
        return OK


class FakeWindow:
    path = ''
    closed = 0
    flashed = 0

    def save(self, name):
        return self.path

    def open(self, kind):
        return self.path

    def quit(self):
        self.closed += 1

    def flash(self):
        self.flashed += 1


class Broken:
    """どの関数を呼んでも例外になる部品．"""

    def __getattr__(self, name):
        raise RuntimeError('himitsu-9713')


class ApiTest(unittest.TestCase):
    def setUp(self):
        self.link, self.window = FakeLink(), FakeWindow()
        self.api = Api(self.link, FakeCorr(), FakeStore(), self.window)

    def test_only_these_names_are_public(self):
        self.assertEqual({name for name in dir(self.api) if not name.startswith('_')}, NAMES)

    def test_info(self):
        self.assertEqual(self.api.info(), {'version': __version__})

    def test_prefs(self):
        self.assertEqual(self.api.prefs({'link.gap': 2}), OK)
        self.assertEqual(self.api.prefs({}), OK)
        for bad in (None, [], 'x', 3):
            result = self.api.prefs(bad)
            self.assertEqual((result['ok'], bool(result['error'])), (False, True))

    def test_flash(self):
        self.assertEqual(self.api.flash(), OK)
        self.assertEqual(self.window.flashed, 1)

    def test_quit(self):
        self.assertEqual(self.api.quit(), OK)
        self.assertEqual(self.window.closed, 1)

    def test_passes_through(self):
        self.assertEqual(self.api.ports(), self.link.ports())
        self.assertEqual(self.api.open('COM3', 'auto'), {'ok': True, 'baud': 115200, 'error': ''})
        self.assertEqual(self.api.record(True)['path'], 'a.log')
        self.assertEqual(self.link.calls, [('open', 'COM3', 'auto'), ('record', True, True)])
        self.assertEqual(self.api.corr_list({}), {'ok': True, 'error': '', 'list': []})
        self.assertEqual((self.api.close(), self.api.corr_open({}), self.api.corr_close(), self.api.save({})), (OK, OK, OK, OK))
        self.assertEqual(self.api.load(), {'version': 1})

    def test_write_adds_crlf(self):
        self.assertEqual(self.api.write('VERSIONA'), OK)
        self.assertEqual(self.link.calls, [('write', b'VERSIONA\r\n')])
        result = self.api.write('設定')
        self.assertFalse(result['ok'])
        self.assertTrue(result['error'])
        self.assertEqual(len(self.link.calls), 1)

    def test_poll(self):
        self.assertEqual(self.api.poll(), {**self.link.poll(), 'corr': FakeCorr.state, 'rtcm': [[1.5, '0wAT'], [1.75, '/w==']]})

    def test_files(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertEqual(self.api.save_file('a.csv', 'x'), {'ok': False, 'path': '', 'text': '', 'error': ''})  # やめた
            self.assertEqual(self.api.open_file('log'), {'ok': False, 'path': '', 'text': '', 'error': ''})
            self.window.path = str(Path(folder) / '結果.csv')
            self.assertEqual(self.api.save_file('a.csv', '\ufeff方位\r\n'), {'ok': True, 'path': self.window.path, 'text': '', 'error': ''})
            self.assertEqual(Path(self.window.path).read_bytes(), '\ufeff方位\r\n'.encode())  # 改行を変えない
            Path(self.window.path).write_bytes(b'a\r\n\xff\n')
            self.assertEqual(self.api.open_file('log')['text'], 'a\r\n\xff\n')
            self.assertEqual(self.api.open_file('rtcm'), {'ok': True, 'path': self.window.path, 'text': '', 'error': ''})
            self.assertFalse(self.api.open_file('config')['ok'])  # UTF-8として読めない

    def test_no_exception_goes_out(self):
        api = Api(Broken(), Broken(), Broken(), Broken())
        for name, args in {
            'open': ('COM3', 115200), 'close': (), 'write': ('A',), 'poll': (), 'record': (True,), 'corr_open': ({},),
            'corr_close': (), 'corr_list': ({},), 'save': ({},), 'save_file': ('a', ''), 'open_file': ('log',), 'quit': (), 'flash': (),
        }.items():  # fmt: skip
            with self.subTest(name=name):
                result = getattr(api, name)(*args)
                self.assertIs(result['ok'], False)
                self.assertRegex(result['error'], r'[ぁ-んァ-ン一-龥]')
                self.assertNotIn('himitsu', result['error'])
        self.assertEqual((api.ports(), api.load()), ([], {}))


if __name__ == '__main__':
    unittest.main()
