"""只在本机生成专用信任锚。根私钥从不写盘，服务器私钥用 Windows 当前用户的 DPAPI 保护。"""
from pathlib import Path
import sys, os, ctypes, ssl, secrets, ipaddress, base64, io
from datetime import datetime, timezone, timedelta
from hashlib import sha256
from tempfile import NamedTemporaryFile
from ledger_backup import _atomic_text
BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE / '手机组件'))
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
import qrcode


class Data(ctypes.Structure):
    _fields_ = [('size', ctypes.c_uint32), ('ptr', ctypes.c_void_p)]


def wrap(data, decrypt=False):
    buf = ctypes.create_string_buffer(data)
    inp, out = Data(len(data), ctypes.addressof(buf)), Data()
    fn = ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    if not fn(ctypes.byref(inp), None, None, None, None, 1, ctypes.byref(out)):
        raise ctypes.WinError()
    try:
        return ctypes.string_at(out.ptr, out.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(out.ptr))


def make_tls(folder, addresses):
    """每组地址各签一张专用证书，只允许作为 TLS 服务端。"""
    ca_key = ec.generate_private_key(ec.SECP256R1())
    key = ec.generate_private_key(ec.SECP256R1())
    now = datetime.now(timezone.utc)
    def name(cn):
        return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
    issuer = name('SWB iPhone ' + secrets.token_hex(5).upper())
    def cert(k, ca=False):
        builder = (x509.CertificateBuilder()
            .subject_name(issuer if ca else name('SWB Workspace')).issuer_name(issuer)
            .public_key(k.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(days=1))
            .not_valid_after(now + timedelta(days=400 if ca else 390))
            .add_extension(x509.BasicConstraints(ca=ca, path_length=0 if ca else None), critical=True)
            .add_extension(x509.KeyUsage(not ca, False, False, False, False, ca, ca, False, False), critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(k.public_key()), False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), False))
        if not ca:
            builder = builder.add_extension(x509.SubjectAlternativeName(
                [x509.IPAddress(ipaddress.ip_address(i)) for i in addresses]), False)
            builder = builder.add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),False)
        return builder.sign(ca_key, hashes.SHA256())
    ca, leaf = cert(ca_key,True), cert(key)
    del ca_key
    password = secrets.token_bytes(32).hex().encode()
    pem = leaf.public_bytes(ser.Encoding.PEM) + key.private_bytes(
        ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.BestAvailableEncryption(password))
    identity = secrets.token_hex(10)
    _atomic_text(folder/(identity+'.pem'), pem.decode('ascii'))
    (folder/(identity+'.cer')).write_bytes(ca.public_bytes(ser.Encoding.DER))
    return {'identity':identity, 'name':issuer.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value,
            'password':base64.b64encode(wrap(password)).decode(),
            'expires':leaf.not_valid_after_utc.date().isoformat()}


def context(folder, info):
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(folder/(info['identity']+'.pem'),
                        password=wrap(base64.b64decode(info['password']),True))
    return ctx


def qr(value):
    buf = io.BytesIO()
    qrcode.make(value, box_size=6, border=3).save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
