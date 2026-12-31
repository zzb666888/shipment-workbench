"""本机单据识别。保留原始识别值，仅把明确的吨数换算为 kg。"""
from datetime import date
from statistics import median
import re
import unicodedata


def clean(s):
    return unicodedata.normalize('NFKC', str(s if s is not None else '')).strip()


UNITS = r'千克|公斤|kg|吨|t|组|桶|件|支|根|套|台|瓶|箱|包|袋|个|张|块|只|卷|米|升|片|捆|条|罐|双|对|车|方|批|m2|m3|m|L'
NUM = r'[+-]?(?:\d{1,3}(?:,\d{3}){1,4}|\d{1,14})(?:\.\d{1,8})?'
VALUE = re.compile(rf'[¥￥]?\s*({NUM})\s*({UNITS}|元)?', re.I)
DAY = re.compile(r'(?<!\d)(20\d\d)\s*[年./-]\s*(\d\d?)\s*[月./-]\s*(\d\d?)(?!\d)')
TOTAL = re.compile(r'^(?:人民币)?(?:合计|总计|小计|价税合计|金额合计|总金额|总价|本页合计|合[壹贰叁肆伍陆柒捌玖])')
COLS = {
    'name': '气体名称|物资名称|品名(?:型号|及规格)?|名称|(?:货物|物品|材料|商品|产品|构件|物料|配件|货品|项目|货物或应税劳务、服务)名称|物料|物品|产品|构件编号|品种|货名|商品品名',
    'qty': '数量/重量|送满瓶数|实际光装|数量|效量|件数|支数|总数量|总件数|充装量|实际充装|发货数量|实发数量|采购数量|实收数量|进货数量|订单数量',
    'unit': '产地单位|单位|计量单位|基本单位',
    'weight': '重量|总重|总重量|共重|净重|合计重量|吨数|实际重量|吨/t|吨|kg|过磅重量|理论重量',
    'price': '单价|含税单价|销售单价|不含税单价|价格',
    'amount': '金额|含税金额|价税合计|总价|小计|不含税金额|合价|合计金额',
    'spec': '包装规格|规格型号|规格|型号|型号规格|截面|型材|包装|规格尺寸',
    'note': '备注|说明|附注',
    'material': '材质|牌号',
    'ignore': '气体别名|回空瓶数|充装前|充装后|序号|编号|产地|长度|单重|单量|辅助数量|辅助单位|税率|税额|合同编号|物料代码|车号|图号|单位重量',
}
HEAD = re.compile('|'.join(f'(?P<{k}>{v})' for k, v in COLS.items()), re.I)


def column(s):
    s = re.sub(r'\s+', '', s).strip(':!！')
    m = HEAD.match(s)
    if m and re.fullmatch(rf'(?:\([^)]{{1,15}}\)|/?(?:{UNITS}|元|mm)(?:/(?:{UNITS}))?)?', s[m.end():], re.I):
        return m.lastgroup
    return ''


def number(s):
    m = VALUE.fullmatch(s)
    return (float(m[1].replace(',', '')), m[2] or '') if m else (None, '')


def weight(qty, unit):
    if qty is not None and unit.lower() in ('kg', '吨', 't', '公斤', '千克'):
        return round(qty * (1000 if unit.lower() in ('吨', 't') else 1), 6)


