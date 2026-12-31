"""手机只读全量台账，写入时一次追加一张待核对单据。网络层另行负责配对授权。"""
from contextlib import closing
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import PurePosixPath
from urllib.parse import quote
import hashlib
import json
import re
import sqlite3
import threading

from ledger import Conflict, InvalidLedger, encode, history, personal, require, valid_date, validate, version
from receipt_archive import save_original


KINDS = ('进货', '发货', '来料', '焊材', '涂料', '气体', '其他', '退回')
IMAGES = {'jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff', 'heic', 'heif'}
EXTENSIONS = IMAGES | {'pdf', 'xls', 'xlsx', 'docx', 'csv', 'tsv', 'txt'}
LIMIT = Decimal('999999999999.99')
_ORIGINALS = threading.Lock()


def snapshot(book, version_string=None):
    # 版本号和业务数据必须来自同一个读事务，避免错过正在提交的单据。
    with book.read() as db:
        v = version(db)
        if str(v) == str(version_string):
            return {'version': v}
        return {'version': v, 'seed': history(db), 'state': personal(db)}


def file(book, key):
    """只允许从业务编号获取附件。拒绝路径、散列值或任意原件下载。"""
    if not isinstance(key, str):
        return None
    if re.fullmatch(r'P[0-9]+', key):
        with book.read() as db:
            photo = db.execute("SELECT data FROM history WHERE section='photos' AND identity=?", (key,)).fetchone()
        if not photo:
            return None
        name = PurePosixPath(json.loads(photo[0])['file']).name
        row = (book.photos.get(name, ''), name)
    elif re.fullmatch(r'F[A-Z0-9]+', key):
        with book.read() as db:
            row = db.execute('SELECT hash, name FROM attachments WHERE id=?', (key,)).fetchone()
    else:
        return None
    if not row or not re.fullmatch('[0-9a-f]{64}', row[0]):
        return None
    path = book.files / row[0]
    return (path, row[1]) if not path.is_symlink() and path.is_file() else None


def _text(obj, k, limit, default=''):
    value = obj.get(k)
    if value is None or value == '':
        return default
    require(isinstance(value, str) and len(value) <= limit
            and not re.search(r'[\x00\ud800-\udfff]', value), f'字段 {k} 格式有误或超过 {limit} 字。')
    return value.strip()


def _choice(obj, key, choices):
    value = _text(obj, key, 24, choices[0])
    require(value in choices, '手机单据分类或结算选项不正确。')
    return value


def _number(value, money=False):
    if value is None or value == '':
        return None
    require(type(value) in (int, float, Decimal) and 0 <= value <= LIMIT,
            '金额、单价、重量和数量应为非负数字，且不超过 999999999999.99。')
    result = Decimal(str(value))
    if money:
        require(result == result.quantize(Decimal('.01')), '金额和已结金额最多保留两位小数。')
    return float(result)


