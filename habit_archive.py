"""六类有原表的业务只在工作台和 Excel 保留凭证，其余业务按月分类存图。"""
from collections import defaultdict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import threading

from ledger import file_hash, valid_date
from receipt_archive import _check_path, _label, _store, _validate


BOOK_KINDS = frozenset(('发货', '进货', '来料', '焊材', '气体', '涂料'))
_DIR = {
    '其他': '其他', '错贴': '其他', '退回': '其他进发货单',
}
_PICTURES = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff', '.heif', '.heic'}
_MARK = re.compile(r'_SWB-([0-9a-f]{16})-([0-9a-f]{16})$')
_LOCK = threading.Lock()


def _directory(path, create=False):
    for folder in [*reversed(path.parents), path]:
        info = _check_path(folder)
        if not info:
            if not create:
                return False
            folder.mkdir(exist_ok=True)
            info = _check_path(folder)
        if not info or not stat.S_ISDIR(info.st_mode):
            raise ValueError('分类目录被其他文件占用。')
    return True


def _catalog(root, keys):
    """仅查找本模块固定的目录和标记，不跟随目录联接、不遍历工作台及往年资料。"""
    index = defaultdict(list)
    for location in set(_DIR.values()):
        parent = root / location
        if not _directory(parent):
            continue
        folders = [parent / f'{i}月' for i in range(1, 13)]
        for folder in folders:
            if _directory(folder):
                for path in folder.iterdir():
                    match = _MARK.search(path.stem)
                    if match and match[1] in keys:
                        index[match[1]].append(path)
    return index


def _tag(text):
    return sha256(text.encode('utf8')).hexdigest()[:16]


def _signature(rel, digest):
    # 校验照片内容、自动生成的完整路径和附件标记。用户改过名称或位置的副本不再自动搬动。
    return _tag(digest + '/' + rel.as_posix())


def _destination(root, r, key, digest, suffix):
    day, kind = r['date'], r['kind']
    if not valid_date(day) or kind not in _DIR:
        raise ValueError('请检查业务分类与归档日期。')
    folder = Path(_DIR[kind]) / f'{int(day[5:7])}月'
    partner = _label(r.get('partner') or '', 18, '')
    project = _label(r.get('project') or '', 24, '未指定项目')
    title = _label(r.get('title') or '', 26, '')
    labels = [day, project, partner, title]
    name = '_'.join(dict.fromkeys(s for s in labels if s)) + '_SWB-' + key
    stamp = _signature(folder / (name + suffix), digest)
    return root / folder / (name + '-' + stamp + suffix)


def _managed(path, root, digest):
    info = _check_path(path)
    if not info or not stat.S_ISREG(info.st_mode):
        return False
    match = _MARK.search(path.stem)
    if not match:
        return False
    plain = path.with_name(path.stem[:-17] + path.suffix)
    return _signature(plain.relative_to(root), digest) == match[2] and file_hash(path) == digest


def _save(root, target, old, src, digest, size):
    if len(old) > 1 or old and not _managed(old[0], root, digest):
        raise ValueError('已有副本被修改或重复，已保留，请检查分类文件夹。')
    if old and old[0] == target and old[0].name == target.name:
        return 'existing'
    _directory(target.parent, create=True)
    if _check_path(target):
        raise ValueError('同名文件已存在，未覆盖。')
    if old:
        # 仅在同一归档根目录内更正自己的、内容未变的副本。绝不对数据库源文件执行移动。
        if os.name == 'nt':
            os.rename(old[0], target)  # Windows 的 rename 在目标已存在时失败。
        else:
            os.link(old[0], target)
            old[0].unlink()
        return 'saved'
    info = _check_path(src)
    if not info or not stat.S_ISREG(info.st_mode) or info.st_size != size or not 0 < size <= 20 * 1024 * 1024:
        raise ValueError('找不到完整的数据库照片原件。')
    data = src.read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError('数据库照片原件校验不符。')
    if target.suffix in ('.heic', '.heif'):
        if data[4:8] != b'ftyp' or data[8:12] not in (b'heic', b'heix', b'hevc', b'hevx', b'mif1', b'msf1'):
            raise ValueError('HEIC 图片格式不符。')
    else:
        _validate(target.suffix, data)
    _store(target, data)
    return 'saved'


def _photos(book, selected):
    # 只从个人记录的附件关系读取，不枚举历史凭证、原件表或未提交的上传。
    with book.read() as db:
        for rid, data in db.execute("SELECT identity,data FROM personal WHERE section='records'"):
            if selected is not None and rid not in selected:
                continue
            record = json.loads(data)
            for fid, name, digest, size in db.execute(
                'SELECT id,name,hash,size FROM attachments JOIN assets USING(hash) WHERE record_id=?', (rid,)
            ):
                suffix = Path(name).suffix.lower()
                if suffix in _PICTURES:
                    yield record, _tag(fid), suffix, digest, size


def sync(book, record_ids=None):
    """成功、重试命中、异常均逐张统计。分类副本失败不回滚已保存的台账。"""
    result = dict(saved=0, existing=0, errors=[], paths=[])
    if isinstance(record_ids, str):
        record_ids = [record_ids]
    selected = set(record_ids) if record_ids is not None else None
    with _LOCK:
        root = book.base.parent
        # 保存、手机同步和手动补存共用此入口。原表被占用时照片仍在数据库，
        # 由「待归入原 Excel」重试，不生成另一份散图，也不自动删除已有文件。
        photos = []
        for photo in _photos(book, selected):
            kind = photo[0].get('kind')
            if kind in BOOK_KINDS:
                result['bookPhotos'] = result.get('bookPhotos', 0) + 1
                if kind == '发货':
                    result['shipping'] = result.get('shipping', 0) + 1
                continue
            photos.append(photo)
        if not photos:
            return result
        try:
            _directory(book.files)
            index = _catalog(root, {x[1] for x in photos})
        except (ValueError, OSError) as exc:
            result['errors'].append(f'不能安全读取照片分类目录，已停止归档。{exc}')
            return result
        for record, key, suffix, digest, size in photos:
            try:
                if not re.fullmatch('[0-9a-f]{64}', digest):
                    raise ValueError('附件校验值异常。')
                target = _destination(root, record, key, digest, suffix)
                status = _save(root, target, index[key], book.files / digest, digest, size)
                index[key] = [target]
                result[status] += 1
                result['paths'].append(target.relative_to(root).as_posix())
            except (ValueError, OSError, TypeError, KeyError) as exc:
                reason = '请检查文件占用、权限与磁盘空间。' if isinstance(exc, OSError) else str(exc)
                result['errors'].append(f"{record.get('id', '')} · {key}　{reason}")
    return result
