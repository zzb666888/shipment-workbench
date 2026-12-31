"""工作台的原表追加器。仅处理已保存记录，以现有工作簿的实际末行和样式为准。"""
from datetime import date, datetime
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from tempfile import NamedTemporaryFile
from xml.etree import ElementTree as ET
import json, re, os, math, shutil, subprocess, copy, sys, hashlib
from PIL import Image,ImageOps,ImageEnhance
from shipping_album import (check,exclusive,stat,text,make_picture,xdate,EMU,REL,DRAW,RELS,SHEET,SST,CT,append)
from habit_archive import _directory
from receipt_archive import _check_path
from ledger import file_hash
from ledger_backup import _folder_lock, _atomic_text

BASE=Path(__file__).resolve().parent
PY=Path(os.environ.get('SHIPMENT_PSWBON') or sys.executable)
FILES={'来料':'来料加工单/来料加工单.xlsx','气体':'气体进货单/气体.xlsx','涂料':'油漆稀释剂进货单/油漆.xlsx',
       '焊材':'焊材进货单/焊材进货单.xlsx','进货':'进货单/进货单.xlsx1最新(1).xlsx'}
PRICES=[('B02',25,8.3),('环氧富锌底漆',35,14.5),('环氧云铁中间漆',23,14),('稀释剂',None,7),('聚氨酯面漆',25,21.5),('TL-053',21,28),('TL-054',23,26),('醇酸中灰面漆',22,12)]
def worker(task):
    check(PY.is_file(),'找不到 本机工具 的 WPS 运行环境。')
    run=subprocess.run([str(PY),'-B','-X','utf8',str(BASE/'book_wps.py')],input=json.dumps(task,ensure_ascii=False),
        capture_output=True,encoding='utf8',errors='replace',timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    check(run.returncode==0,(run.stderr or 'WPS 验证失败。')[-300:])
    result=json.loads(run.stdout.strip().splitlines()[-1])
    check('error' not in result,result.get('error',''))
    return result

def markup(k,s,style=None):
    attr='' if style is None else f' s="{style}"'
    return f'<c r="{k}"{attr} t="inlineStr"><is><t>{text(s)}</t></is></c>'

def red(n):
    return f'<row r="{n}" s="1" customFormat="1"/>'

def point(tag,c,r,x=0,y=0):
    return (f'<xdr:{tag}><xdr:col>{c}</xdr:col><xdr:colOff>{x}</xdr:colOff>'
            f'<xdr:row>{r}</xdr:row><xdr:rowOff>{y}</xdr:rowOff></xdr:{tag}>')

def jpeg(raw,kind,angle):
    if raw[4:8]==b'ftyp':
        from receipt_ocr import register_heif
        register_heif()
    with Image.open(BytesIO(raw)) as handle:
        check(handle.width*handle.height<=52000000,'图片过大。')
        im=ImageOps.exif_transpose(handle).convert('RGB')
    if angle=='auto' and kind=='气体':angle=90 if im.height>im.width else 0
    check(type(angle) in (float,int) and abs(angle)<=360,'请查看预览并确认照片朝向。')
    if angle:im=im.rotate(angle,expand=True,resample=Image.Resampling.BICUBIC,fillcolor='white')
    if kind=='进货':
        ratio=min(1,1200/im.width)
        im=im.resize((round(im.width*ratio),round(im.height*ratio)),Image.Resampling.LANCZOS)
        im=ImageEnhance.Sharpness(ImageEnhance.Contrast(im).enhance(1.18)).enhance(1.27)
    if kind=='气体':
        ratio=420/max(im.size)
        im=im.resize((round(im.width*ratio),round(im.height*ratio)),Image.Resampling.LANCZOS)
    buf=BytesIO();im.save(buf,'JPEG',quality=87 if kind=='进货' else 92)
    return buf.getvalue(),im.width,im.height

def _paint(r,values):
    rows=r.get('items',[])
    check(rows and len(values)==len(rows),'请先填写油漆明细，逐行核对每组重量、单价、金额。')
    total=0
    for i,(m,v) in enumerate(zip(rows,values),1):
        desc='第 '+str(i)+' 行'
        q,w,unit,price,amount=map(float,[m.get('qty') or 0,m.get('weight') or 0,v.get('unit') or 0,v.get('price') or 0,m.get('amount') or 0])
        check(min(q,w,unit,price,amount)>0 and abs(q*unit-w)<.005,desc+'的数量 × 包装重量与总重量不符，未入表。')
        check(abs(w*price-amount)<.005,desc+'的重量 × 每公斤单价与金额不符，未入表。')
        title=m['name']+' '+str(m.get('spec',''))
        for key,pack,cost in PRICES:
            if key in title:
                if pack and pack!=unit or abs(price-cost)>.005:
                    check(v.get('checked') is True,desc+'与已知包装或报价不同，请复核后再写。')
                break
        total+=amount
    return round(total,2)

def _backup(path,kind,folder=None):
    if kind=='焊材':
        dest=path.parent/'备份'/('焊材进货单_'+datetime.now().strftime('%Y%m%d_%H%M%S')+'.xlsx')
    elif kind=='进货':
        here=folder or Path(os.environ.get('SHIPMENT_BACKUP_DIR') or (BASE/'备份'))
        name='进货单_'+datetime.now().strftime('%Y%m%d')
        dest=here/(name+'_写入前.xlsx')
        if dest.exists():dest=here/(name+datetime.now().strftime('_%H%M%S_写入前.xlsx'))
    else:return ''
    _directory(dest.parent,True)
    with dest.open('xb') as out,path.open('rb') as old:shutil.copyfileobj(old,out,1024*1024)
    check(file_hash(dest)==file_hash(path),'原件备份校验未通过。')
    return str(dest)

def layout(path,r,photos,day,options=None,test_backup=None):
    options=options or {}
    kind=r['kind'];stamp=xdate(date.fromisoformat(day));size=stat(path)
    check(size and kind in ('进货','焊材','涂料','气体'),'请检查工作簿名称。')
    exclusive(path)
    check(not path.is_symlink(),'主表位置异常。')
    if kind=='涂料':
        check(1<=len(photos)<=2,'同一笔油漆记录最多并排两张照片。')
        total=_paint(r,options.get('paint',[]))
        check(abs(total-float(options.get('total') or 0))<.005,'明细合计与票面总金额不符，未写入。')
    with ZipFile(path) as z:
        check(len(set(z.namelist()))==len(z.namelist()),'主表内有同名部件，请先检查。')
        sh,dr,rels,ss=(z.read(k).decode('utf8') for k in (SHEET,DRAW,RELS,SST))
        sheet=ET.fromstring(sh)
        oldrows=sheet.find('{*}sheetData')
        rowids=[int(a.attrib['r']) for a in oldrows]
        end=max(rowids)
        A=len(ET.fromstring(dr)); oldmerges=len(sheet.find('{*}mergeCells'))
        style=ET.fromstring(z.read('xl/styles.xml'))
        if kind!='焊材':
            check(style.find('{*}cellXfs')[1].get('fillId')=='2' and style.find('{*}fills')[2].find('.//{*}fgColor').get('rgb')=='FFFF0000','原表红条样式已经改变，请先检查。')
        files=[k for k in z.namelist() if k.startswith('xl/media/') and not k.endswith('/')]
        media=max([int(x) for k in files for x in re.findall(r'image(\d+)\.',k)] or [0])
        rid=max(map(int,re.findall(r'Id="rId(\d+)"',rels)))
        pid=max(map(int,re.findall(r'<xdr:cNvPr[^>]+?\bid="(\d+)"',dr)))
        root=ET.fromstring(ss);strings=[''.join(x.itertext()) for x in root]
        check(len(strings)==int(root.get('uniqueCount')),'共享文本数与实际不符，已停止。')
        dim=sheet.find('{*}dimension').get('ref')
        old=sh.split('</sheetData>')[0]
        beforepart=old.split('<sheetData>')[1]
        # 只有图形实际引用的媒体才能作为去重凭据。备注里出现的字串不算回执。
        import posixpath
        drawing=ET.fromstring(dr)
        links={v.get('Id'):posixpath.normpath(posixpath.join('xl/drawings',v.get('Target'))).lstrip('/')
               for v in ET.fromstring(rels) if v.get('TargetMode')!='External'}
        seen=set()
        for pic in drawing.findall('.//{*}pic'):
            blip=pic.find('.//{*}blip')
            name=links.get(blip.get('{'+REL+'}embed')) if blip is not None else None
            prop=pic.find('.//{*}cNvPr')
            if name not in files or prop is None or prop.get('hidden') in ('1','true'):continue
            seen.add(hashlib.sha256(z.read(name)).hexdigest())
            m=re.match(r'SWB#([0-9a-f]{64})(?:\s|$)',prop.get('descr',''))
            if m:seen.add(m[1])
        actual_pics=len(drawing.findall('.//{*}pic'))
        new=[]
        for p in photos:
            digest=hashlib.sha256(p['raw']).hexdigest()
            if digest in seen:continue
            jpg,w,h=jpeg(p['raw'],kind,p['angle'])
            after=hashlib.sha256(jpg).hexdigest()
            if after in seen:continue
            seen.update((digest,after));new.append((jpg,w,h,digest,p['desc']))
        if not new:return dict(path=str(path),added=0,duplicate=len(photos),total=actual_pics)
        count=len(new);more={};extra=[];merges=[];anchor=[];link=[];data_rows=[]
        def row(n,cells='',extra=''):
            data_rows.append(f'<row r="{n}"{extra}>{cells}</row>' if cells else f'<row r="{n}"/>')
        def date_cells(n,c1,c2,sty):
            nonlocal ss
            label=strings.index('日期：')
            if stamp not in strings:
                strings.append(stamp)
                ss=ss.replace('</sst>',f'<si><t>{stamp}</t></si></sst>')
            ss=re.sub('count="[0-9]+"',f'count="{int(root.get("count"))+2}"',ss,count=1)
            ss=re.sub('uniqueCount="[0-9]+"',f'uniqueCount="{len(strings)}"',ss,count=1)
            return f'<c r="{c1}{n}" s="{sty}" t="s"><v>{label}</v></c><c r="{c2}{n}" s="{sty}" t="s"><v>{strings.index(stamp)}</v></c>'
        def put(j,c,rr,cx,cy,off=0,offy=0,second=None):
            jpg,w,h,digest,desc=new[j]
            target=f'image{media+j+1}.jpeg';more['xl/media/'+target]=jpg
            rel='rId'+str(rid+j+1)
            link.append(f'<Relationship Id="{rel}" Type="{REL}/image" Target="../media/{target}"/>')
            pic=make_picture(pid+j+1,rel,cx,cy,'SWB#'+digest+' '+desc[:15000])
            start=point('from',c,rr,off,offy)
            if second:
                anchor.append('<xdr:twoCellAnchor editAs="oneCell">'+start+second+pic+'</xdr:twoCellAnchor>')
            else:
                anchor.append(f'<xdr:oneCellAnchor>{start}<xdr:ext cx="{cx}" cy="{cy}"/>{pic}</xdr:oneCellAnchor>')
        start=end+1
        if kind=='涂料':
            days=[int(c.get('r')[1:]) for c in sheet.findall('.//{*}c') if re.fullmatch(r'O\d+',c.get('r','')) and c.get('t')=='s' and strings[int(c.findtext('{*}v'))]=='日期：']
            drow=max(days)+16
            check(drow>end,'油漆表末行异常，未写入。')
            for j,(_,w,h,*rest) in enumerate(new):
                cx=min(3000000,round(2057400*w/h));cy=min(2057400,round(cx*h/w))
                put(j,0 if not j else 5,drow-12,cx,cy,311467 if not j else 60000,163512)
            row(drow,date_cells(drow,'O','P',7)+f'<c r="Q{drow}" s="8"/>',' spans="15:17"')
            row(drow+1,''.join(f'<c r="{col}{drow+1}" s="8"/>' for col in 'OPQ'),' spans="15:17"')
            merges.append(f'P{drow}:Q{drow+1}');data_rows.extend([red(drow+4),red(drow+5)])
            last=drow+6
        elif kind=='焊材':
            start=end+2
            row(start,markup('A'+str(start),'备注图片：'))
            y=start+1
            for j,(_,w,h,*rest) in enumerate(new):
                ratio=720/max(w,h)
                put(j,0,y-1,round(w*ratio*EMU),round(h*ratio*EMU))
                y+=math.ceil(h*ratio/18)+1
            drow=y
            row(y,markup('A'+str(y),'日期：',4)+markup('B'+str(y),stamp,4)+f'<c r="C{y}" s="4"/><c r="D{y}" s="4"/>')
            merges.append(f'B{y}:D{y}');last=y
        elif kind=='气体':
            row(start,markup('A'+str(start),'备注图片：',6));y=start+1
            for j,(_,w,h,*rest) in enumerate(new):
                put(j,1,y-1,w*EMU,h*EMU)
                y+=int(h/18)+2
            drow=y-2
            for n in range(start+1,drow):row(n)
            row(drow,markup('K'+str(drow),'日期：',8)+markup('L'+str(drow),stamp,8)+f'<c r="M{drow}" s="9"/><c r="N{drow}" s="9"/>')
            row(drow+1,''.join(f'<c r="{col}{drow+1}" s="9"/>' for col in 'KLMN'))
            merges.extend([f'K{drow}:K{drow+1}',f'L{drow}:N{drow+1}']);row(drow+2)
            data_rows.extend([red(drow+3),red(drow+4)]);last=drow+4
        else:
            last_red=0
            for rr in reversed(oldrows):
                if rr.get('s')!='1' or len(rr):break
                last_red+=1
            for _ in range(max(0,2-last_red)):
                data_rows.append(red(start));start+=1
            y=start
            # 用原表的实际行高及未旋转旧图的 E 列起点，避免 WPS 按锚点重算后拉伸。
            step=round(float(sheet.find('{*}sheetFormatPr').get('defaultRowHeight','14.25'))*12700)
            e_starts=[]
            for obj in drawing:
                if obj.findtext('{*}from/{*}col')!='4':continue
                xf=obj.find('.//{*}xfrm')
                if xf is not None and not xf.get('rot') and xf.find('{*}off') is not None:
                    pos=int(xf.find('{*}off').get('x'))-int(obj.findtext('{*}from/{*}colOff'))
                    if 390*EMU<pos<580*EMU:e_starts.append(pos)
            from statistics import median
            estart=round(median(e_starts)) if e_starts else 523*EMU
            for j,(_,w,h,*rest) in enumerate(new):
                cx=max(estart,523*EMU);cy=round(cx*h/w)
                n,off=divmod(cy,step)
                put(j,0,y-1,cx,cy,second=point('to',4,y-1+n,cx-estart,off))
                y+=n+bool(off)
            drow=y
            row(y,date_cells(y,'N','O',9),' ht="20" customHeight="1" spans="14:15"')
            row(y+1,f'<c r="N{y+1}" s="9"/><c r="O{y+1}" s="9"/>')
            data_rows.extend([red(y+2),red(y+3)]);last=y+3
        targetdim=re.sub(r'\d+$',str(last),dim)
        sh=sh.replace('dimension ref="'+dim+'"','dimension ref="'+targetdim+'"',1).replace('</sheetData>',''.join(data_rows)+'</sheetData>')
        if merges:
            sh=re.sub(r'<mergeCells count="[0-9]+">',f'<mergeCells count="{oldmerges+len(merges)}">',sh,count=1)
            sh=sh.replace('</mergeCells>',''.join(f'<mergeCell ref="{m}"/>' for m in merges)+'</mergeCells>')
        changes={SHEET:sh,DRAW:dr.replace('</xdr:wsDr>',''.join(anchor)+'</xdr:wsDr>'),RELS:rels.replace('</Relationships>',''.join(link)+'</Relationships>')}
        if kind in ('涂料','进货'):changes[SST]=ss
        for k,s in changes.items():ET.fromstring(s)
        check(beforepart in sh and dr.rsplit('</xdr:wsDr>',1)[0] in changes[DRAW],'旧表记录或锚点有变化。')
        def verify(p):
            with ZipFile(p) as bz:
                check(bz.testzip() is None,'主表压缩包损坏。')
                for name in (CT,SHEET,DRAW,RELS,SST):ET.fromstring(bz.read(name))
                check(all(bz.read(name)==content.encode('utf8') for name,content in changes.items()),'追加的表格部件未完整写入。')
                check(len(ET.fromstring(bz.read(DRAW)))==A+count,'图片锚点计数错误。')
                check(len([k for k in bz.namelist() if k.startswith('xl/media/') and not k.endswith('/')])==len(files)+count,'原图计数不正确。')
                check(all(bz.read(k)==v for k,v in more.items()),'照片未完整写入。')
                ws=ET.fromstring(bz.read(SHEET));mc=ws.find('{*}mergeCells')
                check(int(mc.get('count'))==len(mc)==oldmerges+len(merges) and set(merges)<={m.get('ref') for m in mc},'合并单元格校验失败。')
                check(ws.find('{*}dimension').get('ref')==targetdim,'末行范围校验失败。')
                if kind=='进货':
                    tab=ET.fromstring(bz.read(SST))
                    check(int(tab.get('uniqueCount'))==len(tab) and int(tab.get('count'))==sum(c.get('t')=='s' for c in ws.findall('.//{*}c')),'共享字符串计数不符。')
                    dcell=ws.find(f'.//{{*}}c[@r="O{drow}"]')
                    check(dcell is not None and ''.join(tab[int(dcell.findtext('{*}v'))].itertext())==stamp,'钢材日期校验失败。')
                    stored=ET.fromstring(bz.read(DRAW))
                    check(len(stored.findall('.//{*}pic'))==actual_pics+count,'钢材图片数不符。')
                    relmap={e.get('Id'):e.get('Target') for e in ET.fromstring(bz.read(RELS))}
                    for j,(jpg,_,_,digest,_) in enumerate(new):
                        obj=stored[A+j]
                        ref=obj.find('.//{*}blip').get('{'+REL+'}embed')
                        check(obj.find('.//{*}cNvPr').get('descr','').startswith('SWB#'+digest+' ') and
                              relmap[ref]==f'../media/image{media+j+1}.jpeg' and bz.read(f'xl/media/image{media+j+1}.jpeg')==jpg,'原图、锚点和入表图片校验失败。')
                    check([a.get('r') for a in ws.find('{*}sheetData')[-4:]]==[str(n) for n in range(drow,drow+4)],'钢材块尾顺序错误。')
                    check(all(a.get('s')=='1' for a in ws.find('{*}sheetData')[-2:]),'钢材表红条缺失。')
        with NamedTemporaryFile(dir=path.parent,suffix='.stage.xlsx',delete=False) as tmp:tmp=Path(tmp.name)
        try:
            backup=_backup(path,kind,test_backup) if kind=='焊材' else ''
            with ZipFile(tmp,'w',compression=ZIP_DEFLATED,allowZip64=True) as out:
                for info in z.infolist():
                    k=info.filename
                    out.writestr(copy.copy(info),changes[k].encode() if k in changes else z.read(k))
                for k,v in more.items():out.writestr(k,v)
            verify(tmp)
            with ZipFile(tmp) as test:
                for info in z.infolist():
                    k=info.filename;newinfo=test.getinfo(k)
                    check(all(getattr(info,a)==getattr(newinfo,a) for a in ('compress_type','external_attr','date_time')),'压缩包属性改变。')
                    if k not in changes:check(newinfo.CRC==info.CRC and newinfo.file_size==info.file_size,'无关部件发生变化。')
            z.close()
            if kind=='气体':
                import openpyxl
                sheetcheck=openpyxl.load_workbook(tmp,read_only=True)
                try:check(sheetcheck.worksheets[0][f'L{drow}'].value==stamp,'气体日期读取失败。')
                finally:sheetcheck.close()
            if kind=='涂料':
                options['preview']=worker(dict(mode='paint',path=str(tmp),count=A+count,row=drow,stamp=stamp))['preview']
            if kind=='进货':backup=_backup(path,kind,test_backup)
            exclusive(path);check(stat(path)==size,'表格已被其他窗口修改，重新加载后再试。')
            os.replace(tmp,path)
            verify(path)
        finally:tmp.unlink(missing_ok=True)
    if kind=='进货':
        directory=path.parent/'.shipment-workbench'/'memory';_directory(directory,True)
        dest=directory/'import-log.md';_check_path(dest)
        with dest.open('a',encoding='utf-8') as log:
            log.write(f'\n- {stamp}　图片 {start}–{drow-1} 行，日期 {drow}，红条 {drow+2}–{drow+3}，{new[0][-1]}　备份 {backup}\n')
    return dict(path=str(path),added=count,total=actual_pics+count,duplicate=len(photos)-count,start=start,dateRow=drow,end=last,backup=backup,preview=options.get("preview") if kind=='涂料' else None)

def _readarrival(p):
    import openpyxl
    with ZipFile(p) as z:
        check(z.testzip() is None,'来料工作簿压缩包校验失败。')
        sheet=ET.fromstring(z.read(SHEET));draw=ET.fromstring(z.read(DRAW))
        media={hashlib.sha256(z.read(k)).hexdigest() for k in z.namelist() if k.startswith('xl/media/') and not k.endswith('/')}
        merges={m.get('ref') for m in sheet.find('{*}mergeCells')}
        sty=ET.fromstring(z.read('xl/styles.xml'))
        redfills={str(i) for i,f in enumerate(sty.find('{*}fills')) if f.find('.//{*}fgColor') is not None and f.find('.//{*}fgColor').get('rgb')=='FFFF0000'}
        reds={str(i) for i,f in enumerate(sty.find('{*}cellXfs')) if f.get('fillId') in redfills}
        bands={int(r.get('r')) for r in sheet.find('{*}sheetData') if r.get('s') in reds or len(r)>=27 and all(c.get('s') in reds for c in r)}
        ids=set(re.findall('SWB#([0-9a-f]{64})',z.read(DRAW).decode()))
    wb=openpyxl.load_workbook(p,read_only=True,data_only=False)
    try:
        vals={cell.coordinate:cell.value for line in wb.worksheets[0].iter_rows(max_col=27) for cell in line if cell.value is not None}
    finally:wb.close()
    return vals,media,merges,bands,ids,len(draw)

def process(path,r,photos,day,options,test_backup=None):
    from tempfile import TemporaryDirectory
    exclusive(path);size=stat(path)
    stamp=xdate(date.fromisoformat(day))
    vals,media,oldmerges,reds,ids,count=_readarrival(path)
    digests=set(ids)|set(media)
    new=[]
    for p in photos:
        digest=hashlib.sha256(p['raw']).hexdigest()
        if digest in digests:continue
        digests.add(digest);new.append((digest,p))
    if not new:return dict(path=str(path),added=0,duplicate=len(photos),total=count)
    items=r.get('items',[]);pieces=options.get('pieces') or [];lines=[]
    check(len(items)>0 and len(pieces)==len(items),'请补充来料明细和每行支数。')
    meters=0;number=0
    for j,(x,piece) in enumerate(zip(items,pieces),1):
        m=round(float(x.get('qty') or 0),2)
        check(x.get('unit') in ('米','m','M') and m>0 and type(piece)==int and piece>0,'第 '+str(j)+' 行请填写米数、单位米及有效支数。')
        note=str(x.get('note') or '')
        if m==1:
            if '待核' not in note:note+=' 待核'
        elif abs(m-12*piece)>.005:
            check(options.get('nonstandard') is True and note.strip(),'第 '+str(j)+' 行米数与 12 米定尺不符，请核对支数或备注实际定尺。')
        if not re.search(r'(?<!\d)'+str(piece)+r'\s*支',note):note=str(piece)+'支，'+note
        lines.append([x.get('name',''),x.get('spec',''),'米',m,note.rstrip('，')])
        meters+=m;number+=piece
    check(number==options.get('total'),'明细支数与手写合计不符，未入表。')
    meters=round(meters,2)
    signed=options.get('signed')
    summary='米，'+str(number)+'支，送货单号 '+(r.get('docNo') or '待核')+'，签收 '+(xdate(date.fromisoformat(signed)) if signed else '待核')
    backup=path.parent/'.shipment-workbench'/'backup';_directory(backup,True)
    dest=backup/('来料加工单_'+datetime.now().strftime('%Y%m%d_%H%M%S_%f')+'.xlsx')
    with path.open('rb') as src,dest.open('xb') as out:shutil.copyfileobj(src,out,1024*1024)
    check(file_hash(dest)==file_hash(path),'来料备份校验失败。')
    with TemporaryDirectory(dir=path.parent) as temp:
        tmp=Path(temp)/'arrival.stage.xlsx'
        shutil.copyfile(dest,tmp);images=[]
        for n,(digest,p) in enumerate(sorted(new,key=lambda x:x[1]['order'])):
            img=Path(temp)/f'{n}.jpg';jpg,w,h=jpeg(p['raw'],'来料',p['angle']);img.write_bytes(jpg)
            ratio=min(540/w,460/h)
            images.append(dict(path=str(img),w=w*ratio,h=h*ratio,hash=digest))
        result=worker(dict(mode='arrival',path=str(tmp),lines=lines,summary=summary,stamp=stamp,meters=meters,images=images))
        v,m,merges,bands,addedids,total=_readarrival(tmp)
        s,n,t=result['start'],result['dateRow'],result['totalRow']
        check(all(v.get(key)==value for key,value in vals.items()) and media<=m and oldmerges<=merges and reds<=bands,'WPS 回读发现历史文字、图片或版式改变，保留原表。')
        check(total==count+len(new) and all(k in addedids for k,p in new),'图片数量或标识不完整。')
        check({f'W{n}:W{n+1}',f'X{n}:Z{n+1}',f'F{t}:P{t}'}<=merges and {n+2,n+3}<=bands,'日期合并或红条校验失败。')
        check(v[f'X{n}']==stamp and v[f'E{t}']==meters and v[f'F{t}']==summary,'日期或合计行校验失败。')
        for j,line in enumerate([['品名','型号','单位','数量','备注']]+lines,s):
            check({f'B{j}:C{j}',f'F{j}:P{j}'}<=merges and all((v.get(col+str(j)) or '')==value for col,value in zip('ABDEF',line)),'明细或合并不符，保留原表。')
        exclusive(path);check(stat(path)==size,'表格已被修改，请重新核对。')
        os.replace(tmp,path)
    return dict(**result,path=str(path),added=len(new),duplicate=len(photos)-len(new),backup=str(dest),meters=meters,pieces=number)

from ledger import valid_date
from datetime import timedelta
from habit_archive import _PICTURES

def _stamp(y,m,d):
    try:return date(int(y),int(m),int(d)).isoformat()
    except ValueError:return ''

def suggest(r,a):
    kind=r['kind'];day=r['date'];doc=r.get('docDate');s=str(a.get('text') or '')
    if kind=='发货':
        for y,m,d,t in re.findall(r'(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})日?\s*(\d{1,2}[:：]\d\d)',s):
            found=_stamp(y,m,d)
            if found:return found,'照片时间 '+t
        lines=[x for x in s.splitlines() if x.strip()]
        for x in reversed(lines[-5:]):
            # 水印和旁边的车标有时被 OCR 排在一行，中间用制表符分隔。
            mt=re.fullmatch(r'[ ]*(20\d\d)[./-](\d{1,2})[./-](\d{1,2})[ ]*(?:\t[^\d\n]{1,18})?',x)
            if mt and _stamp(*mt.groups()):return _stamp(*mt.groups()),'照片日期'
        if a.get('docDate') and valid_date(a.get('docDate')):return a['docDate'],'单据日期'
        for mt in re.finditer(r'(?:日期|开单|送货|提货)[日：:\s]*(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})',s):
            if _stamp(*mt.groups()):return _stamp(*mt.groups()),'单据日期'
        mt=re.search(r'(昨天|前天)\s*\d{1,2}[:：]\d{2}',s)
        if mt:
            base=str(a.get('takenAt') or '')[:10]
            if valid_date(base):return (date.fromisoformat(base)-timedelta(days=1 if mt[1]=='昨天' else 2)).isoformat(),'按截图拍摄日反推'
            return day,'聊天时间缺截图基准日，暂按业务日'
        return day,'没有明确水印，按业务日'
    if kind=='气体':
        mt=re.search(r'(?<![\d.])(\d{1,2})[.](\d{1,2})[.](\d{2})(?![\d.])',s)
        if mt and _stamp('20'+mt[3],mt[2],mt[1]):return _stamp('20'+mt[3],mt[2],mt[1]),'票面日月年'
    if kind!='来料' and valid_date(doc):return doc,'票面日期'
    return day,'业务归档日'

def _caption(r):
    head=' · '.join(str(r.get(x)) for x in ('date','partner','project','title','docNo','note') if r.get(x))
    items=r.get('items') or []
    parts=[head]
    for i,x in enumerate(items,1):
        parts.append(str(i)+'.'+' '.join(str(x.get(k)) for k in ('name','spec','qty','unit','note') if x.get(k) is not None)
                     +''.join(' '+str(x[k])+unit for k,unit in [('weight','kg'),('price','元/单位'),('amount','元')] if x.get(k)!=None))
    for k,unit in [('weight','kg'),('amount','元')]:
        numbers=[x.get(k) for x in items if type(x.get(k)) in (int,float)]
        if numbers:parts.append(('合计' if len(numbers)==len(items) else '已知小计')+str(round(sum(numbers),3))+unit)
    if r['kind']=='进货':
        if items and all(type(i.get('qty')) in (int,float) for i in items):
            parts.append('数量合计 '+str(round(sum(i['qty'] for i in items),4)))
        if items and all(type(i.get('weight')) in (int,float) for i in items):
            parts.append('合计 %.3f 吨'%(sum(i['weight'] for i in items)/1000))
        groups={}
        for n,i in enumerate(items,1):
            qty=i.get('qty');weight=i.get('weight')
            if not (i.get('spec') and type(qty) in (int,float) and qty>0 and type(weight) in (int,float) and weight>0):continue
            key=tuple(str(i.get(k) or '').strip() for k in ('name','spec','unit','note'))
            if key in groups:
                j,each=groups[key]
                if abs(weight/qty/each-1)>.15:
                    parts.append(f'待核：第{j}、{n}行同规格同备注单件重量相差超过15%，原单照录，未调整吨数')
            else:groups[key]=(n,weight/qty)
    return '；'.join(parts)[:13000]

def _entry(book,key):
    folder=book.base/'数据库'/'原表回执';_directory(folder,True)
    check(bool(re.fullmatch('[a-f0-9]{64}',key)),'照片校验码异常。')
    p=folder/(key+'.json');_check_path(p)
    return p

def _receipt(book,key,kind,day,note,angle=None,embedded=None):
    p=_entry(book,key)
    if not p.exists():
        data=dict(kind=kind,day=day,note=note,time=datetime.now().isoformat(timespec='seconds'))
        if angle is not None:data['angle']=angle
        if embedded:data['embeddedHash']=embedded
        _atomic_text(p,json.dumps(data,ensure_ascii=False))

def candidates(book,r):
    result=[]
    for a in r['attach']:
        if Path(a['name']).suffix.lower() not in _PICTURES and not a.get('img'):continue
        row=book.attachment(a['id'])
        check(row is not None,'附件不存在，请检查原件。')
        path,name=row
        receipt=_entry(book,path.name)
        old=json.loads(receipt.read_text('utf8')) if receipt.exists() else None
        day,why=suggest(r,a)
        if old:day=old['day'];why='已归入'+old['kind']+'　'+old.get('note','')
        result.append(dict(id=a['id'],day=day,why=why,done=bool(old),name=name,digest=path.name))
    return result

def getrecord(book,rid,version=None):
    snapshot=book.snapshot()
    check(version is None or snapshot['version']==version,'台账已变动，刷新后核对再入表。')
    r=next((r for r in snapshot['state']['records'] if r['id']==rid),None)
    check(r and r['kind'] in (*FILES,'发货'),'请选择支持的本机业务记录。')
    return r

def _photo(book,p):
    f=book.files/p['digest'];_check_path(f)
    check(0<f.stat().st_size<=20*1024*1024,'附件过大或为空。')
    raw=f.read_bytes()
    check(hashlib.sha256(raw).hexdigest()==p['digest'],'原件哈希不符，停止写入。')
    return raw

def _orient_document(raw):
    """在本机从照片文字框判断方向，按转正后的整图复核日期和票头。"""
    import receipt_ocr as ocr
    if raw[4:8]==b'ftyp':ocr.register_heif()
    with Image.open(BytesIO(raw)) as photo:
        check(photo.width*photo.height<=52000000,'照片过大，请手动核对。')
        im=ImageOps.exif_transpose(photo).convert('RGB')
    im.thumbnail((1550,1550))
    if max(im.size)<840:im=im.resize((im.width*2,im.height*2))
    with ocr._lock:
        hits=ocr._predict(im)
        angle=ocr._angle(hits,*im.size)
        if angle:
            im=im.rotate(angle,expand=True)
            hits=ocr._predict(im)
    words=[(re.sub(r'\s+','',s),(t+b)/(2*im.height)) for l,t,r,b,s,c in ocr._bounds(hits) if c>=.85]
    return angle,words

def _steel_angle(raw,day):
    angle,words=_orient_document(raw)
    check(any(y<.48 and re.search('送货单|出库单|提货单|销售清单|发货单|销售单',s) for s,y in words)
          and any(y>.5 and re.search('合计|总计|收货人|签收人|理货员',s) for s,y in words)
          and any(re.search(r'钢|方管|矩管|开平板|中板|花纹板|螺纹|Q[23]\d{2}',s) for s,_ in words),
          '未能确认钢材单据或照片方向，请在原表窗口核对。')
    days={_stamp(*m) for s,_ in words for m in re.findall(r'(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?!\d)',s)}
    check(days=={day},'图片日期缺失或与归档日不一致，请核对。')
    return angle

def _classify_photo(raw,kind,day,source):
    if kind=='进货':return _steel_angle(raw,day),0,source
    angle,words=_orient_document(raw)
    scan='\n'.join(s for s,y in words)
    # 相机时间、票面与聊天记录各有各的日期，只有主单用于确定业务日。
    title=' '.join(s for s,y in words if y<.55)
    ticket=bool(re.search('送货单|出库单|发货单|提货单|销售.*单|销售清单|供货单|送货[）)]单',title))
    if kind=='来料' and not ticket:
        role=3 if re.search(r'微信|群聊|大哥|大姐夫|撤回了|点击查看原图',scan) else 2
        return 0,role,source or scan
    if kind=='涂料' and re.search('合格证|检验合格|产品标签',scan) and not ticket:
        return angle,1,source or scan
    if kind=='气体':
        meter=bool(re.search('TOTALNET|DELIVERYTICKET|充装量|TRANSACTIONNO',scan,re.I))
        check((ticket or meter) and re.search('气体|氧气|[二液]氧|充装|氩气|丙烷|送满|氧化碳|LOX|CO2|LCO2',scan,re.I),
              '未能确认气体送货单或计量票，请核对类别和方向。')
    elif kind=='焊材':
        check(ticket and re.search('焊接|焊材|焊丝|焊条|焊剂|焊药',scan),'未能确认焊材单据或照片方向。')
    elif kind=='涂料':
        check(ticket and re.search('漆|涂料|稀释剂|示例涂料',scan),'未能确认油漆送货单或照片方向。')
    else:check(ticket,'未能确定来料单据。')
    days={_stamp(*m) for s,y in words if y<.6 for m in re.findall(r'(?<!\d)(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})(?!\d)',s)}
    if kind=='气体':
        for s,y in words:
            for yy,mm,dd in re.findall(r'(?<!\d)(\d\d)年(\d{1,2})月(\d{1,2})日',s):
                days.add(_stamp('20'+yy,mm,dd))
            if meter:
                for d,m,y2 in re.findall(r'(?<!\d)(\d{1,2})\.(\d{1,2})\.(\d\d)(?!\d)',s):
                    days.add(_stamp('20'+y2,m,d))
    if days:check(days=={day},'原图日期与入表日不一致或存在多个日期，请核对。')
    if kind=='焊材':check(bool(days),'焊材票面日期未确认，请核对单据。')
    rank=0
    if kind=='来料' and re.search('F2|F3|打印预览|编辑|快捷收款|上一张',scan):rank=1
    return angle,rank,source or scan

LABELS={'进货':'钢材进货单','发货':'发货单','来料':'来料加工单','涂料':'油漆进货单','气体':'气体进货单','焊材':'焊材进货单'}

def _target(root,kind,day):
    if kind!='发货':return root/FILES[kind]
    d=date.fromisoformat(day)
    return root/'发货单'/f'{d.month}月'/(xdate(d)+'发货单.xlsx')

def _entry_key(r):
    # 原件路径会在保存后补登记，不属于单据内容变化。
    sig={k:r.get(k) for k in ('id','kind','date','docDate','docNo','project','partner','title','note','items','raw')}
    sig['photos']=[(p['id'],p.get('hash'),p.get('name'),p.get('text')) for p in r['attach']]
    proof=[(p['id'],p.get('handCheck'),p.get('handQuestions'),p.get('handConfirmed')) for p in r['attach'] if p.get('handCheck') or p.get('handQuestions')]
    if proof:sig['review']=proof
    return hashlib.sha256(json.dumps(sig,sort_keys=True,ensure_ascii=False).encode()).hexdigest()

def _retry_path(book,rid,subdir='原表待重试'):
    check(re.fullmatch(r'R[A-Z0-9]{1,100}',rid),'台账编号无效。')
    path=book.base/'数据库'/subdir
    _directory(path,True)
    target=path/(rid+'.json')
    _check_path(target)
    return target

def _explain_pending(book,rid,message):
    try:
        target=_retry_path(book,rid,'原表待核对')
        _atomic_text(target,json.dumps({'reason':str(message)[:240]},ensure_ascii=False))
    except (ValueError,OSError):pass

def retry_books(book):
    folder=book.base/'数据库'/'原表待重试'
    if not _directory(folder):return
    for target in folder.glob('R*.json'):
        try:
            _check_path(target)
            job=json.loads(target.read_text('utf8'))
            rid=target.stem
            if job.get('id')!=rid or not job.get('added'):continue
            try:r=getrecord(book,rid)
            except ValueError:r=None
            if not r or job['signature']!=_entry_key(r):
                target.unlink(missing_ok=True)
                continue
            exclusive(_target(book.base.parent,r['kind'],job['day']))
            result=transfer(book,job,True)
            if result['failed'] and not result.get('locked'):
                _explain_pending(book,rid,result['warnings'][-1])
            if not result.get('locked') and target.exists() and json.loads(target.read_text('utf8'))==job:
                target.unlink(missing_ok=True)
        except PermissionError:continue
        except Exception as exc:
            print('原表补入未完成，请查待入表记录。',target.stem,str(exc)[:120],flush=True)

def retry_loop(book):
    import time
    while True:
        time.sleep(30)
        try:retry_books(book)
        except Exception as exc:print('检查待入表失败',str(exc)[:140],flush=True)

def transfer(book,request,auto=False):
    rid=request['id'];root=book.base.parent
    with _folder_lock(book.base/'数据库'):
        r=getrecord(book,rid,request.get('version'))
        kind=r['kind'];opts=request.get('options') or {}
        available=candidates(book,r)
        if request.get('plan') is True:return dict(photos=available,kind=kind,caption=_caption(r))
        if auto:
            if any(not p['done'] and p['id'] in request['added'] for p in available):
                check(request.get('signature')==_entry_key(r),'记录已变更，请重新核对。')
            choices={p['id']:{} for p in available if p['id'] in request['added']}
        else:
            choices=request['photos']
            check(type(choices)==dict and set(choices)<={p['id'] for p in available},'照片不属于本次记录。')
        groups={};results=[];skipped=0;warn=[]
        for p in available:
            if p['id'] not in choices:continue
            if p['done']:
                skipped+=1;continue
            choice=choices[p['id']]
            day=choice.get('day') or p['day']
            check(valid_date(day),'请填写正确的单据日期。')
            if '没有明确水印' in p['why'] or '暂按' in p['why']:warn.append(p['name']+' 无明确水印，按 '+day+' 归档。')
            p.update(angle=choice.get('angle','auto'),order=choice.get('order',3))
            groups.setdefault(day,[]).append(p)
        check(kind not in ('来料','涂料') or len(groups)<=1,'同一条明细只能写入一天。')
        caption=_caption(r)
        for day,batch in groups.items():
            path=_target(root,kind,day)
            try:
                check(len(batch)<=60,'照片过多，请分批归档。')
                source={a['id']:a for a in r['attach']}
                if auto:
                    for a in source.values():
                        if a.get('handQuestions') and a.get('handConfirmed') is not True:
                            raise ValueError('原图还有待核对项。'+' '.join(a['handQuestions'])[:300])
                photos=[]
                for p in batch:
                    raw=_photo(book,p)
                    desc=caption+' · '+p['name']
                    raw_text=str(source[p['id']].get('text') or '')
                    if auto and kind!='发货':
                        check(day==r['date'] and day<=date.today().isoformat(),'票面日和业务日不一致或日期在未来，请核对。')
                        p['angle'],p['order'],raw_text=_classify_photo(raw,kind,day,raw_text)
                    if kind=='进货':
                        # 收录票面原文的规格、吨位、车号等，避免用工作台换算过的公斤数代替原文。
                        lines=[re.sub(r'\s+',' ',v).strip() for v in raw_text.splitlines()
                               if not re.search('电话|手机号',v) or '提货日期' in v]
                        if lines:desc+=' · 原单识别文字 '+re.sub(r'1[3-9]\d{9}','〔电话略〕',' / '.join(lines))[:5500]
                    proof=source[p['id']].get('handCheck')
                    if auto and kind=='来料' and proof and p['order']<2:p['order']=0
                    photos.append(dict(raw=raw,angle=p['angle'],order=p['order'],desc=desc,text=raw_text,handCheck=proof))
                output_record=r
                if auto and kind in ('来料','涂料'):
                    from auto_totals import options_for
                    photos.sort(key=lambda photo:photo['order'])
                    if kind=='涂料':
                        check(sum(p['order']==0 for p in photos)==1,'请核对油漆主单与附件，单次需有一张主单。')
                    else:check(photos[0]['order']<2,'未能确定来料主单，原件已保留。')
                    opts=options_for(r,photos)
                    if 'paint_items' in opts:output_record={**r,'items':opts.pop('paint_items')}
                if auto:exclusive(path)
                check(_entry_key(getrecord(book,rid))==_entry_key(r),'核对过程中业务有变，请重新检查。')
                if kind=='发货':
                    destination=book.base/'数据库'/'排布核验';_directory(destination,True)
                    preview=destination/(day+'.png');_check_path(preview)
                    note=str(opts.get('note') or '')[:200]
                    result=append(root,day,[(x['raw'],x['desc'][:900]) for x in photos],note=note,preview=preview,log=caption+' '+note+' '.join(warn))
                else:
                    path=root/FILES[kind];_directory(path.parent);_check_path(path)
                    check(path.is_file(),'找不到对应的原表，请检查文件名。')
                    result=(process if kind=='来料' else layout)(path,output_record,photos,day,opts)
                from receipt_status import verify_bindings
                checked=verify_bindings(path,kind,day,{p['digest'] for p in batch})
                for p in batch:
                    if p['digest'] not in checked:continue
                    row,_,embedded=checked[p['digest']]
                    location='日期行 '+str(row) if kind!='发货' else ''
                    _receipt(book,p['digest'],kind,day,location,p['angle'] if kind!='发货' else None,embedded)
                check(len(checked)==len(batch),'未能逐张匹配原表图片与日期，请在已有记录中核对，勿重复录入。')
                result['day']=day;results.append(result)
            except (OSError,ValueError,subprocess.TimeoutExpired) as exc:
                if auto and isinstance(exc,PermissionError):
                    try:exclusive(path)
                    except PermissionError:
                        job=dict(id=rid,signature=request['signature'],added=request['added'],day=day)
                        _atomic_text(_retry_path(book,rid),json.dumps(job))
                        warn.append(LABELS[kind]+'正在使用，原件已保存、未全部入表。关闭表格后工作台每 30 秒自动重试。')
                        return dict(results=results,warnings=warn,skipped=skipped,failed=True,locked=True)
                warn.append(day+' 未完成，请核对后重试。'+('请先关闭对应的 WPS 或 Excel 表格。' if isinstance(exc,PermissionError) else str(exc)[:280]))
                return dict(results=results,warnings=warn,skipped=skipped,failed=True)
        return dict(results=results,warnings=warn,skipped=skipped,failed=False)

def after_save(book,r,added):
    if not added or r.get('kind') not in (*FILES,'发货'):return ''
    try:
        report=transfer(book,dict(id=r['id'],added=added,signature=_entry_key(r)),True)
        label=LABELS[r['kind']]
        col={'进货':'O','来料':'X','涂料':'P','气体':'L','焊材':'B'}.get(r['kind'],'')
        text=' '.join(x['day']+' '+label+'新增 '+str(x['added'])+' 张。'+
                      ('日期在 '+col+str(x['dateRow'])+'。' if x.get('dateRow') else '') for x in report['results'])
        if report['skipped']:text+='跳过已入表 '+str(report['skipped'])+' 张。'
        if report['warnings']:text+=' '.join(report['warnings'][-2:])
        if report.get('failed') and not report.get('locked'):
            _explain_pending(book,r['id'],report['warnings'][-1])
            text+=' 原件已存。请在业务详情点「归入原 Excel」核对。'
        return text
    except Exception as exc:
        _explain_pending(book,r['id'],exc)
        return '照片已入库，原表未确认写入，请在业务详情重试。'+str(exc)[:140]

def pending(book,snapshot):
    try:
        folder=book.base/'数据库'/'原表回执'
        done={p.stem for p in folder.glob('*.json')} if _directory(folder) else set()
        allowed={r['id'] for r in snapshot['state']['records'] if r['kind'] in (*FILES,'发货')}
        image_ids={a['id'] for r in snapshot['state']['records'] if r['id'] in allowed for a in r['attach'] if a.get('img')}
        with book.read() as db:
            rows=db.execute('select record_id,id,name,hash from attachments')
            snapshot['pendingBooks']=list(dict.fromkeys(rid for rid,fid,name,key in rows if rid in allowed and (fid in image_ids or Path(name).suffix.lower() in _PICTURES) and key not in done))
        retry=book.base/'数据库'/'原表待重试'
        snapshot['retryBooks']=[rid for rid in snapshot['pendingBooks'] if (retry/(rid+'.json')).is_file()]
        snapshot['pendingReasons']={}
        reason_dir=book.base/'数据库'/'原表待核对'
        if _directory(reason_dir):
            for rid in snapshot['pendingBooks']:
                file=reason_dir/(rid+'.json')
                if rid in snapshot['retryBooks'] or not _check_path(file):continue
                try:snapshot['pendingReasons'][rid]=json.loads(file.read_text('utf8'))['reason']
                except (OSError,ValueError,KeyError,TypeError):pass
    except Exception:
        snapshot['notice']=snapshot.get('notice','')+' 未能检查原表入表状态。'
    return snapshot
