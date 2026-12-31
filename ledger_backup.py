"""进发货工作台的 SQLite 日备份、保护副本和独立恢复。"""

from contextlib import closing, contextmanager
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
from tempfile import NamedTemporaryFile
import threading
import time
from uuid import uuid4


def _regular(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"文件路径异常，请检查 {path.name}")
    return info


def _sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@contextmanager
def _temp_in(folder):
    with NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as temp:
        path = Path(temp.name)
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)


def _atomic_text(path, content):
    with _temp_in(path.parent) as temp:
        with temp.open("w", encoding="utf8") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)


@contextmanager
def _folder_lock(folder):
    """桌面工作台和计划任务共用一个锁。进程退出后操作系统自动解锁。"""
    with (folder / ".backup.lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            if lock.tell() == 0:
                lock.write(b"\0")
                lock.flush()
            lock.seek(0)
            deadline = time.monotonic() + 300
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError("另一个备份仍在运行，请稍后重试。")
                    time.sleep(0.2)
            try:
                yield
            finally:
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock.fileno(), fcntl.LOCK_EX)
            yield


def _read_db(path, immutable=False):
    _regular(path)
    url = path.absolute().as_uri() + "?mode=ro"
    if immutable:
        url += "&immutable=1"
    return closing(sqlite3.connect(url, uri=True, timeout=30))


def _version(db):
    row = db.execute("SELECT value FROM meta WHERE key='version'").fetchone()
    if not row or not str(row[0]).isdigit():
        raise ValueError("缺少有效的台账版本号。")
    return int(row[0])


def _inventory(path):
    with _read_db(path, immutable=True) as db:
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("备份数据库完整性检查失败。")
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("备份数据库存在缺失的关联记录。")
        assets = db.execute("SELECT hash, size FROM assets").fetchall()
        for digest, size in assets:
            if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
                raise ValueError("备份中的附件编号无效。")
            if not isinstance(size, int) or size < 0:
                raise ValueError("备份中的附件长度无效。")
        return _version(db), assets


def _publish_new(temp, target):
    if os.name == "nt":
        os.rename(temp, target)  # Windows 上若同名目标已存在即失败。
    else:
        os.link(temp, target)


def _copy_checked(source, target, digest, size, replace=False):
    if _regular(source).st_size != size:
        raise ValueError(f"附件长度不符，请检查 {source.name}")
    with _temp_in(target.parent) as temp:
        with source.open("rb") as src, temp.open("wb") as out:
            shutil.copyfileobj(src, out, 1024 * 1024)
            out.flush()
            os.fsync(out.fileno())
        if temp.stat().st_size != size or _sha(temp) != digest:
            raise ValueError(f"附件校验失败，请检查 {source.name}")
        if replace:
            os.replace(temp, target)
        else:
            _publish_new(temp, target)


def _checksum_file(snapshot):
    return snapshot.parent / "校验" / (snapshot.name + ".sha256")


def _verified_digest(snapshot):
    _regular(snapshot)
    digest = _sha(snapshot)
    if digest not in _checksum_file(snapshot).read_text("utf8").splitlines():
        raise ValueError("数据库文件与校验值不符，请选择其他日期的完整备份。")
    return digest


