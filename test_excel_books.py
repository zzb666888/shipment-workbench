"""独立小库。只写测试目录，绝不修改用户单据。"""
from test_habit_archive import ArchiveTests as _Base
import unittest, excel_books as x
import habit_archive
from shipping_album import read_album

class ExcelTests(unittest.TestCase):
    setUp=_Base.setUp
    send=_Base.send
    update=_Base.update
    def test_six_kinds_skip_loose_copies(self):
        self.send()
        self.assertEqual(habit_archive.BOOK_KINDS, set(x.FILES) | {'发货'})
        for k in ('发货','进货','来料','气体','涂料','焊材'):
            with self.subTest(kind=k):
                self.update(kind=k)
                r=self.book.snapshot()['state']['records'][0]
                for selected in ([r['id']],None):
                    result=habit_archive.sync(self.book,selected)
                    self.assertEqual(result['bookPhotos'],1)
                    self.assertEqual(result['paths'],[])
                    self.assertEqual(result['errors'],[])
                self.assertEqual(list(self.root.iterdir()),[self.book.base])
                self.assertEqual(self.source.read_bytes(),self.data)
                self.assertEqual(x.pending(self.book,self.book.snapshot())['pendingBooks'],[r['id']])

    def test_save_again(self):
        self.entry['kind']='发货'
        self.send()
        r=self.book.snapshot()['state']['records'][0]
        self.assertEqual(x.pending(self.book,self.book.snapshot())['pendingBooks'],[r['id']])
        self.assertEqual(habit_archive.sync(self.book,[r['id']])['shipping'],1)
        self.assertFalse((self.root/'发货单').exists())
        summary=x.after_save(self.book,r,r['photos'])
        self.assertIn('新增 1 张',summary)
        dest=self.root/'发货单/12月/2026.12.26发货单.xlsx'
        with x.ZipFile(dest) as z:self.assertEqual([i[1] for i in read_album(z)],[self.data])
        self.assertEqual(habit_archive.sync(self.book)['saved'],0)
        self.assertEqual(list(dest.parent.iterdir()),[dest])
        self.assertEqual(self.source.read_bytes(),self.data)
        old=x.stat(dest)
        self.update(date='2026-12-27')
        self.assertIn('跳过已入表 1 张',x.after_save(self.book,r,r['photos']))
        self.assertEqual(x.stat(dest),old)
        self.assertFalse(dest.with_name('2026.12.27发货单.xlsx').exists())
        self.assertEqual(x.pending(self.book,self.book.snapshot())['pendingBooks'],[])
    def test_locked_file(self):
        self.entry['kind']='发货';self.send()
        r=self.book.snapshot()['state']['records'][0]
        dest=self.root/'发货单/12月/2026.12.26发货单.xlsx'
        dest.parent.mkdir(parents=True)
        dest.write_bytes(b'untouched')
        dest.with_name('~$'+dest.name).touch()
        self.assertIn('关闭',x.after_save(self.book,r,r['photos']))
        self.assertEqual(habit_archive.sync(self.book)['saved'],0)
        self.assertEqual(list(dest.parent.glob('*.jpg')),[])
        self.assertEqual(self.source.read_bytes(),self.data)
        self.assertEqual(dest.read_bytes(),b'untouched')
        self.assertEqual(x.pending(self.book,self.book.snapshot())['pendingBooks'],[r['id']])
    def test_dates(self):
        self.entry['kind']='发货'
        for a,d in [({'text':'2026/12/2907:23'},'2026-12-29'),({'text':'昨天 10:16','takenAt':'2026-12-24 16:20'},'2026-12-23'),({'text':'提货日期：2026.12.1'},'2026-12-01'),({},'2026-12-26')]:
            self.assertEqual(x.suggest(self.entry,a)[0],d)
        self.entry['kind']='气体'
        self.assertEqual(x.suggest(self.entry,dict(text='11.12.26'))[0],'2026-12-11')
    def test_amounts(self):
        r=dict(items=[dict(name='B02',qty=4,weight=100,amount=830)])
        dims=[dict(unit=25,price=8.3)]
        self.assertEqual(x._paint(r,dims),830)
        r['items'][0]['amount']=880
        with self.assertRaises(ValueError):x._paint(r,dims)
    def test_bad_target(self):
        self.send()
        with self.assertRaises(ValueError):
            x.transfer(self.book,dict(id=self.entry['id'],photos={'../../invalid':{}}))
        with self.assertRaises(ValueError):
            x.transfer(self.book,dict(id=self.entry['id'],version=999,plan=True))

del _Base
