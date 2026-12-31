"""原图局部复读。只看本张图片，未核实的数字不下发到台账。"""
from io import BytesIO
import base64, hashlib, json, re
from PIL import Image, ImageOps
from supplier_review import review as supplier

def center(r):
    return (r[1]+r[4])/2

def single(rows,pattern):
    hits=[r for r in rows if re.fullmatch(pattern,r[3].strip())]
    if len(hits)!=1:raise ValueError('栏位不唯一')
    return hits[0]

def scale(crop,width,gray=False):
    if gray:crop=ImageOps.autocontrast(crop.convert('L'),cutoff=.45)
    width=min(width,int(1700*crop.width/crop.height))
    if width<60:raise ValueError('局部图太窄')
    return crop.resize((width,max(1,int(width*crop.height/crop.width))),Image.Resampling.LANCZOS)

def ask(crop,prompt,width,gray=False):
    import vision_engine
    buf=BytesIO()
    scale(crop,width,gray).save(buf,'PNG')
    return vision_engine.read(buf.getvalue(),prompt,short=True)['answer'].strip()

def bottle_rows(s):
    out=[]
    for line in s.strip().splitlines():
        cells=[c.strip() for c in line.replace('｜','|').strip('|').split('|') if c.strip()!='瓶']
        if len(cells)!=3:raise ValueError
        name,*nums=cells
        nums=[re.sub(r'\s|瓶','',v).replace('＋','+') for v in nums]
        if not all(re.fullmatch(r'(?:0|[1-9]\d{0,2})(?:\+[1-9]\d{0,2}){0,3}',v) for v in nums):raise ValueError
        out.append((name,*nums))
    if not 1<=len(out)<=10:raise ValueError
    return out

def count(s):
    return sum(map(int,s.split('+')))

def checked_bottles(a,b,ocr_names):
    first,second=bottle_rows(a),bottle_rows(b)
    if len(first)!=len(second):raise ValueError
    rows=[];questions=[]
    for i,((name,sent,ret),(other,s2,r2)) in enumerate(zip(first,second),1):
        if (sent,ret)!=(s2,r2):raise ValueError
        names={name,other}
        evidence=ocr_names.get(i)
        if len(names)>1 and evidence in names:names={evidence}
        if len(names)>1 or evidence and evidence not in names:
            questions.append(f'气体第{i}行品名有不同读数（{"、".join(sorted({name,other,evidence or name}))}），请确认。')
            chosen='待核品名'
        else:
            chosen=next(iter(names))
            if not re.fullmatch(r'[\u4e00-\u9fffA-Za-z0-9（）()]{2,15}',chosen):
                questions.append(f'请确认第{i}行气体名称。')
                chosen='待核品名'
        rows.append(dict(name=chosen,spec='送满',unit='瓶',qty=count(sent),price=None,amount=None,weight=None,
                         note='回空'+ret+'瓶'+('，送满为'+sent+'瓶' if '+' in sent else '')))
    return rows,questions,sum(count(t[2]) for t in first)

def validate_counts(meters,pieces,total):
    if (not isinstance(pieces,list) or not meters or len(meters)!=len(pieces)
        or not all(type(n) is int and 0<n<10000 for n in pieces)
        or type(total) is not int or sum(pieces)!=total
        or any(m!=12*p and (m,p)!=(1,1) for m,p in zip(meters,pieces))):
        raise ValueError('逐行米数、定尺与手写件数不符')

