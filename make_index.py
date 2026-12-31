"""为既有凭证和原表建立只读查重索引，重复运行不会写入原目录。"""
from pathlib import Path
from collections import defaultdict
import hashlib
import json
import re

BASE = Path(__file__).resolve().parent
def fingerprint(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def norm(text):
    return re.sub(r'\s+', '', re.sub(r'1[3-9]\d{9}', '〔已隐藏〕', text))

def build():
    with (BASE/'data.js').open(encoding='utf8') as f:
        db = json.loads(f.readline().strip().removeprefix('window.SEED=').removesuffix(';'))
    images, books = {}, {}
    names = defaultdict(list)
    for r in db['records']:
        names[norm(r['source'])].append(r['id'])
    for key, p in db['photos'].items():
        file = BASE.parent / '进发货整理' / p['file']
        images[fingerprint(file)] = key
    for d in ('发货单','进货单','其他','其他进发货单','来料加工单','焊材进货单','气体进货单','油漆稀释剂进货单'):
        for path in (BASE.parent/d).rglob('*.xls*'):
            if not path.name.startswith('~$') and path.suffix.lower() in ('.xlsx','.xls') and norm(path.stem) in names:
                books[fingerprint(path)] = names[norm(path.stem)]
    print('photo fingerprints',len(images),'workbooks',len(books),'references',sum(map(len, books.values())))
    (BASE/'archive_index.json').write_text(json.dumps([images,books],separators=(',',':')),encoding='utf8')

if __name__=='__main__':
    build()
