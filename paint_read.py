"""从本张油漆送货单的分栏文字交叉核对包装数。不访问历史账或价目表。"""
from decimal import Decimal
import re
from unicodedata import normalize


_KG = r'(?:kg|千克|公斤)'
_UNIT = r'[组桶袋箱套包]'
_NUMBER = r'(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,5})?'
_MONEY = r'(?:\d{1,11}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d{1,2})?'
_PACK = re.compile(rf'({_NUMBER})(?:(?:{_KG})?\+({_NUMBER}))?{_KG}/({_UNIT})', re.I)
_TOTAL = re.compile(rf'(?:(?:金额合计|合计金额|总金额|合计|总计|小写)[:=]?)?¥?({_MONEY})元?')
# 多联单最右侧的竖排印刷标识常被拆成几行。
_MARGIN = re.compile(r'[客回仓存户华库根联黄蓝红白绿黑粉记账发货留款收财务单第]{2,12}')


def _num(s):
    return Decimal(s.replace(',', ''))


def _row(cells):
    if len(cells) < 5:
        return None
    name, spec, *values = cells
    if re.search(r'\d\s+\d', spec):
        return None
    pack = _PACK.fullmatch(re.sub(r'\s+', '', spec))
    if not pack or not re.search(r'[A-Za-z一-龥]', name):
        return None
    a, b, unit = pack.groups()
    if not _num(a) or b and not _num(b):
        return None
    each = _num(a) + (_num(b) if b else 0)
    prefix, (weight, price, amount) = values[:-3], values[-3:]
    if not (re.fullmatch(_NUMBER, weight) and re.fullmatch(_NUMBER, price)
            and re.fullmatch(_MONEY, amount)):
        return None
    weight, price, amount = map(_num, (weight, price, amount))
    if min(weight, price, amount) <= 0 or weight * price != amount:
        return None
    count, remainder = divmod(weight, each)
    if remainder or not 0 < count < 10**9:
        return None
    # 单位可在数量的前一列或数量后；若有读数，不允许用倒算结果覆盖。
    if prefix and prefix[0] == unit:
        prefix = prefix[1:]
    if prefix:
        if len(prefix) != 1:
            return None
        match = re.fullmatch(rf'({_NUMBER})\s*{unit}?', prefix[0])
        if not match or _num(match[1]) != count:
            return None
    note = '' if prefix else f'数量由总重÷包装净重推算为{int(count)}{unit}，请对照原单核对。'
    return dict(name=name, spec=spec, qty=int(count), unit=unit, weight=float(weight),
                price=float(price), amount=float(amount), note=note)


def recover(text):
    """要求独立票尾总额、完整三列数字和逐行精确相符，模糊或缺行返回 None。"""
    if not isinstance(text, str):
        return None
    lines = [s.strip() for s in normalize('NFKC', text).splitlines() if s.strip()]
    if sum('送货单' in s for s in lines) != 1:
        return None
    head = next((i for i,s in enumerate(lines) if '品名' in s), None)
    if head is None or not re.search(rf'重量[/(]?{_KG}.*单价.*金额',
                                     re.sub(r'\s+', '', lines[head]), re.I):
        return None
    start = head + 1
    if '包装规格' not in lines[head]:
        if start >= len(lines) or not lines[start].startswith('包装规格'):
            return None
        start += 1
    items, warnings, total = [], [], None
    serial = False
    for line in lines[start:]:
        if re.match(r'^(收货人|送货人|签收人|送货|收货单位)[:签如]', line):
            break
        cells = [c.strip() for c in line.split('\t') if c.strip()]
        if cells and _MARGIN.fullmatch(cells[-1]):
            cells.pop()
        if not cells:
            continue
        if total is not None:
            return None
        # 表头下方可能单独识别到联次编号，不作为明细或底部合计。
        if not serial and not items and len(cells) == 1 and re.fullmatch(r'\d{3,6}', cells[0]):
            serial = True
            continue
        footer = _TOTAL.fullmatch(re.sub(r'\s+', '', ''.join(cells)))
        if items and footer:
            # 不能将相邻的两列数字拼成一个金额。
            if re.search(r'\d\s+\d', line) or sum(bool(re.search(r'\d', x)) for x in cells) != 1:
                return None
            total = _num(footer[1])
            if not re.search(r'合计|总计|总金额|小写', line):
                warnings.append('按票尾独立金额核对合计，未读出合计标签。')
            continue
        row = _row(cells)
        if row is None:
            return None
        items.append(row)
        if row['note']:
            warnings.append(f"第{len(items)}行{row['note']}")
    if not items or total is None or not any(re.search('漆|涂料|稀释剂', r['name']) for r in items):
        return None
    if sum(Decimal(str(r['amount'])) for r in items) != total:
        return None
    return dict(items=items, total=float(total), warnings=warnings)