def _rounded(value, places):
    return _number(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _line(item):
    require(isinstance(item, dict), '材料明细格式有误。')
    name = _text(item, 'name', 300)
    require(name, '请填写明细品名。')
    unit = _text(item, 'unit', 40)
    qty, price = _number(item.get('qty')), _number(item.get('price'))
    amount, weight = _number(item.get('amount'), True), _number(item.get('weight'))
    if qty is not None and price is not None and amount is None:
        amount = _rounded(Decimal(str(qty)) * Decimal(str(price)), '.01')
    scale = {'吨': 1000, 't': 1000, 'kg': 1, '公斤': 1, '千克': 1}.get(unit.lower())
    if scale and qty is not None and weight is None:
        weight = _rounded(Decimal(str(qty)) * scale, '.0001')
    return dict(name=name, spec=_text(item, 'spec', 300), qty=qty, unit=unit, weight=weight,
                price=price, amount=amount, note=_text(item, 'note', 500))


def _attachment(entry):
    require(isinstance(entry, dict), '手机附件格式有误。')
    key = _text(entry, 'id', 33)
    digest = _text(entry, 'hash', 64)
    name, size = _text(entry, 'name', 255), entry.get('size')
    require(re.fullmatch(r'F[A-F0-9]{32}', key) and re.fullmatch(r'[0-9a-f]{64}', digest),
            '附件编号或校验值有误。')
    ext = name.rpartition('.')[2].lower()
    require('.' in name and ext in EXTENSIONS and not re.search(r'[\\/:\x00-\x1f]', name),
            '手机附件名称或格式不支持。')
    limit = 210 if ext == 'xlsx' else 20
    require(type(size) is int and 0 < size <= limit * 1024 * 1024, f'附件为空或超过 {limit} MB。')
    return dict(id=key, hash=digest, name=name, size=size, img=ext in IMAGES,
                text=_text(entry, 'text', 120000), takenAt=_text(entry, 'takenAt', 80),
                info=_text(entry, 'info', 1000, '手机原件'))


def _record(src):
    require(isinstance(src, dict), '手机记录格式有误。')
    key = _text(src, 'id', 33)
    require(re.fullmatch(r'R[A-F0-9]{32}', key), '手机记录编号无效。')
    dates = {k: _text(src, k, 10) for k in ('date', 'docDate', 'paidDate')}
    require(dates['date'] and all(not d or valid_date(d) for d in dates.values()), '请核对归档、票面及收付日期。')
    require(src.get('kind') in KINDS, '业务分类无效。')
    rows, files = src.get('items', []), src.get('attach', [])
    require(isinstance(rows, list) and len(rows) <= 500, '材料明细最多 500 行。')
    require(isinstance(files, list) and len(files) <= 32, '每张单据最多添加 32 份附件。')
    items, attachments = [_line(x) for x in rows], [_attachment(x) for x in files]
    amounts = [Decimal(str(x['amount'])) for x in items if x['amount'] is not None]
    weights = [Decimal(str(x['weight'])) for x in items if x['weight'] is not None]
    amount = _number(sum(amounts), True) if amounts else None
    tons = _rounded(sum(weights) / 1000, '.000001') if weights and src['kind'] == '进货' else None
    if src.get('amount') is not None:
        require(_number(src['amount'], True) == amount, '单据金额与明细合计不符，请核对。')
    direction = _choice(src, 'direction', ('未登记', '应付', '应收'))
    method = _choice(src, 'method', ('未指定', '现结', '月结', '预付', '分期', '完工结算', '其他'))
    payment = _choice(src, 'payment', ('未指定', '微信', '银行转账', '现金', '支付宝', '承兑', '混合', '其他'))
    paid = _number(src.get('paid'), True)
    if direction == '未登记':
        require(paid is None and not dates['paidDate'] and method == payment == '未指定', '请先选择应付或应收。')
    project, note = _text(src, 'project', 200), _text(src, 'note', 5000)
    raw = _text(src, 'raw', 100000)
    title = (_text(src, 'title', 2000) or '、'.join(i['name'] for i in items[:4])
             or (attachments[0]['name'] if attachments else '') or raw[:55] or note[:200] or project)
    require(title, '请填写摘要、项目或添加附件。')
    return dict(id=key, **dates, kind=src['kind'], title=title, project=project, guess='',
                partner=_text(src, 'partner', 200), note=note, docNo=_text(src, 'docNo', 200),
                items=items, amount=amount, tons=tons, direction=direction, method=method,
                payment=payment, paid=paid, attach=attachments, photos=[p['id'] for p in attachments if p['img']],
                raw=raw, status='待核对', source='手机随手记', fromPhone=True, local=True, conversation=[])


def _receipt(db, key, digest):
    # 回执独立于可编辑的个人记录。即使电脑已修改或删除，也不会用旧上传内容覆盖或复活。
    row = db.execute('SELECT value FROM meta WHERE key=?', ('pocket:' + key,)).fetchone()
    present = db.execute("SELECT 1 FROM personal WHERE section='records' AND identity=?", (key,)).fetchone()
    if row:
        if row[0] != digest:
            raise Conflict('同编号的手机单据内容不同，请先核对已同步的记录。')
        result = dict(id=key, version=version(db), duplicate=True)
        if not present:
            result['deleted'] = True
        return result
    if present:
        raise Conflict('台账已有相同编号的记录，未覆盖原单。')


def _commit(book, record):
    key = record['id']
    digest = hashlib.sha256(encode(record).encode('utf-8')).hexdigest()
    single = dict(records=[record], projects=[], drafts=[], resolutions={})
    validate(single)
    with book.read() as db:
        previous = _receipt(db, key, digest)
        if previous:
            return previous
    uploads = {p['id']: p['hash'] for p in record['attach']}
    verified = book._verify_uploads(single, uploads)
    record['createdAt'] = datetime.now().astimezone().isoformat(timespec='seconds')
    # 同进程跟桌面共用互斥锁。不同进程靠 SQLite 写锁保护重复检测、追加和版本递增。
    try:
        with book.lock, closing(sqlite3.connect(book.path.as_uri() + '?mode=rw', uri=True, timeout=30)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN IMMEDIATE')
            previous = _receipt(db, key, digest)
            if previous:
                return previous
            if record['attach']:
                existing = dict(db.execute('SELECT id,hash FROM attachments'))
                if uploads.keys() & existing.keys():
                    raise Conflict('手机附件编号重复，未覆盖已有记录。')
                rows = [json.loads(data) for data, in db.execute("SELECT data FROM personal WHERE section='records'")]
                book.check_receipts(rows, [record], {**existing, **uploads})
            db.executemany('INSERT OR IGNORE INTO assets VALUES (?,?)', verified.items())
            db.execute("INSERT INTO personal SELECT 'records',?,COALESCE(MIN(position),0)-1,? "
                       "FROM personal WHERE section='records'", (key, encode(record)))
            db.executemany('INSERT INTO attachments VALUES (?,?,?,?)',
                           ((p['id'], key, p['hash'], p['name']) for p in record['attach']))
            db.execute('INSERT INTO meta VALUES (?,?)', ('pocket:' + key, digest))
            db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='version'")
            result = dict(id=key, version=version(db), duplicate=False)
            db.commit()
    except sqlite3.IntegrityError as exc:
        raise Conflict('手机单据或附件编号重复，未覆盖已有记录。') from exc
    except sqlite3.OperationalError as exc:
        raise InvalidLedger('台账暂时无法写入，请保留手机记录并稍后重试。') from exc
    book.changed.set()
    return result


def _pending(db, submitted):
    """重试时只处理手机提交过而且目前仍关联同一内容的附件，桌面补录的附件不受影响。"""
    key = submitted['id']
    row = db.execute("SELECT data FROM personal WHERE section='records' AND identity=?", (key,)).fetchone()
    if not row:
        return None, []
    current = json.loads(row[0])
    hashes = dict(db.execute('SELECT id,hash FROM attachments WHERE record_id=?', (key,)))
    sent = {p['id']: p['hash'] for p in submitted['attach']}
    pending = [p for p in current['attach'] if not p.get('archivePath') and p['id'] in sent
               and hashes.get(p['id']) == sent[p['id']]]
    return current, pending


def _copy_originals(book, submitted, result):
    with book.read() as db:
        record, pending = _pending(db, submitted)
    if not pending:
        return
    sent = {p['id']: p for p in submitted['attach']}
    paths = {}
    for entry in pending:
        try:
            attachment = sent[entry['id']]
            source = book.files / attachment['hash']
            if source.is_symlink() or not source.is_file() or source.stat().st_size != attachment['size']:
                continue
            data = source.read_bytes()
            if hashlib.sha256(data).hexdigest() != attachment['hash']:
                continue
            saved = save_original({
                'X-File-Name': quote(entry['name'], safe=''),
                'X-Project': quote(record.get('project') or record.get('partner') or '', safe=''),
                'X-Attachment-Id': entry['id'], 'X-Record-Date': record['date']
            }, data, root=book.base / '单据原件')
            paths[entry['id']] = saved['path']
        except (OSError, ValueError, KeyError, TypeError):
            continue
    if paths:
        # 文件 I/O 期间不占用台账写锁。重新读取最新记录，只补路径，无权覆盖桌面修改。
        with book.lock, closing(sqlite3.connect(book.path.as_uri() + '?mode=rw', uri=True, timeout=30)) as db:
            db.execute('BEGIN IMMEDIATE')
            latest, missing = _pending(db, submitted)
            changed = False
            for entry in missing:
                if entry['id'] in paths:
                    entry['archivePath'] = paths[entry['id']]
                    changed = True
            if changed:
                db.execute("UPDATE personal SET data=? WHERE section='records' AND identity=?",
                           (encode(latest), submitted['id']))
                db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='version'")
                v = version(db)
                db.commit()
                result['version'] = v
                book.changed.set()
    if len(paths) != len(pending):
        result['warning'] = '单据及附件已入库，部分原件副本未存档，请在电脑详情重试。'


def append(book, payload):
    require(isinstance(payload, dict), '手机请求格式有误。')
    record = _record(payload.get('record'))
    result = _commit(book, record)
    if record['attach'] and not result.get('deleted'):
        try:
            with _ORIGINALS:
                _copy_originals(book, record, result)
        except Exception:
            # 回执已经提交。独立归档目录故障不应让手机误以为业务单据仍未入库。
            result['warning'] = '单据及附件已入库，原件副本登记失败，请在电脑详情重试。'
    return result
