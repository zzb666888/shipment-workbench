"""只读导入 2026 年整理稿，在本脚本旁生成 data.js。需要 openpyxl。"""
import json
import re
from collections import defaultdict
from datetime import date
from decimal import Decimal
from pathlib import Path

from openpyxl import load_workbook

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent / '进发货整理'
PHONE = re.compile(
    r'(?<![\dA-Za-z])(?:[+＋]?86[- ]?)?(?:1[3-9]\d[- ]?\d{4}[- ]?\d{4}'
    r'|[（(]?0\d{2,3}[）)]?[ -]?\d{7,8})(?!\d)')
# OCR 中还会有缺了几位的联系号码。保留字母开头的编号、明确单号和日期。
LOOSE = re.compile(r'(?<![a-zA-Z0-9])\d{7,}(?![a-zA-Z0-9])')
DOC = re.compile(r'(?:单号|批号|编号|NO)[.：: ]*$', re.I)


def scrub(value):
    if isinstance(value, str):
        return PHONE.sub('〔已隐藏〕', value)
    if isinstance(value, dict):
        return {k: scrub(v) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub(v) for v in value]
    return value


def ocr(text):
    def replace(match):
        number = match[0]
        if re.fullmatch(r'2026\d{3,4}', number) or DOC.search(match.string[:match.start()]):
            return number
        return '〔已隐藏〕'
    return LOOSE.sub(replace, scrub(text))


def day(value):
    return value.strftime('%Y-%m-%d') if isinstance(value, date) else str(value or '')


def total(values):
    entries = [Decimal(str(x)) for x in values if x is not None]
    return float(sum(entries)) if entries else None


def join(*parts):
    return ' · '.join(str(p) for p in parts if p not in (None, ''))


def item(name, spec, qty, unit, *, price=None, amount=None, weight=None, photo=None, note=None):
    return dict(name=name, spec=spec or '', qty=qty, unit=unit, price=price, amount=amount,
                weight=weight, photo=photo or '', note=note or '')


def load_photos():
    html = (ROOT / '按日期查照片.html').read_text(encoding='utf-8-sig')
    raw = json.loads(re.search(r'<script id="data"[^>]*>(.*?)</script>', html, re.S)[1])
    photos = {}
    for p in raw:
        path = (ROOT / p['u']).resolve()
        assert path.is_relative_to(ROOT / '凭证图片') and path.is_file(), path
        assert p['p'] not in photos
        photos[p['p']] = dict(date=p['d'], kind=p['k'], file=p['u'], type=p['t'], name=p['s'],
                              docDate=p['a'], time=p['time'], ocr=ocr(p['o']),
                              records=[v[2] for v in p['r']], num=p['n'],
                              otherDate=p['b'], timeSource=p['how'], location=p['l'])
    return photos


