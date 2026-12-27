"""app/store.py の約束（docs/CONTRACT.md 第10節）．作った担当（結合）が expectedFailure の印を外す．"""

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from app.store import Store  # noqa: E402

SETTINGS = {
    'version': 1,
    'port': {'device': 'COM3', 'id': '1A86:7523:'},
    'baud': 'auto',
    'base': 0.5,
    'hints': False,
    'layout': '標準',
    'layouts': {'std': [1, 2.5, None]},
    'corr': {'kind': 'ntrip', 'host': 'caster.example', 'port': 2101, 'user': 'wasa'},
}


class StoreTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name) / '電装班' / 'UM982Tool'  # まだないフォルダ
        self.file = self.folder / 'settings.json'

    def test_nothing_saved(self):
        self.assertEqual(Store(self.folder).load(), {})

    @unittest.expectedFailure
    def test_round_trip(self):
        self.assertEqual(Store(self.folder).save(SETTINGS), {'ok': True, 'error': ''})
        self.assertEqual(Store(self.folder).load(), SETTINGS)
        self.assertEqual([path.name for path in self.folder.iterdir()], ['settings.json'])

    @unittest.expectedFailure
    def test_password_is_never_saved(self):
        secret = 'himitsu-9713'
        corr = {**SETTINGS['corr'], 'password': secret, 'Passwd': secret, 'list': [{'pw': secret, 'mount': 'A'}]}
        given = {**SETTINGS, 'corr': corr}
        self.assertTrue(Store(self.folder).save(given)['ok'])
        self.assertNotIn(secret, self.file.read_text(encoding='utf-8'))
        self.assertEqual(Store(self.folder).load()['corr'], {**SETTINGS['corr'], 'list': [{'mount': 'A'}]})
        self.assertEqual(given['corr']['password'], secret)  # 渡されたものは変えない

    @unittest.expectedFailure
    def test_broken_file_is_kept_aside(self):
        self.folder.mkdir(parents=True)
        for text in ('{"version": 1', '[1, 2]', '\x00\x00'):
            with self.subTest(text=text):
                self.file.write_text(text, encoding='utf-8')
                self.assertEqual(Store(self.folder).load(), {})
                self.assertFalse(self.file.exists())
                self.assertEqual((self.folder / 'settings.broken.json').read_text(encoding='utf-8'), text)

    @unittest.expectedFailure
    def test_failed_save_keeps_the_old_one(self):
        store = Store(self.folder)
        store.save(SETTINGS)
        result = store.save({'bad': object()})
        self.assertFalse(result['ok'])
        self.assertTrue(result['error'])
        self.assertEqual(json.loads(self.file.read_text(encoding='utf-8')), SETTINGS)


if __name__ == '__main__':
    unittest.main()
