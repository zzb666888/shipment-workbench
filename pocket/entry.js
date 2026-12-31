/* 单据编辑器。草稿存放未整理的输入，提交时单独校验正式记录。 */
(()=>{
'use strict';
const kinds=['进货','发货','来料','焊材','涂料','气体','其他','退回'];
const formats='.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff,.heic,.heif,.xlsx,.xls,.docx,.pdf,.txt,.csv,.tsv';
const image=/\.(jpe?g|png|webp|bmp|tiff?|heic|heif)$/i;
const icons={
 camera:'M8 6l2-3h4l2 3h4a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2z M16 13a4 4 0 11-8 0 4 4 0 018 0',
 album:'M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2z M3 17l5-5 4 4 4-5 5 6 M15 7a1 1 0 11-2 0 1 1 0 012 0',
 file:'M3 6a2 2 0 012-2h5l2 3h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z M3 10h18',
 close:'M6 6l12 12M18 6 6 18',add:'M5 12h14M12 5v14',tick:'M4 12l5 5L20 6'
};
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[k]+'"/></svg>';
const esc=s=>String(s??'').replace(/[&<>"']/g,t=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[t]));
const today=()=>{const d=new Date();return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10)};
const fmt=v=>Number(v).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
const max=999999999999.99;
const num=v=>{
 const s=String(v??'').trim().replace(/[。．]/g,'.').replace(/[０-９]/g,c=>String(c.charCodeAt(0)-65248));
 return s===''?null:/^(?:\d+\.?\d*|\.\d+)$/.test(s)&&Number(s)<=max?Number(s):NaN
};
const round=n=>Math.round(n*100+1e-8)/100;
const product=i=>{let q=num(i.qty),p=num(i.price);return Number.isFinite(q)&&Number.isFinite(p)?round(q*p):null};
const hasData=i=>Object.values(i).some(x=>String(x??'').trim());
const message=e=>e?.name==='QuotaExceededError'?'手机空间不足，请先腾出空间。':e?.message||'请重试。';
async function prepare(file){
 const type=file.type.toLowerCase(),ext=type.split('/')[1],lastModified=file.lastModified;
 let name=(file.name||'手机照片').replace(/[\\/:\x00-\x1f]/g,'_');
 if(!image.test(name)&&['jpeg','png','webp','bmp','tiff','heic','heif'].includes(ext))name+='.'+ext;
 if(/\.hei[cf]$/i.test(name)||/^image\/hei[cf]/.test(type)){
  const url=URL.createObjectURL(file);
  try{
   const im=new Image();
   await new Promise((resolve,reject)=>{im.onload=resolve;im.onerror=reject;im.src=url});
   const canvas=document.createElement('canvas'),w=im.naturalWidth,h=im.naturalHeight;
   const scale=Math.min(1,4096/Math.max(w,h));
   canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
   canvas.getContext('2d').drawImage(im,0,0,canvas.width,canvas.height);
   const b=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.94));
   canvas.width=canvas.height=0;
   if(b?.size&&b.size<=20*1024*1024)return new File([b],name.replace(/\.[^.]*$/,'')+'.jpg',{type:'image/jpeg',lastModified})
  }catch{}finally{URL.revokeObjectURL(url)}
 }
 return name===file.name?file:new File([file],name,{type,lastModified})
}
window.pocketEntry=function(root,ctx){
 const old=ctx.draft?.record||{},files=[...(ctx.draft?.files||[])],projects=new Map();
 for(const source of [ctx.state,ctx.seed]){
  for(const p of source?.projects||[])if(p.name)projects.set(p.name,[p.name,p.person,p.place].filter(Boolean).join(' '));
  for(const p of source?.records||[])if(p.project&&!projects.has(p.project))projects.set(p.project,p.project)
 }
 function field(k,t,attrs='',hint='',n=200){
  return '<label>'+t+'<input name="'+k+'" '+attrs+' maxlength="'+n+'" placeholder="'+esc(hint)+'" value="'+esc(old[k]??(k==='date'?today():''))+'"></label>'
 }
 function select(k,t,options){
  return '<label>'+t+'<select name="'+k+'">'+options.map(o=>'<option'+(old[k]===o?' selected':'')+'>'+o+'</option>').join('')+'</select></label>'
 }
 const btn=(k,t,c='')=>'<button type="button" data-act="'+k+'" class="'+c+'">'+t+'</button>';
 const pick=(k,t,attrs)=>btn(k,icon(k)+t,k==='camera'?'pe-solid':'')+'<input type="file" hidden data-source="'+k+'" '+attrs+'>';
 root.innerHTML='<form class="pe-form" autocomplete="off" novalidate>'+
 '<div class="pe-top"><h2>记一笔</h2><span role="status" class="pe-status">'+(ctx.draft?'已载入手机草稿':'草稿自动保存在此设备')+'</span></div>'+
 '<section class="pe-box"><div class="pe-split"><h3>单据附件</h3>'+btn('paste','粘贴微信内容','pe-paste')+'</div>'+
 '<div class="pe-tools">'+pick('camera','拍照','accept="image/*" capture="environment"')+pick('album','选照片','accept="image/*" multiple')+pick('file','选文件','accept="'+formats+'" multiple')+'</div>'+
 '<p class="pe-hint">微信图片可先存到相册，表格或 PDF 可先“存储到文件”。同一张单的多份附件请一起选。</p>'+
 '<div class="pe-files" hidden></div><div class="pe-warn" role="status" hidden></div>'+
 '<details class="pe-more pe-raw" '+(old.raw?'open':'')+'><summary>微信文字或识别原文</summary><div>'+
 '<textarea name="raw" rows="4" maxlength="100000" aria-label="原文" placeholder="在这里长按粘贴文字、表格或图片">'+esc(old.raw)+'</textarea>'+btn('parse','识别文字')+'</div></details></section>'+
 '<section class="pe-box"><div class="pe-grid">'+select('kind','业务类型',kinds)+field('date','归档日期','type="date" required')+'</div>'+
 field('project','项目 / 人名 / 工地','','输入名称，或稍后在电脑补充')+'<div class="pe-suggest" hidden></div>'+
 field('title','业务摘要','','如 3 号楼钢板到货',2000)+
 '<details class="pe-more" '+(old.docDate||old.docNo||old.partner||old.note?'open':'')+'><summary>往来单位、单据日期与备注</summary>'+
 '<div class="pe-grid"><div class="pe-wide">'+field('partner','供应商 / 客户')+'</div>'+field('docDate','单据日期','type="date"')+field('docNo','原单号')+
 '<label class="pe-wide">备注<textarea maxlength="5000" name="note" rows="2">'+esc(old.note)+'</textarea></label></div></details></section>'+
 '<section class="pe-box"><div class="pe-split"><h3>材料明细</h3><output class="pe-amount"></output></div><div class="pe-lines" hidden></div>'+
 '<div class="pe-grid">'+btn('line',icon('add')+'添加明细','pe-add')+btn('amount','只记总金额','pe-add')+'</div><p class="pe-hint pe-total"></p></section>'+
 '<details class="pe-box pe-pay" '+(old.direction&&old.direction!=='未登记'?'open':'')+'><summary>结算登记<span></span></summary>'+
 '<div class="pe-grid">'+select('direction','收付方向',['未登记','应付','应收'])+select('method','结算方式',['未指定','现结','月结','预付','分期','完工结算','其他'])+
 select('payment','收付渠道',['未指定','微信','银行转账','现金','支付宝','承兑','混合','其他'])+field('paid','累计已结（元）','inputmode="decimal"','未结填 0',20)+
 '<div class="pe-wide">'+field('paidDate','最近收付日','type="date"')+'</div><p class="pe-wide pe-hint">填写收付方向、已结金额及完整明细金额后，才计入应收应付余额。</p></div></details>'+
 '<button type="submit" class="pe-save pe-solid">'+icon('tick')+'保存到手机并待同步</button>'+
 '<div class="pe-split"><p class="pe-hint">同步后在电脑台账核对</p>'+btn('clear','清空草稿','pe-danger')+'</div>'+
 '<dialog class="pe-lightbox"><img alt="单据照片">'+btn('close','关闭')+'</dialog></form>';
 const form=root.querySelector('.pe-form'),$=s=>form.querySelector(s),input=k=>form.elements.namedItem(k);
 const lines=$('.pe-lines'),status=$('.pe-status'),raw=input('raw'),urls=[];
 const values=row=>Object.fromEntries([...row.querySelectorAll('[data-cell]')].map(el=>[el.dataset.cell,el.value]));
 const collect=()=>({record:{...Object.fromEntries([...form.querySelectorAll('[name]')].map(el=>[el.name,el.value])),items:[...lines.children].map(values)},files:[...files]});
 const warn=s=>{const w=$('.pe-warn');w.hidden=!s;w.textContent=s};
 const info=(msg,bad=false)=>{status.textContent=msg;status.classList.toggle('pe-danger',bad)};
 let busy=false,dirty=false,writing=null,lastFailure=null,nextDispose=null;
 async function drain(){
  while(dirty){
   dirty=false;
   try{await ctx.saveDraft(collect());lastFailure=null;if(!dirty)info('草稿已存到手机')}
   catch(err){lastFailure=err;const msg='草稿未保存。'+message(err);info(msg,true);ctx.notify(msg)}
  }
 }
 function save(){
  if(!root.contains(form))return;
  dirty=true;info('正在保存草稿…');
  if(!writing)writing=drain().finally(()=>{writing=null;if(dirty)save()});
  return writing
 }
 async function flush(){while(writing)await writing;if(lastFailure)throw lastFailure}
 form.flush=async()=>{if(busy)throw Error('请等待当前操作完成。');await flush()};
 function setBusy(v){
  busy=v;
  for(const el of form.querySelectorAll('button,input,select,textarea'))el.disabled=v;
  form.setAttribute('aria-busy',String(v))
 }
 function addLine(item={}){
  const el=document.createElement('div');el.className='pe-row';
  const cell=(k,t,n=24,extra='')=>'<label>'+t+'<input data-cell="'+k+'" maxlength="'+n+'" value="'+esc(item[k])+'" '+extra+'></label>';
  const dec='inputmode="decimal"';
  el.innerHTML='<div class="pe-split"><b></b>'+btn('remove','移除','pe-danger')+'</div><div class="pe-grid">'+cell('name','品名',300)+cell('spec','规格',300)+
  '<div class="pe-grid pe-numbers pe-wide">'+cell('qty','数量',24,dec)+cell('unit','单位',40)+cell('price','单价',24,dec)+'</div>'+
  '<label class="pe-itemtotal pe-wide">金额（元）<input data-cell="amount" inputmode="decimal" maxlength="24" value="'+esc(item.amount)+'" placeholder="自动计算"></label>'+
  '<details class="pe-more pe-wide" '+(item.weight!=null&&item.weight!==''||item.note?'open':'')+'><summary>重量与明细备注</summary><div class="pe-grid">'+cell('weight','重量（kg）',24,dec)+cell('note','备注',500)+'</div></details></div>';
  if(item.amount==null||item.amount===''||product(item)===num(item.amount))el.querySelector('[data-cell="amount"]').dataset.auto='1';
  lines.append(el);return el
 }
 function recalc(){
  let cents=0,known=0,count=0;
  [...lines.children].forEach((el,k)=>{
   el.querySelector('b').textContent='明细 '+(k+1);
   const item=values(el),amount=el.querySelector('[data-cell="amount"]');
   if(amount.dataset.auto)amount.value=item.amount=String(product(item)??'');
   if(!hasData(item))return;
   count++;const v=num(item.amount);
   if(Number.isFinite(v)){known++;cents+=Math.round(v*100+1e-8)}
  });
  lines.hidden=!lines.children.length;
  $('.pe-amount').textContent=known?'¥ '+fmt(cents/100):'—';
  $('[data-act="amount"]').hidden=!!count;
  $('.pe-total').textContent=!count?'可只保存照片或文件，稍后补录明细。':count>known?'还有 '+(count-known)+' 行缺少有效金额，合计仅含已填部分。':'共 '+count+' 行，数量 × 单价自动计价。手填金额将保留。';
  const dir=input('direction').value,paid=num(input('paid').value),balance=round(cents/100-paid);
  $('.pe-pay summary span').textContent=dir==='未登记'||!count||known!==count||!Number.isFinite(paid)?dir:
   balance===0?'已结清':(balance<0?'超额':dir==='应付'?'待付':'待收')+' ¥'+fmt(Math.abs(balance))
 }
 const release=()=>{for(const url of urls.splice(0))if(url)URL.revokeObjectURL(url)};
 function showFiles(){
  release();const div=$('.pe-files');div.hidden=!files.length;
  div.innerHTML=files.map((f,i)=>{
   const img=image.test(f.name);urls.push(img?URL.createObjectURL(f):'');
   return '<div class="pe-file" data-file="'+i+'">'+(img?btn('preview','<img alt="预览" loading="lazy" src="'+esc(urls[i])+'">','pe-preview'):'<span class="pe-preview">'+esc(f.name.split('.').pop().toUpperCase())+'</span>')+
    '<span><span class="pe-clip">'+esc(f.name)+'</span><span class="pe-hint">'+(f.size<1048576?Math.ceil(f.size/1024)+' KB':(f.size/1048576).toFixed(1)+' MB')+'</span></span>'+
    btn('read','识别')+'<button type="button" data-act="drop" aria-label="移除附件" class="pe-remove">'+icon('close')+'</button></div>'
  }).join('')+(files.length?'<p class="pe-hint">共 '+files.length+' 份。识别需连接电脑，离线时可直接保存。</p>':'')
 }
 async function addFiles(list){
  const errors=[];
  for(const src of list){
   if(files.length>=32){errors.push('已达 32 份上限，其余附件请另存一单。');break}
   const f=await prepare(src),ext='.'+f.name.split('.').pop().toLowerCase(),limit=ext==='.xlsx'?210:20;
   if(!formats.split(',').includes(ext)||f.name.length>255||!f.size||f.size>limit*1048576){errors.push(f.name+' 未添加，请检查格式、名称和大小（上限 '+limit+' MB）。');continue}
   if(files.some(a=>a.size===f.size&&a.name===f.name&&a.lastModified===f.lastModified)&&!confirm(f.name+' 可能已添加，仍要再加一份吗？'))continue;
   files.push(f);
   if(/\.hei[cf]$/i.test(src.name)&&/\.jpg$/i.test(f.name))errors.push('已将 HEIC 转为 JPG，请在相册保留原图。')
  }
  showFiles();warn(errors.join('\n'));save()
 }
 async function paste(){
  try{
   const entries=await navigator.clipboard.read(),blobs=[];
   for(const e of entries){
    const type=e.types.find(t=>t.startsWith('image/'));
    if(type)blobs.push(new File([await e.getType(type)],'微信图片-'+Date.now()+'.'+type.split('/')[1],{type}));
    else if(e.types.includes('text/plain')){
     const text=await (await e.getType('text/plain')).text();
     if(raw.value.length+text.length+1>100000)throw Error();
     raw.value+=(raw.value?'\n':'')+text;$('.pe-raw').open=true;save()
    }
   }
   if(blobs.length)return addFiles(blobs);
   if(!raw.value)throw Error()
  }catch{ $('.pe-raw').open=true;ctx.notify('请在原文框长按粘贴，或从相册选择。') }
 }
 async function read(file,isText=false){
  if(!file?.size)throw Error('请先粘贴文字。');
  warn('电脑正在识别，请稍候…');
  let res;
  try{res=await ctx.read(file)}catch(e){warn('暂时无法识别。可离线保存，连接电脑后再核对。');throw e}
  const pages=res.pages||[],src=res.fields||{},single=!src.items?.length&&pages.length===1?pages[0].fields:null;
  const data=single?.items?.length?single:src,notes=[...(res.notes||[]),...(data.warnings||[])];
  const text=[res.text,...pages.map(p=>p.text)].filter(Boolean).join('\n');
  if(!isText&&text&&!raw.value.includes(text)){
   const combined=[raw.value,text].filter(Boolean).join('\n');
   if(combined.length>100000)notes.push('原文超过 10 万字，请对照附件核对。');
   raw.value=combined.slice(0,100000)
  }
  if(res.archiveIds?.length||res.archivePhoto||pages.some(p=>p.photo))notes.unshift('发现相同的历史凭证，请先查账并避免重复记账。');
  const historic=ctx.seed?.photos?.[res.archivePhoto]?.docDate?.slice(0,10);
  if(historic&&data.docDate&&historic!==data.docDate)notes.unshift('此前的单据日期为 '+historic+'，与识别日期不一致，请对照原件。');
  if(pages.length>1)notes.push('内嵌图片共 '+pages.length+' 张，请在电脑逐张核对。');
  if(kinds.includes(data.kind)&&input('kind').value!==data.kind&&confirm('识别为“'+data.kind+'”，修改业务类型吗？'))input('kind').value=data.kind;
  for(const k of ['project','partner','title','docNo','docDate']){
   const val=String(data[k]||'').trim(),el=input(k);
   if(!val)continue;
   if(k==='docDate'&&(!/^\d{4}-\d\d-\d\d$/.test(val)||+val.slice(0,4)>+today().slice(0,4)+1)){notes.push('疑似异常日期 '+val+'，请核对原件。');continue}
   if(!el.value&&val.length<=(k==='title'?2000:200))el.value=val;
   if(val!==el.value)notes.push('另识别出 '+val+'，请核对。');
   el.closest('details')?.setAttribute('open','')
  }
  if(input('docDate').value&&input('docDate').value!==input('date').value)notes.unshift('单据日期 '+input('docDate').value+'，归档日期 '+input('date').value+'，请核对。');
  if(data.total!=null)notes.unshift('票面合计 ¥ '+fmt(data.total));
  let items=data.items||[];
  if(items.length){
   if(![...lines.children].some(row=>hasData(values(row)))){
    lines.innerHTML='';items.slice(0,500).forEach(addLine);notes.unshift('已带入 '+lines.children.length+' 行，请核对数量、单价与金额。')
   }else notes.push('已保留录入的明细，未重复带入 '+items.length+' 行。')
  }
  recalc();save();warn([...new Set(notes)].join('\n')||'已识别，请核对单据。')
 }
 async function task(action){
  if(busy)return;
  setBusy(true);try{await action()}catch(e){ctx.notify(message(e))}finally{setBusy(false)}
 }
 function change(el){
  if(el.type==='file'||busy)return;
  if(el===input('project')){
   const div=$('.pe-suggest'),q=el.value.trim().toLowerCase();
   div.innerHTML=[...projects].filter(([k,v])=>k!==el.value&&v.toLowerCase().includes(q)).slice(0,6).map(([name])=>btn('project',esc(name))).join('');
   div.hidden=!div.children.length
  }
  if(el.dataset.cell==='amount'){if(el.value)delete el.dataset.auto;else el.dataset.auto='1'}
  recalc();save()
 }
 form.oninput=e=>change(e.target);
 input('project').onfocus=()=>{if(!input('project').value){const d=$('.pe-suggest');d.innerHTML=[...projects.keys()].slice(0,5).map(k=>btn('project',esc(k))).join('');d.hidden=!d.children.length}};
 form.onchange=e=>{
  const el=e.target;
  if(el.type==='file'){const list=[...el.files];el.value='';if(list.length)task(()=>addFiles(list))}
  else if(el.type==='date'||el.tagName==='SELECT')change(el)
 };
 form.onpaste=e=>{const list=[...(e.clipboardData?.files||[])];if(list.length){e.preventDefault();task(()=>addFiles(list))}};
 form.onclick=e=>{
  const b=e.target.closest('button[data-act]');if(!b||busy)return;
  const k=b.dataset.act,i=Number(b.closest('[data-file]')?.dataset.file);
  if(['camera','album','file'].includes(k))return $('[data-source="'+k+'"]').click();
  if(k==='paste')return task(paste);
  if(k==='read')return task(()=>read(files[i]));
  if(k==='parse')return task(()=>read(new File([raw.value.trim()],'微信文字.txt',{type:'text/plain'}),true));
  if(k==='preview'){$('dialog img').src=urls[i];return $('dialog').showModal()}
  if(k==='close')return $('dialog').close();
  if(k==='drop'){if(!confirm('移除附件 '+files[i].name+'？已填入的内容会保留。'))return;files.splice(i,1);showFiles();warn('')}
  if(k==='project'){input('project').value=b.textContent;$('.pe-suggest').hidden=true}
  if(k==='line'||k==='amount'){
   if(lines.children.length>=500)return ctx.notify('最多 500 行，请分单。');
   const el=addLine(k==='line'?{}:{name:'合计'});recalc();el.querySelector(k==='line'?'[data-cell=name]':'[data-cell=amount]').focus()
  }
  if(k==='remove'){const row=b.closest('.pe-row');if(hasData(values(row))&&!confirm('移除这行明细？'))return;row.remove()}
  if(k==='clear'){
   if(confirm('清空这张草稿及附件？已保存的单据不受影响。'))task(async()=>{while(writing)await writing;await ctx.saveDraft(null);release();nextDispose=window.pocketEntry(root,{...ctx,draft:null})});
   return
  }
  recalc();save()
 };
 function checked(){
  const d=collect(),r=d.record;
  for(const el of form.querySelectorAll('[maxlength]')){
   if(el.value.length>el.maxLength||el.value.includes('\0'))throw Error('内容过长或含有无效字符，请检查 '+(el.closest('label')?.firstChild?.textContent||'原文')+'。')
  }
  for(const [k,v] of Object.entries(r))if(typeof v==='string')r[k]=v.trim();
  const check=(s,money=false)=>{let v=num(s);if(Number.isNaN(v)||money&&v!=null&&round(v)!==v)throw Error('请输入有效的非负数字，金额最多两位小数。');return v};
  if(!r.date||[r.date,r.docDate,r.paidDate].some(v=>v&&!/^\d{4}-\d\d-\d\d$/.test(v)))throw Error('请核对日期。');
  if(r.direction==='未登记'&&(r.paid||r.paidDate||r.method!=='未指定'||r.payment!=='未指定')){$('.pe-pay').open=true;throw Error('请先选择应付或应收。')}
  r.paid=check(r.paid,true);
  let cents=0,mismatch=false;
  r.items=r.items.filter(hasData).map((item,i)=>{
   if(!item.name.trim())throw Error('请补充第 '+(i+1)+' 行品名。');
   for(const k of ['qty','price','amount','weight'])item[k]=check(item[k],k==='amount');
   if(item.name==='合计'&&item.amount==null)throw Error('请填写总金额。');
   if(item.weight==null&&/^(吨|t)$/i.test(item.unit)&&item.qty*1000>max)throw Error('重量超出范围。');
   if(product(item)!=null&&item.amount!==product(item))mismatch=true;
   cents+=Math.round(item.amount*100);return item
  });
  if(cents/100>max)throw Error('金额超出范围。');
  if(!r.title&&!r.project&&!r.raw&&!r.note&&!r.items.length&&!files.length)throw Error('请添加附件或填写单据内容。');
  if(mismatch&&!confirm('部分金额与数量乘单价不一致，仍按手填金额保存吗？'))return;
  if((r.docNo||r.title)&&[...(ctx.state?.records||[]),...(ctx.seed?.records||[])].some(x=>r.date===x.date&&r.kind===x.kind&&((r.docNo&&x.docNo===r.docNo)||(r.title&&r.title===x.title)))&&!confirm('同日同类型的台账中已有相同单号或摘要，仍要再保存一笔吗？'))return;
  return d
 }
 form.onsubmit=e=>{e.preventDefault();task(async()=>{recalc();save();await flush();const draft=checked();if(draft)await ctx.submit(draft)})};
 (old.items||[]).forEach(addLine);showFiles();recalc();return ()=>{release();nextDispose?.()}
};
})();
