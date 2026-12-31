"""按需启动本机模型，只通过父子进程管道对话，不向网络发送问题。"""
import atexit
import json
from pathlib import Path
from queue import Empty, Queue
import shutil
import subprocess
import threading
import time

HOME = Path(__file__).resolve().parent / '本地助手'
NODE = shutil.which('node')
MODEL = HOME / 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'
_lock = threading.Lock()
_worker = _output = _timer = None
_backend = ''

def available():
    return bool(NODE and MODEL.is_file() and MODEL.stat().st_size == 2497281120 and
                (HOME/'assistant.mjs').is_file() and (HOME/'node_modules/node-llama-cpp').is_dir())

def stop():
    global _worker, _backend
    p, _worker, _backend = _worker, None, ''
    if p and p.poll() is None:
        p.terminate()
        try:p.wait(timeout=3)
        except subprocess.TimeoutExpired:p.kill()

def _read(p, output):
    try:
        for line in p.stdout:
            if line.startswith('SWB:'):
                output.put(json.loads(line[4:]))
    finally:output.put(None)

def _get(timeout):
    try: reply=_output.get(timeout=timeout)
    except Empty:
        stop()
        raise ValueError('模型响应超时，请缩短消息后重试。') from None
    if not reply or reply.get('error'):
        stop()
        raise ValueError('本机模型暂时未能回答，请检查可用内存并重试。')
    return reply

def _start(cpu):
    global _worker,_output,_backend
    _output=Queue()
    _worker=subprocess.Popen([NODE,'assistant.mjs']+(['--cpu'] if cpu else []),cwd=HOME,
        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),encoding='utf-8',errors='replace',
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=1)
    threading.Thread(target=_read,args=(_worker,_output),daemon=True).start()
    response=_get(100)
    if not response.get('ready'):raise ValueError('助手启动未完成。')
    _backend=response['engine']

def _release(timer):
    with _lock:
        if _timer is timer:stop()

def reply(data):
    global _timer
    if not available():raise ValueError('缺少本机模型或运行组件。')
    payload=json.loads(data)
    if not isinstance(payload,dict) or not isinstance(payload.get('message'),str) or not payload['message'].strip():
        raise ValueError('请输入消息。')
    if not _lock.acquire(timeout=1):raise ValueError('上一条回复仍在生成，请稍后再试。')
    try:
        if _timer:_timer.cancel()
        if not _worker or _worker.poll() is not None:
            try:_start(False)
            except (OSError,ValueError):
                stop()
                _start(True)
        _worker.stdin.write(json.dumps(payload,ensure_ascii=False)+'\n')
        _worker.stdin.flush()
        return _get(150)
    except OSError as exc:
        stop()
        raise ValueError('本机模型启动失败，请检查本机助手目录。') from exc
    finally:
        timer=threading.Timer(480,lambda:_release(timer))
        timer.daemon=True
        _timer=timer
        timer.start()
        _lock.release()

atexit.register(stop)
