"""进发货工作台本机服务。只读取明确允许的文件，确认保存后另存原件。"""
from datetime import date, datetime, time
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import math
import shutil
from pathlib import Path
import re
import socket
import sys
import threading
from urllib.parse import unquote, urlsplit
import webbrowser
import intake
import chat_engine
import receipt_archive
import receipt_status
import habit_archive
import vision_engine
from ledger import Ledger, Conflict, InvalidLedger
from zipfile import ZIP_DEFLATED, ZipFile

BASE = Path(__file__).resolve().parent
PHOTOS = BASE.parent / "进发货整理" / "凭证图片"
HOST, PORT = "127.0.0.1", 18726
STATIC = {"index.html": "text/html", "styles.css": "text/css", "logo.svg": "image/svg+xml", "assist.js": "text/javascript",
          **dict.fromkeys(("app.js", "data.js", "forms.js", "imports.js", "conversation.js", "dialog_parse.js", "arrival_check.js", "storage.js"), "text/javascript")}
PICTURES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
            ".webp": "image/webp", ".bmp": "image/bmp", ".heic": "image/heic", ".heif": "image/heif", ".tif": "image/tiff", ".tiff": "image/tiff"}
MIB = 1024 * 1024
MAX_CELLS = 200_000
MAX_CHARS = 2_000_000
MAX_ROWS, MAX_COLS = 10_000, 120
_ocr = None


class InvalidFile(Exception):
    pass


def cell_text(value):
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.isoformat(" ", timespec="seconds") if value.time() else value.date().isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def first_table(sheets):
    cells = chars = 0
    for sheet in sheets:
        rows = []
        for n, values in enumerate(sheet, 1):
            cells += len(values)
            if n > MAX_ROWS or len(values) > MAX_COLS or cells > MAX_CELLS:
                raise InvalidFile("表格过大，请截取 1 万行、120 列且 20 万格以内的有效数据。")
            row = [cell_text(x) for x in values]
            while row and not row[-1]:
                row.pop()
            if row:
                chars += sum(map(len, row))
                if chars > MAX_CHARS:
                    raise InvalidFile("单元格文字过多，请拆分表格。")
                rows.append(row)
        if rows:
            return rows
    raise InvalidFile("没有读到有效表格。如仅含公式，请在 Excel 中重新计算并保存。")


def read_sheet(data, suffix):
    if suffix == ".xls" and not data.startswith(b"PK"):
        import xlrd
        book = xlrd.open_workbook(file_contents=data, on_demand=True)

        def values(ws):
            for i in range(ws.nrows):
                yield [xlrd.xldate_as_datetime(c.value, book.datemode)
                       if c.ctype == xlrd.XL_CELL_DATE else c.value for c in ws.row(i)]

        try:
            return first_table(values(book.sheet_by_index(i)) for i in range(book.nsheets))
        finally:
            book.release_resources()
    import openpyxl
    stream = BytesIO(data)
    with ZipFile(stream) as archive:
        if len(archive.filelist) > 4096 or sum(x.file_size for x in archive.filelist) > 450 * MIB:
            raise InvalidFile("工作簿解压后过大，请拆分表格。")
    book = openpyxl.load_workbook(stream, read_only=True, data_only=True, keep_links=False)

    def sheets():
        for ws in book.worksheets:
            # 忽略错误的已用区域，按实际行读取，限制稀疏表格的范围。
            ws.reset_dimensions()
            yield ws.iter_rows(values_only=True, max_row=MAX_ROWS + 1)

    try:
        return first_table(sheets())
    finally:
        book.close()


def ocr_text(image, layout=None):
    from receipt_ocr import recognize
    if min(image.size) < 24 or max(image.size) > 16 * min(image.size):
        raise InvalidFile("图片过小或过长，请裁剪后重试。")
    return recognize(image, layout)


