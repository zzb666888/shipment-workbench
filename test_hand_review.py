"""离线单元测试，不访问业务目录或启动推理。"""
import hashlib
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from hand_review import checked_bottles, validate_counts, review
from auto_totals import options_for

class TestHandReview(TestCase):
    def test_units(self):
        validate_counts([36,12,1],[3,1,1],5)
        for bad in ([3,1,1],6),([3,1,2],6),([3,True,1],5),([2,2,1],5),([3,1],4):
            with self.assertRaises(ValueError):
                validate_counts([36,12,1],*bad)

    def test_bottles(self):
        a='乙炔|3+2|瓶|0|瓶\n氧气|5|2'
        rows,q,ret=checked_bottles(a,a.replace('氧','氢'),{2:'氧气'})
        self.assertEqual((rows[0]['qty'],rows[0]['note'],ret),(5,'回空0瓶，送满为3+2瓶',2))
        self.assertEqual(q,[])
        self.assertTrue(all(r['price'] is r['amount'] is None for r in rows))
        self.assertTrue(checked_bottles(a,a.replace('氧','氢'),{})[1])
        for b in [a.replace('5|2','2|5'),a.replace('3+2','5'),a.splitlines()[0],a.replace('0','?')]:
            with self.assertRaises(ValueError):checked_bottles(a,b,{})

    def test_no_guess_on_failure(self):
        fields=dict(kind='气体',items=[{'price':50}],bottleSlip=True,total=50,partner='某单位')
        review(b'bad',SimpleNamespace(image_size=(5,5)),'',fields)
        self.assertTrue(fields['review']['questions'])
        self.assertEqual((fields['items'],fields['total'],fields['partner']),([],None,''))

    def test_bound_to_source(self):
        d='2026-11-25'
        proof=dict(hash=hashlib.sha256(b'test').hexdigest(),doc='A1',date=d,meters=[36],pieces=[3],total=3,signed=d)
        p=dict(raw=b'test',handCheck=proof,text='合计数量 36.00')
        r=dict(kind='来料',docNo='A1',date=d,items=[dict(name='钢管',unit='米',qty=36,note='3支')])
        self.assertEqual(options_for(r,[p]),dict(pieces=[3],total=3,signed=d))
        for field in [dict(raw=b'test2'),dict(text='合计4件'),dict(handCheck=dict(proof,date='2026-11-24')),
                      dict(handCheck=dict(proof,meters=[48])),dict(handCheck=dict(proof,process={'hash':'x','tag':'甲'}))]:
            with self.assertRaises(ValueError):options_for(r,[dict(p,**field)])

