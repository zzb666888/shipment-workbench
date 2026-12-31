"""本机台账。历史只读，个人业务按版本提交，所有附件由内容哈希引用。"""
from collections import Counter
from contextlib import closing, contextmanager
from datetime import date, datetime
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
import hashlib
import json
import os
import re
import sqlite3
import threading

BASE = Path(__file__).resolve().parent
ANNUAL = "进发货整理"
SOURCES = (ANNUAL, "发货单", "进货单", "其他", "其他进发货单", "来料加工单", "焊材进货单",
           "气体进货单", "油漆稀释剂进货单", "进发货工作台/单据原件")
CATEGORIES = ("records", "projects", "drafts", "resolutions")
RECEIPT_KINDS = ('进货', '发货', '来料', '焊材', '涂料', '气体')
SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE assets(hash TEXT PRIMARY KEY, size INTEGER NOT NULL CHECK(size>0));
CREATE TABLE originals(path TEXT PRIMARY KEY, hash TEXT NOT NULL REFERENCES assets, photo_name TEXT UNIQUE);
CREATE TABLE history(section TEXT NOT NULL, position INTEGER NOT NULL, identity TEXT NOT NULL, data TEXT NOT NULL,
                     PRIMARY KEY(section,position));
CREATE TABLE personal(section TEXT NOT NULL, identity TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL,
                      PRIMARY KEY(section,identity));
CREATE TABLE attachments(id TEXT PRIMARY KEY, record_id TEXT NOT NULL, hash TEXT NOT NULL REFERENCES assets,
                         name TEXT NOT NULL);
CREATE TABLE migrations(source TEXT PRIMARY KEY, created TEXT NOT NULL, contents TEXT NOT NULL,
                        files TEXT NOT NULL, notice TEXT NOT NULL);
