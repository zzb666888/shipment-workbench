"""保存时只用本次照片的票面合计交叉核对明细，缺证据则保留待入表。"""
from datetime import date
from decimal import Decimal, InvalidOperation
import re
import unicodedata


def _clean(value):
    return unicodedata.normalize('NFKC', str(value or '')).strip()


def _one(values, field):
    found = set(values)
    if len(found) != 1:
        raise ValueError(field + ('有多种读数，请核对。' if found else '未读清，请核对。'))
    return found.pop()


def _number(value, field):
    try:
        n = Decimal(str(value))
        if n.is_finite() and 0 < n < 10**12:
            return n
    except InvalidOperation:
        pass
    raise ValueError(field + '缺失或不是正数。')


def _arrival(rows, text):
    pieces = []
    for n, row in enumerate(rows, 1):
        label = f'来料第 {n} 行'
        meters = _number(row.get('qty'), label+'米数')
        if row.get('unit') not in ('米', 'm', 'M') or meters != round(meters, 2):
            raise ValueError(label+'请核对米数和单位。')
        note = _clean(row.get('note'))
        count = _one((int(x) for x in re.findall(r'(?<![\d.+-])(\d+)\s*(?:支|根|件)', note)), label+'支数')
        if count <= 0 or (meters != 1 and meters != 12*count):
            raise ValueError(label+'米数和 12 米定尺支数不符，非标定尺请手动核对。')
        pieces.append(count)
    counts = re.findall(r'(?:合\s*计|总计|共计|总(?:支|根|件)数)\s*[:=]?\s*(\d+)\s*(?:支|根|件)', text)
    total = _one(map(int, counts), '来料票面合计支数')
    if total != sum(pieces):
        raise ValueError(f'来料明细共 {sum(pieces)} 支，票面 {total} 支，请核对。')
    signed = set()
    for y,m,d in re.findall(r'签收(?:日期|时间)?[ \t:]*?(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?!\d)', text):
        try:
            signed.add(date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            raise ValueError('来料签收日期有误，请核对。') from None
    return dict(pieces=pieces, total=total, signed=_one(signed, '来料签收日期') if signed else '')


_MONEY = re.compile(r'(?:金额合计|合计金额|价税合计|总金额|总价|合\s*计|总计|小写)'
                    r'(?:\s*\(小写\))?\s*[:=]?\s*¥?\s*'
                    r'(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s*(?:元|圆)?\s*(?:整)?$')


def _paint_options(rows, text, primary=None):
    from excel_books import _paint
    totals = []
    for line in text.splitlines():
        match = _MONEY.search(line.strip())
        if match:
            totals.append(Decimal(match[1].replace(',', '') + (match[2] or '')))
    # 个别送货单在金额栏下方只印数字。二次读取主单，不从附件或草稿合计反推票面。
    if primary:
        from paint_read import recover
        checked = recover(primary)
        if checked:
            if len(checked['items']) != len(rows):
                raise ValueError('油漆主单与草稿行数不符，请核对。')
            for a,b in zip(checked['items'],rows):
                for key in ('weight','price','amount'):
                    if _number(a.get(key),key)!=_number(b.get(key),key):
                        raise ValueError('油漆主单与草稿重量、单价或金额不同，请核对。')
            totals.append(Decimal(str(checked['total'])))
    total = _one(totals, '油漆票面金额合计')
    checks, verified_rows = [], []
    amounts = Decimal(0)
    for n, row in enumerate(rows, 1):
        label = f'油漆第 {n} 行'
        qty, weight, price, amount = [_number(row.get(k), label+field) for k,field in
            [('qty','数量'),('weight','重量'),('price','单价'),('amount','金额')]]
        pack = ' '.join(_clean(row.get(k)) for k in ('name','spec','note'))
        kg = r'(?:kg|公斤|千克)'
        # 18+3KG/组、18kg+3kg/组，不能只取末尾的 3。
        pattern = rf'(?<![\d.+-])(\d+(?:\.\d+)?)\s*(?:(?:{kg})?\s*\+\s*(\d+(?:\.\d+)?)\s*)?{kg}\s*/\s*(组|桶|袋|箱|套|包)'
        unit = _clean(row.get('unit')).lower()
        values = [(Decimal(a)+Decimal(b or '0'), u) for a,b,u in re.findall(pattern,pack,re.I)]
        original = re.findall(r'原单数量\s*(\d+(?:\.\d+)?)\s*([组桶袋箱套包]?)', _clean(row.get('note')))
        if unit in ('kg','公斤','千克') and not values and not original:
            each, kind = Decimal(1), unit
        else:
            each, kind = _one(values, label+'包装规格')
            if unit in ('kg','公斤','千克'):
                # recognize.make_item 按 kg 计价时把包装数放到了备注。仅还原核对副本。
                if qty != weight:
                    raise ValueError(label+'计价公斤数与总重不符。')
                count, unit = _one(original, label+'原单包装数量')
                qty = _number(count, label+'原单包装数量')
            if unit and unit != kind:
                raise ValueError(label+'数量单位和包装不一致。')
        if qty*each != weight or weight*price != amount:
            raise ValueError(label+'数量、包装重量或金额不符，请核对。')
        verified_rows.append(dict(row,qty=float(qty),unit=kind))
        checks.append(dict(qty=float(qty),unit=float(each),price=float(price)))
        amounts += amount
    if amounts != total:
        raise ValueError(f'油漆明细金额 {amounts} 元，票面 {total} 元，请核对。')
    _paint({'items':verified_rows}, checks)  # 与手动写表使用同一套已知包装及报价检查
    return dict(paint=checks, paint_items=verified_rows, total=float(total))


def options_for(r, photos):
    kind = r.get('kind')
    if kind not in ('来料','涂料'):
        return {}
    rows = r.get('items') or []
    if not rows or any(not _clean(row.get('name')) for row in rows):
        raise ValueError('需要完整的单据明细和品名，请核对后入表。')
    text = '\n'.join(_clean(p.get('text')) for p in photos)
    if kind=='来料':
        import hashlib
        from hand_review import validate_counts
        readings=[]
        for p in photos:
            proof=p.get('handCheck')
            if not proof:continue
            if (not isinstance(proof,dict) or hashlib.sha256(p['raw']).hexdigest()!=proof.get('hash')
                or not proof.get('date') or proof['date']!=r.get('date') or proof.get('doc')!=r.get('docNo')
                or proof.get('meters')!=[x.get('qty') for x in rows]):
                raise ValueError('来料原图、日期、单号或明细有变化，请重新核对。')
            validate_counts(proof['meters'],proof.get('pieces'),proof.get('total'))
            if proof.get('process'):
                work=proof['process']
                evidence=[a for a in photos if a is not p and hashlib.sha256(a['raw']).hexdigest()==work['hash']]
                if len(evidence)!=1 or any(work['tag'] not in str(x.get('note')) for x in rows):
                    raise ValueError('工序或同批原图已变化，请核对加工备注。')
            text+='\n合计 '+str(proof['total'])+'件'
            if proof.get('signed'):
                if proof['signed']!=proof['date']:raise ValueError('签收日期与票面日期不同，请核对。')
                text+='\n签收日期 '+proof['signed']
            readings.append(proof['pieces'])
        result=_arrival(rows,text)
        if any(p!=result['pieces'] for p in readings):raise ValueError('支数已变更，请复核。')
        return result
    return _paint_options(rows,text,_clean(photos[0].get('text')) if photos else None)