def read_image(data,layout=None):
    from PIL import Image, ImageOps
    allowed = ["JPEG", "PNG", "BMP", "WEBP", "TIFF"]
    if data[4:8] == b'ftyp':
        from receipt_ocr import register_heif
        register_heif()
        allowed.append("HEIF")
    with Image.open(BytesIO(data), formats=allowed) as image:
        if image.width * image.height > 52_000_000:
            raise InvalidFile("图片超过 5200 万像素，请缩小后再试。")
        image.draft("RGB", (2304, 2304))
        image.thumbnail((2304, 2304))
        ImageOps.exif_transpose(image, in_place=True)
        return ocr_text(image,layout)


def read_pdf(data,notes=None,layout=None):
    import fitz
    from PIL import Image
    pages = []
    with fitz.open(stream=data, filetype="pdf") as doc:
        if doc.needs_pass:
            raise InvalidFile("请先打开 PDF 并另存为无密码文件。")
        if len(doc)>3 and notes is not None:notes.append(f'PDF 共 {len(doc)} 页，本次只读取前 3 页，请分拆其余页面。')
        for i in range(min(3, len(doc))):
            page = doc[i]
            page_text = page.get_text("text", sort=True).strip()
            if len(page_text)<24 and (not page_text or page.get_images()):
                ratio = 2048 / max(page.rect.width, page.rect.height)
                pix = page.get_pixmap(matrix=fitz.Matrix(ratio, ratio), colorspace=fitz.csRGB)
                scan = ocr_text(Image.frombytes("RGB", (pix.width, pix.height), pix.samples),layout if len(doc)==1 else None)
                page_text=scan or page_text
            pages.append(page_text)
    return "\n\n".join(pages).strip()


def read_file(name,data,start=0):
    return intake.read_file(name,data,sys.modules[__name__],start)


def matched_image(book, data):
    """已入账的原图无需再次加载识别模型。仅从真实附件和已关联的历史原件索引查询。"""
    from hashlib import sha256
    digest = sha256(data).hexdigest()
    pid = book.receipt_photos.get(digest, '')
    with book.read() as db:
        row = db.execute('SELECT record_id FROM attachments WHERE hash=? LIMIT 1', (digest,)).fetchone()
    if not pid and not row:
        return None
    return dict(type='image', text='', rows=[], rowCount=0, fields=dict(items=[], warnings=[]),
                pages=[], embeddedCount=0, nextPage=None, notes=['按原件内容匹配，未重复识别。'],
                hash=digest, archiveIds=[], archivePhoto=pid, matched=True)


def export_xlsx(body):
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter
    from openpyxl.writer.excel import ExcelWriter, WorksheetWriter

    class MemoryWriter(ExcelWriter):
        # 默认保存路径会在系统盘暂存工作表 XML。这里只写普通单表。
        def write_worksheet(self, ws):
            stream = BytesIO()
            writer = WorksheetWriter(ws, out=stream)
            writer.write()
            ws._rels = writer._rels
            self._archive.writestr(ws.path[1:], stream.getvalue())
            self.manifest.append(ws)

    request = json.loads(body)
    if not isinstance(request, dict):
        raise InvalidFile("导出内容格式无效。")
    rows, widths = request.get("rows"), request.get("widths") or []
    if not isinstance(rows, list) or not rows or not isinstance(widths, list):
        raise InvalidFile("请先选择需要导出的记录。")
    if len(rows) > MAX_ROWS or any(not isinstance(r, list) or len(r) > MAX_COLS for r in rows) \
            or sum(map(len, rows)) > MAX_CELLS:
        raise InvalidFile("请分批导出，每次不超过 1 万行、120 列、20 万格。")
    book = openpyxl.Workbook()
    ws = book.active
    ws.title = re.sub(r"[\x00-\x1f\\/?*:\[\]]", " ", str(request.get("name") or ""))[:31].strip(" '") or "明细"
    head_font = Font(bold=True, color="FFFFFF")
    head_fill = PatternFill("solid", fgColor="175D57")
    for i, row in enumerate(rows, 1):
        for j, value in enumerate(row, 1):
            if value is None:
                continue
            cell = ws.cell(i, j)
            if isinstance(value, str):
                if len(value) > 32767:
                    raise InvalidFile("单格文字超过 Excel 限制，请缩短后再试。")
                cell.value = value
                cell.data_type = "s"
            elif type(value) in (float, int) and math.isfinite(value):
                cell.value = value
            else:
                raise InvalidFile("仅支持导出文字或数字。")
            if i == 1:
                cell.font, cell.fill = head_font, head_fill
    for j in range(ws.max_column):
        width = widths[j] if j < len(widths) else 18
        ws.column_dimensions[get_column_letter(j + 1)].width = max(4, min(100, float(width)))
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    stream = BytesIO()
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        MemoryWriter(book, archive).write_data()
    return stream.getvalue()


