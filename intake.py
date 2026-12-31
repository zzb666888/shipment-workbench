"""读取用户本次选择的文件。在内存识别，不跟随外部链接，不将附件发到网络。"""
from base64 import b64encode
from csv import reader
from hashlib import sha256
from io import BytesIO, StringIO
from pathlib import Path
import json
import re
from zipfile import ZipFile

BASE = Path(__file__).resolve().parent
MiB = 1024 * 1024
INDEX = BASE / 'archive_index.json'
IMAGES, BOOKS = json.loads(INDEX.read_text('utf8')) if INDEX.is_file() else ({}, {})
PAGE = 10


class Layout(list):
    def __init__(self, notes):
        super().__init__()
        self.notes = notes


def extract(text, name='', rows=None, boxes=None):
    try:
        from recognize import extract as parse
        result = parse(text, filename=name, rows=rows, boxes=boxes)
        result.setdefault('warnings', [])
        result.setdefault('items', [])
        if len(result['items'])>500:
            result['items']=result['items'][:500]
            result['warnings'].append('明细超过 500 行，已截取前 500 行，请拆分文件。')
        return result
    except Exception as exc:
        print('提取字段失败', type(exc).__name__, str(exc)[:80],flush=True)
        return dict(items=[], warnings=['自动提取字段失败，请查看识别文字并手动补充。'])

def inspect_zip(data, error):
    with ZipFile(BytesIO(data)) as z:
        infos=z.infolist()
        media=[x for x in infos if x.filename.startswith(('word/media/','xl/media/')) and not x.is_dir()]
        if len(infos)>4096 or sum(x.file_size for x in infos)>450*MiB or sum(x.file_size for x in infos if x not in media)>80*MiB:
            raise error('文件解压后过大，请拆分后再试。')
        return media

def office_images(data, media, read_image, warnings, start=0):
    pages, ids, seen = [], [], set()
    ignored = known = fresh = failed = 0
    part = None
    def number(info):
        match = re.search(r'(\d+)\.[^.]+$',info.filename)
        return int(match[1]) if match else 0
    with ZipFile(BytesIO(data)) as z:
        for n,info in enumerate(sorted(media,key=number),1):
            if n<=start:continue
            if not info.filename.lower().endswith(('.jpeg','.png','.jpg','.webp','.bmp','.tif','.tiff')) or info.file_size>20*MiB:
                ignored+=1
                continue
            buf=z.read(info)
            sig=sha256(buf).hexdigest()
            if sig in seen:continue
            seen.add(sig)
            page={'n':n,'text':'','fields':{},'photo':IMAGES.get(sig,'')}
            if page['photo']:
                known+=1
                ids.append(page['photo'])
            else:
                if fresh>=PAGE:
                    part=n-1
                    break
                fresh+=1
                boxes=[]
                try:
                    page['text']=read_image(buf,boxes)[:8000]
                    page['fields']=extract(page['text'],boxes=boxes)
                    from PIL import Image,ImageOps
                    with Image.open(BytesIO(buf)) as im:
                        im.thumbnail((1250,1250))
                        preview=BytesIO()
                        ImageOps.exif_transpose(im).convert('RGB').save(preview,format='JPEG',quality=81)
                        page['preview']='data:image/jpeg;base64,'+b64encode(preview.getvalue()).decode()
                    if not page['text'].strip():failed+=1
                except Exception:
                    failed+=1
                    page['note']='未能读取此图'
            pages.append(page)
    if failed:warnings.append(f'{failed} 张内嵌图片未读到文字，请对照原件。')
    if ignored:warnings.append(f'有 {ignored} 个图形不支持或单图超过 20 MB。')
    if part is not None:warnings.append('还有图片未识别，请点“继续读图”。')
    return pages,ids,part

