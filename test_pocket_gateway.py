"""手机网关端到端回归。全部监听回环地址随机端口，使用独立小库、证书及配对配置。"""
from contextlib import closing
from http.client import HTTPConnection, HTTPSConnection
from io import BytesIO
import json
from pathlib import Path
import shutil
import sqlite3
import ssl
import unittest
from urllib.parse import quote
from uuid import uuid4

from PIL import Image

import ledger
import pocket_gateway as gateway
import pocket_keys as keys

LOOP = '127.0.0.1'
NET = LOOP + '/32'
OUTSIDE = 'https://example.invalid'


class GatewayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.root = Path(__file__).resolve().parent / ('gateway-test-' + uuid4().hex)
        cls.root.mkdir()
        cls.addClassCleanup(shutil.rmtree, cls.root)
        cls.base = cls.root / '工作台'
        path, folder, _ = ledger.main_paths(cls.base)
        folder.mkdir(parents=True)
        data = BytesIO()
        Image.new('RGB', (1800, 600), 'orange').save(data, 'PNG')
        cls.png = data.getvalue()
        digest = ledger.publish(BytesIO(cls.png), folder, len(cls.png))
        with closing(sqlite3.connect(path)) as db, db:
            db.executescript(ledger.SCHEMA)
            db.executemany('INSERT INTO meta VALUES (?,?)', [('version', '1'), ('mobile', 'demo')])
            db.execute('INSERT INTO assets VALUES (?,?)', (digest, len(cls.png)))
            db.execute("INSERT INTO originals VALUES ('demo/x.png',?,'x.png')", (digest,))
            db.execute("INSERT INTO history VALUES ('photos',0,'P42',?)", (ledger.encode({'file': 'demo/x.png'}),))
            db.execute("INSERT INTO history VALUES ('records',0,'Y42',?)", (ledger.encode({'id': 'Y42'}),))
        cls.app = gateway.Host(ledger.Ledger(cls.base), cls.base / '手机连接')
        if cls.app.book.base.parent != cls.root:
            raise RuntimeError('临时库位置异常')
        cls.cert = keys.make_tls(cls.app.home, [LOOP])
        cls.der = (cls.app.home / (cls.cert['identity'] + '.cer')).read_bytes()
        cls.client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        cls.client.load_verify_locations(cadata=cls.der)
        cls.server_tls = keys.context(cls.app.home, cls.cert)
        # 生产环境配置入口不允许回环地址。这里直接创建三个测试监听器，禁止调用生产启动入口。
        for key, mode, ctx in [('ADMIN', 'admin', None), ('INSTALL', 'certificate', None),
                               ('TLS', 'mobile', cls.server_tls)]:
            listener = gateway.listen(cls.app, LOOP, 0, mode, NET, ctx)
            cls.addClassCleanup(listener.server_close)
            cls.addClassCleanup(listener.shutdown)
            setattr(cls, mode, listener)
            cls.addClassCleanup(setattr, gateway, key, getattr(gateway, key))
            setattr(gateway, key, listener.server_port)
        cls.addClassCleanup(setattr, gateway, 'LOCAL', gateway.LOCAL)
        gateway.LOCAL = f'http://{LOOP}:{cls.admin.server_port}'
        cls.origin = f'https://{LOOP}:{cls.mobile.server_port}'
        cls.app.config.update(enabled=True, trusted=[cls.origin], routes={LOOP: {'net': NET, 'tls': cls.cert}})
        cls.app.servers[LOOP] = [cls.mobile, cls.certificate]
        cls.app.save()

    def request(self, service, method, path, status, body=None, headers=None, context=None):
        addr, port = service.server_address
        self.assertEqual(addr, LOOP)
        self.assertNotIn(port, (18726, 18727, 18728, 18729))
        typ = HTTPSConnection if service is self.mobile else HTTPConnection
        options = {'context': context or self.client} if service is self.mobile else {}
        with closing(typ(addr, port, timeout=8, **options)) as c:
            if isinstance(body, dict):
                body = ledger.encode(body).encode()
            c.request(method, path, body=body, headers=headers or {})
            response = c.getresponse()
            raw = response.read()
            self.assertEqual(response.status, status, f'{method} {path.split("?")[0]} 状态异常')
            self.assertEqual(response.getheader('Cache-Control'), 'no-store')
            if response.getheader('Content-Type').startswith('application/json'):
                raw = json.loads(raw)
            return raw, response.headers

    def command(self, command):
        return self.request(self.admin, 'POST', '/' + command, 200, {}, {'Origin': gateway.LOCAL})[0]

    def pair(self, pin=None):
        pin = pin or self.command('pair')['pin']
        data, _ = self.request(self.mobile, 'POST', '/pair', 200, {'pin': pin}, {'Origin': self.origin})
        self.assertEqual(data['routes'], [self.origin])
        self.assertEqual(data['code'], self.app.config['code'])
        self.assertNotIn(data['token'], self.app.path.read_text('utf-8'))
        return {'Origin': self.origin, 'Authorization': 'Bearer ' + data['token']}

    def test_origin_and_authorization(self):
        self.request(self.admin, 'POST', '/pair', 403, {}, {'Origin': OUTSIDE})
        self.request(self.admin, 'POST', '/pair', 403, {})
        self.request(self.mobile, 'GET', '/snapshot', 401)
        self.request(self.mobile, 'GET', '/asset/P42', 401)
        self.request(self.mobile, 'GET', '/who', 403, headers={'Host': 'example.invalid'})
        self.request(self.mobile, 'POST', '/append', 401, {}, {'Origin': self.origin})
        self.request(self.mobile, 'POST', '/pair', 403, {}, {'Origin': OUTSIDE})
        _, blocked = self.request(self.mobile, 'OPTIONS', '/upload', 403, headers={'Origin': OUTSIDE})
        self.assertNotIn('Access-Control-Allow-Origin', blocked)
        _, allowed = self.request(self.mobile, 'OPTIONS', '/upload', 204, headers={'Origin': self.origin})
        self.assertEqual(allowed['Access-Control-Allow-Origin'], self.origin)
        self.assertIn('Authorization', allowed['Access-Control-Allow-Headers'])
        auth = self.pair()
        self.request(self.mobile, 'GET', '/snapshot', 403, headers=dict(auth, Origin=OUTSIDE))
        self.request(self.mobile, 'GET', '/asset/P42', 403, headers=dict(auth, Origin=OUTSIDE))
        self.request(self.mobile, 'GET', '/snapshot', 200, headers={'Authorization': auth['Authorization']})
        self.request(self.mobile, 'POST', '/append', 403, {}, dict(auth, Origin=OUTSIDE))
        self.request(self.mobile, 'POST', '/append', 403, {}, {'Authorization': auth['Authorization']})

    def test_offline_resources_and_paired_alternate_origin(self):
        for path in ['/', '/manage.js', '/manage.css']:
            raw, _ = self.request(self.admin, 'GET', path, 200)
            self.assertTrue(raw, path)
        for path in ['/', '/app.webmanifest', '/icon.png', '/phone.css', '/phone.js', '/entry.js',
                     '/entry.css', '/views.js', '/views.css', '/offline.js']:
            raw, _ = self.request(self.mobile, 'GET', path, 200)
            self.assertTrue(raw, path)
        auth = self.pair()
        # 模拟另一个已经授权的网页来源，连接仍只发向临时 TLS 回环监听器。
        alternate = f'https://{LOOP}:{self.admin.server_port}'
        self.app.config['trusted'].append(alternate)
        self.addCleanup(self.app.config['trusted'].remove, alternate)
        auth['Origin'] = alternate
        data, response = self.request(self.mobile, 'GET', '/snapshot', 200, headers=auth)
        self.assertEqual(response['Access-Control-Allow-Origin'], alternate)
        self.assertIn('state', data)
        csv = '品名,数量,单位,单价,金额\n圆管,3,根,10,30\n'.encode()
        result, _ = self.request(self.mobile, 'POST', '/read', 200, csv,
                                 {**auth, 'X-File-Name': quote('微信清单.csv')})
        self.assertEqual(result['rows'][1], ['圆管', '3', '根', '10', '30'])
        self.assertEqual(result['hash'], gateway.sha(csv))

    def test_certificate_and_one_time_pairing(self):
        with self.assertRaises(ssl.SSLCertVerificationError):
            self.request(self.mobile, 'GET', '/who', 200, context=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
        self.request(self.mobile, 'GET', '/who', 200)
        data = self.command('pair')
        self.assertRegex(data['pin'], r'^[0-9]{8}$')
        self.assertTrue(data['routes'][0]['qr'].startswith('data:image/png;base64,'))
        path = self.app.link + self.cert['identity'] + '.cer'
        self.request(self.certificate, 'GET', '/snapshot', 403)
        self.request(self.certificate, 'GET', '/' + self.cert['identity'] + '.cer', 403)
        body, headers = self.request(self.certificate, 'GET', path, 200)
        self.assertEqual(headers['Content-Type'], 'application/x-x509-ca-cert')
        self.assertEqual(body, self.der)
        self.assertEqual(data['certs'][0]['sha'], gateway.sha(body).upper())
        self.pair(data['pin'])
        self.request(self.certificate, 'GET', path, 403)
        self.request(self.mobile, 'POST', '/pair', 401, {'pin': data['pin']}, {'Origin': self.origin})

    def test_cancel_expiry_and_revoke(self):
        pin = self.command('pair')['pin']
        self.command('cancel')
        self.request(self.mobile, 'POST', '/pair', 401, {'pin': pin}, {'Origin': self.origin})
        pin = self.command('pair')['pin']
        self.app.expires = 0
        self.request(self.mobile, 'POST', '/pair', 401, {'pin': pin}, {'Origin': self.origin})
        first = self.pair()
        self.request(self.mobile, 'GET', '/snapshot', 200, headers=first)
        second = self.pair()
        self.request(self.mobile, 'GET', '/snapshot', 401, headers=first)
        self.request(self.mobile, 'GET', '/snapshot', 200, headers=second)
        self.assertFalse(self.command('revoke')['paired'])
        self.request(self.mobile, 'GET', '/snapshot', 401, headers=second)
        self.request(self.mobile, 'GET', '/asset/P42', 401, headers=second)

    def test_upload_preview_append_retry(self):
        auth = self.pair()
        before, _ = self.request(self.mobile, 'GET', '/snapshot', 200, headers=auth)
        self.assertEqual(before['seed']['records'], [{'id': 'Y42'}])
        self.assertEqual(self.request(self.mobile, 'GET', '/asset/P42', 200, headers=auth)[0], self.png)
        self.request(self.mobile, 'GET', '/asset/P00', 404, headers=auth)
        self.request(self.mobile, 'POST', '/upload', 400, self.png, {**auth, 'X-File-Name': 'draft.bin'})
        file_name = '收料凭证.png'
        upload, _ = self.request(self.mobile, 'POST', '/upload', 200, self.png,
                                 {**auth, 'X-File-Name': quote(file_name)})
        self.assertEqual(upload, dict(hash=gateway.sha(self.png), size=len(self.png)))
        file_id = 'F' + 'B'*32
        record = dict(id='R'+'A'*32, date='2026-12-01', project='示例', kind='进货',
                      items=[dict(name='钢管', qty=3, price=12.50)],
                      attach=[dict(id=file_id, name=file_name, **upload)])
        first, _ = self.request(self.mobile, 'POST', '/append', 200, {'record': record}, auth)
        self.assertFalse(first['duplicate'])
        self.assertNotIn('warning', first)
        retry, _ = self.request(self.mobile, 'POST', '/append', 200, {'record': record}, auth)
        self.assertTrue(retry['duplicate'])
        self.assertEqual(first['version'], retry['version'])
        self.request(self.mobile, 'POST', '/append', 409, {'record': dict(record, title='修改单')}, auth)
        v = first['version']
        self.assertEqual(v, before['version'] + 2)  # 入库，然后独立登记原件路径
        after, _ = self.request(self.mobile, 'GET', '/snapshot', 200, headers=auth)
        self.assertEqual(after['state']['records'][0]['amount'], 37.5)
        copy = after['state']['records'][0]['attach'][0]['archivePath']
        self.assertTrue(copy.startswith('单据原件/2026年/12月/2026-12-01_示例_收料凭证_'))
        self.assertEqual((self.base / copy).read_bytes(), self.png)
        short, _ = self.request(self.mobile, 'GET', f'/snapshot?v={v}', 200, headers=auth)
        self.assertNotIn('state', short)
        self.assertNotIn('seed', short)
        self.assertEqual(short['version'], v)
        original, _ = self.request(self.mobile, 'GET', '/asset/' + file_id, 200, headers=auth)
        self.assertEqual(original, self.png)
        for key in ('P42', file_id):
            preview, mime = self.request(self.mobile, 'GET', '/asset/' + key + '?preview=1', 200, headers=auth)
            self.assertEqual(mime['Content-Type'], 'image/jpeg')
            with Image.open(BytesIO(preview)) as im:
                self.assertLessEqual(max(im.size), 1250)
                im.verify()
        self.assertEqual(list((self.root / '进货单').rglob('*.png')), [])
        self.assertIn('归入原 Excel',first['bookStatus'])


if __name__ == '__main__':
    unittest.main()
