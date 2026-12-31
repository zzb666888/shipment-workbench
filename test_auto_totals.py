"""仅用内存构造明细，不接触业务数据。"""
import unittest
from auto_totals import options_for


class AutoTotalsTests(unittest.TestCase):
    def setUp(self):
        self.coat = dict(name='TL-053 深灰丙烯酸面漆',spec='18+3KG/组',unit='组',qty=4,
                         price=28,amount=2352,weight=84,note='')
        self.pipe = dict(name='管材',qty=240,unit='米',note='20支，12米定尺，①喷砂 ②喷漆')

    def paint(self, text, **update):
        return options_for(dict(kind='涂料',items=[dict(self.coat,**update)]), [dict(text=text)])

    def test_pack_price(self):
        self.assertEqual(self.paint('合计：￥2,352.00元')['paint'][0]['unit'],21)
        for delta in [dict(weight=85),dict(amount=2200),dict(qty=5),dict(spec=''),
                      dict(price=27,amount=2268),dict(unit='桶')]:
            with self.subTest(delta=delta),self.assertRaises(ValueError):
                self.paint('金额合计 '+str(delta.get('amount',2352)),**delta)

    def test_preserve_original_kg(self):
        row = dict(self.coat,unit='kg',qty=84,note='原单数量 4组')
        out = options_for(dict(kind='涂料',items=[row]),[dict(text='合计\t2352')])
        self.assertEqual(out['paint_items'][0]['qty'],4)
        self.assertEqual(row['qty'],84)
        for note in ('','原单数量 5组'):
            with self.assertRaises(ValueError):
                self.paint('合计 2352',qty=84,unit='kg',note=note)

    def test_need_independent_money(self):
        for text in ('','合计：84kg','合计：2353','合计：2352\n金额合计：2353'):
            with self.subTest(text=text),self.assertRaises(ValueError):
                self.paint(text)

    def test_thinner(self):
        out=self.paint('合计 3010.00',name='稀释剂',spec='',qty=430,weight=430,price=7,unit='kg',amount=3010)
        self.assertEqual(out['total'],3010)

    def test_arrivals(self):
        rows=[self.pipe,dict(self.pipe,qty=288,note='24支')]
        result=options_for(dict(kind='来料',items=rows),
                           [dict(text='合计 44 件\n签收日期：2026年12月1日'),dict(text='车间')])
        self.assertEqual(result,dict(total=44,pieces=[20,24],signed='2026-12-01'))
        for text in ['合计44米','合计 45 支','合计44件\n合计 46 件','合计44件 签收2026.2.30']:
            with self.subTest(text=text),self.assertRaises(ValueError):
                options_for(dict(kind='来料',items=rows),[dict(text=text)])

    def test_unknown_and_suspect(self):
        for delta in (dict(note=''),dict(note='70支'),dict(qty=239),dict(unit='根')):
            with self.subTest(delta=delta),self.assertRaises(ValueError):
                options_for(dict(kind='来料',items=[dict(self.pipe,**delta)]),[dict(text='合计20件')])
        self.assertEqual(options_for({'kind':'气体'},[]),{})
