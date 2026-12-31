"""保存超时及日常回查。只读台账、原件和 Excel，不在查询时另建单据或写表。"""
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path
import hashlib
import json
import posixpath
import re
import threading
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from ledger import valid_date, version, file_hash
from receipt_archive import _check_path, original_matches
from shipping_album import DRAW, RELS, REL, SHEET, SST, xdate

_guard=threading.Lock()
_active=Counter()
_COLUMNS={'来料':'X','气体':'L','焊材':'B','涂料':'P','进货':'O'}

def mark(book,ids,delta):
    with _guard:
        for rid in ids:
            key=book.path,rid
            _active[key]+=delta
            if _active[key]<=0:del _active[key]

def busy(book,rid):
    with _guard:return _active[book.path,rid]>0

def dates(z,kind):
    """每张照片归属从该锚点往下遇到的第一个日期块。"""
    sheet=ET.fromstring(z.read(SHEET))
    strings=[''.join(i.itertext()) for i in ET.fromstring(z.read(SST))] if SST in z.namelist() else []
    out={}
    for cell in sheet.findall('.//{*}c'):
        pos=cell.get('r','')
        if kind=='发货':
            if pos!='A1':continue
        elif not re.fullmatch(_COLUMNS[kind]+r'\d+',pos):continue
        value=cell.findtext('{*}v') or ''.join(cell.itertext())
        if cell.get('t')=='s' and value:value=strings[int(value)]
        if kind=='发货' or re.fullmatch(r'20\d\d\.\d{1,2}\.\d{1,2}',value):
            out[int(pos[1:])]=value
    return out

def inspect_book(path,kind,wanted):
    """核对真实锚点、媒体关系、图片字节、日期，不把描述中散落的哈希当作图片。"""
    if not _check_path(path) or not path.is_file():raise ValueError('未找到原表')
    before=path.stat()
    found=defaultdict(list)
    with ZipFile(path) as z:
        if len(set(z.namelist()))!=len(z.namelist()):raise ValueError('重复部件')
        cells=dates(z,kind)
        links={v.get('Id'):posixpath.normpath(posixpath.join('xl/drawings',v.get('Target'))).lstrip('/')
               for v in ET.fromstring(z.read(RELS)) if v.get('TargetMode')!='External'}
        for anchor in ET.fromstring(z.read(DRAW)):
            pic=anchor.find('{*}pic')
            if pic is None:continue
            blip=pic.find('.//{*}blip')
            prop=pic.find('.//{*}cNvPr')
            if blip is None or prop is None or prop.get('hidden') in ('true','1'):continue
            tag=re.match(r'SWB#([a-f0-9]{64})(?:\s|$)',prop.get('descr',''))
            if kind!='发货' and (not tag or tag[1] not in wanted):continue
            name=links.get(blip.get('{'+REL+'}embed'),'')
            if not name.startswith('xl/media/') or name not in z.namelist():continue
            part=z.getinfo(name)
            if not 0<part.file_size<=64*1024*1024:continue
            raw=z.read(part)
            if not raw.startswith((b'\xff\xd8\xff',b'\x89PNG',b'BM',b'RIFF',b'II*\0',b'MM\0*')) and raw[4:8]!=b'ftyp':continue
            embedded=hashlib.sha256(raw).hexdigest()
            if kind=='发货':
                key=embedded;row=1
            else:
                key=tag[1]
                top=int(anchor.findtext('{*}from/{*}row','-1'))+1
                if top<=0:continue
                row=min((n for n in cells if n>=top),default=0)
            if key in wanted:found[key].append((row,cells.get(row),embedded))
    after=path.stat()
    if (before.st_mtime_ns,before.st_size)!=(after.st_mtime_ns,after.st_size):raise ValueError('核查中原表发生变动')
    return found

def verify_bindings(path,kind,day,keys):
    stamp=xdate(date.fromisoformat(day))+('发货单' if kind=='发货' else '')
    index=inspect_book(path,kind,set(keys))
    return {k:rows[0] for k,rows in index.items() if len(rows)==1 and rows[0][1]==stamp}

def status(book,rid):
    import excel_books as xl
    snap=book.snapshot()
    result=dict(version=snap['version'],total=0,done=0,archived=0)
    def reply(state,message):return dict(result,state=state,message=message)
    r=next((r for r in snap['state']['records'] if r['id']==rid),None)
    if busy(book,rid):return reply('checking','正在保存并核验原表，请勿重复提交。')
    if not r:return reply('missing','当前台账未查到此编号，请保留草稿核对。')
    if r['kind'] not in xl.LABELS:return reply('unknown','此类记录不自动归入原表。')
    kind=r['kind']
    groups=defaultdict(dict)
    issues=[]
    ids=set()
    for a in r['attach']:
        if not a.get('img') and Path(a['name']).suffix.lower() not in xl._PICTURES:continue
        result['total']+=1
        pair=book.attachment(a['id'])
        if not pair:issues.append('缺少数据库原件');continue
        f=pair[0];key=f.name
        if key in ids:issues.append('同笔原件重复');continue
        ids.add(key)
        if not _check_path(f) or file_hash(f)!=key or a.get('hash') and a['hash']!=key:
            issues.append('原件内容不符');continue
        if original_matches(book.base,a,key):result['archived']+=1
        receipt=book.base/'数据库'/'原表回执'/(key+'.json')
        if not _check_path(receipt):continue
        meta=json.loads(receipt.read_text('utf8'))
        day=meta.get('day')
        if meta.get('kind')!=kind or not valid_date(day) or (kind!='发货' and day!=r['date']):
            issues.append('回执类别或日期与本笔不一致');continue
        if kind=='发货' and day!=xl.suggest(r,a)[0]:
            issues.append('发货归档日与原图建议日期不同，请核实是否为指定日期');continue
        groups[day][key]=meta
    if not result['total']:return reply('unknown','此笔没有待归表的照片。')
    locations=[]
    for day,meta in groups.items():
        path=xl._target(book.base.parent,kind,day)
        hits=verify_bindings(path,kind,day,meta)
        for key,receipt in meta.items():
            match=hits.get(key)
            if not match or receipt.get('embeddedHash') not in (None,match[2]):
                issues.append('图片或日期与原表回执不符');continue
            result['done']+=1
            locations.append(day+' '+_COLUMNS.get(kind,'A')+str(match[0]))
    with book.read() as db:
        if version(db)!=result['version'] or busy(book,rid):
            return reply('checking','台账有更新，正在重新核对。')
    if result['done']==result['total']:
        msg=f"{xl.LABELS[kind]}已核验 {result['done']}/{result['total']} 张，"+'、'.join(dict.fromkeys(locations))
        if result['archived']!=result['total']:msg+='。年月原件登记未齐，请从本笔详情另存原件'
        return reply('done',msg)
    pending=xl.pending(book,snap)
    if rid in pending.get('retryBooks',[]):issues.append('工作簿占用中，关闭后自动重试')
    reason=pending.get('pendingReasons',{}).get(rid)
    if reason:issues.append(reason)
    detail='。'.join(dict.fromkeys(issues)) or '仍缺入表回执，请从原记录核对'
    return reply('pending',f"台账已存，原表已核验 {result['done']}/{result['total']} 张。"+detail+'。请勿重新录入。')