def make_item(values, labels, warnings):
    name = values.get('name', '')
    if not name or TOTAL.match(name) or column(name) == 'name' or re.search('签字|联系人|电话|日期:|以下空白|地址:|备注图片|合计件数', name):
        return
    if re.search(r'(?:Alt|Ctrl|Shift)\s*\+|选项卡|移至行首|单元格|字体选项|居中对齐',name,re.I):
        warnings.add('有背景文字与表格重叠，已跳过疑似误读行。')
        return
    spec = values.get('spec', '')
    qty, unit = number(values.get('qty', ''))
    unit = values.get('unit', '') or unit
    if not unit:
        m = re.search(rf'(?:数量|效量|件数|/|\()({UNITS})\)?$', labels.get('qty', ''), re.I)
        unit = m[1] if m else {'件数': '件', '支数': '支'}.get(labels.get('qty'), '')
    pack = re.fullmatch(r'(.+?(?:kg|公斤)/([桶组袋箱]))(?:#?(\d+))?', spec, re.I)
    if pack:
        spec = pack[1]
        unit = unit or pack[2]
        if qty is None and pack[3]:
            qty = float(pack[3])
    kg, wu = number(values.get('weight', ''))
    if kg is not None:
        if not wu:
            header = re.sub(r'\s+', '', labels.get('weight', ''))
            wu = '吨' if re.search(r'吨|t\)?$', header, re.I) else 'kg'
            if not re.search(r'吨|t\)?$|kg|公斤|千克', header, re.I):
                warnings.add('重量列未标明单位，暂按 kg 读取，请核对。')
        kg = weight(kg, wu)
    else:
        kg = weight(qty, unit)
    price = number(values.get('price', ''))[0]
    amount = number(values.get('amount', ''))[0]
    if qty is None and kg is None and amount is None:
        return
    note = values.get('note', '')
    if kg is None and labels.get('qty') == '数量/重量':
        mass, wu = number(note)
        kg = weight(mass, wu)
    if labels.get('qty') == '送满瓶数' and qty is not None:
        if unit and unit not in ('瓶','只','个'):
            warnings.add('气瓶单位无法确认，请核对送满瓶数与回空瓶数。')
            unit = ''
        if not unit:
            unit = '瓶'
    # 若按重量计价，工作台数量须与单价相乘得到行金额，另外保留包装数。
    if kg and price and amount and weight(qty, unit) is None:
        for bill_qty,bill_unit in [(kg,'kg'),(kg/1000,'吨')]:
            if abs(bill_qty*price-amount) <= .011 and (qty is None or abs(qty*price-amount) > .011):
                if qty is not None:
                    note = f'原单数量 {qty:g}{unit} {note}'.strip()
                qty,unit = bill_qty,bill_unit
                break
    if 'qty' in labels and qty is None:
        warnings.add('部分明细未读到数量，请对照原单补充。')
    if price is not None and amount is not None:
        bases = [n for n in (qty, kg, None if kg is None else kg / 1000) if n is not None]
        if bases and all(abs(n * price - amount) > .011 for n in bases):
            warnings.add('部分单价与数量或重量相乘和金额不符，请核对。')
    spec = ' '.join(filter(None, (values.get('material'), spec)))
    item = dict(name=name, spec=spec, qty=qty, unit=unit, weight=kg, price=price,
                amount=amount, note=note)
    basis = re.search(rf'[/每]({UNITS})\)?$', re.sub(r'\s+', '', labels.get('price', '')), re.I)
    if basis and price is not None and unit:
        aliases = {'公斤':'kg', '千克':'kg', '吨':'t', '米':'m', '升':'l'}
        a, b = unit.lower(), basis[1].lower()
        if aliases.get(a,a) != aliases.get(b,b):
            item['priceUnitMismatch'] = True
            item['priceUnit'] = basis[1]
            warnings.add(f'数量单位为{unit}，单价按{basis[1]}计，原单价保留在备注，请核对计价单位后填写。')
    return item


