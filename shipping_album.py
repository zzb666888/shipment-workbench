"""发货日表。保留原件字节，按展现顺序增补，写回前逐张回读。"""
from datetime import date,datetime
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from hashlib import md5,sha256
import os,re,copy,posixpath
from PIL import Image, ImageDraw
from receipt_archive import _check_path
from habit_archive import _directory

BASE=Path(__file__).resolve().parent
DRAW='xl/drawings/drawing1.xml'
RELS='xl/drawings/_rels/drawing1.xml.rels'
SHEET='xl/worksheets/sheet1.xml'
SST='xl/sharedStrings.xml'
CT='[Content_Types].xml'
REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
EMU=9525
def check(ok,reason):
    if not ok:raise ValueError(reason)

def text(s):
    return escape(re.sub(r'[\x00-\x08\x0b-\x1f]',' ',str(s)).replace('"','”'),{'"':'&quot;'})

def xdate(d):
    return f'{d.year}.{d.month}.{d.day}'

def _stale_office_marker(path,marker):
    """旧版 WPS 可能遗留占用标记。保留标记，无法独占原件、标记仍在使用或来源不明时一律停写。"""
    if os.name!='nt' or marker.is_symlink() or marker.stat().st_mtime_ns>=path.stat().st_mtime_ns:
        return False
    import ctypes
    from ctypes import wintypes
    win=ctypes.WinDLL('kernel32',use_last_error=True)
    create=win.CreateFileW
    create.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,
                     wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
    create.restype=wintypes.HANDLE
    win.CloseHandle.argtypes=[wintypes.HANDLE]
    handles=[]
    try:
        for file,mode in [(marker,0x80000000),(path,0xc0000000)]:
            h=create(str(file),mode,0,None,3,128,None)
            if h==ctypes.c_void_p(-1).value:return False
            handles.append(h)
        return True
    finally:
        for h in reversed(handles):win.CloseHandle(h)

def exclusive(path):
    if path.exists():
        _check_path(path)
        marker=path.parent/('~$'+path.name)
        if (path.parent/('.~lock.'+path.name+'#')).exists() or (marker.exists() and not _stale_office_marker(path,marker)):
            raise PermissionError('请关闭 WPS 或 Excel 里已打开的 '+path.name)
        with path.open('r+b'):pass

def stat(path):
    if not path.exists():return None
    s=path.stat()
    return s.st_size,s.st_mtime_ns,s.st_ino

def read_album(z):
    d=ET.fromstring(z.read(DRAW))
    table={x.get('Id'):posixpath.normpath(posixpath.join('xl/drawings',x.get('Target'))).lstrip('/') for x in ET.fromstring(z.read(RELS))}
    out=[]
    for x in list(d):
        pic=x.find('{*}pic')
        check(pic is not None,'旧表含非图片对象，请人工核对，未修改原表。')
        link=pic.find('.//{*}blip').get('{'+REL+'}embed')
        key=table[link]
        check(key.startswith('xl/media/'),'不支持外链照片。')
        out.append((key,z.read(key),pic.find('.//{*}cNvPr').get('descr',''),x))
    return out

def signature(data):
    with Image.open(BytesIO(data)) as im:
        check(im.width*im.height<=60000000,'照片尺寸超过限制。')
        return md5(data).digest(),(im.size,sha256(im.convert('RGB').tobytes()).digest())

def dimensions(data):
    with Image.open(BytesIO(data)) as im:
        check(im.format in ('JPEG','PNG','BMP','TIFF'),'发货表只嵌入 Excel 支持的原图，请选择 JPEG 或 PNG 原图。')
        return im.width,im.height,im.format.lower()

def make_picture(n,rid,w,h,desc):
    return (f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="{n}" name="图片 {n}" descr="{text(desc)}"/>'
        '<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>'
        f'<xdr:blipFill><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
        f'<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/>')

def verify_album(path,expected,title,preview=None):
    with ZipFile(path) as z:
        check(z.testzip() is None,'发货表 ZIP 校验失败。')
        for name in (DRAW,RELS,SHEET,SST,CT):ET.fromstring(z.read(name))
        sh=ET.fromstring(z.read(SHEET)); ss=ET.fromstring(z.read(SST))
        check(sh.find('.//{*}mergeCell[@ref="A1:D2"]') is not None,'合并标题异常。')
        t=sh.find('.//{*}c[@r="A1"]')
        check(t is not None and t.get('t')=='s' and ''.join(ss[int(t.findtext('{*}v'))].itertext())==title,'文件名与表内标题不符。')
        rows=read_album(z)
        check([md5(x[1]).digest() for x in rows]==expected,'原图字节、顺序或数量不符。')
        boxes=[]
        for k,data,desc,a in rows:
            pos=a.find('{*}pos');ext=a.find('{*}ext')
            x,y,w,h=[int(n.get(s))/EMU for n,s in [(pos,'x'),(pos,'y'),(ext,'cx'),(ext,'cy')]]
            iw,ih,_=dimensions(data)
            check(y>=95 and x>=60 and x+w<=1310.001 and h==280 and abs(w-h*iw/ih)<.001,'排版尺寸或比例异常。')
            check(all(x>=x2+ww-.001 or y>=y2+hh-.001 or x+w<=x2+.001 or y+h<=y2+.001 for x2,y2,ww,hh in boxes),'图片重叠。')
            boxes.append((x,y,w,h))
        if preview:
            canvas=Image.new('RGB',(1350,round(max(y+h for x,y,w,h in boxes))+30),'white')
            from PIL import ImageFont
            pen=ImageDraw.Draw(canvas)
            font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',20)
            pen.text((60,7),title,'#183447',font=font)
            note=sh.find('.//{*}c[@r="A3"]')
            if note is not None:pen.text((60,53),''.join(note.itertext()),'#183447',font=font)
            for (_,data,_,_),box in zip(rows,boxes):
                x,y,w,h=map(round,box)
                with Image.open(BytesIO(data)) as im:canvas.paste(im.convert('RGB').resize((w,h),Image.Resampling.LANCZOS),(x,y))
            canvas.save(preview,format='PNG')
        return len(rows)

