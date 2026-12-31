"""从焊材销售清单的 OCR 分栏文本复原错行。证据不足时保留通用识别结果。"""
from decimal import Decimal
import re
from unicodedata import normalize


_NUM = r'(?:[0-9]{1,3}(?:,[0-9]{3}){1,3}|[0-9]{1,10})(?:\.[0-9]{1,5})?'
_KG = r'(?:公斤|千克|kg)'
_QTY = re.compile(_KG, re.I)
_COUNT = re.compile(r'([1-9][0-9]{0,6})(箱|袋|包)')
_SIZE = re.compile(rf'1(箱|袋|包)=({_NUM}){_KG}', re.I)
_NAME = re.compile(r'[\u4e00-\u9fffA-Za-z0-9·.-]*焊(?:丝|剂|条|粉|带|药)')
_MODEL = re.compile(r'[A-Z][A-Z0-9.-]*[0-9][A-Z0-9.-]*/([0-9]+(?:\.[0-9]+)?)(?:mm)?', re.I)
_SUM = re.compile(r'(?:合计|总计|合(?=[壹贰叁肆伍陆柒捌玖]))')
_HEADINGS = {'单价', '数量', '辅助数量', '辅助单位', '金额', '备注', '规格', '单位', '序号', '商品名称'}


def _num(cell):
    if re.fullmatch(_NUM, cell):
        value = Decimal(cell.replace(',', ''))
        if value > 0:
            return value
    return None


def _capital_sum(label):
    """只核对整元大写。其他大写形式交人工复核。"""
    digits = '零壹贰叁肆伍陆柒捌玖'
    units = {'拾':10, '佰':100, '仟':1000}
    m = re.search(r'([零壹贰叁肆伍陆柒捌玖拾佰仟万]+)[元圆]整', label)
    if not m:
        return None
    value = group = n = 0
    for c in m[1]:
        if c in digits:
            n = digits.index(c)
        elif c == '万':
            value += (group+n)*10000
            group = n = 0
        else:
            group += n*units[c]
            n = 0
    return value+group+n


def recover(text):
    """按各列的印刷顺序匹配，不把下一行开头的品名与上一行尾部的价格绑定。"""
    if not isinstance(text, str) or not text or len(text)>120000:
        return None
    lines = [[re.sub(r'\s+', '', cell) for cell in line.split('\t') if cell.strip()]
             for line in normalize('NFKC', text).splitlines()]
    compact = [''.join(line) for line in lines]
    if sum('销售清单' in s for s in compact) != 1 or not any(
            re.search(r'焊(?:接|材).*销售清单', s) for s in compact):
        return None
    first = next((j for j,s in enumerate(compact) if '商品名称' in s), None)
    if first is None:
        return None
    totals = [j for j in range(first+1,len(lines)) if _SUM.search(compact[j])]
    if len(totals) != 1:
        return None
    end = totals[0]
    # 合计数字有时落在“收款账”行。必须是同一行的三列，且不能借用实收金额。
    summaries = []
    for row in lines[end:end+2]:
        if any('收款金额' in c for c in row):
            continue
        nums = [_num(c) for c in row if re.fullmatch(_NUM,c)]
        if len(nums)==3 and all(nums):
            summaries.append(nums)
        elif nums:
            return None
    if len(summaries)!=1:
        return None
    total_kg, total_count, total_amount = summaries[0]
    label = compact[end]
    if re.search('[壹贰叁肆伍陆柒捌玖]',label) and _capital_sum(label)!=total_amount:
        return None

    cells = [c for row in lines[first:end] for c in row]
    if not {'数量','单价','金额','辅助数量','辅助单位'} <= set(cells):
        return None
    names = [i for i,c in enumerate(cells) if _NAME.fullmatch(c)]
    weights = [i for i,c in enumerate(cells) if _QTY.fullmatch(c)]
    counts = [i for i,c in enumerate(cells) if _COUNT.fullmatch(c)]
    packs = [i for i,c in enumerate(cells) if _SIZE.fullmatch(c)]
    if not 1 <= len(names) == len(weights) == len(counts) == len(packs) <= 100:
        return None
    if max(weights[-1],packs[-1])+1>=len(cells):
        return None
    used = set(names+weights+counts+packs)
    items = []
    kg_sum = package_sum = amount_sum = Decimal(0)
    for seq,(nm,kg,ct,pk) in enumerate(zip(names,weights,counts,packs),1):
        # 型号可能在品名前一个格，也可能另占下一行。只接受有序号且与型号相邻的品名。
        pre = nm-1
        if pre>=0 and _MODEL.fullmatch(cells[pre]):
            pre -= 1
        boundary = weights[seq] if seq<len(weights) else len(cells)
        if (pre<0 or cells[pre]!=str(seq) or pre in used or nm>=kg or
                not kg+2<ct<boundary or not kg+1<pk<boundary-1):
            return None
        used.add(pre)
        spec = ''
        if pre==nm-2:
            spec = cells[nm-1]
            used.add(nm-1)
        # 单价和辅助数量是一对，即使它们被排到下一行，也必须独立读出。
        qty, price, amount = _num(cells[kg+1]), _num(cells[ct-1]), _num(cells[pk+1])
        if not qty or not price or not amount or ct-1 in used or ct-1 in (kg+1,pk+1):
            return None
        count, unit = _COUNT.fullmatch(cells[ct]).groups()
        pack_unit, each = _SIZE.fullmatch(cells[pk]).groups()
        size = _num(each)
        if (unit!=pack_unit or size is None or int(count)*size!=qty or
                qty*price!=amount or amount!=round(amount,2)):
            return None
        used.update((kg+1,ct-1,pk+1))
        if kg>nm+1 and _MODEL.fullmatch(cells[kg-1]):
            if spec:
                return None
            spec = cells[kg-1]
            used.add(kg-1)
        elif kg>nm+2 and (model:=_MODEL.fullmatch(cells[kg-2])):
            if spec or _num(cells[kg-1])!=_num(model[1]):
                return None
            spec = cells[kg-2]
            used.update((kg-2,kg-1))
        if not spec and not cells[nm].endswith(('焊剂','焊粉','焊药')):
            return None
        items.append(dict(name=cells[nm],spec=spec,qty=float(qty),unit='公斤',weight=float(qty),
                          price=float(price),amount=float(amount),note=cells[ct]+'，'+cells[pk]))
        kg_sum += qty
        package_sum += int(count)
        amount_sum += amount
    # 数字栏之间若还有未归属的数字或型号，宁可不恢复，不猜哪一项可以忽略。
    for i in range(names[0]-1,max(used)+1):
        if i not in used and cells[i] not in _HEADINGS and re.search(r'[0-9\u4e00-\u9fff]',cells[i]):
            return None
    if (kg_sum,package_sum,amount_sum)!=(total_kg,total_count,total_amount):
        return None
    return dict(items=items,total=float(total_amount),
                warnings=['已按包装数、公斤数、单价和金额交叉核对焊材明细，请对照原图确认品名和型号。'])