def photo_grid(boxes):
    """按表头的斜率校正同行中心，空栏不向左压缩。"""
    words = [(float(y), (l+r)/2, h, clean(w)) for y,l,h,w,r in boxes if h > 0]
    heads = [(y,x,h,s,column(s)) for y,x,h,s in words if column(s)]
    candidates = []
    # 限制参与表头拟合的候选数量。
    heads = sorted(heads)[:64]
    for y,x,h,s,k in heads:
        if k != 'name':
            continue
        for yy,xx,hh,ss,kk in heads:
            if kk not in ('qty', 'weight', 'amount') or xx-x < h:
                continue
            slope = (yy-y)/(xx-x)
            if abs(slope) > .35:
                continue
            group = [b for b in heads if abs(b[0]-y-slope*(b[1]-x)) < .65*max(h,b[2])]
            candidates.append((len(set(b[4] for b in group)), -abs(slope), slope, group))
    if not candidates:
        return []
    _, _, slope, group = max(candidates)
    group.sort(key=lambda b: b[1])
    scale = median(b[2] for b in group)
    top = median(y-slope*x for y,x,*_ in group)
    xs = [b[1] for b in group]
    grid = [[b[3] for b in group]]
    # 用相邻栏基线的斜率变化修正透视。密集长表下方与表头的斜率可能不同。
    cells = [[] for _ in group]
    for y,x,h,s in words:
        v = y-slope*x-top
        if v < .45*scale or h >= 3*scale or s.lower() in ('/kg','/吨'):
            continue
        i = min(range(len(xs)), key=lambda i:abs(xs[i]-x))
        if (x > xs[-1] + .78*(xs[-1]-xs[-2]) or x < xs[0] - 1.25*(xs[1]-xs[0])):
            continue
        cells[i].append((v,x,s))
    changes = []
    for a,b in zip(cells,cells[1:]):
        if len(a)<8 or len(b)<8:
            continue
        for v,x,s in a:
            w,z,_ = min(b, key=lambda q:abs(q[0]-v))
            if z-x > 2*scale and v>5*scale and abs(w-v)<.45*scale:
                changes.append((w-v)/(z-x)/v)
    drift = median(changes) if len(changes)>20 else 0
    mid = median(xs)
    lines = []
    names = []
    names_column = next(i for i,b in enumerate(group) if b[4]=='name')
    multiline = '辅助数量' in grid[0]
    for v,x,i,s in sorted((v*(1-drift*(x-mid)),x,i,s) for i,col in enumerate(cells) for v,x,s in col):
        if multiline and i == names_column:
            if re.search(r'[\u4e00-\u9fff]',s) and not TOTAL.match(s) and not re.search('提货地|签收|收款|制单|电话|经办|[元圆]整$|大写金额|[壹贰叁肆伍陆柒捌玖][佰仟万]',s):
                names.append(s)
                continue
        if not lines or v-lines[-1][0] > .62*scale:
            lines.append((v, []))
        lines[-1][1].append((x,i,s))
    for _, line in lines:
        row = ['']*len(group)
        for x,i,s in sorted(line):
            if i and group[i][4]=='qty' and re.fullmatch('(?:kg|公斤)/[组桶袋箱]',s,re.I):
                i -= 1
            row[i] += s
        if multiline:
            # 票据常放在印有快捷键的桌垫上，合计左侧可能粘连一个数字。
            row[0] = re.sub(r'^[0Oo](?=合计)', '', row[0])
        grid.append(row)
    if multiline:
        amount_col = next((i for i,b in enumerate(group) if b[4]=='amount'),None)
        anchor = next((i for i,b in enumerate(group) if b[4]=='qty'),None)
        if anchor is not None and amount_col is not None:
            # 品名和型号分行的销售单，仅当品名和金额行数一致时按序配对。
            body = grid[1:next((i for i,r in enumerate(grid[1:],1) if any(TOTAL.match(s) for s in r)),len(grid))]
            columns = [[row[i] for row in body if row[i]] for i in range(len(group))]
            n = len(names)
            if n and n == len(columns[amount_col]) == len(columns[anchor]):
                rows = [['']*len(group) for _ in names]
                for i,col in enumerate(columns):
                    if i == names_column:
                        continue
                    if len(col)==n:
                        for j,s in enumerate(col):
                            rows[j][i] = s
                for j,s in enumerate(names):
                    rows[j][names_column] = s
                j = 0
                for row in body:
                    if row[anchor]:
                        target = rows[j]
                        j += 1
                        for i,b in enumerate(group):
                            if b[4] in ('price','spec') and not target[i]:
                                target[i]=row[i]
                grid[1:1+len(body)] = rows
    return grid


def read_table(grid, warnings):
    columns = {}
    labels = {}
    items = []
    total = None
    for row in grid:
        keys = [column(s) for s in row]
        if 'name' in keys and {'qty','weight','amount'}.intersection(keys):
            if items:
                warnings.add('发现多张表，仅提取首张，请分单导入。')
                break
            for i,k in enumerate(keys):
                if k and k not in columns:
                    columns[k], labels[k] = i, row[i]
            continue
        if not columns:
            continue
        values = {k:row[i] for k,i in columns.items() if i < len(row) and row[i]}
        if any(TOTAL.match(s.replace(' ','')) for s in row[:5]):
            if 'amount' in columns:
                total = number(values.get('amount',''))[0]
            break
        if items and re.search('备注图片|日期:|以下空白|经办人:|客户签收', ''.join(row)):
            break
        item = make_item(values, labels, warnings)
        if item:
            items.append(item)
            if len(items) >= 500:
                warnings.add('已提取前 500 行，请检查是否需要拆分。')
                break
        elif items and set(values)=={'amount'}:
            n = number(values['amount'])[0]
            if n is not None and abs(sum(i['amount'] or 0 for i in items)-n)<.01:
                total = n
                break
        elif (values.get('name') and values.get('spec')) or any(k in values for k in ('qty','weight','amount')):
            warnings.add('部分行未能匹配品名或数值，请核对是否漏行。')
    if 'price' in columns and any(i['price'] is None and i['amount'] is not None for i in items):
        warnings.add('部分明细有金额但未读到单价，请核对。')
    if any(i['qty'] is not None and not i['unit'] for i in items):
        warnings.add('部分数量未读到单位，请核对。')
    return items, total


