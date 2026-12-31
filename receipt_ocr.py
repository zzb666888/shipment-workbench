"""离线票据识别。按文字框方向、票头和合计栏确定阅读方向；原图始终不写回。"""
from pathlib import Path
import re
import sys
import threading
from statistics import median

COMPONENTS = Path(__file__).resolve().parent / '识别组件'
if COMPONENTS.is_dir() and str(COMPONENTS) not in sys.path:
    sys.path.insert(0, str(COMPONENTS))
_engine = _legacy = None
_failed = False
_lock = threading.RLock()


def register_heif():
    import pillow_heif
    pillow_heif.register_heif_opener(thumbnails=False, depth_images=False)


def _predict(image):
    global _engine, _legacy, _failed
    if not _failed:
        try:
            if _engine is None:
                root = COMPONENTS / 'rapidocr' / 'models'
                models = {'Det':'PP-OCRv6_det_small.onnx', 'Rec':'PP-OCRv6_rec_small.onnx',
                          'Cls':'ch_ppocr_mobile_v2.0_cls_mobile.onnx'}
                if not all((root / name).is_file() for name in models.values()):
                    raise FileNotFoundError('缺少 OCRv6 本地模型')
                from rapidocr import RapidOCR
                _engine = RapidOCR(params={
                    **{k+'.model_path':str(root / name) for k,name in models.items()},
                    'Global.log_level':'error', 'Global.max_side_len':2304,
                    'Det.limit_side_len':1472, 'Det.limit_type':'max',
                    'Det.max_candidates':900, 'EngineConfig.onnxruntime.intra_op_num_threads':4,
                    'EngineConfig.onnxruntime.inter_op_num_threads':1,
                })
            result = _engine(image)
            if result.boxes is None:
                return []
            return list(zip(result.boxes, result.txts, result.scores))
        except Exception as e:
            # 内存紧张时不要再叠加一套推理引擎。保留下一张重新加载主模型的机会。
            if isinstance(e, MemoryError) or re.search(r'out of memory|bad_alloc|failed to allocate|unable to allocate', str(e), re.I):
                _engine = None
                raise MemoryError('本机内存暂时不足，请稍后重试。') from e
            _engine = None
            _failed = True
            print('OCRv6 暂不可用，切换本机备用识别。',type(e).__name__,str(e)[:130],flush=True)
    if _legacy is None:
        from rapidocr_onnxruntime import RapidOCR
        _legacy = RapidOCR(det_model_path=None, det_limit_side_len=1440,
                           det_limit_type='max', det_max_candidates=600)
    import numpy as np
    result, _ = _legacy(np.asarray(image)[:,:,::-1].copy())
    return [(box,s,float(score)) for box,s,score in result or []]


def _bounds(hits):
    for pts,word,conf in hits:
        xs,ys=zip(*pts)
        yield float(min(xs)),float(min(ys)),float(max(xs)),float(max(ys)),str(word),float(conf)


def _angle(hits,w,h):
    """分类器已纠正字块，表格仍须整页纠偏。中文票头在上、合计在下，列名从左向右。"""
    vertical = horizontal = 0
    boxes = list(_bounds(hits))
    for l,t,r,b,s,c in boxes:
        dx,dy = r-l,b-t
        if len(s)<2:continue
        if dy>dx*1.35:vertical+=min(12,len(s))*c
        if dx>dy*1.35:horizontal+=min(12,len(s))*c
    sideways = vertical>horizontal*1.35 and vertical>=5
    score = 0
    names,nums=[],[]
    for l,t,r,b,s,c in boxes:
        x,y = (l+r)/(2*w),(t+b)/(2*h)
        if sideways:x,y=y,1-x
        if re.search('送货单|出库单|提货单|销售单|销售清单|采购单|客户名称|开单日期|购货单位|货物名称|品名|商品名称|气体名称|货品名称',s) and len(s)<32:
            score+=(.5-y)*c*3
        if re.search('^合计|^总计|签收人|经手人|^收货人|^收款账户|以下空白|警示|^理货员',s):
            score+=(y-.5)*c*2
        if re.fullmatch('货物名称|品名型号|品名|产品|商品名称|气体名称|货品名称|物资名称',s):
            names.append(x)
        if re.fullmatch('数量|重量|送满瓶数|单价|规格|金额|数量/重量|实际充装',s):
            nums.append(x)
    if names and nums:score+=(median(nums)-median(names))*8
    # 票头被裁去时，用出库联的免责声明相对牌号/产地的顺序判定方向。
    if sideways and not names:
        goods = [l for l,t,r,b,s,c in boxes if re.search('^理计$|^Q[23][0-9]{2}|^低合金板',s)]
        ends = [l for l,t,r,b,s,c in boxes if re.search('警示|理货员|提货人|制单人',s)]
        if len(goods)>2 and len(ends)>1:score+=8*(median(goods)-median(ends))/w
    if sideways:return 90 if score>=0 else 270
    return 180 if score<-.9 else 0


