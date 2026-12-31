"""发货现场照识别。仅从当前原图读取，不查文件名、旧项目或历史台账。"""
import base64
from datetime import date
from io import BytesIO
import re
import unicodedata

from PIL import Image, ImageOps

_DAY = re.compile(r'(?<!\d)(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?(?!\d)')
_PLATE = re.compile(r'([京沪津渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-HJ-NP-Z])[·•.一-]?([A-HJ-NP-Z0-9]{5,6})')
_EXCLUDE = re.compile('来料|到货|收货|采购|供应商|进货|卸货|入库|退回|提货单|送货单|发货单|销售单|单据日期|单号|签收|合计|单价|数量|金额|规格|重量|微信|群聊|撤回|聊天|点击查看|昨天|前天|截图|补拍|核查|送满|回空')
_NON_PROJECT = re.compile('江铃|凯运|福田|江淮|解放|东风|跃进|重汽|五菱|长安汽车|制造|货车|水印|天气|相机|文字|时间|日期|拍摄|星期|上午|下午|位置|工作记录|现场照|车辆|车牌|发货|装车|未知|待定|未命名|编辑|打卡|打卡地点|待核|现场记录|运输|点击|保存|打印|删除|取消')


def _norm(s):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', s)).upper()


def _plate(s):
    hit = _PLATE.fullmatch(_norm(s))
    return hit[1]+'·'+hit[2] if hit and any(c.isdigit() for c in hit[2]) else ''


def _days(s):
    result = set()
    for hit in _DAY.finditer(unicodedata.normalize('NFKC',s)):
        try:
            result.add(date(*map(int,hit.groups())).isoformat())
        except ValueError:
            result.add('')
    return result


def _tag(s):
    tag = re.sub(r'^(?:项目名称|项目|工地|货主|客户)[:：]', '', _norm(s))
    if re.fullmatch(r'[\u4e00-\u9fff][\u4e00-\u9fffA-Z0-9（）()号\-]{1,23}',tag) and not _NON_PROJECT.search(tag):
        return tag
    return ''


def _below(mark,box):
    y,x,h,_,r = mark
    by,bx,bh,_,br = box
    return (0.5*h < by-y < 4*h and 0.4*h <= bh <= 2.5*h
            and min(br,r)>max(bx,x) and min(abs(x-bx),abs(r-br)) < 1.8*h)


def _colored(patch):
    # 需要原图中真实的牌照底色，排除打印的车号和聊天文本。
    small=patch.resize((64,32)).convert('RGB')
    count=0
    for r,g,b in small.getdata():
        if (b>85 and b>r*1.25 and b-r>38 or
            min(r,g)>106 and min(r,g)-b>46 or
            g>100 and g-max(r,b)>32):
            count+=1
    return count>=64*32*.16


def _local(patch,width,report,label):
    import receipt_ocr as ocr
    height=max(1,round(width*patch.height/patch.width))
    if height>1600:raise ValueError('局部区域异常')
    im=patch.resize((width,height),Image.Resampling.LANCZOS).convert('RGB')
    buf=BytesIO()
    im.save(buf,'JPEG',quality=91)
    report['crops'].append({'label':label,'data':'data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode()})
    with ocr._lock:
        return [s for _,s,confidence in ocr._predict(im) if confidence>=.88]


def review(data,layout,text,fields):
    if (fields.get('kind') not in ('','发货') or fields.get('items') or fields.get('docNo')
            or fields.get('total') is not None or fields.get('partner') or _EXCLUDE.search(text)
            or len(text)>400 or len(layout)>32 or not getattr(layout,'image_size',None)):
        return
    plates=[box for box in layout if _plate(box[3])]
    dates=[box for box in layout if _days(box[3])]
    if not plates or not dates:return
    w,h=layout.image_size
    plates=[box for box in plates if box[0]>h*.25 and box[2]>h*.011 and box[4]-box[1]>1.1*box[2]]
    if not plates:return
    report=dict(summary='现场照复核',questions=[],checks=[],crops=[])
    questions=report['questions']
    scene={'date':'','project':'','plate':''}
    try:
        with Image.open(BytesIO(data)) as source:
            oriented=ImageOps.exif_transpose(source)
            if layout.angle:oriented=oriented.rotate(layout.angle,expand=True)

            def crop(l,t,r,b):
                return oriented.crop((int(max(0,l)*oriented.width/w),int(max(0,t)*oriented.height/h),
                                      int(min(w,r)*oriented.width/w),int(min(h,b)*oriented.height/h)))

            y,x,d,s,x2=plates[0]
            if not _colored(crop(x,y-d/2,x2,y+d/2)):return
            local=_local(crop(x-d*.38,y-d*.88,x2+d*.38,y+d*.88),640,report,'车牌原图')
            if len(plates)==1 and {_plate(v) for v in local if _plate(v)}=={_plate(s)}:
                scene['plate']=_plate(s)
            mark=dates[0]
            y,x,d,s,x2=mark
            tags=[b for b in layout if _below(mark,b) and _tag(b[3])]
            l=min([x]+[b[1] for b in tags])
            r=max([x2]+[b[4] for b in tags])
            btm=max([y+d]+[b[0]+b[2]/2 for b in tags])
            patch=crop(l-.45*d,y-d,r+.45*d,btm+.45*d)
            local=_local(patch,820,report,'水印与项目标签')
            days=_days(text)
            if len(days)==1 and days==_days('\n'.join(local)):
                day=next(iter(days))
                if day and day<=date.today().isoformat():scene['date']=day
            if len(tags)==1 and {_tag(v) for v in local if _tag(v)}=={_tag(tags[0][3])}:
                scene['project']=_tag(tags[0][3])
    except Exception as exc:
        print('现场照片局部核对未完成',type(exc).__name__,flush=True)
        questions.append('局部图片未能复读，请对照原图确认该车是否发货。')
    if not scene['date']:questions.append('水印日期不明确、冲突或晚于今天，请核对实际发货日期。')
    if not scene['plate']:questions.append('车牌不唯一或放大读数有出入，请核对车牌。')
    if not scene['project']:questions.append('未核实水印下的项目标签，请确认项目和发货方向。')
    report['checks']=[name+scene[k] for name,k in (('水印 ','date'),('项目标签 ','project'),('车牌 ','plate')) if scene[k]]
    report['summary']=' · '.join(report['checks']) or '请按现场照核对'
    # 单独水印不是票面日期，车辆照片也不推断件数、价格、签收或吨位。
    fields.update(scenePhoto=scene,review=report,docDate='',kind='' if questions else '发货',
                  title=' · '.join(filter(None,(scene['project'],'装车现场照',scene['plate']))),
                  project=scene['project'],note=('车牌 '+scene['plate'] if scene['plate'] else ''),warnings=[])