def append(root,day,images,note='',preview=None,log=''):
    """images 为 (原图字节, 证据说明) 序列，顺序就是工作台接收顺序。"""
    d=date.fromisoformat(day); title=xdate(d)+'发货单'
    folder=Path(root).absolute()/'发货单'/f'{d.month}月';_directory(folder,True)
    path=folder/(title+'.xlsx')
    exclusive(path); before=stat(path)
    src=path if before else BASE/'发货单模板.xlsx'
    check(src.is_file(),'缺少发货模板。')
    with ZipFile(src) as z:
        check(len(z.namelist())==len(set(z.namelist())),'旧表存在重复 XML 条目，请先核对。')
        old=read_album(z) if before else []
        sh=z.read(SHEET).decode('utf8');ss=z.read(SST).decode('utf8');ct=z.read(CT).decode('utf8')
        if before:
            check(len([k for k in z.namelist() if k.startswith('xl/media/') and not k.endswith('/')])==len(set(x[0] for x in old)),'存在未引用原图，已停止重排。')
            check(title in ss,'旧表标题与发货日不符。')
        else:
            ss='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="1" uniqueCount="1"><si><t>'+title+'</t></si></sst>'
            check('r="A1" s="1" t="s"><v>0</v>' in sh and 'A1:D2' in sh,'请核对模板标题。')
        # 打开时定位标题而非模板上次滚动的位置。
        sh=re.sub(r'topLeftCell="[^"]+"','topLeftCell="A1"',sh)
        sh=re.sub(r'(?:activeCell|sqref)="[A-Z]+\d+"',lambda m:m[0].split('=')[0]+'="A1"',sh)
        if note and 'r="A3"' not in sh:
            sh=sh.replace('</sheetData>','<row r="3" ht="20" customHeight="1"><c r="A3" t="inlineStr"><is><t>'+text(note)+'</t></is></c></row></sheetData>')
            sh=sh.replace('dimension ref="A1:D2"','dimension ref="A1:D3"')
        data=[(x[1],x[2]) for x in old]
        seen,decoded={},{}
        for i,(raw,_) in enumerate(data):
            md,pixel=signature(raw);seen[md]=decoded[pixel]=i+1
        dup=[]
        for n,(raw,desc) in enumerate(images,1):
            md,pixel=signature(raw)
            if md in seen or pixel in decoded:
                dup.append((n,seen.get(md,decoded.get(pixel))));continue
            data.append((raw,desc));seen[md]=decoded[pixel]=len(data)
        res=dict(path=str(path),added=len(data)-len(old),total=len(data),duplicate=dup)
        if not res['added']:return res
        draw=['<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="'+REL+'">']
        rel=['<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">']
        media={};x,y=60*EMU,95*EMU
        for j,(raw,desc) in enumerate(data,1):
            w,h,ext=dimensions(raw)
            name=f'image{j}.{ext}';media['xl/media/'+name]=raw
            if not re.search(r'Extension="'+ext+'"',ct,re.I):ct=ct.replace('</Types>',f'<Default Extension="{ext}" ContentType="image/{ext}"/></Types>')
            cx=round(280*EMU*w/h);cy=280*EMU
            if x+cx>1310*EMU and x>60*EMU:x=60*EMU;y+=290*EMU
            check(cx<=1250*EMU,'超宽长图请核对后分开处理。')
            pic=make_picture(j+1,'rId'+str(j),cx,cy,desc).replace('a:off x="0" y="0"',f'a:off x="{x}" y="{y}"')
            draw.append(f'<xdr:absoluteAnchor><xdr:pos x="{x}" y="{y}"/><xdr:ext cx="{cx}" cy="{cy}"/>{pic}</xdr:absoluteAnchor>')
            rel.append(f'<Relationship Id="rId{j}" Type="{REL}/image" Target="../media/{name}"/>')
            x+=cx+10*EMU
        changes={SHEET:sh,SST:ss,DRAW:''.join(draw)+'</xdr:wsDr>',RELS:''.join(rel)+'</Relationships>',CT:ct}
        with NamedTemporaryFile(dir=folder,suffix='.part',delete=False) as tmp:stage=Path(tmp.name)
        try:
            with ZipFile(stage,'w',compression=ZIP_DEFLATED,allowZip64=True) as out:
                for info in z.infolist():
                    k=info.filename
                    if k.startswith('xl/media/'):continue
                    out.writestr(copy.copy(info),changes.pop(k) if k in changes else z.read(k))
                for k,v in changes.items():out.writestr(k,v)
                for k,v in media.items():out.writestr(k,v)
            hashes=[md5(x[0]).digest() for x in data]
            verify_album(stage,hashes,title,preview)
            z.close()
            exclusive(path);check(stat(path)==before,'写入期间原文件有变化，请重试。')
            os.replace(stage,path)
            verify_album(path,hashes,title)
        finally:stage.unlink(missing_ok=True)
    memory=folder.parent/'.shipment-workbench'/'memory'
    _directory(memory,True)
    logpath=memory/'import-log.md'
    _check_path(logpath)
    with logpath.open('a',encoding='utf8') as m:
        m.write(f'\n\n- {datetime.now():%Y-%m-%d %H:%M}　{title}，新增 {res["added"]} 张，现有 {len(data)} 张，去重 {len(dup)} 张。'+log+'\n')
    return res
