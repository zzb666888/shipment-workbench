'use strict';
// 只读导航与原生表单。外部链接不会提交业务、读取任意路径或写入电脑。
function openWorkspaceLink(){
 if(!ledgerInfo||saveBusy||dlg.open||zoom.open)return;
 const [route,search]=location.hash.slice(1).split('?');
 const q=new URLSearchParams(search||'');
 if(route==='import')act('import');
 else if(route==='new')act('add');
 else if(route==='record'&&get(q.get('id')))detail(q.get('id'));
 else if(defs.some(d=>d[0]===route)){
  const date=q.get('date')||'';
  go(route,{query:(q.get('q')||'').slice(0,100),filter:/^\d{4}(-\d\d){0,2}$/.test(date)?date:'',kind:kinds.includes(q.get('kind'))?q.get('kind'):''});
 }else return;
 history.replaceState(null,'',location.pathname+location.search)
}
window.addEventListener('hashchange',openWorkspaceLink);
window.addEventListener('keydown',ev=>{
 if(!ev.altKey||ev.ctrlKey||ev.metaKey||!ledgerInfo||saveBusy||dlg.open||zoom.open)return;
 const dest={KeyI:'import',KeyN:'add',KeyJ:'talk'}[ev.code];if(dest){ev.preventDefault();act(dest)}
});
async function showClassification(button){
 const target=$('#archiveReport');if(!target||button.disabled)return;
 target.textContent='正在核对分类照片与原件…';button.disabled=true;
 try{
  const r=await ledgerJSON('/classify',{});
  target.innerHTML='<p>本次补存或更正 '+r.saved+' 张，已核对 '+r.existing+' 张，异常 '+r.errors.length+' 张。</p>'+
    (r.bookPhotos?'<p>由 Excel 管理的照片共 '+r.bookPhotos+' 张，不另存散图。请在业务台账查看待入表记录。</p>':'')+
    (r.errors.length?'<div class="hint warn">'+r.errors.map(e).join('<br>')+'</div>':'')+
    (r.paths.length?'<details><summary>查看分类位置</summary>'+r.paths.map(e).join('<br>')+'</details>':'')
 }catch(error){target.textContent=error.message}finally{button.disabled=false}
}
async function requestVision(file,question='',control=new AbortController()){
 const timer=setTimeout(()=>control.abort(),260000);
 try{
  const res=await fetch('/api/vision',{method:'POST',headers:{'X-Vision-Question':encodeURIComponent(question.slice(0,900))},body:file,signal:control.signal});
  const data=await res.json().catch(()=>({}));
  if(!res.ok||!(data.fields||data.answer))throw Error(data.error||'请重新启动电脑工作台后再试。');
  return data
 }finally{clearTimeout(timer)}
}
window.viewQuestion=(file,text)=>requestVision(file,text);
function handReviewState(p){
 return p.handConfirmed?'已对照原图确认':p.handQuestions?.length?'待核对 '+p.handQuestions.length+' 项':'核对结果'
}
function handReviewCard(p){
 const review=p.scan?.fields?.review,questions=p.handQuestions||[],checks=review?.checks||[];
 if(!review&&!questions.length)return '';
 const crops=(review?.crops||[]).filter(c=>c.data?.startsWith('data:image/jpeg;base64,'));
 const name=e(p.name),id=e(p.id),pending=questions.length&&!p.handConfirmed;
 return `<details class="visionDetail" data-hand-review="${id}" ${pending?'open':''} style="overflow-wrap:anywhere">
  <summary>原图复核 · <span data-hand-state>${handReviewState(p)}</span> · ${name}${review?.summary?'<br>'+e(review.summary):''}</summary>
  ${checks.length?'<p>'+checks.map(e).join('<br>')+'</p>':''}
  ${questions.length?'<div class="hint '+(pending?'warn':'')+'" data-hand-questions><b>原图核对项</b><br>'+questions.map(e).join('<br>')+'</div>':''}
  ${p.img?btn('previewFile','查看完整原图','img','link',files.indexOf(p),'查看完整原图 · '+p.name):''}
  ${crops.map((c,i)=>`<figure style="margin:10px 0"><figcaption>${e(c.label)} <button type="button" class="btn link" data-hand-zoom aria-pressed="false">放大局部</button></figcaption>
   <div style="overflow:auto"><img src="${e(c.data)}" alt="${name} · ${e(c.label||'原图局部 '+(i+1))}" draggable="false" style="display:block;width:100%;height:auto"></div></figure>`).join('')}
  ${questions.length&&!formBase.demo?`<label style="cursor:pointer"><input type="checkbox" data-hand-confirm="${id}" aria-label="已对照原图确认 · ${name}" ${p.handConfirmed?'checked':''}> 已对照原图确认，相关信息已核实</label>`:''}
 </details>`
}
function openHandReview(id){
 const card=$$('[data-hand-review]').find(el=>el.dataset.handReview===id);
 if(!card)return toast('该附件已移除，请查看当前单据。');
 if($('#dialogFlow'))showPane('sheet');
 card.open=true;card.querySelector('summary').focus({preventScroll:true});card.scrollIntoView({block:'start'})
}
document.addEventListener('click',ev=>{
 const open=ev.target.closest('[data-hand-open]');
 if(open)return openHandReview(open.dataset.handOpen);
 const zoomButton=ev.target.closest('[data-hand-zoom]');if(!zoomButton)return;
 const enlarge=zoomButton.getAttribute('aria-pressed')!=='true';
 zoomButton.closest('figure').querySelector('img').style.width=enlarge?'200%':'100%';
 zoomButton.setAttribute('aria-pressed',String(enlarge));zoomButton.textContent=enlarge?'适合宽度':'放大局部'
});
document.addEventListener('change',ev=>{
 const input=ev.target.closest('#editor [data-hand-confirm]');if(!input)return;
 const p=files.find(x=>x.id===input.dataset.handConfirm);if(!p)return;
 p.handConfirmed=input.checked;formDirty=true;
 const card=input.closest('[data-hand-review]');
 card.querySelector('[data-hand-state]').textContent=handReviewState(p);
 card.querySelector('[data-hand-questions]').classList.toggle('warn',!p.handConfirmed)
});
function renderVisionTools(){
 const list=$('#filelist');if(!list)return;
 let box=$('#visionTools');
 if(!box){box=document.createElement('div');box.id='visionTools';box.setAttribute('aria-live','polite');list.after(box)}
 const pictures=files.filter(p=>p.img||/\.(heic|heif|tiff?)$/i.test(p.name));
 box.innerHTML=files.map(handReviewCard).join('')+pictures.map(p=>{
  let result=p.vision,rows=result?.items||[];
  let title=pictures.length>1?'复核 '+p.name:'AI 看原图';
  let text=p.visionBusy?'千问正在看原图，请稍候…':p.visionError||'适合漏行、手写和错列，结果需与原件核对。';
  return '<div class="visionLine">'+(p.visionBusy?'':btn('inspectPhoto',result?'重新看图':title,'img','pale',p.id))+'<small>'+e(text)+'</small></div>'+
  (!result?'':'<details class="visionDetail" open><summary>视觉复核 · '+e(result.title||p.name)+' · '+rows.length+' 行</summary><p>'+e([result.project,result.partner,result.docDate,result.docNo,result.total!=null?'合计 '+money(result.total):''].filter(Boolean).join('　'))+'</p>'+
   (rows.length?'<div class="scroll"><table class="rows"><thead><tr><th>品名</th><th>规格</th><th>数量</th><th>重量 kg</th><th>单价</th><th>金额</th></tr></thead><tbody>'+rows.map(x=>'<tr>'+[x.name,x.spec,x.qty==null?'—':x.qty+x.unit,x.weight,x.price,x.amount].map(t=>'<td>'+e(t??'—')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'')+
   '<p>'+e(result.warnings.join('　'))+'</p>'+btn('applyPhoto','核对后带入草稿','check','pale',p.id)+'</details>')
 }).join('')
}
async function inspectPhoto(id){
 const p=files.find(x=>x.id===id);if(!p||p.visionBusy)return;
 if(busyCount)return toast('常规识别完成后即可复核。');
 const token=editorToken;
 p.visionBusy=true;p.visionError='';renderVisionTools();
 try{
  let file=p.file||await readBlob(id),res=await requestVision(file);
  if(editorToken!==token||!files.includes(p))return;
  p.vision=res.fields;
  if($('#dialogFlow'))chatBubble('已看过原图，读到 '+p.vision.items.length+' 行明细。展开左侧「视觉复核」核对后，可以带入草稿。')
 }catch(err){p.visionError=err.name==='AbortError'?'复核超时，可重新尝试。':err.message}
 finally{p.visionBusy=false;if(editorToken===token&&files.includes(p))renderVisionTools()}
}
function applyPhoto(id){
 const p=files.find(x=>x.id===id),result=p?.vision;
 if(!result||busyCount)return;
 const rows=result.items;
 if(rows.length&&getLines().length&&!confirm('替换目前的材料明细？手填的项目、日期、编号将保留。'))return;
 for(const k of ['project','partner','title','docNo','docDate']){
  const value=result[k],ctrl=$('#editor [name="'+k+'"]');
  if(!value||!ctrl||wasTouched.has(k)||(ctrl.value&&ctrl.value!==proposed[k]))continue;
  ctrl.value=value;wasTouched.add(k)
 }
 if(rows.length){
  $('#lines').innerHTML=rows.map(lineRow).join('');wasTouched.add('items');summarize()
 }
 const status=$('#editor [name="status"]');if(status)status.value='待核对';
 formDirty=true;renderDatePanel();refreshScanPrompts();toast('已带入待核对草稿，请另行确认归档日期。')
}
async function autoReadPhoto(p,z,control){
 if(z.type!=='image'||z.archivePhoto||z.fields.items?.length||!p.file||z.text.length>6000)return;
 // 手写气瓶回收单的两列瓶数容易被视觉模型解释为金额，不自动生成财务明细。
 if(z.fields.bottleSlip||z.fields.scenePhoto)return;
 // 普通 OCR 未提取出明细时才自动复核，费用、日期不自动写入。
 if(!/数量|规格|货物|单价|金额|合计|名称|明细|构件|材料|发货|送货|清单|收据|收款|付款|销售|采购|订单|出库|入库|过磅/.test(z.text)&&z.text.trim().length>18)return;
 p.visionBusy=true;p.info='千问正在复核原图…';fileList();
 try{
  const res=await requestVision(p.file,'',control);
  p.vision=res.fields;
  z.notes.push('常规识别缺少明细，已用本机千问看图。请在「视觉复核」中确认结果。')
 }catch(err){if(control.signal.aborted)throw err;p.visionError=err.message}
 finally{p.visionBusy=false}
}
// 自动化和读屏工具都能根据稳定名称定位单据与表单。
for(const [id,name] of [['dlg','业务操作'],['zoom','原件预览'],['main','工作台内容']]){
 const node=document.getElementById(id);if(node)node.setAttribute('aria-label',name)
}
const labelDialogs=()=>{
 for(const x of document.querySelectorAll('#dlg [name],#dlg textarea,#dlg select,#dlg input:not([type="hidden"])')){
  if(x.hasAttribute('aria-label'))continue;
  const label=x.closest('label')?.firstChild?.textContent?.trim()||x.placeholder||x.name;
  if(label)x.setAttribute('aria-label',label.slice(0,60))
 }
};
new MutationObserver(labelDialogs).observe(dlg,{childList:true,subtree:true});
setInterval(()=>{if(!document.hidden&&!dlg.open&&!zoom.open&&!saveBusy&&ledgerInfo){
 fetch('/api/status',{cache:'no-store'}).then(r=>r.json()).then(s=>{
  if(Number.isInteger(s.revision)&&s.revision!==stateVersion)return syncLedger()
 }).catch(()=>{})
}},30000);
if(ledgerInfo)openWorkspaceLink();

const originalNames={'焊材':'焊材进货单','气体':'气体进货单','涂料':'油漆进货单','进货':'钢材进货单（带 1 的原表）','来料':'来料加工单','发货':'当日发货单'};
function originalBookButton(r){
 const done=Array.isArray(ledgerInfo?.pendingBooks)&&!ledgerInfo.pendingBooks.includes(r.id);
 return originalNames[r.kind]&&r.attach?.some(p=>p.img||/\.(heic|heif|tiff?)$/i.test(p.name))?btn('toExcel',done?'查看入表回执':'归入原 Excel','file','pale',r.id):''
}
function originalBookQueue(){
 const pending=(ledgerInfo?.pendingBooks||[]).map(get).filter(Boolean);
 return !pending.length?'':'<section id="dueBooks" class="panel padded"><h2>已保存，尚未全部写入 Excel · '+pending.length+' 笔</h2>'+pending.map(r=>'<div class="bookLine">'+badge(r.kind)+'<b>'+e(r.date)+'</b><span>'+e([r.project||r.title,r.docNo].filter(Boolean).join(' · '))+'</span><span class="warn">'+(ledgerInfo.retryBooks?.includes(r.id)?'表格占用，关闭后自动重试':e(ledgerInfo.pendingReasons?.[r.id]||'待核对入表'))+'</span>'+originalBookButton(r)+'</div>').join('')+'</section>'
}
function originalPhotoCard(p,k,j){
 const lock=p.done?' disabled':'';
 const display=img(p.id,'bookShot','第 '+(j+1)+' 张照片');
 const weld=k==='焊材'&&!p.done;
 return '<section class="bookCard" data-pid="'+e(p.id)+'"><div class="bookImage">'+display+'</div>'+
 (weld?'<div class="bookCompare"><div>顺时针 90°'+display+'</div><div>逆时针 90°'+display+'</div></div>':'')+
 '<label><input type="checkbox" class="pickPhoto" '+(p.done?'disabled':'checked')+'> '+(j+1)+'. '+e(p.name)+'</label>'+
 '<small>'+e(p.why)+'</small><label>日期 <input class="bookDay" type="date" value="'+e(p.day)+'"'+lock+'></label>'+
 (p.done||k==='发货'?'':'<label>转正 <select class="angle">'+(k==='气体'?'<option value="auto">竖图自动逆时针转正</option>':'')+
 '<option value="0">保持原方向</option><option value="-90">顺时针 90°</option><option value="90">逆时针 90°</option><option value="180">旋转 180°</option></select></label>'+
 (k==='进货'?'<label>校正倾斜 <input type="number" class="slant" value="0" min="-3" max="3" step="0.1"> °</label>':'')+
 (k==='来料'?'<label>照片内容 <select class="rank"><option value="0">签字单据</option><option value="1">电脑单据</option><option value="2" '+(j?'selected':'')+'>装车或现场照片</option><option value="3">微信截图</option></select></label>':''))+
 '</section>'
}
function originalChecks(r){
 const inputs=(type,value='',extra='')=>'<input type="number" class="'+type+'" value="'+e(value)+'" min="0" step="any" required '+extra+'>';
 if(r.kind==='涂料')return '<h3>票面核算</h3>'+r.items.map(i=>'<div class="bookLine paintCheck"><b>'+e(i.name)+'</b><label>每组或桶 kg '+inputs('kg',i.qty&&i.weight?+((i.weight/i.qty).toFixed(4)):'')+'</label><label>每 kg 单价 '+inputs('cost',i.price??'')+'</label><label><input type="checkbox" class="checkedPrice"> 已核实差价</label></div>').join('')+'<label>单据印刷合计（元） '+inputs('total')+'</label>';
 if(r.kind==='来料')return '<h3>米数与支数核对</h3>'+r.items.map(i=>'<div class="bookLine"><b>'+e(i.name)+' '+e(i.spec)+' · '+e(i.qty)+e(i.unit)+'</b><label>单据支数 '+inputs('pieces',(i.note||"").match(/(\d+)\s*支/)?.[1]||'')+'</label></div>').join('')+
 '<div class="bookLine"><label>手写合计支数 '+inputs('total')+'</label><label>签收日期 <input type="date" id="signed"></label><label><input type="checkbox" id="nonstandard"> 非 12 米定尺，已在原备注注明</label></div>';
 if(r.kind==='发货')return '<label>补拍说明 <input type="text" id="shipNote" maxlength="200" placeholder="需要特别注明的补拍日期、核查原因"></label>';
 if(r.kind==='气体')return '<details><summary>核对充装量</summary><div class="bookLine">'+['充装前','充装后','实际充装'].map((label,i)=>'<label>'+label+inputs('gasValue','','').replace('required','')+'</label>').join('')+'<output id="gasStatus"></output></div></details>';
 return ''
}
async function openOriginalBook(id){
 const r=get(id),version=stateVersion;if(!r||!r.local)return;
 let plan;
 try{plan=await ledgerJSON('/originalBook',{id,version,plan:true})}catch(err){return toast(err.message)}
 const pending=plan.photos.filter(p=>!p.done),k=plan.kind;
 const ready=pending.length&&!(['来料','涂料'].includes(k)&&!r.items.length);
 showDialog(originalNames[k]+' · '+(pending.length?'待归入 '+pending.length+' 张':'已核对'),'<form id="bookForm"><div class="bookLine"><b>'+e(r.project||r.title)+'</b><span>'+e(r.partner||'')+' '+e(r.docNo||'')+'</span></div>'+
 (pending.length&&ledgerInfo?.pendingReasons?.[id]?'<div class="hint warn">'+e(ledgerInfo.pendingReasons[id])+'</div>':'')+'<p>'+(pending.length?'请核对每张照片的日期和朝向。同一批同日照片会放到一起，已入表照片会跳过。':'没有待补照片。')+'</p>'+
 '<div class="bookGrid">'+plan.photos.map((p,j)=>originalPhotoCard(p,k,j)).join('')+'</div>'+
 (pending.length&&r.items.length?'<h3>原单明细</h3>'+itemsTable(r.items):'')+
 (ready?originalChecks(r):pending.length?'<p class="hint warn">请先编辑业务并补齐单据明细。</p>':'')+
 '<div id="bookResult" role="status"></div></form>',
 btn('close','关闭')+btn('edit','编辑业务','edit','',id)+(ready?'<button class="btn primary" type="submit" form="bookForm">核对后写入原表</button>':''),'wide');
 const form=$('#bookForm'),report=$('#bookResult');
 for(const card of $$('.bookCard')){
  const angle=card.querySelector('.angle'),slant=card.querySelector('.slant'),shot=card.querySelector('.bookImage img');
  if(!angle)continue;
  function update(){
   const turn=angle.value==='auto'?(shot.naturalHeight>shot.naturalWidth?90:0):+angle.value;
   shot.style.transform='rotate('+(-turn-Number(slant?.value||0))+'deg)'
  }
  angle.onchange=update;if(slant)slant.oninput=update;shot.onload=update;update()
 }
 if($('#gasStatus'))form.oninput=()=>{
  const [a,b,c]=$$('.gasValue').map(t=>t.value===''?null:+t.value);
  $('#gasStatus').textContent=[a,b,c].includes(null)?'':Math.abs(b-a-c)<.005?'充装量相符':'差额 '+round(b-a-c,3)+'，请核对原单'
 };
 form.onsubmit=async ev=>{
  ev.preventDefault();
  const button=dlg.querySelector('[form=bookForm]');if(!button||button.disabled)return;
  const photos={};
  for(const card of $$('.bookCard')){
   if(!card.querySelector('.pickPhoto').checked)continue;
   const ang=card.querySelector('.angle')?.value||'0';
   const day=card.querySelector('.bookDay').value;
   if(!day)return toast('请填写单据日期');
   photos[card.dataset.pid]={day,angle:ang==='auto'?ang:Number(ang)+Number(card.querySelector('.slant')?.value||0),order:Number(card.querySelector('.rank')?.value||0)}
  }
  if(!Object.keys(photos).length)return toast('请勾选待写入的照片。');
  const options={pieces:$$('.pieces').map(t=>+t.value),total:Number(form.querySelector('.total')?.value||0),signed:$('#signed')?.value,nonstandard:!!$('#nonstandard')?.checked,note:$('#shipNote')?.value,
   paint:$$('.paintCheck').map(line=>({unit:+line.querySelector('.kg').value,price:+line.querySelector('.cost').value,checked:line.querySelector('.checkedPrice').checked}))};
  button.disabled=true;report.textContent='正在核对原表、追加图片并回读，请稍候…';report.scrollIntoView({block:'nearest'});
  try{
   const res=await ledgerJSON('/originalBook',{id,version,photos,options});
   report.innerHTML=res.results.map(x=>'<p><b>'+e(x.day)+' · 新增 '+x.added+' 张，表内共 '+x.total+' 张</b><br>'+e(x.path)+(x.dateRow?'<br>第 '+x.start+'–'+x.end+' 行，日期行 '+x.dateRow:'')+(x.backup?'<br>备份 '+e(x.backup):'')+'</p>'+(x.preview?'<img alt="WPS 入表核验截图" style="width:100%" src="data:image/png;base64,'+e(x.preview)+'">':'')).join('')+
    (res.skipped?'<p>跳过已入表 '+res.skipped+' 张。</p>':'')+res.warnings.map(s=>'<p class="hint warn">'+e(s)+'</p>').join('');
   if(res.failed)button.disabled=false;
   else{
    const complete=pending.length===Object.keys(photos).length;
    button.textContent=complete?'已核对完成':'已写入所选照片';
    for(const card of form.querySelectorAll('.bookCard')){
     if(!(card.dataset.pid in photos))continue;
     for(const input of card.querySelectorAll('input,select'))input.disabled=true;
     card.querySelector('.pickPhoto').checked=false;
     card.querySelector('small').textContent='已归入原表'
    }
    if(complete&&ledgerInfo.pendingBooks){
     const reason=ledgerInfo.pendingReasons?.[id];
     ledgerInfo.pendingBooks=ledgerInfo.pendingBooks.filter(x=>x!==id);
     ledgerInfo.retryBooks=(ledgerInfo.retryBooks||[]).filter(x=>x!==id);
     if(ledgerInfo.pendingReasons)delete ledgerInfo.pendingReasons[id];
     if(reason&&ledgerInfo.notice?.includes(reason))ledgerInfo.notice=ledgerInfo.notice.replace(reason,'').trim();
     if(!ledgerInfo.pendingBooks.length&&/未完成|请在业务详情点|原件已存|未全部入表/.test(ledgerInfo.notice||''))ledgerInfo.notice='';
     showStorageStatus();
     if($('#dueBooks'))$('#dueBooks').outerHTML=originalBookQueue();
     if($('#bookForm')===form){
      form.querySelector(':scope > .hint.warn')?.remove();
      const intro=form.querySelector(':scope > p');if(intro)intro.textContent='没有待补照片。';
      dlg.querySelector('.dh h2').textContent=originalNames[k]+' · 已核对';
      toast('本笔照片已全部归入原表，不需要重新保存。')
     }
    }else if(!complete){
     report.insertAdjacentHTML('beforeend','<p class="hint warn">还有照片待补，请从业务详情继续核对。</p>')
    }
   }
  }catch(err){report.textContent=err.message;button.disabled=false}
  report.scrollIntoView({block:'nearest'})
 };
 paintPhotos()
}