def build():
    book = load_workbook(ROOT / '进发货工作台2026年进发货汇总.xlsx', read_only=True, data_only=True)
    try:
        tables = {name: list(book[name].iter_rows(min_row=5, values_only=True)) for name in (
            '按月汇总', '待核与处理', '逐日索引', '发货明细', '项目检索', '发货清单摘录', '构件明细',
            '进货明细', '钢材凭证', '焊材油漆稀释剂', '气体明细')}
    finally:
        book.close()
    photos = load_photos()
    outgoing = {r[1]: r for r in tables['发货明细']}
    incoming = {r[1]: r for r in tables['进货明细']}
    index = {}
    for d, rid, kind, title, preferred, n, _, row, other, doc, note, ids, source in tables['逐日索引']:
        file = outgoing.get(rid)
        goods = incoming.get(rid)
        links = (ids or '').split()
        assert len(links) == n and rid not in index
        index[rid] = dict(id=rid, date=day(d), kind=kind, title=title, project=(file and file[3]) or '',
                          guess=(file and file[4]) or '', source=source or '', note=note or '',
                          photos=links, otherDate=day(other), docDate=day(doc or (goods and goods[2])),
                          amount=None, tons=goods[4] if goods else None, items=[],
                          preferred=preferred or '', sourceRow=row, material=(file and file[5]) or '')
    for d, ref, cat, number, name, pack, unit, kg, price, amount, state, note, pic, rid, _ in tables['焊材油漆稀释剂'][:-1]:
        packaging = f'{pack}{unit}' if pack is not None else ''
        index[rid]['items'].append(item(name, join(cat, packaging), kg, 'kg', price=price,
                                        amount=amount, weight=kg, photo=pic, note=join(number, state, note)))
        assert price is None and amount is None or price is not None and round(kg * price, 2) == amount

    for d, pic, ref, vendor, name, tons, status, note, rid, pos, _ in tables['钢材凭证'][:-1]:
        kg = round(tons * 1000, 3) if tons is not None else None
        index[rid]['items'].append(item(name, vendor, tons, '吨' if kg is not None else '',
                                        weight=kg, photo=pic, note=join(status, note)))

    # 同张票常有送满和回空，不能合成净瓶数。明确记为零的栏位照录。
    for d, ref, gas, form, kg, full, empty, pic, note, rid, _ in tables['气体明细'][:-1]:
        for move, qty, unit in (('充装', kg, 'kg'), ('送满', full, '瓶'), ('回空', empty, '瓶')):
            if qty is not None:
                index[rid]['items'].append(item(gas, move, qty, unit, weight=kg if unit == 'kg' else None,
                                                photo=pic, note=note))

    # 三张有明细的原表按日期关联，按总件数复核，不叠加尾行。
    components = defaultdict(list)
    for d, group, mark, name, profile, grade, mm, qty, each, kg, row, _ in tables['构件明细'][:-1]:
        components[d].append(item(join(mark, name), join(profile, grade, f'{mm} mm'), qty, '件',
                                  weight=kg, note=join(group, f'单重 {each} kg', f'原表第 {row} 行')))
    for d, label, ref, qty, kg, src, note, rid, pic, _ in tables['发货清单摘录'][:-1]:
        rec = index[rid]
        if src == '原表':
            lines = components.pop(d)
            assert sum(i['qty'] for i in lines) == qty
            assert abs(total(i['weight'] for i in lines) - kg) < 0.051
            rec['items'].extend(lines)
            rec['note'] = join(rec['note'], note if note not in rec['note'] else '')
        else:
            rec['items'].append(item(label, src, qty, '件', weight=kg, photo=pic, note=note))
        if ref and day(ref) != rec['date'] and not rec['docDate']:
            rec['docDate'] = day(ref)
    assert not components
    records = list(index.values())
    for r in records:
        r['amount'] = total(i['amount'] for i in r['items'])
        assert all(not i['photo'] or i['photo'] in r['photos'] for i in r['items'])
        if r['kind'] == '进货':
            assert total(i['qty'] for i in r['items'] if i['unit'] == '吨') == r['tons']
    issues = [dict(level=r[0], date=day(r[1]), title=r[2], problem=r[3], action=r[4],
                   photos=[p for p in r[5:7] if p], record=r[8], otherDate=day(r[7]))
              for r in tables['待核与处理']]
    projects = [dict(name=r[0], count=r[1], explicit=r[2], guessed=r[3], first=day(r[4]),
                     last=day(r[5]), records=r[7].split()) for r in tables['项目检索']]
    months = [dict(month=day(r[0])[:7], out=r[2], incoming=r[4], days=r[3], pics=r[10],
                   amount=r[17], tons=r[11]) for r in tables['按月汇总'][:-1] if r[18] is not None]
    seed = scrub(dict(records=records, photos=photos, issues=issues, projects=projects, months=months))
    validate(**seed)
    return seed


def validate(records, photos, issues, projects, months):
    assert tuple(map(len, (records, photos, issues, projects, months))) == (631, 2033, 66, 126, 10)
    ids = {r['id'] for r in records}
    links = {(r['id'], pid) for r in records for pid in r['photos']}
    assert len(links) == 2039 and links == {(rid, pid) for pid, p in photos.items() for rid in p['records']}
    assert all(z['record'] in ids and all(p in photos for p in z['photos']) for z in issues)
    for p in projects:
        assert set(p['records']) <= ids and len(p['records']) == p['count'] == p['explicit'] + p['guessed']
    for m in months:
        group = [r for r in records if r['date'][:7] == m['month']]
        out = [r for r in group if r['kind'] == '发货']
        assert len(out) == m['out'] and len({r['date'] for r in out}) == m['days']
        assert sum(r['kind'] == '进货' for r in group) == m['incoming']
        assert sum(p['date'][:7] == m['month'] for p in photos.values()) == m['pics']
        for key in ('amount', 'tons'):
            assert total(r[key] for r in group) == m[key], (m, key)
    assert total(r['amount'] for r in records) == 697885
    assert total(r['tons'] for r in records) == 1905.909
    out = [i for r in records if r['kind'] == '发货' for i in r['items']]
    assert len(out) == 203 and total(i['qty'] for i in out) == 4229
    assert total(i['weight'] for i in out) == 231265.07
    gas = [i for r in records for i in r['items'] if i['spec'] in ('充装', '送满', '回空')]
    assert [total(i['qty'] for i in gas if i['spec'] == s) for s in ('充装', '送满', '回空')] == [86965, 746, 815]


if __name__ == '__main__':
    seed = build()
    data = json.dumps(seed, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
    target = HERE / 'data.js'
    mobile = json.dumps((HERE / '手机随手记.html').read_text(encoding='utf-8'), ensure_ascii=False)
    target.write_text('window.SEED=' + data + ';\nwindow.MOBILE=' + mobile + ';\n', encoding='utf-8')
    print({k: len(v) for k, v in seed.items()}, target.stat().st_size)