LOCK = threading.Lock()
ORIGINAL_LOCK = threading.Lock()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def send_headers(self,code,size,mime):
        self.send_response(code)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(size))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
    def send_body(self,code,body,mime):
        self.send_headers(code,len(body),mime)
        self.wfile.write(body)
    def send_asset(self, path, name):
        if not path.is_file() or path.is_symlink():
            return self.message({'error':'未找到附件，请检查备份。'},404)
        mime = PICTURES.get(Path(name).suffix.lower(), 'application/octet-stream')
        try:
            with path.open('rb') as stream:
                self.send_headers(200, path.stat().st_size, mime)
                shutil.copyfileobj(stream, self.wfile, length=MIB)
        except (BrokenPipeError,ConnectionError):
            return
    def message(self,obj,status=200):
        self.send_body(status,json.dumps(obj,ensure_ascii=False).encode(),'application/json; charset=utf-8')
    def valid(self):
        return self.headers.get('Host')==f'{HOST}:{PORT}'
    def do_GET(self):
        if not self.valid():return self.send_error(403)
        p=unquote(urlsplit(self.path).path)
        book = self.server.ledger
        if p=='/api/status':
            from ledger import version
            with book.read() as db:
                return self.message(dict(ok=True,app='swb26',photos=len(book.photos),version=15,engine='local',assistant=chat_engine.available(),vision=vision_engine.available(),revision=version(db)))
        if re.fullmatch(r'/api/ledger/receipt/R[A-Z0-9]{1,100}',p):
            try:result=receipt_status.status(book,p.rsplit('/',1)[1])
            except Exception as exc:
                print('原表回查失败',type(exc).__name__,flush=True)
                result=dict(state='unknown',message='原表暂时无法回读，先查已有记录，请勿重复保存。',
                            done=0,total=0,archived=0,version=book.snapshot()['version'])
            return self.message(result)
        if p=='/api/ledger':
            try:
                import excel_books
                return self.message(excel_books.pending(book,book.snapshot()))
            except Exception as exc:
                print('数据库读取失败', exc, flush=True)
                return self.message({'error':'读取本机数据库失败，请检查 E 盘和备份。'},500)
        if p.startswith('/api/ledger/file/'):
            item = book.attachment(p.removeprefix('/api/ledger/file/'))
            return self.send_asset(*item) if item else self.message({'error':'未找到这份附件。'},404)
        if p=='/data.js':
            return self.send_body(200,book.seed_js,'text/javascript; charset=utf-8')
        if p=='/':p='/index.html'
        if p[1:] in STATIC:
            path=BASE/p[1:]
            mime=STATIC[p[1:]]+'; charset=utf-8'
        elif p.startswith('/photo/') and p[7:] in book.photos:
            return self.send_asset(book.files / book.photos[p[7:]], p[7:])
        else:return self.send_error(404)
        if not path.is_file():return self.send_error(404)
        try:self.send_body(200,path.read_bytes(),mime)
        except (ConnectionResetError,BrokenPipeError,ConnectionAbortedError):pass
    def ledger_post(self):
        book = self.server.ledger
        active=[]
        try:
            length = int(self.headers.get('Content-Length','0'))
            if self.path == '/api/ledger/file':
                name = unquote(self.headers.get('X-File-Name', ''))
                limit = 210 if name.lower().endswith('.xlsx') else 20
                if not 0 < length <= limit*MIB:
                    raise InvalidLedger('附件过大或为空，请检查文件。')
                return self.message(book.upload(self.rfile, length))
            if not 0 < length <= 128*MIB:
                raise InvalidLedger('台账数据为空或超出单次提交上限。')
            body = self.rfile.read(length)
            if len(body) != length:
                raise InvalidLedger('台账传输未完成，请重试。')
            if self.path == '/api/ledger/backup':
                return self.message(book.backup.run(force=True))
            if self.path == '/api/ledger/classify':
                return self.message(habit_archive.sync(book))
            request = json.loads(body)
            if self.path == '/api/ledger/originalBook':
                import excel_books
                if not isinstance(request,dict) or not isinstance(request.get('version'),int):
                    raise InvalidLedger('请从业务详情重新进入。')
                try:
                    return self.message(excel_books.transfer(book,request))
                except (KeyError,TypeError,ValueError,OSError) as exc:
                    return self.message({'error':'请核对原表及照片。'+str(exc)[:240]},400)
            # 已成功提交的账目不应因额外分类副本失败而被误报为保存失败。
            before={r['id']:r for r in book.snapshot()['state']['records']}
            incoming=request.get('state') if isinstance(request,dict) else None
            if isinstance(incoming,dict) and isinstance(incoming.get('records'),list):
                active=[r['id'] for r in incoming['records'] if isinstance(r,dict)
                        and isinstance(r.get('id'),str) and before.get(r['id'])!=r]
            receipt_status.mark(book,active,1)
            saved=book.save(request,archive_photos=True)
            changed=[r['id'] for r in saved['state']['records'] if before.get(r['id'])!=r]
            if changed:
                try:
                    result=habit_archive.sync(book,changed)
                    saved['classification']=result
                    if result['errors']:
                        saved['notice']+=' 已入库，部分照片需在数据管理中补存。'+result['errors'][0]
                except Exception:
                    saved['notice']+=' 已入库，请在数据管理中补存分类照片。'
            if changed and request.get('mode','save')=='save':
                try:
                    import excel_books
                    for r in saved['state']['records']:
                        if r['id'] in changed and r['kind'] in excel_books.LABELS:
                            old=before.get(r['id'])
                            # 分步保存先上传图片再补全明细。仅登记原件路径不应重复触发。
                            changed_fields=not old or excel_books._entry_key(old)!=excel_books._entry_key(r)
                            uploads=request.get('uploads') or {}
                            ids=[a['id'] for a in excel_books.candidates(book,r)
                                 if a['id'] in uploads or (changed_fields and not a['done'])]
                            if ids:
                                saved['notice']+=' '+excel_books.after_save(book,r,ids)
                except Exception:
                    saved['notice']+=' 照片已入库，请在详情核对原表。'
            import excel_books
            receipt_status.mark(book,active,-1)
            active=[]
            return self.message(excel_books.pending(book,saved))
        except Conflict as exc:
            return self.message({'error':str(exc)},409)
        except InvalidLedger as exc:
            return self.message({'error':str(exc)},400)
        except (ConnectionError, BrokenPipeError):
            return
        except Exception as exc:
            print('本机数据库操作失败', type(exc).__name__, str(exc)[:200], flush=True)
            return self.message({'error':'本机数据库操作失败，请检查 E 盘空间和文件权限，核对台账后重试。'},500)
        finally:
            if active:receipt_status.mark(book,active,-1)

    def do_POST(self):
        if not self.valid() or self.headers.get('Origin')!=f'http://{HOST}:{PORT}':return self.send_error(403)
        if self.path in ('/api/ledger', '/api/ledger/file', '/api/ledger/backup', '/api/ledger/classify', '/api/ledger/originalBook'):
            return self.ledger_post()
        if self.path not in ['/api/read','/api/xlsx','/api/archive','/api/chat','/api/vision']:return self.send_error(404)
        isbook=self.path=='/api/xlsx'
        try:
            n=int(self.headers.get('Content-Length','0'))
            if self.path=='/api/vision':
                if not 0<n<=20*MIB:raise InvalidFile('请选择 20 MB 以内的照片。')
                data=self.rfile.read(n)
                if len(data)!=n:raise InvalidFile('文件未传完，请重试。')
                try:return self.message(vision_engine.read(data,unquote(self.headers.get('X-Vision-Question',''))))
                except ValueError as exc:raise InvalidFile(str(exc)) from exc
            if self.path=='/api/chat':
                if not 0<n<=65536:raise InvalidFile('消息过长，请分两次发送。')
                try:return self.message(chat_engine.reply(self.rfile.read(n)))
                except ValueError as err:return self.message(dict(error=str(err)),400)
            name=unquote(self.headers.get('X-File-Name',''))
            limit=4 if isbook else 210 if name.lower().endswith('.xlsx') else 20
            if not 0<n<=limit*MIB:raise InvalidFile('文件过大或为空，请拆分后重试。')
            if self.path=='/api/archive':
                with ORIGINAL_LOCK:
                    data=self.rfile.read(n)
                    if len(data)!=n:raise InvalidFile('文件未传完，请重试。')
                    try:return self.message(receipt_archive.save_original(self.headers,data))
                    except ValueError as err:raise InvalidFile(str(err)) from err
            with LOCK:
                data=self.rfile.read(n)
                if isbook:
                    self.send_body(200,export_xlsx(data),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                else:
                    result=None
                    if self.headers.get('X-Prefer-Match')=='1' and Path(name).suffix.lower() in PICTURES:
                        result=matched_image(self.server.ledger,data)
                    if not result:
                        result=read_file(name,data,max(0,int(self.headers.get('X-Page-Start','0'))))
                        if result['type']=='image':result['takenAt']=receipt_archive.photo_time(data)
                    self.message(result)
        except (BrokenPipeError,ConnectionAbortedError,ConnectionResetError):return
        except MemoryError:
            self.message(dict(error='本机识别内存暂时不足，请稍后点「重试」。'),503)
        except InvalidFile as err:self.message(dict(error=str(err)),400)
        except Exception as err:
            print(type(err).__name__,str(err)[:140],flush=True)
            self.message(dict(error='读取失败，请检查格式或改用手工录入。'),400)

class LocalServer(ThreadingHTTPServer):
    allow_reuse_address = False
    def server_bind(self):
        if hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

def serve():
    url=f'http://{HOST}:{PORT}/'
    try:s=LocalServer((HOST,PORT),Handler)
    except OSError:
        c=HTTPConnection(HOST,PORT,timeout=2)
        c.request('GET','/api/status')
        status=json.loads(c.getresponse().read())
        if status.get('app')!='swb26':raise RuntimeError('端口已被占用。')
        if status.get('version', 0)<10:raise RuntimeError('请先关闭运行中的旧版工作台窗口，重新双击启动。')
        if '--silent' not in sys.argv:webbrowser.open(url)
        return
    s.ledger = Ledger(BASE)
    threading.Thread(target=s.ledger.backup_loop, name='本机台账备份', daemon=True).start()
    import excel_books
    threading.Thread(target=excel_books.retry_loop,args=(s.ledger,),name='原表占用后重试',daemon=True).start()
    print('进发货工作台  '+url+'\n本机数据库和识图服务已开启，关闭此窗口后请重新启动。',flush=True)
    if '--silent' not in sys.argv:webbrowser.open(url)
    try:s.serve_forever()
    except KeyboardInterrupt:pass
    finally:s.server_close()
if __name__=='__main__':serve()