def get_date(text, filename, warnings):
    text = re.sub(r'日[ \t]+期', '日期', text)
    text = re.sub(r'(20\d\d[-/.]\d\d[-/.]\d\d)(\d\d:\d\d)',r'\1 \2',text)
    text = re.sub(r'(?<![A-Za-z0-9])(20\d\d)[./-](\d\d)(\d\d)(?!\d)',r'\1-\2-\3',text)
    text = re.sub(r'(日期\s*:?\s*)(20\d\d)(\d\d)(\d\d)(?!\d)',r'\1\2-\3-\4',text)
    ticket = []
    marked = []
    plain = []
    for m in DAY.finditer(text):
        try:
            d = date(*map(int, m.groups())).isoformat()
        except ValueError:
            continue
        before = text[max(0,m.start()-12):m.start()]
        if re.search(r'(?:单据|送货|发货|提货|出库|入库|开票|制单|开单)日期\s*:?\s*$', before):
            ticket.append(d)
        elif re.search(r'日期\s*:?\s*$', before):
            marked.append(d)
        elif re.match(r'[ \t]+\d{1,2}:\d\d|[ \t]+\d{4}(?!\d)',text[m.end():m.end()+9]):
            warnings.add('发现疑似拍摄时间 '+d+'，未用作单据日期。')
        elif not re.search(r'[A-Za-z]-?$|(?:编号|单号|票号|号码|合同号|No\.?)\s*:?\s*$', before, re.I):
            plain.append(d)
    if len(set(ticket + marked)) > 1:
        warnings.add('存在多个日期，请核对选取的单据日期。')
    if plain and not ticket and not marked:
        if len(set(plain)) > 1:
            warnings.add('存在多处未标明用途的日期，请人工核对。')
            return ''
        else:
            warnings.add('无法确认该日期是否为票面日期，请核对拍摄时间和单据原件。')
    if ticket or marked or plain:
        return (ticket or marked or plain)[0]
    m = DAY.search(filename)
    if m:
        try:
            d = date(*map(int, m.groups())).isoformat()
            warnings.add('日期取自文件名，请核对票面。')
            return d
        except ValueError:
            pass
    return ''


def metadata(text, filename):
    head = text[:3000]
    no = re.search(r'(?:提单编号|单据编号|订单编号|单据号|单号|发票号码|票号|(?<![a-z])no\.?|(?:^|\s)编号:)\s*[:#]?\s*([a-z0-9][a-z0-9_./-]{1,48})', head, re.I)
    if not no and '销售单' in head:
        no = re.search(r'(?:^|\s)(SW\d{9,16})(?=\s|$)',head)
    def field(keys):
        values = re.findall(rf'(?:{keys})(?:[ \t]*:[ \t]*| *\t+[ ]*)([^\s,;。]{{2,55}})',head)
        return [v for v in values if ':' not in v and not column(v) and not re.match(r'^(?:日期|单号|客户|供应商|供货单位|收货单位|项目名称)$',v)]
    projects = field('工程名称|项目名称|项 *目|工程')
    partners = field('客户名称|客户|收货单位|发货单位|供货单位|往来单位|供应商|购货单位|收货方|发货方|供方|需方|销售方|购买方')
    partners += re.findall(r'[\u4e00-\u9fff()]{2,26}有限公司',head)
    partner = next((s for s in partners if '进发货工作台' not in s and ':' not in s), '')
    kind = ''
    for key,pattern in [('退回','退回|退货单'), ('来料','来料加工|来料单'),
                        ('发货',r'发货单|出库单|构件清单|进发货工作台[^\n]{0,20}\s*(?:提货单|送货单)'),
                        ('焊材','焊丝|焊条|焊剂|焊材'), ('涂料','油漆|涂料|稀释剂|底漆|面漆|中间漆|防锈漆'),
                        ('气体','气体|液氧|液氮|氧气|氩气|二氧化碳|充装前|实际充装'),
                        ('进货','采购单|进货单|入库单|送货单|钢材|型钢|钢板')]:
        if re.search(pattern, head + '\n' + filename):
            kind = key
            break
    return dict(kind=kind, project=projects[0] if projects else '', partner=partner,
                docNo=no[1].rstrip('.') if no and re.search(r'\d',no[1]) else '')