def read_docx(data, error):
    from xml.etree.ElementTree import fromstring
    with ZipFile(BytesIO(data)) as z:
        if z.getinfo('word/document.xml').file_size>8*MiB:raise error('Word 正文过大，请拆分。')
        xml=z.read('word/document.xml')
        if b'<!' in xml.replace(b'\x00', b'').upper().replace(b'<!--', b''):raise error('文档含不支持的 XML 声明。')
        root=fromstring(xml)
    ns='{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
    text=lambda node:''.join(t.text or '' for t in node.iter(ns+'t')).strip()
    rows=[]
    for block in root.find(ns+'body'):
        if block.tag==ns+'p':
            if text(block):rows.append([text(block)])
        elif block.tag==ns+'tbl':
            for tr in block.findall(ns+'tr'):
                rows.append([text(c) for c in tr.findall(ns+'tc')])
    return rows

def plain(data,error):
    if data.startswith((b'\xff\xfe',b'\xfe\xff')):return data.decode('utf-16')
    for charset in ('utf-8-sig','gb18030'):
        try:return data.decode(charset)
        except UnicodeDecodeError:pass
    raise error('未读出文本编码，建议另存为 UTF-8。')

def read_file(name,data,api,start=0):
    suffix=Path(name).suffix.lower()
    error=api.InvalidFile
    rows,notes,pages=[],[],[]
    boxes=Layout(notes)
    sig=sha256(data).hexdigest()
    ids=BOOKS.get(sig,[])
    photo=IMAGES.get(sig,'')
    next_page=None
    media=[]
    text=''
    if suffix in ('.xlsx','.xls','.docx'):
        if data.startswith(b'PK'):media=inspect_zip(data,error)
        kind='doc' if suffix=='.docx' else 'sheet'
        try:
            if kind=='doc':rows=read_docx(data,error)
            else:rows=api.read_sheet(data,suffix)
        except error as exc:
            if not media or '没有读到有效表格' not in str(exc):raise
        text='\n'.join('\t'.join(row) for row in rows)
        if media:
            pages,_,next_page=office_images(data,media,api.read_image,notes,start)
        if kind=='sheet':
            if data.startswith(b'PK'):
                with ZipFile(BytesIO(data)) as z:
                    count=sum(bool(re.match(r'xl/worksheets/sheet\d+\.xml$',x)) for x in z.namelist())
                if count>1:notes.append(f'共 {count} 张工作表，单元格读取首张有内容的表。图片来自整个文件。')
            else:notes.append('老版 XLS 只读取首张有效表的单元格。如含内嵌照片，请转存 XLSX。')
    elif suffix in ('.csv','.tsv','.txt'):
        kind='sheet' if suffix!='.txt' else 'text'
        text=plain(data,error)
        if '\0' in text:raise error('未读出有效文本。')
        if kind=='sheet':
            sep='\t' if text.count('\t')>text.count(',') else ';' if text.count(';')>text.count(',') else ','
            rows=api.first_table([reader(StringIO(text),delimiter=sep)])
            text='\n'.join('\t'.join(row) for row in rows)
    elif suffix=='.pdf':
        kind='pdf'
        text=api.read_pdf(data,notes,boxes)
    elif suffix in api.PICTURES:
        kind='image'
        text=api.read_image(data,boxes)
    else:raise error('暂不支持该格式，请改用照片、Excel、Word 文档 DOCX、PDF 或文本。')
    if len(text)>api.MAX_CHARS+api.MAX_CELLS:raise error('文字过多，请拆分文件。')
    if not text.strip() and not media and not photo:
        notes.append('没有读出清晰文字，请补拍、换用原图或手动填写。')
    if len(ids)>1:
        fields={'items':[], 'warnings':[]}
        notes.append('这份汇总表在历史台账中对应多笔业务，已按原记录列出，不能整表重复入账。')
    else:
        fields=extract(text, name, rows or None, boxes or None)
        if kind=='image' and boxes and not photo and not ids:
            from hand_review import review
            review(data,boxes,text,fields)
            if not fields.get('review'):
                from scene_photo import review as review_scene
                review_scene(data,boxes,text,fields)
    if len(text)>120000:notes.append('原文预览只显示前 12 万字，请对照原件。')
    return dict(type=kind,text=text[:120000],rows=rows[:501],rowCount=len(rows),fields=fields,
                pages=pages,embeddedCount=len(media),nextPage=next_page,notes=notes,hash=sig,
                archiveIds=ids,archivePhoto=photo)

