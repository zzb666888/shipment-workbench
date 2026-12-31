"""独立小库回归。运行 python -B -m unittest test_pocket_store，不打开正式账本。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from io import BytesIO
from pathlib import Path
import sqlite3
import shutil
from uuid import uuid4
import unittest

import ledger
import pocket_store as store
from ledger_backup import restore_to


class PhoneStoreTests(unittest.TestCase):
    def setUp(self):
        self.base = Path(__file__).resolve().parent / ('pocket-test-' + uuid4().hex)
        self.base.mkdir()
        self.addCleanup(shutil.rmtree, self.base)
        path, folder, _ = ledger.main_paths(self.base)
        folder.mkdir(parents=True)
        photo = ledger.publish(BytesIO(b'old'), folder, 3)
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(ledger.SCHEMA)
            db.executemany('INSERT INTO meta VALUES (?,?)', [('version', '1'), ('mobile', 'demo')])
            db.execute('INSERT INTO assets VALUES (?,3)', (photo,))
            db.execute("INSERT INTO originals VALUES ('demo/P01.jpg',?,'P01.jpg')", (photo,))
            db.execute("INSERT INTO history VALUES ('photos',0,'P01',?)", (ledger.encode({'file': 'demo/P01.jpg'}),))
            db.execute("INSERT INTO history VALUES ('records',0,'Y01',?)", (ledger.encode({'id': 'Y01'}),))
        self.book = ledger.Ledger(self.base)
        self.record = dict(id='R' + 'A' * 32, date='2026-12-26', kind='进货', project='甲项目',
                           items=[dict(name='钢材', unit='吨', qty=1.25, price=3333.50),
                                  dict(name='运费', amount=5.62)])

    def send(self, **overrides):
        return store.append(self.book, {'record': {**self.record, **overrides}})

    def test_history_amount_attachment_and_backup(self):
        jpeg = bytes.fromhex('ffd8ff')
        data = self.book.upload(BytesIO(jpeg), len(jpeg))
        entry = {'id': 'F' + 32 * 'B', 'name': '新单.jpg', **data}
        self.assertEqual(store.snapshot(self.book, '1'), {'version': 1})
        self.assertEqual(self.send(attach=[entry]), dict(id=self.record['id'], version=3, duplicate=False))
        self.assertTrue(self.book.changed.is_set())
        current = store.snapshot(self.book, '1')
        self.assertEqual(current['seed']['records'], [{'id': 'Y01'}])
        row, = current['state']['records']
        self.assertEqual((row['amount'], row['tons'], row['status']), (4172.50, 1.25, '待核对'))
        self.assertEqual(row['photos'], [entry['id']])
        self.assertEqual(store.file(self.book, 'P01')[0].read_bytes(), b'old')
        self.assertEqual(store.file(self.book, entry['id'])[0].read_bytes(), jpeg)
        self.assertEqual((self.base / row['attach'][0]['archivePath']).read_bytes(), jpeg)
        for key in ('../P01', 'P02', data['hash'], 'F1', 'F../P01', None):
            self.assertIsNone(store.file(self.book, key))
        with self.assertRaises(ledger.Conflict):
            self.send(id='R' + 'C' * 32, attach=[entry])
        self.book.backup.run()
        restored = self.base / 'restored'
        db, files, _ = ledger.main_paths(restored)
        restore_to(next(self.book.backup.folder.glob('*.sqlite3')), db, files)
        self.book = ledger.Ledger(restored)
        self.assertEqual(store.snapshot(self.book), current)
        self.assertTrue(self.send(attach=[entry])['duplicate'])
        self.assertEqual(store.file(self.book, entry['id'])[0].read_bytes(), jpeg)

    def test_independent_original_retry_after_desktop_edit(self):
        attachment = dict(id='F' + 'D' * 32, name='微信清单.txt', **self.book.upload(BytesIO(b'text'), 4))
        self.record['attach'] = [attachment]
        root = self.base / '单据原件'
        root.write_text('blocked', 'utf8')
        result = self.send()
        self.assertIn('warning', result)
        self.assertFalse(result['duplicate'])
        self.assertEqual(store.file(self.book, attachment['id'])[0].read_bytes(), b'text')
        self.assertEqual(root.read_text('utf8'), 'blocked')
        root.unlink()
        current = self.book.snapshot()
        current['state']['records'][0].update(project='新项目', date='2027-02-01', title='电脑已更正')
        self.book.save(current)
        result = self.send()
        self.assertTrue(result['duplicate'])
        self.assertNotIn('warning', result)
        self.assertEqual(self.send()['version'], result['version'])
        current = self.book.snapshot()
        row, = current['state']['records']
        path = row['attach'][0]['archivePath']
        self.assertTrue(path.startswith('单据原件/2027年/02月/2027-02-01_新项目_微信清单_'))
        self.assertEqual((self.base / path).read_bytes(), b'text')
        self.assertEqual(row['title'], '电脑已更正')
        row.update(date='2027-04-02', title='再次更正')
        self.book.save(current)
        self.assertTrue(self.send()['duplicate'])
        self.assertEqual(len(list(root.rglob('*.txt'))), 1)
        current = self.book.snapshot()
        current['state']['records'].clear()
        self.book.save(current)
        self.assertTrue(self.send()['deleted'])
        self.assertEqual((self.base / path).read_bytes(), b'text')

    def test_invalid(self):
        bad = [
            dict(date='2026-02-29'), dict(docDate='2026-04-31'), dict(paidDate='bad'),
            dict(kind='错贴'), dict(id='R001'), dict(paid=1), dict(amount=1), dict(payment='微信'),
            dict(items=[dict(name='料', qty=-1)]), dict(items=[dict(name='料', price=float('nan'))]),
            dict(items=[dict(name='料', price=9999999999, qty=999999999)]),
            dict(items=[dict(name='料', amount=1.111)]), dict(items=[dict(name='料', amount=True)]),
            dict(attach=[dict(id='F' + '1'*32, name='../../a.pdf', size=3, hash='0'*64)]),
            dict(attach=[dict(id='F' + '1'*32, name='a.pdf', size=3, hash='0'*64)]),
        ]
        for args in bad:
            with self.subTest(args=args), self.assertRaises(ledger.InvalidLedger):
                self.send(**args)
        self.assertEqual(store.snapshot(self.book, '1'), {'version': 1})
        self.assertFalse(self.book.changed.is_set())

    def test_desktop_edit_and_delete_dont_resurrect(self):
        stale = self.book.snapshot()
        self.send()
        with self.assertRaises(ledger.Conflict):
            self.book.save(stale)
        latest = self.book.snapshot()
        latest['state']['records'][0].update(title='桌面修改')
        self.book.save(latest)
        self.assertTrue(self.send()['duplicate'])
        with self.assertRaises(ledger.Conflict):
            self.send(title='另一张单')
        latest = self.book.snapshot()
        self.assertEqual(latest['state']['records'].pop()['title'], '桌面修改')
        self.book.save(latest)
        self.assertTrue(self.send()['deleted'])
        self.assertEqual(self.book.snapshot()['state']['records'], [])

    def test_concurrent_instances(self):
        books = [ledger.Ledger(self.base) for _ in range(4)]
        def send(i):
            return store.append(books[i % 4], {'record': dict(self.record, id=f'R{i%7:032X}')})
        with ThreadPoolExecutor(max_workers=8) as workers:
            answers = list(workers.map(send, range(35)))
        self.assertEqual(sum(not answer['duplicate'] for answer in answers), 7)
        current = self.book.snapshot()
        self.assertEqual(current['version'], 8)
        self.assertEqual(len(current['state']['records']), 7)


if __name__ == '__main__':
    unittest.main()
