"""按票面抬头交叉核对供方。每次局部读取只算一票，不按单号、日期或旧单反查。"""
import re
import hashlib
from unicodedata import normalize


# 用户确认的名称和既往已核对的供方抬头。仅用于精确核对或提示，不补全相似名称。
_KNOWN = {
    '焊材': ('示例焊材有限公司',),
    '涂料': ('示例涂料有限公司',),
    '气体': ('示例气体有限公司', '示例气体技术有限公司'),
    '来料': (),
}
_SELF = '示例建设有限公司'
_SELF_OCR = re.compile(r'示例建设')
_BUYER = re.compile(r'客户(?:名称|单位)?|收货(?:单位|方|人)?|收件方|购货(?:单位|方)?|购买方|需方|买方|开票抬头|付款单位')
_SELLER = re.compile(r'供货(?:单位|方|商)|供应商|供方|发货(?:单位|方)|送货(?:单位|方)|销售方|销货单位|卖方|来料单位|开票单位')
_ROLES = re.compile(f'({_BUYER.pattern}|{_SELLER.pattern})(?:名称)?')
_COMPANY = re.compile(r'[\u4e00-\u9fff()A-Za-z0-9·]{2,34}?(?:有限责任公司|股份有限公司|有限公司)')
_GEO = re.compile(r'(?:上海|江苏|浙江|安徽|山东|广东|北京|天津|重庆|河北|河南|湖北|湖南|江西|福建|四川|宁波|苏州|杭州|无锡|南京|常州)')


def _display(name):
    return name.replace('(', '（').replace(')', '）')


def _near(a, b):
    """只用于发现疑点，一字之差绝不能单独作为选中证据。"""
    if len(a) == len(b):
        return sum(x != y for x, y in zip(a, b)) <= 1
    if len(a) < len(b):
        a, b = b, a
    return len(a) == len(b) + 1 and any(a[:i] + a[i+1:] == b for i in range(len(a)))


def _read(value, local):
    """返回同一次识别中有供方依据的名称。排除客户、收货单位和正文中提到的公司。"""
    names, buyers = set(), set()
    if not isinstance(value, str):
        return names, buyers
    lines = normalize('NFKC', value[:3500]).splitlines()
    pending_role = ''
    for j, line in enumerate(lines[:24]):
        line = re.sub(r'[ \u3000]', '', line)
        role, pending_role = pending_role, ''
        for index, part in enumerate(_ROLES.split(line)):
            if index % 2:
                role = pending_role = 'buyer' if _BUYER.fullmatch(part) else 'seller'
                continue
            part = part.strip()
            if not part:
                continue
            if not local and j >= 10 and not role:
                continue
            for hit in _COMPANY.finditer(part):
                name = hit[0]
                pending_role = ''
                if role == 'buyer':
                    buyers.add(name)
                    continue
                if name == _SELF or _SELF_OCR.search(name) or _near(name, _SELF):
                    continue
                if role != 'seller' and not local and hit.start() and part[hit.start()-1] in '【「《':
                    continue
                if role != 'seller' and not (_GEO.match(name) or '(上海)' in name):
                    continue
                if not re.fullmatch(r'[\u4e00-\u9fff()·]+', name) or name.count('(') != name.count(')'):
                    continue
                if name in {'气体(上海)有限公司', '上海气体有限公司', '上海实业有限公司'}:
                    continue
                names.add(name)
    return names, buyers


def confirmed_gas(text,names):
    """开源版已移除原项目的电话哈希核对；如需启用请自行实现。"""
    return False

def review(kind, text, readings):
    """返回 (已核实供方, 待确认问题)，readings 的每个元素来自一次独立的抬头识别。"""
    kind = {'气瓶': '气体', '油漆': '涂料'}.get(kind, kind)
    if kind not in _KNOWN:
        return '', ''
    known = _KNOWN[kind]
    full, buyers = _read(text, False)
    crops = [_read(r, True) for r in ([readings] if isinstance(readings, str) else readings or [])]
    for _, recipients in crops:
        buyers.update(recipients)
    votes = [s for s, _ in crops if s]
    names = full.union(*votes)
    if names & buyers:
        return '', f'“{_display(sorted(names & buyers)[0])}”同时出现在客户或收货栏，请确认供方全称。'
    if not names:
        return '', ('来料单位未读清，请确认送货单位。' if kind == '来料' else '供方抬头未读清，请确认供应商全称。')
    if kind=='气体' and full and votes and confirmed_gas(text,names):
        return _display(_KNOWN['气体'][0]),''
    # 仅当抬头出现过完整的正确名称，且另一次独立读取一致时才采用。
    if len(names) == 1:
        name = next(iter(names))
        similar = next((v for v in known if v != name and _near(v, name)), None)
        if similar:
            return '', f'抬头读作“{_display(name)}”，与“{_display(similar)}”差一字，请确认供方全称。'
        if votes and (full or len(votes) >= 2 and name in known):
            return _display(name), ''
        return '', f'全图和局部抬头未能交叉核实，请确认供方是否为“{_display(name)}”。'
    # 整图的一次近形字误读不能压过两次一致的局部全称。其他冲突必须询问。
    if len(votes) >= 2 and len(votes[0]) == 1 and all(v == votes[0] for v in votes):
        chosen = next(iter(votes[0]))
        if chosen in known and len(full) == 1:
            other = next(iter(full))
            differences = [(x, y) for x, y in zip(chosen, other) if x != y]
            if len(chosen) == len(other) and differences in ([('勤', '勋')], [('氩', '氨')]):
                return _display(chosen), ''
    options = '、'.join(f'“{_display(v)}”' for v in sorted(names)[:3])
    return '', f'供方抬头有不同读数，请确认全称。读到{options}。'
