"""照片分类测试只使用新建的合成小库，绝不使用正式台账和用户相册。"""
from contextlib import closing
from io import BytesIO
from pathlib import Path
import shutil
import sqlite3
import unittest
from uuid import uuid4

from PIL import Image

import habit_archive
import ledger
import pocket_store


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parent / ('archive-test-' + uuid4().hex)
        self.root.mkdir()
        self.addCleanup(shutil.rmtree, self.root)
        base = self.root / '工作台'
        path, folder, _ = ledger.main_paths(base)
        folder.mkdir(parents=True)
        out = BytesIO()
        Image.new('RGB', (2, 2), 'red').save(out, 'JPEG')
        self.data = out.getvalue()
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(ledger.SCHEMA)
            db.executemany('INSERT INTO meta VALUES (?,?)', [('version', '1'), ('mobile', 'demo')])
            db.execute("INSERT INTO history VALUES ('records',0,'Y001',?)", (ledger.encode({'id': 'Y001'}),))
        self.book = ledger.Ledger(base)
        self.assertEqual(self.book.base.parent, self.root)
        img = self.book.upload(BytesIO(self.data), len(self.data))
        self.photo = dict(id='F' + 32 * 'A', name='照片.jpg', **img)
        self.source = self.book.files / img['hash']
        self.entry = dict(id='R' + 'A' * 32, date='2026-12-26', kind='进货',
                          project='1#楼', partner='钢厂', title='圆管', attach=[self.photo])

    def send(self):
        pocket_store.append(self.book, {'record': self.entry})

    def update(self, **kwargs):
        request = self.book.snapshot()
        request['state']['records'][0].update(**kwargs)
        self.book.save(request)

    def sync(self, *args):
        return habit_archive.sync(self.book, *args)

    def test_sync_and_corrections(self):
        self.assertEqual(self.sync(), dict(saved=0, existing=0, paths=[], errors=[]))
        self.entry['kind']='其他'
        self.send()
        self.assertEqual(self.sync(['Y001'])['saved'], 0)
        first = self.sync([self.entry['id']])
        self.assertEqual(first['saved'], 1, first)
        self.assertTrue(first['paths'][0].startswith('其他/12月/2026-12-26_1#楼_钢厂_圆管_'))
        original = self.root / first['paths'][0]
        self.assertEqual(original.read_bytes(), self.data)
        self.assertEqual(self.sync()['existing'], 1)
        self.update(date='2027-01-03', kind='退回', project='../a:b/*\\?')
        second = self.sync()
        self.assertEqual(second['saved'], 1, second)
        self.assertFalse(original.exists())
        self.assertTrue(second['paths'][0].startswith('其他进发货单/1月/2027-01-03_a_b_钢厂_'))
        self.assertEqual((self.root / second['paths'][0]).read_bytes(), self.data)
        self.assertEqual(self.source.read_bytes(), self.data)
        self.assertEqual(self.sync()['existing'], 1)
        for kind, folder in [('错贴', '其他'), ('退回', '其他进发货单')]:
            self.update(kind=kind)
            result = self.sync()
            self.assertEqual(result['saved'], 1, result)
            self.assertTrue(result['paths'][0].startswith(folder + '/1月/2027-01-03_'))
        self.assertEqual(len(list(self.root.rglob('*.jpg'))), 2)
        self.assertEqual(len(list((self.book.base / '单据原件').rglob('*.jpg'))), 1)

    def test_changed_file_preserved(self):
        self.entry['kind']='其他'
        self.send()
        path = self.root / self.sync()['paths'][0]
        path.write_bytes(b'manual edit')
        self.update(date='2027-04-01')
        report = self.sync()
        self.assertTrue(report['errors'])
        self.assertEqual(report['saved'], 0)
        self.assertEqual(path.read_bytes(), b'manual edit')
        self.assertEqual(self.source.read_bytes(), self.data)

    def test_no_copy_of_nonphoto_or_corrupt_original(self):
        self.entry['kind']='其他'
        other = dict(id='F' + 'C'*32, name='清单.xlsx', **self.book.upload(BytesIO(b'xlsx'), 4))
        self.entry['attach'].append(other)
        self.send()
        self.source.write_bytes(b'X'*len(self.data))
        report = self.sync()
        self.assertEqual(len(report['errors']), 1)
        self.assertEqual(report['saved'], 0)
        self.assertFalse(list((self.root / '其他').rglob('*.*')))


if __name__ == '__main__':
    unittest.main()
