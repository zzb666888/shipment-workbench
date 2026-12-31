"""使用隔离的小数据库和临时夹具，不向业务目录和正式备份目录写入。"""
from pathlib import Path
from unittest.mock import patch
from test_habit_archive import ArchiveTests as Fixture
import os, unittest
import excel_books as x
from shipping_album import exclusive,stat

class SteelAuto(unittest.TestCase):
    setup_fixture=Fixture.setUp
    send=Fixture.send
    update=Fixture.update
    def setUp(self):
        self.setup_fixture()
        self.send()
        self.rec=self.book.snapshot()['state']['records'][0]
        self.path=self.root/x.FILES['进货']
        self.path.parent.mkdir(parents=True)
        self.path.write_bytes(b'fixture')
        self.mark=self.path.with_name('~$'+self.path.name)
        self.output=dict(added=1,duplicate=0,total=1,dateRow=43)
    def go(self):
        return x.after_save(self.book,self.rec,[self.photo['id']])
    def status(self):
        return x.pending(self.book,self.book.snapshot())
    @patch('excel_books.layout')
    @patch('excel_books._steel_angle',return_value=90)
    def test_auto_and_idempotency(self,angle,write):
        write.return_value=self.output
        self.assertIn('日期在 O43',self.go())
        self.assertEqual(write.call_args.args[2][0]['angle'],90)
        self.assertEqual(self.status()['pendingBooks'],[])
        self.assertIn('跳过已入表',self.go())
        write.assert_called_once()
        angle.assert_called_once()
    @patch('excel_books.layout')
    @patch('excel_books._steel_angle',return_value=0)
    def test_open_wps_close_retry_once(self,angle,write):
        write.return_value=self.output
        self.mark.touch()
        self.assertIn('重试',self.go())
        self.assertEqual(self.status()['retryBooks'],[self.rec['id']])
        x.retry_books(self.book)
        write.assert_not_called()
        self.mark.unlink()
        x.retry_books(self.book)
        x.retry_books(self.book)
        write.assert_called_once()
        self.assertEqual(self.status()['pendingBooks'],[])
        self.assertEqual(self.status()['retryBooks'],[])
    @patch('excel_books.layout')
    @patch('excel_books._steel_angle',return_value=0)
    def test_no_retry_after_edit(self,angle,write):
        self.mark.touch();self.go()
        self.update(date='2026-12-24')
        self.mark.unlink()
        x.retry_books(self.book)
        write.assert_not_called()
        self.assertEqual(self.status()['pendingBooks'],[self.rec['id']])
        self.assertEqual(self.status()['retryBooks'],[])
    @patch('excel_books.layout')
    def test_conflict_kept_pending(self,write):
        self.update(docDate='2026-12-10')
        self.rec=self.book.snapshot()['state']['records'][0]
        self.assertIn('未完成',self.go())
        self.assertEqual(self.status()['pendingBooks'],[self.rec['id']])
        self.assertEqual(self.status()['retryBooks'],[])
        write.assert_not_called()
    @unittest.skipUnless(os.name=='nt','Windows')
    def test_stale_lock_vs_busy(self):
        self.mark.touch()
        os.utime(self.mark,(1000000000,1000000000))
        exclusive(self.path)
        with self.path.open('rb'):
            with self.assertRaises(PermissionError):exclusive(self.path)
        self.assertTrue(self.mark.exists())
    @patch('excel_books.layout')
    @patch('excel_books._steel_angle',side_effect=ValueError('缺日期'))
    def test_no_receipt_on_uncertain(self,angle,write):
        self.assertIn('缺日期',self.go())
        self.assertEqual(self.status()['pendingBooks'],[self.rec['id']])
        write.assert_not_called()
del Fixture