def _meter_work(text, fields, items, warnings):
    """钢件加工单的手写工序不是采购的涂料，零价表单的手写数不一定是钱。"""
    if fields['kind'] in ('发货','退回') or not items:
        return False
    if not (re.search(r'客户名称\s*:?\s*上海进发货工作台',text) and
            re.search(r'销售\s*\(送货\)\s*单|来料加工',text) and
            re.search(r'合计金额\s*:?\s*0(?:\.0+)?(?=\s|$)',text) and
            re.search('喷[沙砂漆]|抛丸|喷.{0,6}底漆|来料加工',text)):
        return False
    if not all(i['unit'] in ('米','m','M') and i['qty'] and i['qty']>0 and
               re.search('钢|方管|圆管|矩管|管材', i['name']) and i['amount'] in (0,None) for i in items):
        return False
    totals=re.findall(r'[合含]计数量\s*:?\s*(\d+(?:\.\d+)?)(?=\s|$)',text)
    if len(totals)!=1 or abs(float(totals[0])-sum(i['qty'] for i in items))>.005:
        return False
    fields['kind']='来料'
    for row in items:
        row['amount']=row['price']=None
        if row['qty']==1:
            row['note']=(row['note']+'　1.00 米待核').strip()
    warnings.difference_update({'部分单价与数量或重量相乘和金额不符，请核对。','部分明细有金额但未读到单价，请核对。'})
    warnings.add('按米计的钢件和工序符合来料加工，明细米数与合计一致。单价栏手写数未计价，请核对支数、签收及工序。')
    return True


def _bottles(text,fields,warnings):
    if fields['kind']!='气体' or '气体名称' not in text or '瓶数' not in text:
        return
    fields['bottleSlip']=True
    warnings.add('请按原图分开核对送满瓶数、回空瓶数。瓶数不能当作单价或金额。')
    if not fields['docNo']:
        nums=re.findall(r'气体[^\n]{0,22}有限公司[ \t]+(\d{6,10})(?=[ \t]*$)',text,re.M)
        if len(nums)==1:
            fields['docNo']=nums[0]


def extract(text, filename='', rows=None, boxes=None):
    warnings = set()
    text = clean(text)
    if rows:
        grid = [[clean(c) for c in row] for row in rows]
        if not text:
            text = '\n'.join('\t'.join(r) for r in grid)
    else:
        grid = photo_grid(boxes) if boxes else []
        if not grid:
            grid = []
            csv = False
            for line in text.splitlines():
                if not line.strip():
                    continue
                if '\t' in line:
                    cells = line.split('\t')
                else:
                    if ',' in line and any(column(s) == 'name' for s in line.split(',')[:20]):
                        csv = True
                    cells = line.split(',') if csv else line.split()
                grid.append([s.strip() for s in cells])
    result = metadata(text, filename)
    items, total = read_table(grid, warnings)
    if total is None:
        m = re.search(rf'(?:金额合计|合计金额|价税合计(?:\(小写\))?|总金额|总价|小写\)?|(?:合计|总计)(?=\s*:?\s*[¥￥]|\s*:?\s*{NUM}\s*元))\s*:?\s*[¥￥]?\s*({NUM})(?![\d,.])',text)
        if m:
            total = number(m[1])[0]
    if not items and not boxes:
        for row in grid[:500]:
            s = row[0] if row else ''
            if not rows and len(row) in (2,3) and all(':' not in cell for cell in row):
                s = ''.join(row)
            m = re.fullmatch(rf'([^\d\s:]+)\s*({NUM})\s*({UNITS})',s,re.I)
            n = re.fullmatch(rf'({NUM})\s*({UNITS})\s*([^\d\s:]+)',s,re.I)
            if m or n:
                name,q,u = m.groups() if m else (n[3],n[1],n[2])
                item = make_item(dict(name=name,qty=q,unit=u),{},warnings)
                if item:
                    items.append(item)
    if boxes and _meter_work(text,result,items,warnings):
        result['meterWork']=True
        total=None
    if boxes:
        _bottles(text,result,warnings)
        if result['kind'] in ('焊材','涂料'):
            if result['kind']=='焊材':
                from weld_read import recover
            else:
                from paint_read import recover
            verified=recover(text)
            if verified:
                items,total=verified['items'],verified['total']
                warnings=set(verified['warnings'])
    if not items:
        warnings.add('未识别出完整明细，请对照原单补录。')
    elif total is not None and (any(i['amount'] is None for i in items) or abs(sum(i['amount'] for i in items)-total) > .01):
        warnings.add('明细金额不完整或与票面合计不符，请核对。')
    result.update(items=items,total=total,docDate=get_date(text, filename, warnings),warnings=sorted(warnings))
    return result
