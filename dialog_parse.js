// Offline interpretation only. No persistence, network access, or system clock.
(function () {
  'use strict';
  const number = String.raw`\d+(?:\.\d+)?`;
  const unit = '千克|公斤|平方(?:米)?|立方(?:米)?|毫米|吨|kg|t|支|根|块|张|件|台|套|个|箱|包|桶|瓶|罐|捆|卷|米|车|批|袋|片|组|对|只|条|把|箱|方|盘';
  const change = '(?:修改为|更改为|改为|改成|换成|改到|设为|改|填|为|是|写|加上|补充|:)*';
  const re = s => new RegExp(s,'i');
  const paymentPattern='(已收款?|已付款?|已结算?|已?支付|付款|收款|付了|收了|预付)(?:金额)?'+change+
    '(?:微信|银行转账|现金|支付宝|承兑|转账)?[￥¥]?('+number+')(?![\\d.]|'+unit+')';
  const kg = (v,u) => /^(吨|t)$/i.test(u) ? +(v*1000).toFixed(5) : /^(公斤|千克|kg)$/i.test(u) ? v : undefined;
  const digits = '零一二三四五六七八九';
  function integer(s) {
    if (/^\d+$/.test(s)) return +s;
    s = s.replace(/两/g,'二').replace(/〇/g,'零');
    if (s.includes('十')) {
      const [a,b] = s.split('十');
      return (a ? digits.indexOf(a) : 1)*10 + (b ? digits.indexOf(b) : 0);
    }
    return +Array.from(s,c=>digits.indexOf(c)).join('');
  }
  function arithmetic(input) {
    const s = input.replace(/^(?:帮我)?(?:算一下|算算|计算|算)?/,'').replace(/(?:等于多少|是多少|=|\?)+$/,'')
      .replace(/加上?/g,'+').replace(/减去?/g,'-').replace(/乘以?|×/g,'*').replace(/除以?|÷/g,'/');
    if (s.length>160 || !/^[\d()+*/.\-]+$/.test(s) || !/[+*/]|[^-]-/.test(s) || /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s)) return;
    let i=0;
    function atom() {
      if (s[i]==='-' || s[i]==='+') return (s[i++]==='-'?-1:1)*atom();
      if (s[i]==='(') {
        i++;
        const value=sum();
        return s[i++]===')'?value:NaN;
      }
      const token=/^(?:\d+(?:\.\d+)?|\.\d+)/.exec(s.slice(i));
      if (!token) return NaN;
      i+=token[0].length;
      return +token[0];
    }
    function product() {
      let v=atom();
      while (s[i]==='*'||s[i]==='/') v=s[i++]==='*'?v*atom():v/atom();
      return v;
    }
    function sum() {
      let v=product();
      while (s[i]==='+'||s[i]==='-') v+= (s[i++]==='+'?1:-1)*product();
      return v;
    }
    const v=sum();
    return i===s.length && Number.isFinite(v) ? s+' = '+Number(v.toPrecision(14)) : '请检查算式和除数。';
  }
  const dayMs=86400000;
  const iso=ms=>new Date(ms).toISOString().slice(0,10);
  function dates(s,today,r) {
    const base=Date.parse(today+'T00:00:00Z');
    if (!Number.isFinite(base) || iso(base)!==today) {
      r.warnings.push('当前日期无效，请检查日期设置。');
      return s;
    }
    const [Y,M]=today.split('-').map(Number);
    const year=y=>({'今年':Y,'去年':Y-1,'前年':Y-2,'明年':Y+1}[y]||+y||Y);
    const ymd=(y,m,d)=>Date.UTC(y,m-1,d);
    const span=(a,b=a)=>[iso(a),iso(b)];
    const offsets={大前天:-3,前天:-2,昨天:-1,昨日:-1,昨晚:-1,今天:0,今日:0,今晚:0,明天:1,后天:2};
    const found={date:[],docDate:[],paidDate:[]}, bad=new Set(), q=r.intent==='query';
    const token=/大前天|前天|昨天|昨日|昨晚|今天|今日|今晚|明天|后天|(?:最近|近)\d+天|\d+天前|(?:上|本|这|下)(?:周|星期)[一二三四五六日天]?|(?:上上|上|本|这|下)个?月(?:\d{1,2}[日号])?|(?:\d{4}年|今年|去年|前年|明年)?\d{1,2}月(?:\d{1,2}[日号]?)?|(?<![\dA-Za-z])(?:\d{4}[-/.])?\d{1,2}[-/]\d{1,2}(?![\dA-Za-z/-])|(?<!\d)\d{4}\.\d{1,2}\.\d{1,2}(?!\d)|\d{4}年|今年|去年|前年|明年|(?<!\d)\d{1,2}[号日](?!楼|房|库|厂|门|车|线|机|工地|项目|区|仓|栋|管|钢)/g;
    let previousEnd=-1, range=false, implicit=false;
    s=s.replace(token,(t,i)=>{
      const before=s.slice(0,i), label=before.split(/[，,。;；\n]/).pop();
      const tail=s.slice(i+t.length);
      if (!q && /(?:剩下的?|余款|尾款)$/.test(label) && /^再?(?:付|收|结)/.test(tail)) return ' ';
      const key=re('(?:票面|票据|单据|原单|开票|开单|单子|单上|单面|票上)(?:上|的|写的|日期|时间)*'+change+'$').test(label)?'docDate':
        re('(?:收付|收款|付款|支付|结款)(?:的)?(?:日期|时间)'+change+'$').test(label) ||
        !/归档|实际日期/.test(label)&&re('^[,;]?(?:已|又|再|另外)?(?:用)?(?:微信|现金|支付宝|银行转账)?'+paymentPattern).test(tail)?'paidDate':'date';
      const error=msg=>{bad.add(key);r.warnings.push(msg);return ' ';};
      if (/月\d+$/.test(t) && re('^(?:'+unit+')').test(tail)) {
        error('月份与数量相邻，请补充明确的日期。');
        return t.slice(t.indexOf('月')+1);
      }
      const arr=found[key], linked=previousEnd>=0 && /^(?:到|至|~|—|-)$/.test(s.slice(previousEnd,i));
      previousEnd=i+t.length;
      if (linked) range=true;
      let pair, broad=false, omitted=false;
      if (t in offsets) pair=span(base+offsets[t]*dayMs);
      else if (/天前$/.test(t)||/近/.test(t)) {
        const n=+t.match(/\d+/)[0];
        if (n<1 || n>36500) return error('请核对天数。');
        broad=/近/.test(t);
        pair=broad?span(base-(n-1)*dayMs,base):span(base-n*dayMs);
      } else if (/周|星期/.test(t)) {
        const monday=base+(({'上':-7,'下':7}[t[0]]||0)-(new Date(base).getUTCDay()+6)%7)*dayMs;
        const n='一二三四五六日'.indexOf(t.slice(-1).replace('天','日'));
        broad=n<0;
        pair=broad?span(monday,monday+6*dayMs):span(monday+n*dayMs);
      } else if (/年$/.test(t)) {
        const y=year(t.replace(/^(\d+)年$/,'$1'));
        broad=true; pair=span(ymd(y,1,1),ymd(y,12,31));
      } else {
        const prior=linked && arr.length?arr[arr.length-1][0].split('-').map(Number):null;
        let y=prior?prior[0]:Y,m=prior?prior[1]:M,d;
        if (/^[上本这下]/.test(t)) {
          const start=new Date(ymd(Y,M+(t.startsWith('上上')?-2:({'上':-1,'下':1}[t[0]]||0)),1));
          y=start.getUTCFullYear();m=start.getUTCMonth()+1;d=t.match(/\d+/)?.[0];
        } else {
          const yy=t.match(/^(?:\d{4}(?=[年./-])|今年|去年|前年|明年)/)?.[0];
          if (yy) y=year(yy);
          else if (!prior) omitted=true;
          const parts=t.slice(yy?yy.length:0).match(/\d+/g)||[];
          if (/[月./-]/.test(t)) {m=+parts[0];d=parts[1];}
          else d=parts[0];
        }
        if (y<1000 || m<1 || m>12 || (d!=null && (+d<1 || +d>new Date(ymd(y,m+1,0)).getUTCDate()))) return error('“'+t+'”不是有效日期，请核对。');
        broad=d==null;
        pair=broad?span(ymd(y,m,1),ymd(y,m+1,0)):span(ymd(y,m,+d));
      }
      if (q && key!=='date') return error('当前按归档日期查询，请确认查询日期。');
      if (!q && broad) return error('“'+t+'”未指定具体哪一天，请补充日期。');
      if (omitted) implicit=true;
      arr.push(pair);
      return ' ';
    });
    for (const key of Object.keys(found)) {
      const spans=found[key];
      if (!spans.length || bad.has(key)) continue;
      let [a,b]=spans[0];
      if (q && range && spans.length===2) b=spans[1][1];
      else if (spans.some(([c,d])=>a!==c||b!==d)) {
        r.warnings.push(({date:'归档日期',docDate:'单据日期',paidDate:'收付日期'})[key]+'有多个不同值，请明确日期。'); continue;
      }
      if (a>b) r.warnings.push('起始日期晚于结束日期，请核对年份和日期。');
      else if (q) Object.assign(r.query,{from:a,to:b});
      else r.fields[key]=a;
    }
    if (implicit && (r.fields.date||r.fields.docDate||r.fields.paidDate||r.query.from)) r.warnings.push('日期省略了年份或月份，已按 '+today+' 所在的年或月补全，请核对。');
    return s.trim();
  }
  function category(s) {
    if (/退回|退货|退了/.test(s)) return '退回';
    if (/发货|出货|出库|送货|送到|发了|发给|发往|送给|发出|发到|送了|[发送][几多\d]|发的/.test(s) && !/进了|进货|采购|买了|来料|收到|入库/.test(s)) return '发货';
    if (/来料/.test(s)) return '来料';
    if (/焊材|焊条|焊丝|焊剂/.test(s)) return '焊材';
    if (/涂料|油漆|稀释剂|底漆|面漆/.test(s)) return '涂料';
    if (/气体|氧气|氩气|乙炔|二氧化碳/.test(s)) return '气体';
    if (/进了|进货|采购|买了|收到|入库|到货|进[几多\d]/.test(s)) return '进货';
    if (/其他/.test(s)) return '其他';
    return '';
  }
  function detail(s,r,hasDraft,draftKind) {
    const paint=(r.fields.kind||draftKind)==='涂料';
    const qty=re('(?:数量'+change+')?('+number+')('+unit+')');
    const price=re('(?:单价|每('+unit+'))'+change+'[￥¥]?('+number+')');
    const total=re('(?:总金额|合计|共计|总计|总价|金额|一共|总共|共)'+change+'[￥¥]?('+number+')(?![\\d.]|'+unit+')');
    const weight=re('(?:总重|重量|共重|重)'+change+'('+number+')(吨|公斤|千克|kg|t)?');
    let grandTotal;
    function values(segment,item) {
      const p=price.exec(segment),a=total.exec(segment),w=weight.exec(segment);
      const spec=/规格(?:型号)?(?:改成|改为|是|为|:)?([^,。;、\s]+)/.exec(segment);
      if (spec) item.spec=spec[1];
      if (w) item.weight=kg(+w[1],w[2]||'kg');
      if (a) {
        if (r.items.length>1 && /^(?:总金额|合计|共计|总计|总价|一共|总共|共)/.test(a[0])) grandTotal=+a[1];
        else item.amount=+a[1];
      }
      if (p) {
        const u=p[1];
        if(u&&!item.unit)r.priceUnit=u;
        if (paint && u && kg(1,u)!==1) {
          r.warnings.push('油漆请核对每公斤单价，未套用其他单位价格。');
        } else if (!paint && u && item.unit && u!==item.unit && (!kg(1,u)||kg(1,u)!==kg(1,item.unit))) {
          r.warnings.push('单价单位与数量单位不同，请手工核对单价。');
        } else item.price=+p[2];
      }
    }
    const index=s.match(/第([一二三四五六七八九十\d]+)[条行项]/);
    if (index || /(?:单价|数量|重量|总重|品名|规格|金额|明细|总价).{0,6}(?:改|换成)|^(?:请|帮我)?(?:改成|改为)\d/.test(s) ||
        hasDraft && /^(?:单价|每|数量|重量|总重|品名|规格|金额|总价|合计)/.test(s)) {
      const patch={};
      values(s,patch);
      const name=re('品名'+change+'([^,;。]+)').exec(s);
      if (name) patch.name=name[1];
      const n=re('(?:数量'+change+'|(?:^|第[一二三四五六七八九十\\d]+[条行项])(?:请|帮我)?(?:改成|改为))('+number+')('+unit+')?').exec(s);
      if (n) {
        patch.qty=+n[1];
        if (n[2]) patch.unit=n[2];
      }
      if (Object.keys(patch).length) {
        if (index) patch.index=integer(index[1])-1;
        r.patch=patch;
      }
      return;
    }
    const parts=s.replace(/(?:总重|重量|共重|重)(?:为|是|:)?\d+(?:\.\d+)?(?:吨|公斤|千克|kg|t)/gi,m=>' '+m+' ')
      .split(/[,;。 、\n]|(?:以及|还有|和|另加)(?=\d)/).filter(Boolean);
    let current;
    for (const part of parts) {
      const n=qty.exec(part);
      if (current && n && /^(?:总共|一共|合计|共计|总计|共)$/.test(part.slice(0,n.index))) {
        const rows=r.items.filter(item=>item.qty!=null);
        if (rows.some(item=>item.unit!==n[2]) || Math.abs(rows.reduce((sum,item)=>sum+item.qty,0)-n[1])>1e-7)
          r.warnings.push('汇总数量与明细未能对应，请核对数量和单位。');
        values(part.slice(n.index+n[0].length),current);
        continue;
      }
      if (n && !/(?:总重|重量|共重|重|单价|每|规格|第)(?:是|为|:)?$/.test(part.slice(0,n.index))) {
        const before=part.slice(0,n.index).split(/(?:发货|进货|送货|采购|发出|收到|买入|入库|来料|出库|送了|发|进|买|送)(?:了)?|[:、]/).pop().replace(/(?:数量|共|一共|有)$/,'');
        const after=part.slice(n.index+n[0].length).replace(/^的/,'').split(/每|单价|金额|合计|共计|总计|一共|总共|总价|规格|送到|发到|给|已付|已收/)[0];
        const name=after||before;
        current={qty:+n[1],unit:n[2]};
        if (name) current.name=name;
        const w=kg(current.qty,current.unit);
        if (w!=null) current.weight=w;
        r.items.push(current);
      }
      if (!current && (total.test(part)||price.test(part)||weight.test(part))) {
        current={};r.items.push(current);
      }
      if (current) values(part,current);
    }
    for (const item of r.items) if (item.qty!=null && item.price!=null) {
      const basis=paint?item.weight:item.qty;
      if(basis==null)continue;
      const amount=Math.round(basis*item.price*100+1e-8)/100;
      if (item.amount==null) item.amount=amount;
      else if (item.amount!==amount) r.warnings.push(paint?'明细金额与公斤数乘单价不符，请核对。':'明细金额与数量乘单价不符，请核对。');
    }
    if (grandTotal!=null) {
      if (r.items.some(item=>item.amount==null)) r.warnings.push('整单合计 '+grandTotal+' 元，明细缺价，请补齐后核对。');
      else if (Math.abs(r.items.reduce((sum,item)=>sum+item.amount,0)-grandTotal)>.005) r.warnings.push('整单合计 '+grandTotal+' 元与明细之和不符，请核对。');
    }
  }
  window.parseBusinessMessage=function(text,todayISO,projectNamesArray=[],hasDraft=false,draftKind='') {
    const query={from:'',to:'',kind:'',keyword:'',metric:'list'};
    const f={},r={intent:'unknown',fields:f,items:[],query,warnings:[]};
    let s=String(text||'').trim();
    const note=/(?:备注|附注|补充说明)(?:改成|改为|写上|写|加上|是|为)?[：:\s]*([\s\S]+)$/.exec(s);
    if (note && !/查|搜|找/.test(s.slice(0,note.index))) {
      f.note=note[1].trim();s=s.slice(0,note.index);
    }
    s=s.normalize('NFKC').replace(/\s+/g,' ').trim().replace(/[。!]+$/,'');
    const compact=s.replace(/\s/g,'').replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1');
    if (!f.note) {
      if (/^(?:请|帮我)?(?:确认|直接|立即)?(?:保存|入账|提交|存档|保存这单|保存草稿)(?:吧|一下)?$/.test(compact)) return {...r,intent:'save'};
      if (/^(?:重新|再|另|新)?(?:新建|新增|新开|开|建|记|开始)(?:一|新|个|一张|下一)?(?:笔|单|记录|单据|草稿)$/.test(compact)) return {...r,intent:'new'};
      if (/帮助|怎么用|能干什么|可以做什么|能做什么|怎么记|使用说明|^你好/.test(compact)) return {...r,intent:'help'};
      const answer=arithmetic(compact);
      if (answer) return {...r,intent:'calculate',answer};
      if (!/查|统计|汇总/.test(compact)&&/是谁|要不要|能不能|可不可以|(?:不|没|未|别|暂缓)(?:要|用|有|再)?(?:发货|进货|送货|付款|收款|记账|记单|修改)|发(?:给|了).{0,12}(?:消息|短信|微信|图片|照片)|(?:准备|打算|计划|可能|假如|如果|假设|比如说|预计|不要记|不要改)/.test(compact)) return r;
      if (/查|搜索|找找|找一下|帮我找|给我看|^看|看看|看下|看一下|多少|几次|几笔|几单|几吨|几张|哪些|统计|汇总|明细表|有没有|余额|还欠|未结|未付多少|吗[?]?$|\?$|(?:照片|图片|原图|发货记录|进货记录|明细|清单|流水)$/.test(compact)) r.intent='query';
    }
    // 先统一“80元/支”“80元一支”和“一支80元”，避免把单价当成另一行数量。
    s=compact.replace(/(\d)块钱/g,'$1元')
      .replace(new RegExp('('+number+')元(?:/|每|一)('+unit+')','gi'),'每$2$1元')
      .replace(new RegExp('一('+unit+')(?=[￥¥]?'+number+'元)','gi'),'每$1')
      .replace(/([零〇一二两三四五六七八九十]+)(?=年|月|号(?!楼|房|库|厂|门|车|线|机|工地|项目|区|仓|栋|管|钢)|日|吨|支|件|箱|桶|袋|公斤|根|张|瓶|块|套|包|车|个|元)/g,(_,v,i,src)=>{
        if (v.length>1 && /(?:给|客户|收货人|供应商)[一-龥]+$/.test(src.slice(0,i)) && !v.includes('十')) return v.slice(0,-1)+integer(v.slice(-1));
        return integer(v);
      })
      .replace(/(\d+(?:\.\d+)?)(万|千)(?=元|块钱|[,;。]|$)/g,(_,v,u)=>Number((v*(u==='万'?10000:1000)).toFixed(5)));
    if (r.intent!=='query' && /\d[万千百](?:\d|[零一二三四五六七八九十])/.test(s)) {
      r.warnings.push('金额或数量使用了混合数字，请用完整数字填写。');
      return r;
    }
    const no=re('(?:单据编号|原单号|单号|票号|单据号)'+change+'([A-Z0-9][A-Z0-9_./-]*)').exec(s);
    if (no && r.intent!=='query') {f.docNo=no[1];s=s.replace(no[0],',');}
    s=dates(s,todayISO,r).replace(/ /g,'');
    const kind=category(s);
    const projects=projectNamesArray.filter(p=>p&&s.includes(p)).sort((a,b)=>b.length-a.length);
    if (r.intent==='query') {
      query.kind=kind;
      query.metric=/照片|图片|相片|原图|拍照/.test(s)?'photos':/余额|还欠|未结|未付|未收|欠款/.test(s)?'balance':
        /几次|几笔|几单|几张|多少(?:次|单|笔|张)|次数|笔数/.test(s)?'count':
        /吨|重量|公斤|多重|千克/.test(s)?'weight':/金额|多少钱|多少|合计|总计|总价|总额|汇总/.test(s)?'amount':'list';
      query.keyword=projects[0]||s.replace(/麻烦|帮我|给我|请问|一下|请|查找|查询|查看|查|搜索|找找|找|看看|看下|看|统计|汇总|哪些|有没有|项目|往来单位|几次|几单|几笔|几张|几吨|多少(?:钱|次|吨|公斤|笔|单|张)?|总计|合计|一共|总共|金额|总额|总价|次数|笔数|照片|图片|相片|原图|重量|明细表?|记录|单据|清单|流水|余额|还欠|欠款|未结|未付|未收|采购|入库|出库|进货单?|发货单?|送货单?|来料|退回|发出|送到|收到|发给|进了?|发了?|送了?|给|的|有|是|了|吗|[?,;。]/g,' ')
        .replace(kind,' ').trim().replace(/^(从|到|至|~|—|-)+/,'').trim().replace(/\s+/g,' ');
      if (!projects.length) query.keyword=query.keyword.replace(/^你(?: |$)/,'').replace(/(?:^| )货$/,'').replace(/^款$/,'').trim();
      return r;
    }
    if (kind) f.kind=kind;
    const action='(?=[,;。]|$|发货|进货|发了|送了|买了|采购|收到|实际|单据日期|归档日期|项目|客户|每|单价|已付|已收|发\\d|送\\d|'+number+'(?:'+unit+'))';
    const project=re('(?:项目名称|项目|工程名称|工地名称)'+change+'([^,;。]+?)'+action).exec(s);
    const destination=re('(?:送到|发到|发往|运到|送往|拉到)([^,;。]+?)(?:的|去了|去)?'+action).exec(s);
    const p=project?.[1]||destination?.[1];
    if (p) {f.project=p;s=s.replace((project||destination)[0],',');}
    const who=re('(?:往来单位|客户|供应商|收货人|发给|送给|给)'+change+'([^,;。]+?)'+action).exec(s)||
      /这(?:一)?(?:张)?(?:单子?|笔|单据)是([^,;。]+?)的(?:[,;。]|$)/.exec(s);
    if (who && !/^\d|^(?:实际|刚刚|刚|才|已经|已)?(?:收到|送到|送来|到货|发出|发货|进货|采购|开票|开|付款|收款|归档|登记|录入)$/.test(who[1])) {f.partner=who[1];s=s.replace(who[0],',');}
    if (!f.project) {
      const known=projects.find(name=>s.includes(name) || name===f.partner);
      if (known) {f.project=known;s=s.replace(known,',');}
    }
    const title=re('(?:摘要|标题)'+change+'([^,;。]+)').exec(s);
    if (title) {f.title=title[1];s=s.replace(title[0],',');}
    const method=s.match(/现结|月结|预付|分期|完工结算/), channel=s.match(/微信|银行转账|现金|支付宝|承兑|转账/);
    if (method) f.method=method[0];
    if (channel) f.payment=channel[0]==='转账'?'银行转账':channel[0];
    // 表单的已结金额是累计值。单次追加、多个收付金额均不能直接覆盖它。
    const paid=new RegExp(paymentPattern,'gi');
    const payments=[...s.matchAll(paid)];
    const payable=/应付|已付|付了|预付/.test(s)||payments.some(m=>/付/.test(m[1]));
    const receivable=/应收|已收款/.test(s)||payments.some(m=>/收/.test(m[1]));
    if (payments.length>1 || payable&&receivable || payments.some(m=>/(?:追加|又|再|另|这次|本次)[^,;。]{0,6}$/.test(s.slice(0,m.index)))) {
      delete f.paidDate;
      r.warnings.push('请确认收付方向，并单独提供累计已结金额。');
    } else {
      if (payments.length) f.paid=+payments[0][2];
      if (payable) f.direction='应付';
      else if (receivable) f.direction='应收';
    }
    s=s.replace(paid,',');
    detail(s,r,hasDraft,draftKind);
    if (Object.keys(f).length||r.items.length||r.patch||r.warnings.length) r.intent='entry';
    return r;
  };
})();