class Check:
    def __init__(self,data,layout,fields):
        self.layout=layout
        self.fields=fields
        self.data=data
        self.w,self.h=layout.image_size
        with Image.open(BytesIO(data)) as orig:
            self.image=ImageOps.exif_transpose(orig).convert('RGB')
        if layout.angle:self.image=self.image.rotate(layout.angle,expand=True)
        self.report=dict(checks=[],questions=[],crops=[])
        self.checks=self.report['checks']
        self.questions=self.report['questions']

    def crop(self,box,label=None):
        x,y,r,b=box
        if x>=r or y>=b:raise ValueError
        part=self.image.crop((int(max(0,x)*self.image.width/self.w),int(max(0,y)*self.image.height/self.h),
                              int(min(self.w,r)*self.image.width/self.w),int(min(self.h,b)*self.image.height/self.h)))
        if min(part.size)<10:raise ValueError
        if label:
            buf=BytesIO()
            scale(part,1050).save(buf,'JPEG',quality=90)
            self.report['crops'].append(dict(label=label,data='data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode()))
        return part

    def title(self,text):
        import receipt_ocr
        f=self.fields
        titles=[r for r in self.layout if r[0]<.46*self.h and '有限公司' in r[3] and
                not re.search(r'悦腾|客户|收货|购买|购货|需方|买方',r[3])]
        if not titles and f['kind']=='来料':
            self.checks.append('票头未读到供方全称，来料单位留空，不引用客户名。')
            return
        readings=[]
        if titles:
            y,x,d,_,x2=min(titles)
            def region(m,label=None):
                return self.crop((x-m*d,y-(.65+.25*m)*d,x2+m*d,y+(.65+.25*m)*d),label)
            part=region(.6,'供方抬头')
            with receipt_ocr._lock:
                hits=receipt_ocr._predict(scale(region(.35),1100))
            readings.append('\n'.join(s for _,s,c in hits if '有限公司' in s and c>.8))
            if not supplier(f['kind'],text,readings)[0]:
                prompt='抄录票头的公司全称，仔细辨认每个汉字，只回答公司名，不清晰写问号。'
                readings.extend([ask(part,prompt,1100),ask(region(1),prompt,1100,True)])
        f['partner'],q=supplier(f['kind'],text,readings)
        if q:self.questions.append(q)
        else:self.checks.append('供方全称已交叉核对 · '+f['partner'])

    def gas(self):
        label=single(self.layout,'气体名称')
        back=single(self.layout,'.?空瓶数')
        full=[r for r in self.layout if re.fullmatch('送.瓶数',r[3])]
        gap=center(back)-center(full[0]) if len(full)==1 else (center(back)-center(label))/1.8
        y,_,h,_,_=back
        if abs(label[0]-y)>h or not .08*self.w<gap<.25*self.w:raise ValueError
        left=center(label)-.62*gap
        right=center(back)+.68*gap
        end=y+5*h
        part=self.crop(tuple(round(n) for n in (left,y-.9*h,right,end)),'气体品名、送满及回空')
        prompt='从左到右是气体名称、送满瓶数、单位、回空瓶数。逐行逐格抄写手写内容，保留加号，空白用?。只回答每行的名称|送满|回空，不计算。'
        a=ask(part,prompt,1080)
        b=ask(part,prompt,924,True)
        names={}
        for yy,x,d,s,x2 in sorted(self.layout):
            if left<center((yy,x,d,s,x2))<center(label)+gap*.45 and y+h*.5<yy<end and re.fullmatch('氧气|氢气|氮气|氩气|乙炔|丙烷|二氧化碳|混合气',s):
                index=round((yy-y)/(1.08*h))
                if index in names:raise ValueError
                names[index]=s
        rows,qs,returned=checked_bottles(a,b,names)
        if any(i>len(rows) for i in names):raise ValueError
        self.questions.extend(qs)
        self.fields['items']=rows
        self.checks.extend(f"{r['name']}送满 {r['qty']} 瓶，{r['note']}" for r in rows)
        self.checks.append(f"两次读数一致，送满 {sum(r['qty'] for r in rows)} 瓶，回空 {returned} 瓶。未计金额。")
        self.fields['warnings']=[t for t in self.fields['warnings'] if not t.startswith(('请按原图分开','未识别出完整明细'))]

    def arrival(self,text):
        f=self.fields
        rows=f['items']
        boxes=self.layout
        y,_,h,_,_=single(boxes,'单价')
        left=center(single(boxes,'数量'))
        right=center(single(boxes,'金额'))
        units=[r[0] for r in boxes if r[3].strip()=='米' and y<r[0] and center(r)<left]
        if len(units)!=len(rows) or not left<right:raise ValueError
        end=max(units)
        part=self.crop(tuple(round(n) for n in (left-.56*h,y-7*h,right,end+3.3*h)),'手写支数与定尺')
        total_area=self.crop(tuple(round(n) for n in (left-.2*h,y-.72*h,right+.75*h,end+4*h)),'件数合计')
        answer=ask(part,'按顺序读单价栏内手写的支数。画线右边的是定尺长度，下方是合计件数。只输出 JSON，如 {"支数":[数字],"长度":数字,"合计":数字}。看不清填null。',620)
        tally=ask(total_area,'图上手写的总数是几件？只回答阿拉伯数字和单位，辨认不了答问号。',650)
        match=re.fullmatch(r'([1-9]\d{0,4})\s*[支根件]',tally)
        if not match:raise ValueError
        parsed=json.loads(answer[answer.index('{'):answer.rindex('}')+1])
        total=int(match[1]);pieces=parsed['支数']
        if parsed.get('合计') not in (None,total) or parsed.get('长度') not in (None,12):raise ValueError
        meters=[r['qty'] for r in rows]
        validate_counts(meters,pieces,total)
        proof=dict(hash=hashlib.sha256(self.data).hexdigest(),date=f['docDate'],doc=f['docNo'],
                   meters=meters,pieces=pieces,total=total)
        self.report['proof']=proof
        self.checks.append('逐行 '+'、'.join(map(str,pieces))+f' 支，手写合计 {total} 件，与明细一致，共 {sum(meters):g} 米。')
        if 1 in meters:self.checks.append('1.00 米按原单保留并标待核，未折算成 12 米。')
        for row,p in zip(rows,pieces):
            note=re.sub(r'^(?:\d+(?:\.\d+)?\s*)?1\.00 米待核$','',str(row.get('note') or '')).strip()
            row['note']=f'{p}支，'+('1.00米待核' if row['qty']==1 else '12米定尺')+('；'+note if note else '')
        f['warnings']=[t for t in f['warnings'] if not t.startswith('按米计的钢件')]
        self.signatures(text,end,h,left,proof)

    def signatures(self,text,end,h,left,proof):
        from datetime import date
        bottom=next((r[0] for r in sorted(self.layout) if r[0]>end and re.search('合计金额|合计重量',r[3])),end+8*h)
        part=self.crop((left-19.4*h,end+.3*h,left+19.7*h,bottom),'手写工序和签收日期')
        prompt='按顺序抄写手写的两道工序和签字旁边的日期。只抄原文，无法辨认用问号。'
        reads=[ask(part,prompt,1450),ask(part,prompt,1250,True)]
        days=[re.findall(r'(20\d\d)[./年-](\d{1,2})[./月-](\d{1,2})(?!\d)',s) for s in reads]
        if all(len(d)==1 for d in days) and days[0]==days[1] and date(*map(int,days[0][0])).isoformat()==proof['date']:
            proof['signed']=proof['date']
            self.checks.append('签收日期与送货日期一致 · '+proof['signed'])
        else:self.questions.append('签收日期未与送货日期核实，请看签名旁日期。')
        work=self.crop((left-20*h,end,left,bottom))
        reads.append(ask(work,'按一、二的顺序逐字抄录加工工序，无法辨认写问号。只输出工序。',890))
        # 工序只在两次读到相同顺序时填写。保留原单原文，不能仅凭客户习惯补工序。
        jobs=[]
        for s in reads:
            tasks=re.findall(r'喷沙|喷砂|抛丸|喷中灰底漆|喷灰底漆|喷红丹底漆|喷防锈漆',re.sub(r'\s','',s))
            if len(tasks)==2:jobs.append(tuple(tasks))
        if jobs and jobs.count(jobs[0])>=2 and len(set(jobs))==1:
            note='①'+jobs[0][0]+' ②'+jobs[0][1]
            for r in self.fields['items']:r['note']+='；'+note
            self.checks.append(note)
        else:
            q='工序手写字未完全读清，请对照局部确认工序和顺序。'
            self.questions.append(q)
            # 只提出部分笔迹已支持的候选，需同一业务另一份原图逐字确认才能进入明细。
            if (sum(bool(re.search(r'喷[沙砂].{0,22}喷中灰',re.sub(r'\s','',s))) for s in reads)>=2
                    and '灰底漆' in text and not re.search('面漆|红丹|改为|取消|不要',text+''.join(reads))):
                self.report['processHint']=dict(first='喷沙',second='喷中灰底漆',question=q)

def review(data,layout,text,f):
    kind=f.get('kind')
    arrival=f.get('meterWork')
    gas=f.get('bottleSlip')
    ticket=kind in ('涂料','焊材','气体') and re.search('送货单|销售清单|供货单|销售单',text)
    if not (arrival or gas or ticket):return
    f['partner']=''
    if gas:f.update(items=[],total=None)
    try:
        check=Check(data,layout,f)
    except Exception:
        f['review']=dict(summary='请看原图',questions=['原图定位未完成，请核对供方和手写数量。'],checks=[],crops=[])
        return
    f['review']=check.report
    try:
        check.title(text)
    except Exception:
        check.questions.append('供方抬头未交叉核实，请看原图确认全称。')
    try:
        if arrival:check.arrival(text)
        elif gas:check.gas()
    except Exception as exc:
        print('手写复核未完成',type(exc).__name__,flush=True)
        if gas:check.questions.append('送满与回空瓶数未能逐行核实，请核对原图两栏。')
        elif 'proof' in check.report:check.questions.append('请核对工序和签收日期。')
        else:check.questions.append('请核对逐行手写支数、定尺、合计、工序和签收日期。')
    finally:
        check.image.close()
    check.report['summary']=' · '.join(check.checks[:2]) or '请看原图'

