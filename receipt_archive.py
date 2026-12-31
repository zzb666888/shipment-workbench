"""本机单据原件归档。仅由保存接口调用，不随台账删除而清理。"""

from datetime import date, datetime
from io import BytesIO
import os
from pathlib import Path
import re
import stat
from tempfile import NamedTemporaryFile
from urllib.parse import unquote, quote
from zipfile import BadZipFile, ZipFile


_ROOT = Path(__file__).resolve().parent / "单据原件"
_MAGIC = {
    ".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff",
    ".bmp": b"BM", ".tif": (b"II*\0", b"MM\0*"), ".tiff": (b"II*\0", b"MM\0*"),
    ".pdf": b"%PDF-", ".xls": b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1",
}


def photo_time(data):
    """只取相机写入的拍摄或数字化时间，保留照片上的本地时间。"""
    try:
        from PIL import Image
        with Image.open(BytesIO(data)) as image:
            exif = image.getexif()
            details = exif.get_ifd(0x8769)
            for tag in (0x9003, 0x9004):
                value = details.get(tag) or exif.get(tag)
                if isinstance(value, bytes):
                    value = value.decode("ascii", errors="ignore")
                if isinstance(value, str):
                    try:
                        stamp = datetime.strptime(value.strip(" \0"), "%Y:%m:%d %H:%M:%S")
                        return stamp.isoformat(" ")
                    except ValueError:
                        continue
    except Exception:
        # EXIF 可缺失或损坏，不影响其他识别或原件保存。
        pass
    return ""


def _validate(suffix, data):
    if not data:
        raise ValueError("单据原件为空，请重新选择文件。")
    if suffix in (".xlsx", ".docx") or (suffix == ".xls" and data.startswith(b"PK")):
        member = "word/document.xml" if suffix == ".docx" else "xl/workbook.xml"
        try:
            with ZipFile(BytesIO(data)) as archive:
                valid = data.startswith(b"PK\x03\x04") and member in archive.NameToInfo
        except (BadZipFile, UnicodeError, NotImplementedError, OSError):
            valid = False
    elif suffix in (".heic", ".heif"):
        valid = data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1")
    elif suffix == ".webp":
        valid = data.startswith(b"RIFF") and data[8:12] == b"WEBP"
    elif suffix in (".csv", ".tsv", ".txt"):
        valid = b"\0" not in data or data.startswith((b"\xff\xfe", b"\xfe\xff"))
    elif suffix in _MAGIC:
        valid = data.startswith(_MAGIC[suffix])
    else:
        raise ValueError("不支持此原件格式，请选择图片、PDF、Excel、DOCX 或文本。")
    if not valid:
        raise ValueError("原件内容与扩展名不符或文件已损坏，请检查文件。")


def _label(text, limit, fallback):
    clean = re.sub(r'[\x00-\x1f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]+', "_", text)
    return clean.strip(" ._")[:limit].rstrip(" ._") or fallback


def _check_path(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if (stat.S_ISLNK(info.st_mode) or
            getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError("原件路径含符号链接或重定向目录，请检查归档位置。")
    return info


def _store(target, data):
    # 服务端持锁。逐级检查目录，避免沿已有的联接点或符号链接写入。
    for folder in reversed(target.parents):
        info = _check_path(folder)
        if info is None:
            folder.mkdir()
        elif not stat.S_ISDIR(info.st_mode):
            raise ValueError("原件目录被同名文件占用，请检查归档位置。")
    info = _check_path(target)
    if info is not None:
        if stat.S_ISREG(info.st_mode) and info.st_size == len(data):
            with target.open("rb") as old:
                chunk = 1024 * 1024
                if all(old.read(chunk) == data[i:i+chunk] for i in range(0, len(data), chunk)):
                    return
        raise ValueError("已存在内容不同的同名原件，已保留原文件，请重新添加附件。")

    # 同目录暂存，写入完成后才发布，禁止替换已有文件。
    temp = NamedTemporaryFile(dir=target.parent, suffix=".part", delete=False)
    try:
        with temp:
            temp.write(data)
            temp.flush()
            os.fsync(temp.fileno())
        if os.name == "nt":
            os.rename(temp.name, target)
        else:
            os.link(temp.name, target)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def save_original(headers, data, root=None):
    """按单据业务日期存档，返回相对于工作台的路径和字节数。"""
    try:
        name = unquote(headers.get("X-File-Name", ""), errors="strict")
        project = unquote(headers.get("X-Project", ""), errors="strict")
    except UnicodeError:
        raise ValueError("文件名或项目名编码错误，请重新添加附件。") from None
    if re.search(r'[/\\:\x00-\x1f]', name):
        raise ValueError("原件名称不能包含路径或控制字符。")
    attachment = headers.get("X-Attachment-Id", "")
    if not re.fullmatch(r"F[A-Z0-9]{1,48}", attachment):
        raise ValueError("附件编号无效，请重新添加附件。")
    day = headers.get("X-Record-Date", "")
    try:
        if date.fromisoformat(day).isoformat() != day:
            raise ValueError
    except ValueError:
        raise ValueError("归档日期无效，请检查单据日期。") from None
    suffix = Path(name).suffix.lower()
    _validate(suffix, data)
    project = _label(project, 24, "未指定项目")
    stem = _label(Path(name).stem, 44, "单据")
    filename = f"{day}_{project}_{stem}_{attachment}{suffix}"
    base = _ROOT if root is None else Path(root).absolute()
    target = base / (day[:4] + "年") / (day[5:7] + "月") / filename
    try:
        _store(target, data)
    except OSError as exc:
        raise ValueError("无法保存单据原件，请检查归档目录权限、文件占用和磁盘空间。") from exc
    return {"path": target.relative_to(base.parent).as_posix(), "size": len(data)}


def archive_uploads(book, records, uploads, existing):
    """经版本及防重校验后归档本次新图。不能依赖浏览器发第二次请求。"""
    from habit_archive import _PICTURES, BOOK_KINDS
    failures=0
    for row in records:
        if row.get('kind') not in BOOK_KINDS:continue
        for a in row['attach']:
            key=a['id']
            if key in existing or key not in uploads:continue
            if Path(a['name']).suffix.lower() not in _PICTURES and not a.get('img'):continue
            a.pop('archivePath',None)
            try:
                source=book.files/uploads[key]
                if not _check_path(source) or source.stat().st_size>20*1024*1024:
                    raise ValueError('图片大小异常')
                headers={'X-Record-Date':row['date'],'X-Attachment-Id':key,
                         'X-File-Name':quote(a['name']),
                         'X-Project':quote(str(row.get('project') or row.get('partner') or ''))}
                a['archivePath']=save_original(headers,source.read_bytes(),book.base/'单据原件')['path']
            except (ValueError,OSError):
                # 数据库中的原始字节仍保留。前端可从同一笔重试，绝不另建业务。
                failures+=1
    return failures


def original_matches(base,a,digest):
    """仅核验工作台年月目录内、绑定本附件编号的文件。"""
    from ledger import file_hash
    rel=a.get('archivePath')
    if not isinstance(rel,str) or not re.fullmatch(r'单据原件/20\d{2}年/\d{2}月/[^/\\:\x00-\x1f]+',rel):return False
    path=base/rel
    if not path.stem.endswith('_'+a['id']):return False
    try:
        for p in (base/'单据原件',path.parent.parent,path.parent,path):
            if not _check_path(p):return False
        return path.is_file() and file_hash(path)==digest
    except (ValueError,OSError):return False
