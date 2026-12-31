"""六类单据防重。所有提交仅访问独立临时库，使用合成附件。"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from io import BytesIO
from pathlib import Path
import shutil
import sqlite3
import unittest
from uuid import uuid4

import ledger
import pocket_store


class DuplicateTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(__file__).resolve().parent / ('receipt-test-' + uuid4().hex)
        self.root.mkdir()
        self.addCleanup(shutil.rmtree, self.root)
        path, folder, _ = ledger.main_paths(self.root)
        folder.mkdir(parents=True)
        key = ledger.publish(BytesIO(b'history'), folder, 7)
        old = dict(id='Y01', kind='焊材', title='旧焊材', date='2026-12-01', photos=['P01'])
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(ledger.SCHEMA)
            db.executemany('INSERT INTO meta VALUES (?,?)', [('version', '1'), ('mobile', 'demo')])
            db.execute('INSERT INTO assets VALUES (?,7)', (key,))
            db.execute("INSERT INTO originals VALUES ('demo/p.jpg',?,'p.jpg')", (key,))
            db.execute("INSERT INTO history VALUES ('photos',0,'P01',?)", (ledger.encode({'file':'demo/p.jpg'}),))
            db.execute("INSERT INTO history VALUES ('records',0,'0',?)", (ledger.encode(old),))
        self.book = ledger.Ledger(self.root)

    def row(self, n, *sources, kind='气体', day='2026-12-01'):
        entries = [dict(id=f'F{n*10+i:032X}', name=f'改名{n}-{i}.png', img=True,
                        **self.book.upload(BytesIO(raw), len(raw))) for i, raw in enumerate(sources)]
        return dict(id=f'R{n:032X}', title=f'业务{n}', kind=kind, date=day,
                    items=[dict(name='材料', amount=10)], amount=10,
                    photos=[p['id'] for p in entries], attach=entries)

    def submit(self, *rows, mode='save'):
        request = self.book.snapshot()
        request['mode'] = mode
        if mode != 'save':
            request['state']['records'].clear()
        request['state']['records'].extend(rows)
        request['uploads'] = {p['id']:p['hash'] for row in rows for p in row['attach']}
        if mode == 'migrate':
            request['source'] = ledger.encode(request['state'])
        return self.book.save(request)

    def test_renamed_replays_in_six_categories(self):
        for n, kind in enumerate(ledger.RECEIPT_KINDS):
            with self.subTest(kind=kind):
                first = self.row(n, b'main', b'extra', kind=kind)
                saved = self.submit(first)
                again = self.row(n+10, b'main', kind=kind)
                del again['attach'][0]['hash']  # 即使 OCR 失败，上传凭证仍由服务校验
                duplicate = self.book.snapshot()
                duplicate['state']['records'].append(again)
                duplicate['uploads'] = {again['photos'][0]:first['attach'][0]['hash']}
                with self.assertRaisesRegex(ledger.Conflict, first['id']):
                    self.book.save(duplicate)
                self.assertEqual(self.book.snapshot()['version'], saved['version'])
        self.assertEqual(len(self.book.snapshot()['state']['records']), 6)

    def test_history_and_phone(self):
        replay = self.row(1, b'history', kind='焊材')
        with self.assertRaisesRegex(ledger.Conflict, 'Y01'):
            self.submit(replay)
        with self.assertRaisesRegex(ledger.Conflict, 'Y01'):
            pocket_store._commit(self.book, replay)
        self.assertEqual(self.book.snapshot()['version'], 1)

    def test_exact_match_before_ocr_and_after_rename(self):
        from server import matched_image
        self.assertEqual(matched_image(self.book,b'history')['archivePhoto'], 'P01')
        self.assertIsNone(matched_image(self.book,b'new'))
        self.submit(self.row(1,b'new'))
        result=matched_image(self.book,b'new')
        self.assertTrue(result['matched'])
        self.assertEqual(result['hash'], self.book.snapshot()['state']['records'][0]['attach'][0]['hash'])
        self.assertIsNone(matched_image(self.book,b'new2'))

    def test_no_second_model_on_allocation_failure(self):
        from unittest.mock import Mock, patch
        import receipt_ocr
        failing = Mock(side_effect=MemoryError('out of memory'))
        with patch.multiple(receipt_ocr, _engine=failing, _failed=False, _legacy=None):
            with self.assertRaises(MemoryError):
                receipt_ocr._predict(None)
            self.assertIsNone(receipt_ocr._engine)
            self.assertIsNone(receipt_ocr._legacy)
            self.assertFalse(receipt_ocr._failed)

    def test_edit_and_mixed_attachments(self):
        saved = self.submit(self.row(1, b'main'))
        row = saved['state']['records'][0]
        row['note'] = '正常补录'
        self.book.save(saved)
        for raw in (b'main', b'new'):
            updated = self.book.snapshot()
            row = updated['state']['records'][0]
            item, = self.row(2, raw)['attach']
            row['photos'].append(item['id'])
            row['attach'].append(item)
            updated['uploads'] = {item['id']:item['hash']}
            if raw == b'main':
                with self.assertRaisesRegex(ledger.Conflict, '重复附件'):
                    self.book.save(updated)
            else:
                self.book.save(updated)
        self.submit(self.row(3, b'main', b'other'), self.row(4, b'main', day='2026-12-02'),
                    self.row(5, b'main', kind='退回'), self.row(6))
        self.assertEqual(len(self.book.snapshot()['state']['records']), 5)

    def test_same_batch(self):
        with self.assertRaisesRegex(ledger.Conflict, '同批'):
            self.submit(self.row(1, b'a'), self.row(2, b'a', b'b'))
        with self.assertRaisesRegex(ledger.Conflict, '重复附件'):
            self.submit(self.row(3, b'a', b'a'))
        self.assertEqual(self.book.snapshot()['version'], 1)

    def test_restore_migrate_and_edit_existing_duplicates(self):
        self.submit(self.row(1, b'main', b'main'), mode='restore')
        self.submit(self.row(2, b'main'), mode='migrate')
        previous = self.book.snapshot()
        previous['state']['records'][0]['title'] = '仅修正摘要'
        self.assertEqual(len(self.book.save(previous)['state']['records']), 2)

    def test_phone_replay_and_concurrent_new_ids(self):
        rows = [self.row(n, b'phone') for n in range(2)]
        books = [ledger.Ledger(self.root) for _ in rows]
        def commit(n):
            try:
                return pocket_store._commit(books[n], pocket_store._record(rows[n]))
            except ledger.Conflict:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(commit, range(2)))
        self.assertEqual(results.count(None), 1)
        accepted = rows[1-results.index(None)]
        self.assertTrue(pocket_store._commit(self.book, pocket_store._record(accepted))['duplicate'])
        with self.assertRaisesRegex(ledger.Conflict, '已入账'):
            self.submit(self.row(3, b'phone'))
        self.assertEqual(self.book.snapshot()['version'], 2)


if __name__ == '__main__':
    unittest.main()