class BackupStore:
    def __init__(self, db_path, files_dir, folder):
        self.db_path = Path(db_path).absolute()
        self.files_dir = Path(files_dir).absolute()
        self.folder = Path(folder).absolute()
        self._files = self.folder / "附件"
        if self.files_dir.resolve() == self._files.resolve() or self.db_path.parent.resolve() == self.folder.resolve():
            raise ValueError("请为备份设置独立目录。")
        self._state = self.folder / "备份状态.json"
        self._thread_lock = threading.Lock()
        self._last_status = {}
        self._verified = {}

    def _load(self):
        try:
            data = json.loads(self._state.read_text("utf8"))
            if isinstance(data, dict):
                return data
        except (ValueError, OSError):
            pass
        return self._last_status

    def status(self):
        # 状态查询不等候锁，也不触碰主库或遍历附件。
        data = self._load()
        if self._last_status.get("updated", 0) > data.get("updated", 0):
            data = self._last_status
        return {"last": data.get("last", ""), "error": data.get("error", ""), "folder": str(self.folder)}

    def _save_status(self, data):
        data["updated"] = time.time_ns()
        self._last_status = data.copy()
        _atomic_text(self._state, json.dumps(data, ensure_ascii=False))

    def _copy_assets(self, assets, force):
        self._files.mkdir(exist_ok=True)
        for digest, size in assets:
            target = self._files / digest
            try:
                info = _regular(target)
            except FileNotFoundError:
                info = None
            if info and info.st_size == size:
                stamp = (info.st_mtime_ns, info.st_ino, size)
                if not force and self._verified.get(digest) == stamp:
                    continue
                if _sha(target) == digest:
                    self._verified[digest] = stamp
                    continue
            _copy_checked(self.files_dir / digest, target, digest, size, replace=True)
            info = target.stat()
            self._verified[digest] = (info.st_mtime_ns, info.st_ino, size)

    def _snapshot(self, target, force, protection):
        old_digest = None
        old_version = None
        if target.exists():
            if protection:
                raise FileExistsError(target)
            try:
                old_digest = _verified_digest(target)
                with _read_db(target, immutable=True) as old:
                    old_version = _version(old)
            except (FileNotFoundError, ValueError, sqlite3.DatabaseError):
                # 文件受损或上次未完成时，只有完整校验通过的新副本才可发布。
                old_digest = None

        with _read_db(self.db_path) as source:
            version = _version(source)
        if old_version is not None and version < old_version:
            raise ValueError("主库版本低于当日备份，请先核对数据库。")
        if old_version == version and not force:
            # 同日也检测被移走或改动的附件。未变化的文件可复用本进程的校验结果。
            _, assets = _inventory(target)
            self._copy_assets(assets, force=False)
            return False

        with _temp_in(self.folder) as temp:
            with _read_db(self.db_path) as source:
                with closing(sqlite3.connect(temp)) as dest:
                    source.backup(dest, pages=256, sleep=0.1)
                    dest.execute("PRAGMA journal_mode=DELETE")
            version, assets = _inventory(temp)
            if old_version is not None and version < old_version:
                raise ValueError("备份时主库版本发生回退，请核对台账。")
            # 同日的保护副本可复用已验的附件；跨日仍逐个重验。
            self._copy_assets(assets, force or (not old_digest and not protection))
            digest = _sha(temp)
            checks = _checksum_file(target)
            checks.parent.mkdir(exist_ok=True)
            # 先同时承认新旧两份校验值。若发布前异常退出，上一份日备份仍可恢复。
            _atomic_text(checks, digest + "\n" + (old_digest + "\n" if old_digest else ""))
            if protection:
                _publish_new(temp, target)
            else:
                os.replace(temp, target)
            return True

    def run(self, force=False, reason=""):
        with self._thread_lock:
            previous = self.status()
            try:
                self.folder.mkdir(parents=True, exist_ok=True)
                with _folder_lock(self.folder):
                    data = self._load().copy()
                    start = datetime.now()
                    if reason:
                        label = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", reason)[:32]
                        name = f"保护-{start:%Y%m%d-%H%M%S}-{label}-{uuid4().hex[:8]}.sqlite3"
                    else:
                        name = f"{start:%Y-%m-%d}.sqlite3"
                    target = self.folder / name
                    try:
                        wrote = self._snapshot(target, force or bool(data.get("error")), bool(reason))
                    except Exception as exc:
                        data["error"] = f"备份失败，请检查存储位置和可用空间。{exc}"
                        self._save_status(data)
                        raise
                    if not reason:
                        if not wrote and data.get("last", "").startswith(name[:10]) and not data.get("error"):
                            return self.status()
                        data["last"] = datetime.fromtimestamp(target.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S")
                    data["error"] = ""
                    self._save_status(data)
                    return self.status()
            except Exception as exc:
                self._last_status = dict(self._last_status, last=self._last_status.get("last") or previous["last"],
                                         error=f"备份失败。{exc}", updated=time.time_ns())
                raise


def restore_to(snapshot, target_db, target_files):
    """将备份恢复到全新的数据库和空附件目录，完成所有文件校验后才发布库。"""
    snapshot, target_db, target_files = (Path(p).absolute() for p in (snapshot, target_db, target_files))
    for suffix in ("", "-wal", "-shm", "-journal"):
        if os.path.lexists(str(target_db) + suffix):
            raise FileExistsError(f"目标数据库已有文件，请改用新路径。{target_db}")
    target_db.parent.mkdir(parents=True, exist_ok=True)
    target_files.mkdir(parents=True, exist_ok=True)
    if any(target_files.iterdir()):
        raise FileExistsError(f"恢复附件目录须为空。{target_files}")
    created = []
    with _temp_in(target_db.parent) as temp:
        with _folder_lock(snapshot.parent):
            digest = _verified_digest(snapshot)
            with snapshot.open("rb") as src, temp.open("wb") as out:
                shutil.copyfileobj(src, out)
                out.flush()
                os.fsync(out.fileno())
            if _sha(temp) != digest:
                raise ValueError("恢复数据库校验失败。")
        _, assets = _inventory(temp)
        try:
            for digest, size in assets:
                target = target_files / digest
                _copy_checked(snapshot.parent / "附件" / digest, target, digest, size)
                created.append(target)
            _publish_new(temp, target_db)
        except Exception:
            for path in created:
                path.unlink(missing_ok=True)
            raise
