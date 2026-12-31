"""iPhone 专用服务。桌面管理端只在回环地址，手机端只绑定配置中明确批准的私网地址。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, unquote, parse_qs
from pathlib import Path
from datetime import date, datetime, timedelta
from hashlib import sha256
from io import BytesIO
import ipaddress, json, secrets, shutil, socket, ssl, sys, threading, time, webbrowser
import pocket_keys as keys
import pocket_store as store
import server as desktop
from ledger import Ledger, InvalidLedger, Conflict, encode
from ledger_backup import _atomic_text

BASE = Path(__file__).resolve().parent
PAGES = BASE/'pocket'
HOME = BASE/'手机连接'
ADMIN, TLS, INSTALL = 18727,18728,18729
LOOP = '127.0.0.1'
LOCAL = f'http://{LOOP}:{ADMIN}'
M = 1024*1024
TYPES = {'html':'text/html; charset=utf-8', 'js':'text/javascript; charset=utf-8', 'css':'text/css',
         'webmanifest':'application/manifest+json','png':'image/png'}
STATIC={'index.html','entry.css','entry.js','views.css','views.js','phone.js','phone.css','offline.js','icon.png','app.webmanifest'}
ALLOWED = [ipaddress.ip_network(x) for x in ('10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','100.64.0.0/10')]


def sha(data):
    return sha256(data).hexdigest()


def valid_host(host):
    return any(ipaddress.ip_address(host) in x for x in ALLOWED)


class Host:
    def __init__(self,book,home=HOME):
        self.book, self.home = book,home
        home.mkdir(parents=True,exist_ok=True)
        self.path=home/'手机设置.json'
        self.lock=threading.RLock()
        self.servers={}
        self.config=json.loads(self.path.read_text('utf-8')) if self.path.exists() else dict(
            code=secrets.token_hex(16), secret='', paired='', routes={}, trusted=[], enabled=False)
        self.save()
        self.pin=self.link=''
        self.expires=0
        self.attempts=0
        self.alerts=[]
        self.preview=threading.BoundedSemaphore(3)
    def save(self):
        _atomic_text(self.path,encode(self.config))
    def routes(self):
        return ['https://'+h+':'+str(TLS) for h in self.config['routes']]
    def enable(self,addresses,renew=False):
        """只能由本机命令行批准网卡，不能从手机或网页请求指定监听地址。"""
        if not addresses or len(addresses)>2:
            raise ValueError('未找到可用的局域网或私人组网地址。')
        routes={}
        for address in addresses:
            net=ipaddress.ip_interface(address)
            addr=str(net.ip)
            if not valid_host(addr) or not any(net.network.subnet_of(s) for s in ALLOWED):
                raise ValueError('只能使用专用内网。')
            routes[addr]={'net':str(net.network)}
        with self.lock:
            cert=None
            for addr,route in routes.items():
                old=self.config['routes'].get(addr,{}).get('tls')
                if renew or not old or date.fromisoformat(old['expires'])<date.today()+timedelta(days=2):
                    if not cert:
                        cert=keys.make_tls(self.home,list(routes))
                    old=cert
                route['tls']=old
            self.config['routes']=routes
            self.config['trusted']=list(dict.fromkeys(self.routes()+self.config['trusted']))[:12]
            self.config['enabled']=True
            self.save()
    def refresh(self):
        with self.lock:
            routes=self.config['routes'] if self.config['enabled'] else {}
            self.alerts=[]
            for addr in list(self.servers):
                if addr not in routes:
                    for listener in self.servers.pop(addr):
                        listener.shutdown()
                        listener.server_close()
            for addr,route in routes.items():
                if addr in self.servers:
                    continue
                items=[]
                try:
                    ctx=keys.context(self.home,route['tls'])
                    items.append(listen(self,addr,TLS,'mobile',route['net'],ctx))
                    items.append(listen(self,addr,INSTALL,'certificate',route['net']))
                    self.servers[addr]=items
                except Exception as exc:
                    for listener in items:
                        listener.shutdown()
                        listener.server_close()
                    self.alerts.append(addr+' 暂未连接，检查 Wi-Fi 或私人网络。'+type(exc).__name__)
    def valid_pin(self):
        return self.expires>time.monotonic() and self.attempts<6 and bool(self.pin)
    def register(self,pin):
        with self.lock:
            if not self.valid_pin():return
            self.attempts+=1
            if not secrets.compare_digest(self.pin.encode(),str(pin).encode()):return
            token=secrets.token_urlsafe(40)
            self.config.update(secret=sha(token.encode()),paired=datetime.now().isoformat(' ',timespec='minutes'))
            self.save()
            self.expires=0
            return dict(token=token,code=self.config['code'],routes=self.routes())
    def command(self,action):
        if action in ('on','off','renew'):
            with self.lock:
                self.config['enabled']=action=='on'
                self.expires=0
                self.save()
            self.refresh()
            if action=='renew':
                self.enable([h+'/'+v['net'].split('/')[-1] for h,v in self.config['routes'].items()],True)
                self.refresh()
        with self.lock:
            if action=='revoke':
                self.config.update(secret='',paired='')
                self.save()
                self.expires=0
            if action=='pair':
                self.pin=f'{secrets.randbelow(10**8):08d}'
                self.link='/'+secrets.token_urlsafe(24)+'/'
                self.expires=time.monotonic()+600
                self.attempts=0
            if action=='cancel':self.expires=0
            result=dict(enabled=self.config['enabled'],paired=self.config['paired'],
                        alerts=self.alerts,routes=[],certs=[],pin='',remaining=0)
            for host,entry in self.config['routes'].items():
                url=f'https://{host}:{TLS}/'
                result['routes'].append(dict(host=host,url=url,live=host in self.servers,
                    qr=keys.qr(url) if self.valid_pin() else '',expires=entry['tls']['expires']))
            if self.valid_pin():
                result.update(pin=self.pin,remaining=int(self.expires-time.monotonic()))
                first=next(iter(self.servers),None)
                if first:
                    certs={v['tls']['identity']:v['tls'] for v in self.config['routes'].values()}
                    for k,v in certs.items():
                        cert=(self.home/(k+'.cer')).read_bytes()
                        result['certs'].append(dict(name=v['name'],sha=sha(cert).upper(),
                            qr=keys.qr(f'http://{first}:{INSTALL}{self.link}{k}.cer')))
            return result


class Listener(ThreadingHTTPServer):
    daemon_threads=True
    allow_reuse_address=False
    request_queue_size=36
    def server_bind(self):
        if hasattr(socket,'SO_EXCLUSIVEADDRUSE'):
            self.socket.setsockopt(socket.SOL_SOCKET,socket.SO_EXCLUSIVEADDRUSE,1)
        super().server_bind()
    def verify_request(self,request,client_address):
        return ipaddress.ip_address(client_address[0]) in self.net
    def process_request(self,request,addr):
        if not self.slots.acquire(False):
            self.shutdown_request(request)
            return
        try:super().process_request(request,addr)
        except Exception:
            self.slots.release()
            raise
    def process_request_thread(self,request,addr):
        try:
            request.settimeout(12)
            if self.ctx:request=self.ctx.wrap_socket(request,server_side=True)
            request.settimeout(150)
            super().process_request_thread(request,addr)
        except (ssl.SSLError, OSError):request.close()
        finally:self.slots.release()


def listen(app,addr,port,mode,network,ctx=None):
    s=Listener((addr,port),Handler)
    s.app,s.mode,s.net,s.ctx=app,mode,ipaddress.ip_network(network),ctx
    s.slots=threading.BoundedSemaphore(24)
    threading.Thread(target=s.serve_forever,daemon=True).start()
    return s


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def origin(self):
        origin=self.headers.get('Origin')
        if self.server.mode=='admin':return origin==LOCAL
        return origin in self.server.app.config['trusted']
    def response(self,mime,size,status=200):
        self.send_response(status)
        self.send_header('Content-Length',str(size))
        self.send_header('Content-Type',mime)
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        if self.server.mode=='mobile' and self.origin():
            self.send_header('Access-Control-Allow-Origin',self.headers['Origin'])
            self.send_header('Access-Control-Allow-Methods','GET,POST,OPTIONS')
            self.send_header('Access-Control-Allow-Headers','Authorization, Content-Type, X-File-Name')
            self.send_header('Access-Control-Max-Age','600')
            self.send_header('Vary','Origin')
        self.send_header('Content-Security-Policy',"default-src 'self'; connect-src 'self' https:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        self.end_headers()
    def send(self,data,mime,status=200):
        self.response(mime,len(data),status)
        self.wfile.write(data)
    def msg(self,data,status=200):
        self.send(encode(data).encode(),'application/json; charset=utf-8',status)
    def deny(self,reason='无权访问',status=403):
        self.msg(dict(error=reason),status)
    def page(self,key):
        self.send((PAGES/key).read_bytes(),TYPES[key.rsplit('.',1)[-1]])
    def setup_request(self):
        self.host=self.server.app
        self.pathonly=urlsplit(self.path).path
        if self.headers.get('Host')!='%s:%s'%self.server.server_address:
            self.deny()
            return False
        if (self.command!='GET' or self.headers.get('Origin')) and not self.origin():
            self.deny()
            return False
        return True
    def do_OPTIONS(self):
        if self.setup_request() and self.server.mode=='mobile':
            self.response('text/plain',0,204)
    def do_POST(self):self.handle_route()
    def do_GET(self):self.handle_route()
    def handle_route(self):
        try:
            if not self.setup_request():return
            p=self.pathonly
            app=self.host
            get=self.command=='GET'
            if self.server.mode=='admin':
                if get and p in ('/','/manage.js','/manage.css'):
                    return self.page('manage.html' if p=='/' else p[1:])
                if not get and p in ('/status','/on','/off','/revoke','/pair','/cancel','/renew'):
                    return self.msg(app.command(p[1:]))
                return self.deny()
            if not app.config['enabled']:return self.deny()
            if self.server.mode=='certificate':
                if get and app.valid_pin():
                    for row in app.config['routes'].values():
                        name=row['tls']['identity']+'.cer'
                        if secrets.compare_digest(p.encode(),(app.link+name).encode()):
                            return self.send((app.home/name).read_bytes(),'application/x-x509-ca-cert')
                return self.deny('请在电脑重新生成配对码。')
            if get and p=='/':return self.page('index.html')
            if get and p[1:] in STATIC:return self.page(p[1:])
            if get and p=='/who':return self.msg(dict(code=app.config['code']))
            if not get and p=='/pair':
                r=app.register(json.loads(self.body(1024))['pin'])
                return self.msg(r) if r else self.deny('配对码错误或过期，请在电脑上重新生成。',401)
            auth=self.headers.get('Authorization','')
            if not auth.startswith('Bearer ') or not secrets.compare_digest(sha(auth[7:].encode()),app.config['secret']):
                return self.deny('请重新配对，手机中的单据仍保留。',401)
            book=app.book
            if get and p=='/snapshot':
                v=parse_qs(urlsplit(self.path).query).get('v',[None])[0]
                return self.msg({**store.snapshot(book,v),'routes':app.routes()})
            if get and p.startswith('/asset/'):
                item=store.file(book,p[7:])
                if not item:return self.deny('没有找到此原件。',404)
                path,name=item
                mime=desktop.PICTURES.get(Path(name).suffix.lower(),{'pdf':'application/pdf'}.get(name.rsplit('.',1)[-1].lower(),'application/octet-stream'))
                if 'preview=1' in self.path and mime.startswith('image/'):
                    try:
                        from PIL import Image, ImageOps
                        with app.preview,Image.open(path) as image:
                            if image.width*image.height<=50000000:
                                image.draft('RGB',(1250,1250))
                                image.thumbnail((1250,1250))
                                buf=BytesIO()
                                ImageOps.exif_transpose(image).convert('RGB').save(buf,'JPEG',quality=82)
                                return self.send(buf.getvalue(),'image/jpeg')
                    except (OSError,ValueError):pass
                with path.open('rb') as f:
                    self.response(mime,path.stat().st_size)
                    return shutil.copyfileobj(f,self.wfile,M)
            if not get and p in ('/upload','/read'):
                name=unquote(self.headers.get('X-File-Name',''))
                suffix=Path(name).suffix.lower().lstrip('.')
                if suffix not in store.EXTENSIONS:return self.deny('暂不支持该文件。',400)
                limit=(210 if suffix=='xlsx' else 20)*M
                if p=='/upload':
                    return self.msg(book.upload(self.rfile,self.length(limit)))
                raw=self.body(limit)
                with desktop.LOCK:
                    r=desktop.read_file(name,raw)
                    if r['type']=='image':r['takenAt']=desktop.receipt_archive.photo_time(raw)
                    return self.msg(r)
            if not get and p=='/append':
                r=store.append(book,json.loads(self.body(3*M)))
                if not r.get('deleted'):
                    try:
                        import habit_archive
                        saved=habit_archive.sync(book,[r['id']])
                        if saved['errors']:r['warning']=r.get('warning','')+'照片已经入库，分类副本需要在电脑上重试。'
                    except Exception:
                        r['warning']=r.get('warning','')+'已入库，请在电脑数据管理补存分类照片。'
                if not r.get('deleted'):
                    try:
                        import excel_books
                        entry=next((x for x in book.snapshot()['state']['records'] if x['id']==r['id']),None)
                        if entry:
                            hint=excel_books.after_save(book,entry,[a['id'] for a in entry['attach'] if a.get('img')])
                            if hint:r['bookStatus']=hint
                    except Exception:
                        r['warning']=r.get('warning','')+'照片已入库，原表请在电脑业务详情核对。'
                return self.msg(r)
            self.deny('未找到手机操作。',404)
        except (BrokenPipeError,ConnectionError,TimeoutError):pass
        except Conflict as exc:self.deny(str(exc),409)
        except (InvalidLedger,desktop.InvalidFile) as exc:self.deny(str(exc),400)
        except (KeyError,ValueError,TypeError):self.deny('格式有误，请检查单据及附件。',400)
        except Exception as exc:
            print('手机请求失败',type(exc).__name__,flush=True)
            self.deny('电脑处理失败，请检查 E 盘或重新启动手机同步。',500)
    def length(self,limit):
        n=int(self.headers.get('Content-Length','0'))
        if not 0<n<=limit:raise InvalidLedger('资料为空或超出单次限制。')
        return n
    def body(self,limit):
        n=self.length(limit)
        data=self.rfile.read(n)
        if len(data)!=n:raise InvalidLedger('传输中断，请重新发送。')
        return data


def run():
    if '--configure' in sys.argv:
        a=Host(None)
        a.enable(sys.argv[sys.argv.index('--configure')+1:])
        return
    try:admin=Listener((LOOP,ADMIN),Handler)
    except OSError:
        if '--open' in sys.argv:webbrowser.open(LOCAL)
        return
    app=Host(Ledger(BASE))
    admin.app,admin.mode,admin.net,admin.ctx=app,'admin',ipaddress.ip_network('127.0.0.1/32'),None
    admin.slots=threading.BoundedSemaphore(12)
    app.refresh()
    def tick():
        while True:
            time.sleep(30)
            try:
                if app.path.exists() and app.path.stat().st_mtime_ns!=app.stamp:
                    new=json.loads(app.path.read_text('utf-8'))
                    if new!=app.config:
                        for listeners in list(app.servers.values()):
                            for s in listeners:s.shutdown();s.server_close()
                        app.servers.clear()
                        app.config=new
                    app.stamp=app.path.stat().st_mtime_ns
                app.refresh()
            except Exception as exc:print(type(exc).__name__,flush=True)
    app.stamp=app.path.stat().st_mtime_ns
    threading.Thread(target=tick,daemon=True).start()
    threading.Thread(target=app.book.backup_loop,daemon=True).start()
    if '--open' in sys.argv:webbrowser.open(LOCAL)
    admin.serve_forever()

if __name__=='__main__':run()