PRAGMA user_version=1;
"""


class InvalidLedger(ValueError):
    pass


class Conflict(InvalidLedger):
    pass


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(',', ':'))


def local_time():
    return datetime.now().isoformat(' ', timespec='seconds')


def file_hash(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def publish(stream, folder, length):
    """同盘写完再发布。重复上传和未提交的文件不会改变任何已登记的附件。"""
    if length <= 0:
        raise InvalidLedger("附件为空，已停止保存。")
    digest = sha256()
    with NamedTemporaryFile(dir=folder, suffix='.part', delete=False) as tmp:
        staging = Path(tmp.name)
        try:
            remaining = length
            while remaining:
                chunk = stream.read(min(remaining, 1024 * 1024))
                if not chunk:
                    raise InvalidLedger("文件传输中断，请重新保存。")
                digest.update(chunk)
                tmp.write(chunk)
                remaining -= len(chunk)
            tmp.flush()
            os.fsync(tmp.fileno())
            tmp.close()
            key = digest.hexdigest()
            target = folder / key
            if target.exists():
                if target.stat().st_size != length or file_hash(target) != key:
                    raise InvalidLedger("发现同名附件损坏，请先从备份恢复。")
            else:
                os.replace(staging, target)
            return key
        finally:
            tmp.close()
            staging.unlink(missing_ok=True)


def read_seed(base):
    source = (base / 'data.js').read_text('utf-8-sig')
    data, marker, phone = source.partition(';\nwindow.MOBILE=')
    if not marker or not data.startswith('window.SEED='):
        raise InvalidLedger('历史台账源文件格式异常，已停止初始化。')
    seed = json.loads(data.removeprefix('window.SEED='))
    mobile = json.loads(phone.rstrip().removesuffix(';'))
    if not seed.get('records') or not seed.get('photos'):
        raise InvalidLedger('未找到历史台账或凭证，请检查年度资料。')
    return seed, mobile


def history(db):
    result = {k: [] for k in ('records', 'issues', 'projects', 'months')}
    result['photos'] = {}
    for section, key, payload in db.execute('SELECT section,identity,data FROM history ORDER BY section,position'):
        if section == 'photos':
            result[section][key] = json.loads(payload)
        else:
            result[section].append(json.loads(payload))
    return result


def import_originals(base, db, folder, seed):
    photos = {f"{ANNUAL}/{p['file']}": pid for pid, p in seed['photos'].items()}
    image_index, _ = json.loads((base / 'archive_index.json').read_text('utf-8'))
    seen = set()
    count = 0
    for subdir in SOURCES:
        root = base.parent / subdir
        if not root.is_dir():
            continue
        for path in sorted(root.rglob('*')):
            if not path.is_file() or path.name.startswith('~$') or not path.resolve().is_relative_to(base.parent):
                continue
            rel = path.relative_to(base.parent).as_posix()
            pid = photos.get(rel)
            info = path.stat()
            if not info.st_size and not pid:
                continue
            with path.open('rb') as stream:
                digest = publish(stream, folder, info.st_size)
            if path.stat().st_mtime_ns != info.st_mtime_ns:
                raise InvalidLedger(f'初始化期间文件发生改变，请关闭表格后重试。{rel}')
            if pid:
                if image_index.get(digest) != pid:
                    raise InvalidLedger(f'历史照片与查重索引不符，请核对 {rel}')
                seen.add(pid)
            db.execute('INSERT OR IGNORE INTO assets VALUES (?,?)', (digest, info.st_size))
            db.execute('INSERT INTO originals VALUES (?,?,?)', (rel, digest, path.name if pid else None))
            count += 1
            if count % 500 == 0:
                print(f'已核验并存入 {count} 份资料', flush=True)
    if seen != set(seed['photos']):
        raise InvalidLedger(f'有 {len(seed["photos"])-len(seen)} 张历史照片缺失，请先检查年度凭证目录。')


def initialize(base, db_path, folder, backups):
    """仅首次建库读取年度资料。初始化失败时不发布不完整库。"""
    if db_path.is_file():
        with closing(sqlite3.connect(db_path)) as db:
            if db.execute("PRAGMA user_version").fetchone()[0] != 1 or not folder.is_dir():
                raise InvalidLedger('数据库版本或附件目录异常，请核对原库和备份。')
        return
    if any(backups.glob('*.sqlite3')):
        raise InvalidLedger('已存在历史备份但主库缺失，请先恢复原库。')
    seed, mobile = read_seed(base)
    folder.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=db_path.parent, suffix='.building', delete=False) as tmp:
        stage = Path(tmp.name)
    try:
        with closing(sqlite3.connect(stage)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            db.executescript(SCHEMA)
            with db:
                db.executemany("INSERT INTO meta VALUES(?,?)", [('version','1'), ('created',local_time()), ('mobile',mobile)])
                for section, group in seed.items():
                    for i, (key, row) in enumerate(group.items() if isinstance(group, dict) else enumerate(group)):
                        db.execute("INSERT INTO history VALUES(?,?,?,?)", (section, i, str(key), encode(row)))
                if seed != history(db):
                    raise InvalidLedger('历史台账逐条校验失败。')
                import_originals(base, db, folder, seed)
            if db.execute('PRAGMA integrity_check').fetchone() != ('ok',) or db.execute('PRAGMA foreign_key_check').fetchone():
                raise InvalidLedger('初始化数据库未通过完整性检查。')
        if db_path.exists():
            raise Conflict('其他窗口已完成建库，请重新打开工作台。')
        os.rename(stage, db_path)
    finally:
        stage.unlink(missing_ok=True)


def personal(db):
    state = {'records':[], 'projects':[], 'drafts':[], 'resolutions':{}}
    for group, key, data in db.execute('SELECT section,identity,data FROM personal ORDER BY section,position'):
        if group == 'resolutions':
            state[group][key] = json.loads(data)
        else:
            state[group].append(json.loads(data))
    return state


def version(db):
    return int(db.execute("SELECT value FROM meta WHERE key='version'").fetchone()[0])


def main_paths(base):
    root = base / '数据库'
    return root / '进发货工作台.sqlite3', root / '附件', base / '自动备份'



def require(condition, message='台账内容异常，请保留原资料并检查备份。'):
    if not condition:
        raise InvalidLedger(message)


def valid_date(value):
    try:
        return date.fromisoformat(value).isoformat() == value
    except (ValueError, TypeError):
        return False


def rows_by_key(state, section):
    if section == 'resolutions':
        return state[section].items()
    field = 'name' if section == 'projects' else 'id'
    return ((row[field], row) for row in state[section])


def validate(state):
    require(isinstance(state, dict) and set(state) == set(CATEGORIES))
    require(isinstance(state['resolutions'], dict))
    for section in CATEGORIES:
        if section != 'resolutions':
            require(isinstance(state[section], list) and all(isinstance(x, dict) for x in state[section]))
            key = 'name' if section == 'projects' else 'id'
            require(all(isinstance(x.get(key), str) and x[key].strip() for x in state[section]))
        keys = set()
        for key, item in rows_by_key(state, section):
            require(key not in keys, '同一批资料中有重复的记录编号或项目名称。')
            keys.add(key)
            if section == 'projects':
                continue
            require(isinstance(item, dict) and valid_date(item.get('date')), '台账日期格式有误。')
            if section == 'resolutions':
                require(isinstance(item.get('text'), str))
                continue
            require(isinstance(item.get('items'), list) and all(isinstance(x, dict) and isinstance(x.get('name'), str)
                                                                for x in item['items']))
            if section == 'drafts':
                require(re.fullmatch(r'D[A-Z0-9]+', key) and isinstance(item.get('no'), str))
                continue
            require(re.fullmatch(r'R[A-Z0-9]+', key) and isinstance(item.get('title'), str))
            require(isinstance(item.get('photos'), list) and isinstance(item.get('attach'), list))
            require(all(not item.get(k) or valid_date(item[k]) for k in ('docDate', 'paidDate')))
            require(all(isinstance(p, dict) and isinstance(p.get('id'), str)
                        and re.fullmatch(r'F[A-Z0-9]+', p['id']) and isinstance(p.get('name'), str)
                        for p in item['attach']))
            require(set(item['photos']) <= {p['id'] for p in item['attach'] if p.get('img')})
    refs = [p['id'] for r in state['records'] for p in r['attach']]
    require(len(refs) == len(set(refs)), '附件编号重复，请核对原件。')
    return set(refs)


def merge(previous, incoming, existing_files, uploads):
    """多浏览器旧数据取并集。相同编号的不同版本单独留底，避免重复计价。"""
    conflicts = []
    count = 0
    for section in CATEGORIES:
        current = dict(rows_by_key(previous, section))
        for key, item in rows_by_key(incoming, section):
            old = current.get(key)
            if old is not None:
                if old != item or section == 'records' and any(
                        existing_files[p['id']] != uploads[p['id']] for p in item['attach']):
                    conflicts.append(key)
                continue
            if section == 'resolutions':
                previous[section][key] = item
            elif section == 'records' and any(p['id'] in existing_files for p in item['attach']):
                conflicts.append(key)
                continue
            else:
                previous[section].append(item)
            count += 1
    notice = f'已合并旧资料 {count} 项。'
    if conflicts:
        notice += f'另有 {len(conflicts)} 个同编号或同名差异，已保留库中内容及迁移原稿，请核对 ' + '、'.join(conflicts[:8])
    return previous, notice


def write_personal(db, state, hashes):
    db.execute('DELETE FROM personal')
    db.execute('DELETE FROM attachments')
    for section in CATEGORIES:
        db.executemany('INSERT INTO personal VALUES(?,?,?,?)',
                       ((section, key, i, encode(value)) for i, (key, value) in enumerate(rows_by_key(state, section))))
    db.executemany('INSERT INTO attachments VALUES(?,?,?,?)',
                   ((p['id'], r['id'], hashes[p['id']], p['name']) for r in state['records'] for p in r['attach']))
    db.execute("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='version'")


class Ledger:
    def __init__(self, base=BASE):
        from ledger_backup import BackupStore
        self.base = Path(base).resolve()
        self.path, self.files, folder = main_paths(self.base)
        initialize(self.base, self.path, self.files, folder)
        self.backup = BackupStore(self.path, self.files, folder)
        self.lock = threading.Lock()
        self.changed = threading.Event()
        with self.read() as db:
            seed = history(db)
            mobile = db.execute("SELECT value FROM meta WHERE key='mobile'").fetchone()[0]
            self.seed_js = ('window.SEED=' + encode(seed) + ';\nwindow.MOBILE=' + encode(mobile) + ';\n').encode()
            self.photos = dict(db.execute('SELECT photo_name,hash FROM originals WHERE photo_name IS NOT NULL'))
            if len(self.photos) != len(seed['photos']):
                raise InvalidLedger('历史凭证索引不完整，请核对原库。')
            # 只索引确实挂在历史业务下的照片，不把整个备份目录当成已记账凭证。
            photos = {pid: self.photos.get(Path(p.get('file') or '').name)
                      for pid, p in seed['photos'].items()}
            self.receipt_photos = {}
            self.history_receipts = {}
            for row in seed['records']:
                keys = {photos[pid] for pid in row.get('photos', []) if photos.get(pid)}
                if keys and row.get('kind') in RECEIPT_KINDS:
                    group = row['kind'], row.get('date')
                    self.history_receipts.setdefault(group, []).append((keys, row['id'], row.get('title')))
                    for pid in row.get('photos', []):
                        if photos.get(pid):
                            self.receipt_photos.setdefault(photos[pid], pid)

    def check_receipts(self, previous, incoming, hashes):
        """只核对普通新增和本次增加的附件。hashes 来自已存附件及本次校验过的上传。"""
        old = {r['id']: r for r in previous}
        fresh = []
        for r in incoming:
            if r.get('kind') not in RECEIPT_KINDS or not r['attach'] or r == old.get(r['id']):
                continue
            counts = Counter(hashes[p['id']] for p in r['attach'])
            before = old.get(r['id'], {})
            if len(counts) < len(r['attach']):
                prior = Counter(hashes[p['id']] for p in before.get('attach', []))
                if any(n > max(1, prior[key]) for key, n in counts.items()):
                    raise Conflict('本笔已附相同原件，请移除重复附件后再保存。')
            if not before:
                fresh.append((set(counts), r))
        if not fresh:
            return
        # 同一张主单可能附有多张现场照。只拦同类同日、全部原件已在同一笔的重录。
        # 保留跨业务引用与新旧混合附件，旧账编辑、迁移和恢复不重审历史重复。
        known = {}
        for row in previous:
            if row.get('kind') in RECEIPT_KINDS and row['attach']:
                group = row['kind'], row['date']
                keys = {hashes[p['id']] for p in row['attach']}
                known.setdefault(group, []).append((keys, row['id'], row['title']))
        batch = {}
        for keys, row in sorted(fresh, key=lambda entry: -len(entry[0])):
            group = row['kind'], row['date']
            for index in (known, self.history_receipts):
                for prior, rid, title in index.get(group, ()):
                    if keys <= prior:
                        raise Conflict(f"原件已入账（{row['date']} {row['kind']} {rid} {str(title or '')[:28]}），"
                                       "未重复保存。请到原记录详情核对或补录。")
            if any(keys <= prior for prior in batch.get(group, ())):
                raise Conflict('同批有多笔使用相同原件，未保存。请核对后合并到同一笔。')
            batch.setdefault(group, []).append(keys)

    @contextmanager
    def read(self):
        # 禁止运行过程中意外创建空白主库。
        with closing(sqlite3.connect(self.path.as_uri() + '?mode=rw', uri=True, timeout=30)) as db:
            db.execute('PRAGMA foreign_keys=ON')
            db.execute('BEGIN')
            yield db

    def upload(self, stream, size):
        return {'hash':publish(stream, self.files, size), 'size':size}

    def attachment(self, key):
        with self.read() as db:
            row = db.execute('SELECT hash,name FROM attachments WHERE id=?', (key,)).fetchone()
        if row:
            return self.files / row[0], row[1]
        return None

    def snapshot(self, notice=''):
        with self.read() as db:
            return dict(state=personal(db), version=version(db), database=str(self.path),
                        migrations=[row[0] for row in db.execute('SELECT source FROM migrations')],
                        notice=notice, backup=self.backup.status())

    def _verify_uploads(self, state, uploads):
        verified = {}
        for entry in state['records']:
            for p in entry['attach']:
                key = p['id']
                if key not in uploads:
                    continue
                digest = uploads[key]
                require(isinstance(digest, str) and re.fullmatch(r'[0-9a-f]{64}', digest), '附件校验码格式有误。')
                path = self.files / digest
                require(path.is_file() and not path.is_symlink() and file_hash(path) == digest, '附件上传不完整，请重试。')
                size = path.stat().st_size
                require(p.get('size') in (None, size), '附件大小与原件不符。')
                require(not p.get('hash') or p['hash'] == digest, '附件内容与识别时不一致，请重新选择。')
                verified[digest] = size
        return verified

    def save(self, request, *, archive_photos=False):
        require(isinstance(request, dict))
        mode = request.get('mode', 'save')
        require(mode in ('save','restore','migrate'))
        incoming = request.get('state')
        refs = validate(incoming)
        uploads = request.get('uploads', {})
        require(isinstance(uploads, dict) and set(uploads) <= refs, '附件与当前记录不匹配。')
        fingerprint = None
        if mode == 'migrate':
            source = request.get('source')
            require(isinstance(source, str))
            decoded = json.loads(source)
            require(isinstance(decoded, dict) and all(decoded.get(k, {} if k=='resolutions' else []) == incoming[k]
                                                      for k in CATEGORIES), '旧台账在传输时发生了变化，请重新打开页面。')
            fingerprint = sha256(source.encode()).hexdigest()
        if mode != 'save':
            require(set(uploads) == refs, '旧资料缺少附件，未替换现有台账。')
        with self.lock:
            with self.read() as db:
                if fingerprint and db.execute('SELECT 1 FROM migrations WHERE source=?', (fingerprint,)).fetchone():
                    return self.snapshot('这份旧资料已迁移。')
                expected = version(db)
                if type(request.get('version')) is not int or request['version'] != expected:
                    raise Conflict('其他窗口已修改台账，请重新加载后再保存。')
                previous = personal(db)
                existing = dict(db.execute('SELECT id,hash FROM attachments'))
            verified = self._verify_uploads(incoming, uploads)
            notice = ''
            if mode == 'migrate':
                state, notice = merge(previous, incoming, existing, uploads)
                hashes = {**uploads, **existing}
            else:
                state = incoming
                if mode == 'save':
                    require(all(existing.get(k, v) == v for k, v in uploads.items()), '替换原件请使用新的附件编号。')
                hashes = {**existing, **uploads}
            require(validate(state) <= hashes.keys(), '有附件尚未上传，台账未保存。')
            if mode == 'save':
                self.check_receipts(previous['records'], state['records'], hashes)
            missing = any(dict(rows_by_key(previous, section)).keys() - dict(rows_by_key(state, section)).keys()
                          for section in CATEGORIES)
            if mode != 'save' or missing:
                reason = {'restore':'恢复前', 'migrate':'迁移前', 'save':'移除前'}[mode]
                self.backup.run(reason=reason)
            with self.read() as db:
                if version(db) != expected:
                    raise Conflict('台账版本已更新，请重新加载。')
                db.executemany('INSERT OR IGNORE INTO assets VALUES (?,?)', verified.items())
                if mode=='save' and uploads and archive_photos:
                    from receipt_archive import archive_uploads
                    failed=archive_uploads(self,state['records'],uploads,existing)
                    if failed:
                        notice+=f'数据库原件已保留，{failed} 张年月原件尚未登记，请从本笔详情重试。'
                if fingerprint:
                    db.execute('INSERT INTO migrations VALUES(?,?,?,?,?)',
                               (fingerprint, local_time(), source, encode(uploads), notice))
                write_personal(db, state, hashes)
                db.commit()
            self.changed.set()
            return self.snapshot(notice)

    def backup_loop(self):
        """启动及跨日补备，保存后尽快刷新当日副本。失败保留原备份并重试。"""
        while True:
            self.changed.clear()
            try:
                self.backup.run()
            except Exception as exc:
                print('自动备份异常，将重试。', exc, flush=True)
            self.changed.wait(60)


if __name__ == '__main__':
    ledger = Ledger()
    print(ledger.backup.run(force=True))
