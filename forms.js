'use strict';
function fileURL(id){
 return blobs.get(id)||'/api/ledger'+attachmentPath(id)
}
function download(u,name){let a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove()}
function saveBlob(v,name){let u=URL.createObjectURL(v);download(u,name);setTimeout(()=>URL.revokeObjectURL(u),30000)}
async function exportSheet(name,rows,widths=[]){
 if(http){
  let res=await fetch('/api/xlsx',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,rows,widths})});
  if(res.ok){saveBlob(await res.blob(),name+'.xlsx');return toast('Excel 已生成')}
  throw Error((await res.json()).error||'导出失败')
 }
 let txt=rows.map(r=>r.map(s=>{let t=String(s??'');if(typeof s==='string'&&/^\s*[=+\-@]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"'}).join(',')).join('\r\n');
 saveBlob(new Blob(['\ufeff'+txt],{type:'text/csv;charset=utf-8'}),name+'.csv');toast('已生成可用 Excel 打开的 CSV')
}
const exportLabel=()=>http?'导出 Excel':'导出 CSV';
function exportData(){
 if(page==='reports')return exportSheet('进发货工作台月度汇总'+filter,[reportHead,...periodList.filter(d=>d.startsWith(filter)).sort().map(t=>reportValues(metrics(t))),reportValues({...metrics(filter),d:'合计'})]);
 let a=sortRows().filter(r=>!selected.size||selected.has(r.id));
 if(!a.length)return toast('没有符合条件的记录');
 return exportSheet('进发货工作台业务台账'+now(),[['归档日期','记录号','类型','项目名称','图片线索','往来单位','业务摘要','已知金额','钢材部分吨数','单据日期','图片编号','备注','收付方向','结算方式','渠道','累计已结（元）','最近收付日','结算状态','未结余额（负数为超额）','核对状态','原单号','照片拍摄时间（本机）','原件归档路径（本机）'],...a.map(r=>[r.date,r.id,r.kind,r.project,r.guess,r.partner||'',r.title,r.amount,r.tons,r.docDate,r.photos.join(' '),r.note,r.direction,r.method,r.payment,r.paid,r.paidDate,paymentStatus(r),balance(r),issues.some(t=>t.record===r.id&&pending(t))?'待核对':r.local?'已确认':'已归档',r.docNo,uniq((r.attach||[]).map(p=>p.takenAt)).join('、'),(r.attach||[]).map(p=>p.archivePath).filter(Boolean).join('\n')])],[16,18,12,23,25,24,60,17,16,22,35,50])
}
function field(t,k,v='',type='text',extra=''){return `<label class="field">${t}<input name="${k}" type="${type}" value="${e(v)}" ${extra}></label>`}
const fval=k=>$('#editor [name="'+k+'"]')?.value.trim()||'';
const num=v=>v==null||String(v).trim()===''||!Number.isFinite(+v)?null:+v;
const validFormDate=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&!d.startsWith('0000')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const round=(v,p=2)=>Math.sign(v)*Math.round(Math.abs(v)*10**p+1e-8)/10**p;
const emptyLine=()=>({name:'',spec:'',qty:null,unit:'',weight:null,price:null,amount:null,note:''});
let files=[],editorToken=0,busyCount=0,formBill=false,docType='送货单',billPreview=null,formBase={},savedUrls=[];
const uid=p=>p+Date.now().toString(36).toUpperCase()+Math.random().toString(36).slice(2,5).toUpperCase();
const projectNames=()=>`<datalist id="pnames">${proj.map(p=>`<option value="${e(p.name)}">${e([p.person,p.place].filter(Boolean).join(' / '))}</option>`).join('')}</datalist>`;
function unitWeight(qty,unit){
 if(qty==null||!/^(吨|t|kg|公斤|千克)$/i.test(unit))return null;
 return round(qty*(/^(吨|t)$/i.test(unit)?1000:1),4)
}
// 涂料按总公斤数计价，包装单位一致且只有一种明确规格时才推算重量。
function paintWeight(item){
 const unit=(item.unit||'').trim(),direct=unitWeight(item.qty,unit);
 if(direct!=null||item.qty==null||!/^[组桶袋箱套包]$/.test(unit))return direct;
 const label=[item.name,item.spec,item.note].join(' ').normalize('NFKC');
 const packs=new Set();
 for(const m of label.matchAll(/(?<![\d.+-])(\d+(?:\.\d+)?)\s*(?:(?:kg|公斤|千克)?\s*\+\s*(\d+(?:\.\d+)?)\s*)?(?:kg|公斤|千克)\s*\/\s*([组桶袋箱套包])/gi)){
  if(m[3]!==unit)return null;
  packs.add(+m[1]+Number(m[2]||0))
 }
 const [kg]=packs;
 return packs.size===1&&kg>0?round(item.qty*kg,4):null
}
function lineAmount(item,paint){
 const basis=paint?item.weight:item.qty;
 return basis!=null&&item.price!=null?round(basis*item.price):null
}
function lineRow(item){return renderLine(item,!formBill&&fval('kind')==='涂料')}
function renderLine(item,paint){
 const estimated=paint?paintWeight(item):unitWeight(item.qty,item.unit);
 if(paint){
  item={...item,weight:item.weight??estimated};
  // 保留原单明确金额，即便恰好与计算值相同。
  if(item.amount!=null)item.fixedAmount=true;
  else item.amount=lineAmount(item,true)
 }
 let autoWeight=!item.fixedWeight&&item.weight!=null&&item.weight===estimated;
 let autoAmount=!item.fixedAmount&&item.amount!=null&&item.amount===lineAmount(item,paint);
 return '<tr>'+itemFields.map((k,j)=>`<td><input data-f="${k}" ${k==='weight'&&autoWeight||k==='amount'&&autoAmount? 'data-auto="1"':k==='weight'&&item.fixedWeight||k==='amount'&&item.fixedAmount?'data-fixed="1"':''} aria-label="${itemHeaders[j]}" ${['qty','weight','price','amount'].includes(k)?'type="number" step="any" min="0"':''} value="${e(item[k])}" placeholder="${j===0?'输入品名':j===3?'件':'—'}"></td>`).join('')+`<td>${btn('removeLine','','x','icon','','移除此行')}</td></tr>`
}
const directions=['未登记','应付','应收'],methods=['未指定','现结','月结','预付','分期','完工结算','其他'],channels=['未指定','微信','银行转账','现金','支付宝','承兑','混合','其他'];
function settlementFields(v){
 return `<details class="pay" ${v.direction&&v.direction!=='未登记'?'open':''}><summary>结算登记　<span>可选，登记应付或应收、方式和已结金额</span></summary><div class="formgrid">
 <label class="field">收付方向<select name="direction">${opt(directions,v.direction)}</select></label>
 <label class="field">结算方式<select name="method">${opt(methods,v.method)}</select></label>
 <label class="field">收付渠道<select name="payment">${opt(channels,v.payment)}</select></label>
 ${field('累计已结金额（元）','paid',v.paid,'number','min="0" step="0.01" placeholder="未结填 0"')+field('最近收付日期','paidDate',v.paidDate,'date')}
 <div class="field">结算状态<b id="paidPreview"></b></div></div><p class="note">按已列明细金额与累计已结金额计算。未登记的记录不计入应收应付余额。</p></details>`
}
function balance(r){
 return ['应付','应收'].includes(r.direction)&&r.paid!=null&&r.amount!=null&&!r.items?.some(i=>i.amount==null)?round(r.amount-r.paid):null
}
function paymentStatus(r){
 if(!r.direction||r.direction==='未登记')return '未登记';
 let due=balance(r);return due==null?'缺金额':due<0?'超额':due===0?'已结清':r.paid>0?'部分结算':'未结'
}
function paymentText(r){
 let v=balance(r);return paymentStatus(r)+(v?' · '+(v<0?'超出':r.direction==='应收'?'待收':'待付')+' '+money(Math.abs(v)):'')
}
function settlementDetail(r){
 return !r.direction||r.direction==='未登记'?'':'<div class="facts">'+fact('结算方式',r.direction+' · '+r.method+' · '+r.payment)+fact('累计已结',money(r.paid)+(r.paidDate?' · '+r.paidDate:''))+fact('结算状态',paymentText(r))+'</div>'
}
function settlementSummary(rs,compact=false){
 let a=rs.filter(r=>['应付','应收'].includes(r.direction)),due=d=>a.filter(r=>r.direction===d&&balance(r)!=null);
 if(compact&&!a.length)return '';
 let total=d=>due(d).length?money(add(due(d),r=>Math.max(balance(r),0))):'—';
 let cost=rs.filter(r=>['进货','气体','焊材','涂料'].includes(r.kind)&&r.amount!=null);
 return '<div class="facts payfacts">'+fact('进货及辅材已列金额',cost.length?money(add(cost,r=>r.amount)):'—')+fact('待付余额',total('应付'))+fact('待收余额',total('应收'))+'</div><p class="note paynote">余额仅汇总已登记收付方向、明细金额齐全且已填累计收付金额的记录。未扣除超额收付。</p>'
}
function nextBillNo(date){
 let prefix='SWB-'+date.replaceAll('-','')+'-',n=state.drafts.length+1;
 while(state.drafts.some(d=>d.no===prefix+String(n).padStart(3,'0')))n++;
 return prefix+String(n).padStart(3,'0')
}
function form(v={},imp=false,bill=false){
 beforeForm();editorToken++;busyCount=0;files=(v.attach||[]).map(x=>({...x}));formBase=v;formBill=bill;docType=v.docType||'送货单';let d=v.date||now(),k=v.kind||'进货';
 let resolved=v.status==='待核对'&&state.resolutions[v.id];
 let body=`<form id="editor">${projectNames()}
 ${bill?'':`${uploadBox(imp)}<details id="rawbox" ${v.raw?'open':''}><summary>识别文字 / 粘贴 Excel 表格</summary><textarea id="raw" placeholder="可直接从 Excel 复制含表头的行，或粘贴微信文字" rows="5">${e(v.raw)}</textarea><div class="actions">${btn('parse','识别字段和明细','file','pale')}<span class="note">识别结果仅供核对，确认后再保存</span></div></details>`}
 <div class="formgrid">
 <label class="field">${bill?'开单类型':'业务类型'}<select name="kind">${bill?opt(['送货单','采购单','对账单'],docType):opt(kinds.filter(m=>m!=='错贴'),k)}</select></label>
 ${field(bill?'开单日期':'归档日期','date',d,'date','required')}
 ${field('项目 / 人名 / 工地','project',v.project||'','text','list="pnames" placeholder="输入或选择名称"')}
 ${field(bill?'单据编号':'单据日期','docDate',bill?v.no||nextBillNo(d):String(v.docDate||'').slice(0,10),bill?'text':'date')}
 ${field(bill?'收货方 / 往来单位':'供应商 / 客户','partner',v.partner)}
 ${bill?field('地址或送货地点','place',v.place):`<label class="field">记录状态<select name="status">${opt(['待核对','已确认'],resolved?'已确认':v.status||(imp?'待核对':'已确认'))}</select></label>`}
 ${bill?field('司机 / 车牌','driver',v.driver)+field('联系人','contact',v.contact):field('业务摘要','title',v.title,'text','placeholder="留空时根据明细或附件自动生成"')}
 ${field('备注','note',v.note)}${bill?'':field('原单号','docNo',v.docNo)}
 </div>${bill?'':'<div id="datePanel"></div>'}<div class="splitline"><h3>材料明细</h3>${btn('line','添加一行','plus','bare')}</div>
 <div class="scroll gridwrap"><table class="editgrid"><thead><tr>${itemHeaders.map(q=>'<th>'+q+'</th>').join('')}<th></th></tr></thead>
 <tbody id="lines">${(v.items?.length?v.items:[emptyLine()]).map(item=>renderLine(item,!bill&&k==='涂料')).join('')}</tbody></table></div>
 <div id="sumline"></div><p class="note">${bill?'数量 × 单价自动计算金额。':'涂料按总重量（kg）× 每公斤单价计价，其他类型按数量 × 单价计价。'}修改数量时保留手填的金额和重量，清空后再改数量可重新计算。未知金额留空。${bill?'送货单打印时隐藏价格，采购单和对账单显示金额。':'已知金额均按录入值统计，待核对记录也会计入。'}</p>${bill?'':settlementFields(v)}</form>`;
 showDialog(v.demo?'旧单试读 · 不会入账':bill?'开具业务单据':v.id?'编辑本机记录':imp?'导入资料':'新增业务记录',body,btn('close','取消')+(bill?btn('preview','预览单据','file','primary'):btn('saveRecord','保存记录','tick','primary')),'wide editor');
 fileList();summarize();$('#editor').onsubmit=ev=>ev.preventDefault();
 if(!bill&&!v.demo){
  if(v.conversation===true)mountConversation();
  else dlg.querySelector('.dh h2').insertAdjacentHTML('afterend',btn('talk','对话补充','chat','link addTalk'))
 }
}
function getLines(){
 return $$('#lines tr').map(tr=>{
  const item=Object.fromEntries([...tr.querySelectorAll('[data-f]')].map(el=>[el.dataset.f,el.type==='number'?num(el.value):el.value.trim()]));
  if(item.amount!=null&&tr.querySelector('[data-f="amount"][data-fixed]'))item.fixedAmount=true;
  if(item.weight!=null&&tr.querySelector('[data-f="weight"][data-fixed]'))item.fixedWeight=true;
  return item
 }).filter(r=>Object.values(r).some(v=>v!==null&&v!==''));
}
function updateLineCosts(tr,changed,paint){
 const v=k=>tr.querySelector('[data-f="'+k+'"]');
 function recalc(k,n){
  let el=v(k);if(el.value!==''&&!el.dataset.auto)return;
  el.value=n??'';el.dataset.auto='1'
 }
 const qty=num(v('qty').value),unit=v('unit').value.trim();
 if(['qty','unit','kind'].includes(changed)||paint&&['spec','name','note'].includes(changed)){
  recalc('weight',paint?paintWeight({qty,unit,name:v('name').value,spec:v('spec').value,note:v('note').value}):unitWeight(qty,unit))
 }
 if(['qty','price','kind'].includes(changed)||paint&&['weight','unit','spec','name','note'].includes(changed)){
  recalc('amount',lineAmount({qty,price:num(v('price').value),weight:num(v('weight').value)},paint))
 }
}
function formInput(x){
 if(x.closest('.pay'))return summarize();
 const paint=!formBill&&fval('kind')==='涂料';
 if(x.name==='kind'&&!formBill){
  for(const tr of $$('#lines tr'))updateLineCosts(tr,'kind',paint);
  return summarize()
 }
 if(!x.dataset.f)return;
 delete x.dataset.auto;
 if(['amount','weight'].includes(x.dataset.f)){if(x.value!=='')x.dataset.fixed='1';else delete x.dataset.fixed}
 updateLineCosts(x.closest('tr'),x.dataset.f,paint);
 summarize()
}
function summarize(){
 let a=getLines();if($('#paidPreview'))$('#paidPreview').textContent=paymentText({items:a,direction:fval('direction'),paid:num(fval('paid')),amount:a.length?add(a,r=>r.amount):null});$('#sumline').innerHTML=`<span>明细 <b>${a.length}</b> 行</span><span>已知重量 <b>${a.some(r=>r.weight!=null)?fmt(add(a,r=>r.weight)):'—'}</b> kg</span><span>金额合计 <b>${money(a.some(r=>r.amount!=null)?add(a,r=>r.amount):null)}</b></span>`;
}
function fileList(){
 if(!$('#filelist'))return;readout();
 renderVisionTools();
 $('#filelist').innerHTML=files.map((p,i)=>`<div class="fileitem">${p.img?`<button type="button" data-act="previewFile" data-id="${i}">${img(p.id)}</button>`:I('file')}<b>${e(p.name)}</b><small>${e(p.info||'已关联')}</small>${p.scan&&files.length>1?btn('useScan','带入','','link',p.id):''}${formBase.demo?'':btn('removeFile','','x','icon',i,'移除附件')}</div>`).join('');paintPhotos()
}
function parseText(auto=false){
 let raw=$('#raw').value,lines=raw.split(/\r?\n/).filter(s=>s.trim()).map(s=>s.trimEnd().split(s.includes('\t')?'\t':/[,，]/));
 let protectedFields=new Set(wasTouched),changes=new Map(),priceMismatch=false;
 const stamps=[];
 for(const m of raw.normalize('NFKC').matchAll(/(?<![\dA-Za-z])(20\d{2})[年./-](\d{1,2})[月./-](\d{1,2})(?!\d)/g)){
  let prefix=m.input.slice(Math.max(0,m.index-36),m.index).split(/\r?\n/).pop().replace(/[ \t:,，]/g,'');
  if(/(?:单号|票号|单据号|编号|合同号|流水号|订单号|单据号码|合同日期|制表日期|打印日期|结算日期|付款日期|拍摄日期)$/.test(prefix))continue;
  let day=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0'),ms=Date.parse(day+'T00:00:00Z');
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==day)continue;
  let rank=/(?:归档|实际收货|业务|实际到货)日期$/.test(prefix)?4:/(?:单据|送货|发货|提货|出库|入库|开票|制单|开单)日期$/.test(prefix)?3:/日期$/.test(prefix)?2:prefix===''?1:0;
  if(rank)stamps.push({day,rank})
 }
 const bestDate=group=>{let top=Math.max(...group.map(t=>t.rank)),days=uniq(group.filter(t=>t.rank===top).map(t=>t.day));return days.length===1?days[0]:''};
 let docDay=bestDate(stamps.filter(t=>t.rank<4)),bizDay=bestDate(stamps.filter(t=>t.rank===4));
 const set=(k,v)=>{if(v&&!protectedFields.has(k)&&(!auto||!fval(k)))changes.set(k,v)};
 const applyFields=()=>{for(let [k,v] of changes){
  let input=$('#editor [name="'+k+'"]'),prev=input.value;
  input.value=v;
  if(!input.value||!input.validity.valid){input.value=prev;continue}
  input.classList.remove('prefilled');wasTouched.add(k);formDirty=true;
  if(k==='date')typedDate='按粘贴文字';else if(k==='docDate')typedTicket='按粘贴文字'
 }renderDatePanel();refreshScanPrompts()};
 if(docDay)set('docDate',docDay);
 if(bizDay)set('date',bizDay);
 else if(docDay&&!formBase.date&&!protectedFields.has('docDate')&&!formBase.fromPhone&&!formBase.id)set('date',docDay);
 let match=proj.find(p=>p.name.length>=2&&raw.includes(p.name));if(match)set('project',match.name);
 if(!fval('partner'))set('partner',raw.match(/[\u4e00-\u9fa5（）()]{2,24}有限公司/g)?.find(s=>!s.includes('进发货工作台')));
 if(!auto){
  for(let [label,key] of [['项目','project'],['日期','date'],['往来单位','partner'],['摘要','title'],['类型','kind']]){
   let value=raw.match(new RegExp('^'+label+'[：:] *(.+)$','m'))?.[1]?.trim();
   if(!value||key==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(value)||key==='kind'&&!kinds.includes(value))continue;
   set(key,value)
  }
 }
 if(!formBase.fromPhone&&!changes.has('kind')&&!wasTouched.has('kind')&&fval('kind')==='进货'&&!/^类型[：:]/m.test(raw)){let k=/焊丝|焊条|焊剂/.test(raw)?'焊材':/稀释剂|油漆|底漆|面漆|中间漆/.test(raw)?'涂料':/液氧|气体名称|充装前/.test(raw)?'气体':/构件清单|钢结构产品送货单/.test(raw)?'发货':'';if(k)set('kind',k)}
 let aliases={name:/品名|材料名称|货物名称|构件编号|^名称|产品名称|^物料|^物品/,spec:/规格|型号|截面|型材/,qty:/数量|件数|支数/,unit:/^单位/,weight:/^总重|^共重|^重量|^合计重量/,price:/单价/,amount:/金额|总价/,note:/备注|构件名称/};
 let a=[],h=lines.findIndex(r=>r.some(t=>aliases.name.test(t))&&r.some(t=>aliases.qty.test(t)||aliases.weight.test(t)||aliases.amount.test(t)));
 if(h>=0){
  let idx=Object.fromEntries(itemFields.map(k=>[k,lines[h].findIndex(v=>aliases[k].test(v.trim()))]));
  let basis=(lines[h][idx.price]||'').normalize('NFKC').replace(/\s/g,'').match(/(?:\/|每)(公斤|千克|kg|吨|t|支|根|件|个|米|m|组|箱|包|桶|升|l|张|套)\)?$/i)?.[1];
  for(let row of lines.slice(h+1)){
   let item=emptyLine();for(let k of itemFields){let str=(row[idx[k]]||'').trim();item[k]=['qty','weight','price','amount'].includes(k)?num(str.replace(/,/g,'')):str}
   if(!item.name||/合计|总计|小计|名称|品名/.test(item.name))continue;
   if(item.qty==null&&item.weight==null&&item.amount==null&&item.price==null&&!/^项目[：:]/m.test(raw))continue;
   if(item.weight!=null&&/吨|[（(]\s*t\s*[）)]|\bt\b/i.test(lines[h][idx.weight]))item.weight*=1000;
   const paint=(changes.get('kind')||fval('kind'))==='涂料';
   if(basis&&item.price!=null&&unitCode(basis)!==(paint?'kg':unitCode(item.unit))){
    item.note=['原单价 '+item.price+' 元/'+basis,item.note].filter(Boolean).join('　');item.price=null;priceMismatch=true
   }
   if(!paint&&item.amount==null)item.amount=lineAmount(item,false);
   if(item.weight==null)item.weight=unitWeight(item.qty,item.unit);
   a.push(item);if(a.length>=500)break
  }
 }
 if(a.length&&(!auto||!getLines().length&&!formBase.fromPhone)){
  if(!auto&&getLines().length&&!confirm('用当前解析的明细替换表中已有行？'))return;
  applyFields();
  $('#lines').innerHTML=a.map(lineRow).join('');wasTouched.add('items');formDirty=true;summarize();toast(priceMismatch?'计价单位与数量单位不同，原单价已保留到备注，请核对。':a.length===500?'本次只提取前 500 行，请检查是否需要拆分':'已提取 '+a.length+' 行，请核对单位、数量与价格')
 }else{applyFields();if(!auto)toast('已检查日期、项目和品类。未替换明细，请对照原图补充。')}
}
async function readMobile(f){
 const hasInput=()=>!initialBlank()||fval('project')||fval('paidDate')||[...wasTouched].some(k=>!['attachments','sameDoc'].includes(k));
 if(hasInput())return toast('请从空白的「导入资料」单独打开手机记录');
 if(f.size>15*1024*1024)return toast('手机记录超过 15 MB，请减少照片后再导出');
 const tok=editorToken;
 let r,images,items;
 try{
  r=JSON.parse(await f.text());
  if(r.version!=='SWB-M1'||!kinds.includes(r.kind)||r.kind==='错贴'||typeof r.project!=='string'||!r.project.trim()||!validFormDate(r.date)||!Array.isArray(r.items)||r.items.length>500||!Array.isArray(r.photos)||r.photos.length>6)throw 0;
  images=r.photos.map((p,i)=>{
   if(typeof p.data!=='string'||!p.data.startsWith('data:image/jpeg;base64,'))throw 0;
   const src=atob(p.data.split(',')[1]);if(src.charCodeAt(0)!==255||src.charCodeAt(1)!==216)throw 0;
   return new File([Uint8Array.from(src,s=>s.charCodeAt(0))],r.date+'-手机照片'+(i+1)+'.jpg',{type:'image/jpeg'})
  });
  items=r.items.map(x=>{
   if(typeof x.name!=='string'||!x.name||['qty','price','amount'].some(k=>x[k]!=null&&(!Number.isFinite(x[k])||x[k]<0)))throw 0;
   let item={...emptyLine(),name:x.name,spec:String(x.spec??''),unit:String(x.unit??''),qty:x.qty??null,price:x.price??null,amount:x.amount??null};
   item.weight=unitWeight(item.qty,item.unit.trim());
   return item
  })
 }catch{return toast('请使用手机随手记导出的单条 JSON。个人备份请从数据管理恢复。')}
 if(tok!==editorToken||!dlg.open||!$('#attachments'))return;
 if(saveBusy||hasInput())return toast('已保留当前录入内容，请另开空白表单导入手机记录。');
 form({date:r.date,kind:r.kind,project:r.project,partner:String(r.partner??''),title:String(r.title??''),items,fromPhone:true,conversation:!!$('#dialogFlow')},true);
 formDirty=true;
 if(images.length)attach(images,true);
 toast('手机记录已带入，含 '+images.length+' 张照片。请核对后保存')
}
async function saveRecord(){
 if(busyCount)return toast('资料仍在识别，请完成后再保存。');
 if(saveBusy||!$('#editor').reportValidity())return;
 let items=getLines(),base=formBase;if(!checkScan(items))return;
 let title=fval('title')||items.map(i=>i.name).filter(Boolean).slice(0,4).join('、')||files[0]?.name||$('#raw').value.trim().slice(0,55)||fval('note')||fval('project');
 if(!title)return toast('请填写摘要、项目或添加附件');
 let id=base.id||uid('R'),kt=fval('kind'),r={id,kind:kt,date:fval('date'),title,items,source:base.fromPhone?'手机随手记':files.length?'本机导入':'本机录入',fromPhone:!!base.fromPhone,local:true,guess:'',amount:items.some(r=>r.amount!=null)?add(items,t=>t.amount):null,tons:kt==='进货'&&items.some(i=>i.weight!=null)?round(add(items,i=>i.weight)/1000,6):null,photos:files.filter(p=>p.img).map(p=>p.id),attach:files.map(stripScan),raw:$('#raw').value.slice(0,22000)};
 for(let k of ['project','partner','note','docDate','docNo','status','direction','method','payment','paidDate'])r[k]=fval(k);
 r.paid=num(fval('paid'));
 r.conversation=[...(Array.isArray(base.conversation)?base.conversation:[]),...conversationNotes].slice(-24);
 r.createdAt=base.createdAt||new Date().toISOString();
 if(r.direction==='未登记'&&(r.paid!=null||r.paidDate||r.method!=='未指定'||r.payment!=='未指定')){dlg.querySelector('.pay').open=true;return toast('请先选择应收或应付')}
 const paint=kt==='涂料';
 if(items.some(i=>{const due=lineAmount(i,paint);return i.amount!=null&&due!=null&&Math.abs(due-i.amount)>.009})&&!confirm(paint?'部分涂料金额与总重量（kg）乘每公斤单价不符，仍按录入金额保存吗？':'部分明细金额和数量乘单价不符，仍按手工金额保存吗？'))return;
 if(state.records.some(o=>o.id!==id&&o.title===r.title&&o.date===r.date&&o.kind===kt)&&!confirm('本机已有同日期、同类型和同摘要的记录，仍要保存吗？'))return;
 const resolutions={...state.resolutions};
 const added=files.filter(p=>p.file);
 if(!wasTouched.has('status')&&resolutions[id]&&base.status==='待核对')r.status='待核对';
 if(wasTouched.has('status')||r.status!=='待核对')delete resolutions[id];
 const records=[r,...state.records.filter(row=>row.id!==id)];
 let savedInfo,bookNotice;
 const saved=await ledgerTask(async()=>{
  await writeLedger({...state,records,resolutions},added);
  bookNotice=ledgerInfo.notice?.trim();
  savedInfo=await archiveOriginals(r,added);
  if(bookNotice&&bookNotice!==ledgerInfo.notice?.trim()){
   ledgerInfo.notice=[bookNotice,ledgerInfo.notice].filter(Boolean).join(' ');
   showStorageStatus()
  }
 });
 if(!saved)return;
 for(const entry of added){
  if(blobs.has(entry.id))URL.revokeObjectURL(blobs.get(entry.id));
  blobs.delete(entry.id)
 }
 if(!nextImport()){
  dlg.close();go('ledger');
  if(added.some(x=>x.img)&&kt!=='发货'&&ledgerInfo.pendingBooks?.includes(id)&&!ledgerInfo.retryBooks?.includes(id)&&originalBookButton(r))await openOriginalBook(id)
 }else{frame()}
 toast([bookNotice,savedInfo].filter(Boolean).join(' ')||('已保存到数据库 · '+title.slice(0,25)));
}

function bills(){return header('开单中心',btn('newBill','开具单据','plus','primary'),'选择台账记录可带入材料明细。开单草稿与实际收发分开保存。')+`<div class="billtypes">${['送货单','采购单','对账单'].map((t,j)=>`<button class="panel" data-act="newBill" data-id="${t}">${I(['truck','box','check'][j],24)}<span><b>${t}</b><small>${['按项目开单，打印时隐藏单价','列规格、数量、单价与金额','汇总已知金额，空价另核'][j]}</small></span>${I('next')}</button>`).join('')}</div><section class="panel"><div class="ph"><h2>本机单据</h2>${btn('nav','从业务台账选取','book','bare','ledger')}</div><div id="results">${billData()}</div></section>`}
function billData(){
 return !state.drafts.length?empty('还没有本机单据','可以选择上方单据类型，也可以用台账中的材料明细开单。'):`<div class="scroll"><table class="rows"><thead><tr><th>日期</th><th>单据编号</th><th>类型</th><th>项目</th><th>往来单位</th><th>操作</th></tr></thead><tbody>${state.drafts.map(d=>`<tr><td>${e(d.date)}</td><td>${e(d.no)}</td><td>${d.docType}</td><td>${e(d.project)}</td><td>${e(d.partner)}</td><td>${btn('openBill','查看','','link',d.id)} ${btn('dropBill','删除','','link danger',d.id)}</td></tr>`).join('')}</tbody></table></div>`
}
function useRows(a){
 if(!a.length)return toast('请先勾选台账记录');
 let names=uniq(a.map(x=>x.project||x.guess)),p=uniq(a.map(x=>x.partner));
 let v={docType:a.every(r=>r.kind==='发货')?'送货单':a.length>1?'对账单':'采购单',project:names.length===1?names[0]:'',partner:p.length===1?p[0]:'',note:'来源 '+a.map(x=>x.id).join('、'),items:a.flatMap(r=>r.items.length?r.items.map(i=>({...i,note:''})):[{...emptyLine(),name:r.title,amount:r.amount}])};
 form(v,false,true);toast('已带入 '+v.items.length+' 行。开单前请核对项目、单位与实际数量。')
}
function preview(d){
 if(!d){
  if(!$('#editor').reportValidity())return;
  d={id:formBase.id||uid('D'),date:fval('date'),docType:fval('kind'),no:fval('docDate'),items:getLines()};
  for(let k of ['project','partner','driver','place','contact','note'])d[k]=fval(k);
  if(!d.items.length||d.items.some(i=>!i.name)||!d.no)return toast('请填写单据编号和每项品名');
  if(d.items.some(i=>i.price!=null&&i.qty!=null&&Math.abs(round(i.qty*i.price)-i.amount)>.009)&&!confirm('存在单价和数量乘积与金额不符的行，仍按录入值预览？'))return;
 }
 billPreview=d;
 let cols=itemFields.map((f,i)=>[f,itemHeaders[i]]).filter(([f])=>d.docType!=='送货单'||!['price','amount'].includes(f));
 let a=d.items,kg=a.some(i=>i.weight!=null)?fmt(add(a,i=>i.weight))+' kg':'—',amt=a.some(i=>i.amount!=null)?money(add(a,i=>i.amount)):'—';
 let units=uniq(a.filter(i=>i.qty!=null).map(i=>i.unit)).map(u=>fmt(add(a.filter(i=>i.unit===u),i=>i.qty))+u).join('、');
 let paper=`<div class="paper"><h2>示例建设有限公司</h2><h3>${d.docType}</h3><div class="paperhead"><b>项目　${e(d.project)}</b><span>编号　${e(d.no)}</span><span>往来单位　${e(d.partner)}</span><span>日期　${e(d.date)}</span><span>地址　${e(d.place)}</span><span>联系人　${e(d.contact)}</span></div>
 <table><thead><tr><th>序</th>${cols.map(([k,t])=>'<th>'+t+'</th>').join('')}</tr></thead><tbody>${a.map((r,i)=>'<tr><td>'+(i+1)+'</td>'+cols.map(([k])=>'<td>'+e(r[k]??'')+'</td>').join('')+'</tr>').join('')}</tbody></table>
 <p>明细 ${a.length} 行　${e(units)}　已列重量 ${kg}　${d.docType==='送货单'?'':'已列金额 '+amt+(a.some(i=>i.amount==null)?'（有缺价行）':'')}</p>
 <p>备注　${e(d.note)}</p><div class="sign">司机 / 车牌　${e(d.driver)}　　经办人 ______________　　签收人 ______________</div></div>`;
 $('#print').innerHTML=paper;
 showDialog('单据预览',paper,btn('revise','继续编辑','edit')+btn('keepBill','保存单据','tick')+btn('billExcel',exportLabel(),'down')+btn('print','打印 / PDF','print','primary'),'wide')
}
function calculator(){
 return header('材料计算')+`<section class="panel padded" id="calculator"><h2>钢材理论重量与金额</h2><p class="note">按 7,850 kg/m³ 计算。方管按直角空心截面近似，型钢按提供的米重计算。实际结算请核对供货计量口径。</p><div class="formgrid"><label class="field">材料<select id="shape">${opt(['钢板','方矩管','圆管','型钢（按米重）'])}</select></label>${[['宽度 mm','width',1500],['高度 mm','height',100],['壁厚 / 板厚 mm','thick',10],['外径 mm','diam',108],['米重 kg/m','perM',31.2],['长度 mm','length',6000],['数量','qty',1],['吨价（元）','rate','']].map(([t,k,v])=>field(t,k,v,'number','min="0" step="any"')).join('')}</div><div id="calcResult"></div><div class="actions">${btn('takeCalc','带入进货记录','plus','primary')}</div></section>`
}
let computed;
function calcRun(){
 let shape=$('#shape');if(!shape)return;
 let n=shape.selectedIndex,g=k=>num($('#calculator [name="'+k+'"]').value),[a,b,t,d,m,l,q,p]=['width','height','thick','diam','perM','length','qty','rate'].map(g);
 for(let [k,on] of Object.entries({width:n<2,height:n===1,thick:n!==3,diam:n===2,perM:n===3}))$('#calculator [name="'+k+'"]').parentElement.hidden=!on;
 let kg=[a*t,(a*b-(a-2*t)*(b-2*t)),Math.PI*t*(d-t),0][n]*.00000785*l;
 if(n===3)kg=m*l/1000;
 computed=null;
 if(!(kg>0&&q>0&&l>0&&(p==null||p>=0)&&Number.isInteger(q)&&(n===3||t>0))||n===1&&Math.min(a,b)<=2*t||n===2&&d<=2*t){$('#calcResult').innerHTML='<p class="orange">请检查尺寸、数量和单价。管材外尺寸应大于两倍壁厚。</p>';return}
 let wt=kg*q,amt=p==null?null:round(p*wt/1000),spec=[[a,t,l],[a,b,t,l],[d,t,l],[m+' kg/m',l]][n].join(' × ')+' mm';
 computed={name:shape.value,spec,qty:round(wt/1000,6),unit:'吨',weight:round(wt,3),price:p,amount:amt,note:'理论重量，'+q+(n?'支':'张')};
 $('#calcResult').innerHTML=`<div class="facts">${fact('单件重量',fmt(kg)+' kg')+fact('合计理论重量',fmt(wt/1000,6)+' 吨')+fact('按吨价计算',money(amt))}</div>`
}
function backup(){
 const info=ledgerInfo.backup;
 return header('数据管理')+`<section class="panel padded" style="overflow-wrap:anywhere">
 <h2>本机数据库</h2><div class="facts">${fact('历史记录',db.records.length+' 条')+fact('新增记录',state.records.length+' 条')+fact('开单草稿',state.drafts.length+' 份')}</div>
 <p>台账、项目、核对结果、草稿和附件保存在 E 盘。保存单据时，原件还会按年月另存到「单据原件」。</p>
 <p>数据库　${e(ledgerInfo.database)}<br>备份目录　${e(info.folder)}</p>
 <h3>每日自动备份</h3><p>${info.last?'最近一次成功备份　'+e(info.last):'还没有成功备份的记录。'}</p>
 <p>每天 19:00 自动备份，错过后补跑。按日期找回整套数据，请双击工作台目录中的「恢复每日备份.cmd」，核对恢复副本。</p>
 <div class="actions">${btn('snapshot','立即备份','backup','primary')}</div></section>
 <section class="panel padded"><h2>旧台账迁移与导出</h2>
 <p>${e(migrationStatus)}曾用其他浏览器录入时，请在原浏览器打开本机工作台，系统会自动检查并合并旧台账。</p>
 <p>个人 JSON 备份包含新增台账及附件、项目、核对结果和开单草稿。合并可导入旧数据，恢复会替换数据库中的个人数据。</p>
 <div class="actions">${(migrationError?btn('retryMigration','重试迁移','rotate','primary')+btn('oldExport','导出浏览器旧台账','down'):'')+btn('saveBackup','导出备份','down','pale')+btn('mergeLegacy','合并旧备份','upload')+btn('restore','恢复备份','rotate')}</div></section>
 <section class="panel padded"><h2>连接 iPhone</h2><p>同一 Wi-Fi 下配对，查看台账、统计与单据照片。出差前先下载离线预览。使用私人网络时，也能在外地同步。</p><div class="actions"><a class="btn primary" href="http://127.0.0.1:18727/" target="_blank" rel="noopener noreferrer">连接 iPhone</a></div><details><summary>旧版手机文件</summary><div class="actions">${btn('phone','下载手机随手记','down')+btn('import','导入手机记录','upload','pale')}</div></details></section>
 <section class="panel padded"><h2>照片分类存放</h2><p>发货、来料、气体、焊材、油漆和钢材照片归入对应 Excel，业务文件夹不再另存散图。工作台保留原件，待入表照片可在业务台账中查看。补存仅适用于其他、错贴和退回。</p>${btn('classify','检查并补存照片','dir','pale')}<div id="archiveReport" role="status" style="overflow-wrap:anywhere"></div></section>
 <section class="panel padded"><h2>统计范围</h2><p>历史资料覆盖 2026-03-04 至 12-25。发货按原文件数，进货按日期段统计，不能折算成车次。辅材票额只含焊材、油漆和稀释剂已标价部分。钢材吨数只含已核出的部分。待核对包含原表事项和本次补充的 6 月合同对照。</p></section>`
}
async function exportPersonal(personal,reader){
 const a={version:'SWB1',state:personal,attachments:{}};
 for(const record of personal.records)for(const entry of record.attach||[]){
  const data=await reader(entry.id);
  if(!data||!data.size||entry.size!=null&&data.size!==entry.size)throw Error('缺少完整附件 '+entry.name);
  a.attachments[entry.id]=await new Promise((resolve,reject)=>{
   const fileReader=new FileReader();
   fileReader.onload=()=>resolve(fileReader.result);
   fileReader.onerror=()=>reject(fileReader.error);
   fileReader.readAsDataURL(data)
  })
 }
 saveBlob(new Blob([JSON.stringify(a)],{type:'application/json'}),'进发货工作台个人备份'+now()+'.json');
 toast('已导出个人备份')
}
async function exportLegacy(){
 const old=legacyState(localStorage.getItem(key));
 if(!old)return toast('此浏览器和地址下没有旧台账。');
 return exportPersonal(old,legacyBlob)
}
async function backupAll(){
 return ledgerTask(async()=>{
  const latest=await ledgerJSON();
  await exportPersonal(latest.state,readBlob)
 })
}
function checkBackup(a){
 let s=a.state,ids=new Set();
 const plain=o=>o&&typeof o==='object'&&!Array.isArray(o);
 const text=v=>typeof v==='string';
 const numeric=n=>n==null||Number.isFinite(n);
 const validItems=items=>Array.isArray(items)&&items.every(i=>plain(i)&&text(i.name)&&['qty','weight','price','amount'].every(k=>numeric(i[k]))&&['spec','unit','note'].every(k=>i[k]==null||text(i[k])));
 if(a.version!=='SWB1'||!plain(s)||!plain(s.resolutions)||!plain(a.attachments)||![s.records,s.projects,s.drafts].every(Array.isArray))throw 0;
 if(s.projects.some(p=>!text(p.name)||!p.name.trim())||Object.values(s.resolutions).some(v=>!text(v.text)||!validFormDate(v.date)))throw 0;
 for(let r of s.records){
  if(!text(r.id)||!/^R[A-Z0-9]+$/.test(r.id)||ids.has(r.id)||!validItems(r.items)||!validFormDate(r.date)||!kinds.includes(r.kind)||!Array.isArray(r.attach)||!Array.isArray(r.photos))throw 0;
  if(r.docDate&&!validFormDate(r.docDate)||r.paidDate&&!validFormDate(r.paidDate))throw 0;
  if(r.conversation!=null&&(!Array.isArray(r.conversation)||!r.conversation.every(text)))throw 0;
  if(![r.amount,r.tons,r.paid].every(numeric)||!text(r.title)||r.project!=null&&!text(r.project))throw 0;
  if(r.photos.some(id=>!r.attach.some(p=>p.id===id&&p.img))||r.preferred&&!r.photos.includes(r.preferred))throw 0;
  ids.add(r.id);
  for(let p of r.attach){
   if(!text(p.id)||!/^F[A-Z0-9]+$/.test(p.id)||ids.has(p.id)||!text(p.name)||!text(a.attachments[p.id]))throw 0;
   if(p.takenAt!=null&&!text(p.takenAt)||p.archivePath!=null&&!text(p.archivePath))throw 0;
   ids.add(p.id)
  }
 }
 for(let d of s.drafts){
  if(!text(d.id)||!/^D[A-Z0-9]+$/.test(d.id)||ids.has(d.id)||!validFormDate(d.date)||!text(d.no)||!['采购单','送货单','对账单'].includes(d.docType)||!validItems(d.items))throw 0;
  ids.add(d.id)
 }
}
async function restore(f,merge=false){
 $(merge?'#mergeLegacy':'#restore').value='';
 if(!f||saveBusy||!ledgerInfo)return;
 const version=stateVersion;
 try{
  let a=JSON.parse(await f.text()),s=a.state,bl=[];
  checkBackup(a);
  if(dlg.open||saveBusy||version!==stateVersion)return toast('当前正在录入或数据已变更，请核对后重新恢复。');
  for(let r of s.records)for(let p of r.attach){
   let u=a.attachments[p.id],header=/^data:([\w.+/-]*(?:;charset=[\w.-]+)?);base64,/i.exec(u);
   if(!header)throw 0;
   let bin=atob(u.slice(header[0].length));
   if(!bin.length||p.size!=null&&bin.length!==p.size)throw 0;
   let bytes=new Uint8Array(bin.length);
   for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
   bl.push({...p,file:new Blob([bytes],{type:header[1]||'application/octet-stream'})})
  }
  const source=merge?JSON.stringify(s):undefined;
  if(merge&&await migrated(source))return toast('这份备份已经合并过。');
  const summary=s.records.length+' 条业务记录、'+s.projects.length+' 个项目、'+s.drafts.length+' 张单据和 '+Object.keys(s.resolutions).length+' 条核对结果';
  if(!confirm(merge?'将旧备份中的 '+summary+' 合并到数据库？':'用备份中的 '+summary+' 替换当前数据库中的个人数据？'))return;
  if(dlg.open||saveBusy||version!==stateVersion)return toast('台账已变更，请重新核对后操作。');
  if(!await ledgerTask(()=>writeLedger(s,bl,merge?'migrate':'restore',source)))return;
  selected.clear();
  render();
  toast(ledgerInfo.notice||(merge?'旧备份已合并':'已恢复个人备份'));
 }catch{toast('无法恢复，请选择完整的本工作台备份')}
}
async function extraAct(a,id,b){
 switch(a){
 case 'projectNew':showDialog('新建项目',`<form id="editor"><div class="formgrid">${field('项目或工地名称','project','','text','required')+field('联系人','person')+field('工地位置','place')+field('项目备注','desc')}</div></form>`,btn('close','取消')+btn('projectSave','保存项目','tick','primary'),'mid');$('#editor').onsubmit=ev=>{ev.preventDefault();extraAct('projectSave')};break;
 case 'projectSave':{
  let name=fval('project');if(!name)return toast('请填写项目名称');if(proj.some(p=>p.name===name))return toast('同名项目已存在，可以直接关联该名称');
  const project={name,person:fval('person'),place:fval('place'),desc:fval('desc')};
  if(!await persist({...state,projects:[project,...state.projects]}))return;
  go('projects');toast('项目已保存');break
 }
 case 'import':return form({},true);
 case 'add':return form();
 case 'edit':return form(get(id));
 case 'copy':{let r=get(id);return form({kind:r.kind,project:r.project||'',title:r.title,items:r.items,note:'参考历史记录 '+r.id})}
 case 'dropRec':{
  if(!get(id)?.local||!confirm('移除这条台账记录和附件关联？按年月另存的单据原件会保留。'))return;
  const resolutions={...state.resolutions};
  delete resolutions[id];
  if(!await persist({...state,records:state.records.filter(r=>r.id!==id),resolutions}))return;
  go('ledger');break
 }
 case 'saveRecord':return saveRecord();
 case 'downloadFile':{let p=state.records.flatMap(r=>r.attach||[]).find(i=>i.id===id),u=p&&await fileURL(id);if(!u)return toast('找不到附件，请检查原件归档目录或备份。');return download(u,p.name)}
 case 'previewFile':{
  let p=files[+id],u=await fileURL(p.id);zoom.innerHTML=`<div class="ztop"><b>${e(p.name)}</b>${btn('zclose','','x','icon','','关闭')}</div><img alt="预览" style="width:100%;height:calc(100% - 60px);object-fit:contain" src="${e(u)}">`;zset=[];zoom.showModal();break
 }
 case 'attach':return $('#attachments').click();
 case 'removeFile':return dropAttachment(+id);
 case 'parse':return parseText();
 case 'line':if(!formBill){wasTouched.add('items');formDirty=true}$('#lines').insertAdjacentHTML('beforeend',lineRow(emptyLine()));$('#lines tr:last-child input').focus();break;
 case 'removeLine':if(!formBill){wasTouched.add('items');formDirty=true}b.closest('tr').remove();summarize();break;
 case 'newBill':return form({docType:id||'送货单'},false,true);
 case 'billRecord':return useRows([get(id)]);
 case 'useSelected':return useRows([...selected].map(get));
 case 'preview':return preview();
 case 'revise':return form(billPreview,false,true);
 case 'keepBill':{
  if(state.drafts.some(d=>d.no===billPreview.no&&d.id!==billPreview.id))return toast('单据编号已存在，请修改编号');
  const drafts=[billPreview,...state.drafts.filter(x=>x.id!==billPreview.id)];
  if(!await persist({...state,drafts}))return;
  go('bills');toast('单据已保存，未重复计入台账');break
 }
 case 'dropBill':
  if(confirm('删除本机保存的这张单据？')&&await persist({...state,drafts:state.drafts.filter(x=>x.id!==id)}))refresh();
  break;
 case 'openBill':return preview(state.drafts.find(x=>x.id===id));
 case 'print':return window.print();
 case 'billExcel':{
  let d=billPreview,cols=itemFields.map((f,i)=>[f,itemHeaders[i]]).filter(([f])=>d.docType!=='送货单'||!['price','amount'].includes(f));
  return exportSheet(d.docType+d.no,[[...['单据编号','日期','项目','往来单位','地址','司机 / 车牌','联系人'],...cols.map(k=>k[1]),'单据备注'],...d.items.map(r=>[d.no,d.date,d.project,d.partner,d.place,d.driver,d.contact,...cols.map(([f])=>r[f]??''),d.note])])
 }
 case 'export':return exportData();
 case 'takeCalc':if(computed)form({items:[computed],title:computed.name+' '+computed.spec,status:'待核对'});break;
 case 'phone':return saveBlob(new Blob([window.MOBILE],{type:'text/html;charset=utf-8'}),'进发货工作台手机随手记.html');
 case 'snapshot':return backupNow();
 case 'classify':return showClassification(b);
 case 'toExcel':return openOriginalBook(id);
 case 'joinBatch':{
  if(saveBusy||!waiting.length)return;
  const photos=waiting.splice(0);clearAhead();batchTotal=0;batchProject='';
  $('#queueStep').replaceChildren();dlg.querySelector('[data-act="saveRecord"] span').textContent='保存记录';
  attach(photos,true);toast('已合并附件。请按主单核对明细，避免重复计价。');return
 }
 case 'inspectPhoto':return inspectPhoto(id);
 case 'applyPhoto':return applyPhoto(id);
 case 'retryMigration':return retryMigration();
 case 'mergeLegacy':return $('#mergeLegacy').click();
 case 'saveBackup':return backupAll();
 case 'restore':return $('#restore').click();
 default:return intakeAction(a,id)
 }
}