def _quality(hits):
    return sum((min(14,len(s))**.7 + 3*bool(re.search(r'日期|数量|金额|单价|规格|重量|合计|名称|品名|送货单|20\d\d[年./-]',s)))*
               max(0,float(conf)-.48)**1.5 for _,s,conf in hits)


def recognize(image,layout):
    from PIL import Image,ImageOps,ImageFilter
    from recognize import get_date, clean
    image.thumbnail((2304,2304))
    image=image.convert('RGB')
    if max(image.size)<920:
        ratio=min(2.5,1152/max(image.size))
        image=image.resize(tuple(round(k*ratio) for k in image.size),Image.Resampling.LANCZOS)
    notes=getattr(layout,'notes',[])
    extra=[]
    with _lock:
        hits=_predict(image)
        angle=_angle(hits,*image.size)
        uncertain=sum(float(c)<.8 for _,s,c in hits if len(s)>1)
        if angle:
            image=image.rotate(angle,expand=True)
            updated=_predict(image)
            if updated:
                # 旋转有助于分栏，但有时会损失原方向中已清楚读到的日期。
                def marked(parts):
                    dates={}
                    for _,s,c in parts:
                        if c<.88 or '日期' not in s:continue
                        day=get_date(clean(s),'',set())
                        if day:dates[day]=s
                    return dates
                a,b=marked(hits),marked(updated)
                if len(a)==1 and not b:
                    extra.extend(a.values())
                    notes.append('原方向可读日期 '+next(iter(a))+'，请与票面核对。')
                elif a and b and a.keys()!=b.keys():
                    notes.append('两个方向的日期不一致，请核对 '+'、'.join(sorted(a.keys()|b.keys()))+'。')
                hits=updated
                notes.append('已按文字方向校正，请核对表格行列。')
        elif len(hits)<4 or uncertain>len(hits)*.25:
            # 仅对低质量页尝试对比度增强，择优整页使用，避免两遍结果重复计价。
            enhanced=ImageOps.autocontrast(image.convert('L'),cutoff=.6).filter(
                ImageFilter.UnsharpMask(radius=1.4,percent=110,threshold=4)).convert('RGB')
            updated=_predict(enhanced)
            if _quality(updated)>_quality(hits)*1.04:hits=updated
    if hasattr(layout,'notes'):
        layout.image_size=image.size
        layout.angle=angle
    if _failed:notes.append('使用本机备用识别，请核对原单。')
    if any(c<.8 and any(ch.isdigit() for ch in s) for _,s,c in hits):
        notes.append('部分数字清晰度不足，请逐项核对日期、单号、数量和金额。')
    if sum(1 for _,s,c in hits if c<.82 and len(s)>1)>=3:
        notes.append('存在辨识度较低的文字，请核对手写项目与品名。')
    rows=[]
    for l,t,r,b,s,c in _bounds(hits):
        y=(t+b)/2
        if layout is not None:layout.append([y,l,b-t,s,r])
        rows.append((y,l,b-t,s))
    lines=[]
    for y,x,h,s in sorted(rows):
        if not lines or y-center>.53*min(height,h):
            center,height=y,h
            lines.append([])
        lines[-1].append((x,s))
    return '\n'.join([*('\t'.join(s for _,s in sorted(line)) for line in lines),*extra])
