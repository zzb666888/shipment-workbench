"""从每日备份恢复到独立目录，供核对或重新启用。"""
from contextlib import closing
from datetime import datetime
from pathlib import Path
import sqlite3

from ledger import BASE, main_paths
from ledger_backup import restore_to


def recover(snapshot, output):
    output.mkdir(parents=True, exist_ok=False)
    db_path = output / '进发货工作台.sqlite3'
    restore_to(snapshot, db_path, output / '附件')
    with closing(sqlite3.connect(db_path.as_uri() + '?mode=ro', uri=True)) as db:
        history_count = db.execute("SELECT count(*) FROM history WHERE section='records'").fetchone()[0]
        added_count = db.execute("SELECT count(*) FROM personal WHERE section='records'").fetchone()[0]
        file_count = db.execute("SELECT count(*) FROM assets").fetchone()[0]
    return history_count, added_count, file_count


def main():
    _, _, folder = main_paths(BASE)
    snapshots = sorted(folder.glob('*.sqlite3'), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    if not snapshots:
        print('自动备份目录中还没有数据库快照。')
        return
    print('请选择要恢复的备份。将生成一份独立副本，当前工作台可继续使用。')
    for number, item in enumerate(snapshots, 1):
        print(f'{number:>4}  {item.name}')
    choice = input('输入序号并按回车，直接按回车退出  ').strip()
    if not choice:
        return
    if not choice.isdecimal() or not 1 <= int(choice) <= len(snapshots):
        raise ValueError('序号超出范围。')
    selected = snapshots[int(choice)-1]
    output = BASE / '恢复副本' / f'{selected.stem}_{datetime.now():%Y%m%d-%H%M%S}' / '数据库'
    print('正在校验并恢复数据库和附件，请稍候…')
    history_count, added_count, file_count = recover(selected, output)
    print(f'恢复完成。历史记录 {history_count} 条，新增记录 {added_count} 条，去重文件 {file_count} 份。')
    print(output)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, sqlite3.Error) as exc:
        print('恢复未完成，请核对备份文件和剩余空间。', exc)
        raise SystemExit(1)
