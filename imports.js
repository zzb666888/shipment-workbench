'use strict';
// 每个文件独立识别。只有当前在看的结果才能填表，其他文件留在队列里。
const accepted='.png,.jpg,.jpeg,.bmp,.webp,.tif,.tiff,.heic,.heif,.xls,.xlsx,.docx,.csv,.tsv,.txt,.pdf,.json';
let waiting=[],batchTotal=0,reading=Promise.resolve(),batchRun=0,activeController=null,chosen=null,proposed={},wasTouched=new Set(),formDirty=false;
const initialBlank=()=>!formBase.id&&!formBase.fromPhone&&!files.length&&!getLines().length&&!$('#raw')?.value.trim()&&!['title','partner','note','paid','paidDate','docNo','docDate'].some(fval)&&!['kind','date','status','direction','payment','method'].some(k=>wasTouched.has(k));
function autoDrop(){
 return `<section class="autoDrop" aria-label="拖入资料自动识别">
 <button type="button" data-act="pickDirect" class="dropHero"><span class="dropIcon">${I('upload',23)}</span><span><b>拖入图片或文件，自动识别</b><small>${http?'微信图片可按 Ctrl + V 粘贴　·　Excel（含图片）、PDF、DOCX、照片和文本':'请用「启动工作台.cmd」打开，启用本机识别'}</small></span></button>
 <div>${http?btn('demo','试识别一张旧单','','link'):''}${btn('pickDirect','选择文件','dir','pale')}</div></section>`
}
function uploadBox(imp){
 return `<div class="drop ${imp?'large':''}" id="drop"><input id="attachments" hidden type="file" multiple accept="${accepted}"><button data-act="attach" type="button">${I('upload',22)}<span><b>拖入或选择文件，自动识别</b>　也可以粘贴微信图片</span></button><small>${http?'图片、Excel（含图片）、PDF、DOCX、CSV、文本或手机 JSON · 本机处理':'文件模式只能添加附件，请双击「启动工作台.cmd」开启自动识别。'}</small></div>
 <div id="splitChoice"><label><input type="checkbox" id="sameDoc"> 多个文件属于同一张单据</label><span>默认每个文件单独识别、逐笔保存</span></div>
 <div id="filelist"></div><div id="readout" aria-live="polite"></div>`
}
function beforeForm(){
 freshConversation();
 chosen=null;proposed={};wasTouched=new Set();formDirty=false
}
function discardBatch(){
 clearAhead();batchProject="";batchRun++;waiting=[];batchTotal=0;activeController?.abort();activeController=null;
 for(let p of files)if(p.file&&blobs.has(p.id)){URL.revokeObjectURL(blobs.get(p.id));blobs.delete(p.id)}
 files=[];chosen=null;busyCount=0
}
function cancelIntake(){
 if(saveBusy)return false;
 if(!$('#attachments'))return true;
 if((waiting.length||(!formBase.demo&&(formDirty||files.some(f=>f.file))))&&!confirm(waiting.length?'结束本批导入？当前和后面 '+waiting.length+' 份未保存的内容会放弃。':'放弃本次尚未保存的录入内容？'))return false;
 discardBatch();return true
}
// 只用原件摘要和历史凭证编号匹配，文件名和识别出的单号都不能证明是同一张。
function priorReceipts(p){
 if(!p.hash)return [];
 const pid=p.scan?.archivePhoto;
 return [...state.records.filter(r=>r.attach?.some(q=>q.hash===p.hash)),
  ...(pid?(pics[pid]?.records||[]).map(get).filter(r=>r?.photos?.includes(pid)):[])]
}
function sameReceipt(){
 if(formBase.id||formBase.demo||!files.length)return;
 const groups=files.map(priorReceipts);
 const matches=groups[0].filter(r=>groups.every(group=>group.some(q=>q.id===r.id)));
 return matches.find(r=>r.kind===fval('kind')&&r.date===fval('date'))||
  (!wasTouched.has('date')&&!wasTouched.has('kind')&&matches[0])
}
function displayQueue(){
 if(!$('#attachments'))return;
 let foot=dlg.querySelector('.df'),step=$('#queueStep'),save=dlg.querySelector('[data-act="saveRecord"]');
 if(!save)return;
 if(!step){foot.insertAdjacentHTML('afterbegin','<div id="queueStep"></div>');step=$('#queueStep')}
 if(batchTotal>1){
  step.innerHTML='第 <b>'+(batchTotal-waiting.length)+'</b> / '+batchTotal+' 份　'+(ahead?'<small>'+ahead.status+'</small>':'')+btn('skipScan',waiting.length?'跳过本份':'跳过并结束','','link');
  if(waiting.length&&waiting.every(f=>/\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(f.name)))step.innerHTML+=btn('joinBatch','余下 '+waiting.length+' 张合入本笔','clip','pale');
  save.querySelector('span').textContent=waiting.length?'保存并继续':'保存最后一份'
 }
 let locked=formBase.demo||files.some(p=>p.scan?.archiveIds?.length>1);
 save.hidden=!!locked;
 if(locked)step.innerHTML+=step.querySelector('.readonly')?'':'<span class="readonly">只读预览，不写入台账</span>';
 else step.querySelector('.readonly')?.remove();
 save.disabled=!!busyCount||saveBusy;
 step.querySelector('.sameReceipt')?.remove();
 const old=!locked&&!busyCount&&sameReceipt();
 if(old)step.insertAdjacentHTML('beforeend','<span class="sameReceipt" role="status">原件已入账 · '+e(old.date+' '+old.kind)+'，不会重复保存。'+
  (waiting.length?'':btn('openReceipt','查看原记录','book','link',old.id))+'</span>');
 $('#splitChoice').hidden=!!(files.length||formBase.id||formBase.fromPhone||batchTotal);
 $('#drop').classList.toggle('condensed',files.length>0);
 $('#drop').hidden=!!formBase.demo;
 let label=$('#drop button span');if(files.length)label.innerHTML='<b>继续添加同一张单据的附件</b>';
 else label.innerHTML='<b>拖入或选择文件，自动识别</b>　也可以粘贴微信图片';
}
function refreshScanPrompts(){
 const prompt=$('#scanPrompts');
 if(!prompt||!chosen)return;
 const notes=[];
 if(!fval('docDate')&&!chosen.fields.scenePhoto?.date)notes.push(chosen.fields.docDate?'单据日期待填。':'单据日期未读出，请确认归档日期。');
 if(!fval('project'))notes.push(chosen.projectHint?'项目线索为 '+chosen.projectHint+'，请确认项目。':'项目待指定。');
 prompt.textContent=notes.join('　');
 prompt.hidden=!notes.length
}
function readout(){
 let box=$('#readout');if(!box)return;
 displayQueue();renderDatePanel();
 if(!files.length){box.innerHTML='';return}
 let working=files.find(p=>p.stage==='reading'),errors=files.filter(p=>p.stage==='error');
 let s=working?`<div class="progressScan"><i></i><div><b>正在本机识别 · ${e(working.name)}</b><small>${files.filter(x=>x.stage==='done').length} / ${files.length} 份已完成　图片较多时请稍候</small></div>${btn('stopRead','停止识别','','bare')}</div>`:'';
 if(errors.length)s+=errors.map(p=>`<div class="scanWarn">${I('alert',16)}<div>${e(p.name)}　${e(p.info.replace(/。+$/,''))}。原附件仍在，可补录或重试。</div>${btn('retryRead','重试','','link',p.id)}</div>`).join('');
 if(chosen){
  let {p,fields,notes,refIds,source}=chosen;
  let lines=fields.items||[],amount=lines.filter(i=>i.amount!=null);
  let checks=uniq(notes.concat(fields.warnings||[]));
  if(!fields.kind&&!formBase.fromPhone)checks.push('请确认业务类型。');
  if(p.scan?.type==='image'&&fields.docNo)checks.push('单号可能有误，请核对数字和字母。');
  if(lines.length&&!checks.some(t=>t.includes('明细'))&&p.scan?.type==='image')checks.push('请对照原图核实是否有漏行或错位。');
  let original=refIds.length?'与历史记录 '+refIds.slice(0,3).join('、')+(refIds.length>3?' 等 '+refIds.length+' 笔':'')+' 重复，请勿重复入账。':'';
  let other=state.records.find(r=>r.id!==formBase.id&&r.attach?.some(q=>q.hash&&q.hash===p.hash));
  if(other)original='同一文件已在 '+other.date+' 的 '+other.id+' 记录中保存。';
  if(original)checks.unshift(original);
  let pages=p.scan?.pages||[];
  let pills=[['单据日期',fields.docDate||'待补'],['单号',fields.docNo||'—'],['材料明细',lines.length+' 行'],[fields.total!=null?'票面合计':'明细已列',money(fields.total??(amount.length?add(amount,i=>i.amount):null))]];
  if(fields.scenePhoto){
   const scene=fields.scenePhoto;source='装车现场照 · 水印与车牌复核';
   pills=[['水印日期',scene.date||'待核'],['项目标签',scene.project||'待核'],['车牌',scene.plate||'待核'],['明细','仅照片，不计价']]
  }
  s+=`<section class="scanResult"><div class="scanLabel">${I('check',17)}<b>${e(source)}</b><small>${fields.kind?e(fields.kind)+' · ':''}核对后保存</small></div><div class="scanValues">${pills.map(([k,v])=>fact(k,v)).join('')}</div>
  ${checks.length?'<div class="scanTips">'+e(uniq(checks).join('　'))+'</div>':''}
  <div class="scanTips" id="scanPrompts" hidden></div>
  ${pages.length?embeddedView(p):''}${refIds.length>1?'<details><summary>历史台账对应 '+refIds.length+' 笔业务</summary><div class="archiveRows">'+refIds.map(id=>get(id)).filter(Boolean).map(r=>'<p>'+e(r.date+'　'+r.id+'　'+r.title)+'</p>').join('')+'</div></details>':''}
  </section>`
 }else if(!busyCount&&!http)s+='<div class="scanWarn">当前仅支持保存附件。关闭本页并从「启动工作台.cmd」打开，才会自动识别。</div>';
 if(files.filter(x=>x.scan).length>1)s+='<p class="note">已按同一单据附加多份原件。明细只取一个来源，点击文件旁的“带入”可切换，避免同一单重复计价。</p>';
 box.innerHTML=s;refreshScanPrompts()
}
function embeddedView(p){
 let z=p.scan,pages=z.pages;
 return `<div class="emb"><div><b>文件内图片 · 已读 ${pages.length} 张</b><small>点击看大图，选“带入”可按图填表</small>${z.nextPage!=null?btn('morePages','继续读图','next','link',p.id):''}</div><div class="film">${pages.map((x,i)=>`<div class="slide"><button type="button" data-act="readPreview" data-id="${i}">${x.photo?img(x.photo):x.preview?'<img loading="lazy" alt="图 '+x.n+'" src="'+e(x.preview)+'">':I('img',32)}</button><small>图 ${x.n}　${x.photo?'已有凭证':x.fields?.items?.length?x.fields.items.length+' 行':x.text?'有文字':'待核对'}</small>${!z.archiveIds?.length||z.archiveIds?.length===1?btn('pageFill','带入','','link',i):''}</div>`).join('')}</div></div>`
}
function hintsForPhoto(id){
 let p=pics[id];if(!p)return {};
 let rr=p.records.map(get).filter(Boolean);
 return {docDate:String(p.docDate||'').slice(0,10),docNo:p.num,kind:p.kind,project:rr.length===1?rr[0].project:'',title:p.name,items:rr.flatMap(r=>r.items.filter(i=>i.photo===id)),warnings:['与历史原图 '+id+' 相同，已关联旧单供核对。']}
}
function matchingProject(text){
 let hit=proj.filter(p=>p.name.length>=2&&text.includes(p.name)).map(p=>p.name).sort((a,b)=>b.length-a.length);
 return hit.filter((s,i)=>!hit.slice(0,i).some(a=>a.includes(s)))
}

function exactImageFields(fields,id){
 const prev=hintsForPhoto(id),confirmed=prev.items||[];
 if(!fields.items?.length)return confirmed.length?{...fields,...prev,docDate:prev.docDate||fields.docDate,docNo:prev.docNo||fields.docNo,project:fields.project||prev.project}:fields;
 // 仅同一原图、品名和数值都相符时补回包装数，不从其他凭证拼凑数量。
 if(confirmed.length)fields.items=fields.items.map(item=>{
  const paired=confirmed.filter(q=>q.name&&norm(q.name)===norm(item.name)&&q.amount!=null&&q.amount===item.amount&&q.qty===item.qty&&unitCode(q.unit)===unitCode(item.unit));
  if(paired.length!==1)return item;
  const old=paired[0],pack=String(old.spec||'').match(/(?:^|·)\s*(\d+(?:\.\d+)?\s*(?:组|桶|包|件|袋|箱))\s*$/);
  let note=item.note||'';
  if(pack&&!/原单数量/.test(note))note=['原单数量 '+pack[1],note].filter(Boolean).join('　');
  return {...item,name:old.name,note}
 });
 return fields
}
function embeddedFacts(p){
 return (p?.scan?.pages||[]).map(x=>{
  const old=x.photo&&pics[x.photo],stamp=old?.time||'';
  return {n:x.n,doc:old?.docDate||x.fields?.docDate||'',stamp,kind:old?.type||'',timeSource:old?.timeSource||'',photo:x.photo}
 })
}
function scanHints(match){
 if(!match)return [];
 let hints=[];
 if(match.p?.scan?.review?.length)hints.push(...match.p.scan.review);
 if(match.fields?.scenePhoto&&match.fields?.review?.summary)hints.push('原图复核 · '+match.fields.review.summary+'。');
 if(match.archiveNote)hints.push('历史备注（需核实）'+match.archiveNote+'。');
 if(match.watermark)hints.push('照片水印 '+match.watermark+'，不代表收货日。');
 if(!fval('project')&&match.projectHint)hints.push('项目线索“'+match.projectHint+'”，请确认。');
 const {p,which}=match;
 const rows=embeddedFacts(p),dated=rows.filter(x=>x.doc&&x.doc!==fval('date'));
 if(rows.length)hints.push('文件内已读 '+rows.length+' 张图'+(which!=null?'，已带入图 '+rows[which]?.n:'')+'。');
 if(dated.length)hints.push(dated.slice(0,3).map(x=>'图 '+x.n+' 的单据参考日 '+x.doc).join('、')+'。');
 return hints
}

function scanChoice(p,which=null){
 let z=p.scan,refIds=uniq([...(z.archiveIds||[]),...(pics[z.archivePhoto]?.records||[])]),r=refIds.length===1?get(refIds[0]):null;
 const prior=priorReceipts(p);
 if(prior.length===1&&!formBase.id&&!formBase.demo)r=prior[0];
 let notes=[...z.notes],fields={...z.fields},source=z.type==='sheet'?'表格识别结果':z.type==='image'?'图片识别结果':z.type==='pdf'?'PDF 识别结果':'文件识别结果';
 let parts=z.pages.map(x=>x.photo?hintsForPhoto(x.photo):x.fields||{});
 let detailed=parts.map((x,i)=>x.items?.length?i:null).filter(i=>i!=null);
 if(which==null&&!fields.items?.length&&refIds.length<2&&parts.length){
  if(detailed.length===1)which=detailed[0];
  else if(parts.length===1)which=0;
  else if(detailed.length>1)notes.push('文件中多张图片含有明细，请选一张带入，其他单据请分开录入。')
 }
 if(which!=null){
  let v=parts[which],pic=z.pages[which];
  source='表内图 '+pic.n+' · '+(pic.photo?'已匹配原图':'识别结果');
  if(pic.photo)refIds=uniq([...refIds,...(pics[pic.photo]?.records||[])]);
  fields={...fields,...Object.fromEntries(Object.entries(v).filter(([,x])=>x!=null&&x!=='')),items:v.items||[],total:v.total??null,warnings:v.warnings||[]};
  // 图片没有可信票面日期时，整表日期只用于归档建议。
  fields.docDate=v.docDate||'';
  if(z.fields.kind==='发货'&&v.kind!=='退回')fields.kind='发货'
 }
 if(z.archivePhoto&&!formBase.demo)fields=exactImageFields(fields,z.archivePhoto);
 if(z.archivePhoto&&prior.length===1&&!formBase.demo){
  const existing=prior[0].items.filter(i=>i.photo===z.archivePhoto);
  if(existing.length&&existing.length!==fields.items?.length){
   notes.unshift('同一原图在原记录有 '+existing.length+' 行，本次识别出 '+(fields.items?.length||0)+' 行。请点「查看原记录」核对。')
  }
 }
 if(!fields.items?.length&&r&&r.items.length&&!z.archivePhoto&&which==null&&(!p.img||r.photos?.length===1)){fields.items=r.items;source='匹配到历史表格明细'}
 if(z.matched&&r){
  source='原件已入账 · '+r.id;
  fields={...fields,kind:r.kind,title:r.title,partner:r.partner,project:r.project,docDate:r.docDate||fields.docDate,docNo:r.docNo||fields.docNo}
 }
 let hits=matchingProject([p.name,z.text,...z.pages.slice(0,10).map(q=>q.text)].join(' '));
 if(!fields.project)fields.project=r?.project||'';
 const projectHint=r?.guess||(!r?hits.slice(0,4).join('、'):'');
 const archiveNote=r?.note||'',picRef=pics[z.archivePhoto],watermark=picRef?.timeSource?.includes('水印')?picRef.time:'';
 if(archiveNote)notes.push('历史备注（需核实）'+archiveNote+'。');
 if(watermark)notes.push('照片水印 '+watermark+'，不代表收货日。');
 if(picRef?.docDate&&fields.docDate&&String(picRef.docDate).slice(0,10)!==fields.docDate)
  notes.push('本次识别日期 '+fields.docDate+' 与旧凭证日期 '+picRef.docDate+' 不同，请对照原图。');
 const archiveDay=r?.date||(z.pages.length?z.fields.docDate:'')||'';
 if(which!=null&&archiveDay&&fields.docDate&&fields.docDate!==archiveDay)notes.push('保留整单归档日建议 '+archiveDay+'，所选图片的单据日期单列。');
 if(!fields.title)fields.title=fields.items?.map(x=>x.name).filter(Boolean).slice(0,3).join('、')||r?.title||p.name.replace(/\.[^.]+$/,'');
 if(r&&(!fields.kind||prior.length===1))fields.kind=r.kind;
 if(which==null&&!fields.docDate&&r)fields.docDate=String(r.docDate||'').slice(0,10);
 if(!fields.docNo&&z.archivePhoto)fields.docNo=pics[z.archivePhoto]?.num;
 if(z.pages.length&&z.pages.every(x=>x.photo)&&!z.archiveIds.length)notes.push('内嵌图均已归档，请留意是否重复。');
 if(z.type==='sheet'&&z.rowCount)source+=' · '+z.rowCount+' 行原表';
 return {p,fields,notes,refIds,source,which,archiveDay,archiveNote,watermark,projectHint}
}
// 换来源或移除附件时，只撤销仍与上次自动填写一致的值。
function clearSuggested(){
 for(let [k,v] of Object.entries(proposed)){
  if(wasTouched.has(k))continue;
  if(k==='items'){
   if(v===JSON.stringify(getLines()))$('#lines').innerHTML=(formBase.items?.length?formBase.items:[emptyLine()]).map(lineRow).join('');
   continue
  }
  let x=$('#editor [name="'+k+'"]');
  if(x&&x.value===v){
   x.value=formBase[k]||(k==='date'?now():k==='kind'?'进货':k==='status'?'待核对':'');
   x.classList.remove('prefilled')
  }
 }
 chosen=null;proposed={};summarize()
}
function requirePhotoKind(){
 const kind=$('#editor [name="kind"]');
 if(!kind.querySelector('option[value=""]'))kind.prepend(new Option('请选择业务类型',''));
 kind.value='';kind.required=true;proposed.kind=''
}
function fillScan(p,which=null,manual=false){
 if(!p?.scan||!$('#editor'))return;
 let picked=scanChoice(p,which),v=picked.fields;
 if(manual&&getLines().length){
  if(v.items?.length){
   if(!confirm('用这份识别结果替换当前材料明细？已手填的项目和单据日期会保留。'))return;
   wasTouched.delete('items')
  }else if(!wasTouched.has('items')&&proposed.items===JSON.stringify(getLines())&&!confirm('新来源没有明细，切换将清除上一份自动带入的明细。确定切换？'))return
 }
 if(manual&&chosen)clearSuggested();
 chosen=picked;
 let canOverwrite=(k)=>!wasTouched.has(k)&&(!fval(k)||proposed[k]===fval(k)||k==='kind'&&!formBase.kind||k==='date'&&!formBase.date);
 function set(k,value){
  let ctrl=$('#editor [name="'+k+'"]');if(!ctrl||!canOverwrite(k))return;
  if(!value)return;
  ctrl.value=value;proposed[k]=ctrl.value;ctrl.classList.add('prefilled')
 }
 // 在已有来料、进货等表单上添加装车附图时，沿用主单，不能用车照覆盖业务类型或字段。
 if(v.scenePhoto&&!manual&&(formBase.kind||wasTouched.has('kind'))&&fval('kind')!=='发货'){readout();return}
 for(let k of ['project','partner','docNo','docDate','title'])set(k,v[k]);
 if(v.scenePhoto&&v.note)set('note',v.note);
 if(kinds.includes(v.kind)&&v.kind!=='错贴')set('kind',v.kind);
 else if(p.img&&!formBase.kind&&!formBase.id&&!wasTouched.has('kind')&&!formBase.demo)requirePhotoKind();
 if(!formBase.id&&!formBase.fromPhone){
  const photoDay=v.scenePhoto?v.scenePhoto.date:(v.kind==='发货'||!v.kind)&&p.img&&shippingPhotoDay(p.text);
  if(picked.archiveDay)set('date',picked.archiveDay);
  else if(photoDay)set('date',photoDay);
  else if(!wasTouched.has('docDate')&&v.docDate&&v.docDate===fval('docDate'))set('date',v.docDate)
 }
 if(!formBase.id&&!wasTouched.has('status'))set('status','待核对');
 if(v.items?.length&&(manual||(!getLines().length&&!wasTouched.has('items')))){
  $('#lines').innerHTML=v.items.map(lineRow).join('');proposed.items=JSON.stringify(getLines());summarize()
 }
 readout();if(manual)reportToChat(p)
}
function shippingPhotoDay(text){
 const s=String(text||'').normalize('NFKC');
 const stamps=[...s.matchAll(/(?:^|\s)(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?(?=\s*\d{1,2}:\d{2}|\t|[ \t]*$)/gm)];
 const days=uniq(stamps.map(([,y,m,d])=>y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0')));
 if(days.length!==1)return '';
 const t=new Date(days[0]+'T00:00:00Z');
 return Number.isFinite(t.getTime())&&days[0]<=now()&&t.toISOString().slice(0,10)===days[0]?days[0]:''
}
function scanText(p){
 return [p.scan.text,...p.scan.pages.map(q=>'【内嵌图 '+q.n+'】\n'+(q.photo?pics[q.photo]?.ocr||pics[q.photo]?.name:q.text||q.note||''))].filter(Boolean).join('\n\n').slice(0,120000)
}
function updateRaw(){
 if(!wasTouched.has('raw'))$('#raw').value=[formBase.raw,...files.filter(p=>p.scan).map(scanText)].filter(Boolean).join('\n\n').slice(0,120000)
}
function makeScan(f){
 let img=/\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(f.name);
 let p={id:uid('F'),name:f.name,file:f,size:f.size,img,info:'等待识别',stage:'queued'};
 if(img)blobs.set(p.id,URL.createObjectURL(f));
 return p
}
// 在核对当前单据时，串行预读下一份。单次只缓存一个结果，避免多份大表占满内存。
let ahead=null,batchProject='';
function clearAhead(){ahead?.controller.abort();ahead=null}
async function recognizeLocal(file,start,control){
 let timer=setTimeout(()=>control.abort(),330000);
 try{
  let res=await fetch('/api/read',{method:'POST',headers:{'X-File-Name':encodeURIComponent(file.name),'X-Page-Start':String(start),'X-Prefer-Match':formBase.demo?'0':'1'},body:file,signal:control.signal});
  if(!res.ok)throw Error((await res.json().catch(()=>({}))).error||'读取失败，请重试');
  let z=await res.json();if(!z.fields)throw Error('请关闭旧的启动窗口并重新启动工作台');
  return z
 }finally{clearTimeout(timer)}
}
function prefetch(){
 if(ahead||!http||!waiting.length||busyCount||!dlg.open)return;
 let ticket=ahead={file:waiting[0],controller:new AbortController(),status:'预读下一份'};
 ticket.ready=recognizeLocal(ticket.file,0,ticket.controller).then(z=>{ticket.status='下一份已读';return {z}},err=>{ticket.status='下一份待检查';return {err}}).finally(()=>{if(ahead===ticket)displayQueue()});
 displayQueue()
}
// 对新照片检查日期和列错位。原图与 OCR 全文留在核对区，存疑数值不放入草稿。
function reviewImageFields(scan){
 scan.review=[];
 const inspect=(fields,text,label)=>{
  if(!fields)return;
  if(Number(fields.docDate?.slice(0,4))>Number(now().slice(0,4))+1){
   scan.review.push(label+'日期读成 '+fields.docDate+'，年份异常，未带入，请核对原图。');
   fields.docDate=''
  }
  const rows=fields.items||[];
  if(rows.length&&/构件清单|构件编号/.test(text)&&/单重/.test(text)&&/总重/.test(text)&&
     rows.some(x=>x.weight!=null)&&rows.filter(x=>x.qty==null).length>=rows.length/2){
   scan.review.push(label+'构件清单的数量和重量列未能可靠对应，未带入明细。请核对原图和页数。');
   fields.items=[];fields.total=null
  }
 };
 if(scan.type==='image')inspect(scan.fields,scan.text,'照片');
 for(const page of scan.pages)if(!page.photo)inspect(page.fields,page.text,'图 '+page.n+' ');
 scan.notes=uniq([...scan.notes,...scan.review])
}
function confirmCalculated(field){
 if(!field?.items)return;
 if(field.partner&&(/^(?:20\d\d[年.\/-]|\d{6,}|[￥¥])/.test(field.partner)||/^(?:日期|时间|单位|客户|收货单位|供应商)/.test(field.partner))){
  field.partner='';field.warnings.push('往来单位未能确定，请补充。')
 }
 let calc=false;
 for(let x of field.items){
  if(x.priceUnitMismatch&&x.price!=null){
   x.note=['原单价 '+x.price+' 元'+(x.priceUnit?'/'+x.priceUnit:'（计价单位待核对）'),x.note].filter(Boolean).join('　');
   x.price=null
  }
  if(x.amount!=null||x.qty==null||x.price==null||!x.unit||x.priceUnitMismatch)continue;
  if(field.kind==='涂料')continue; // 涂料在表单按公斤核算，不能先乘桶数。
  if(x.weight!=null&&!/^(kg|千克|公斤|t|吨)$/i.test(x.unit))continue;
  x.amount=round(x.qty*x.price);calc=true
 }
 if(calc)field.warnings.push('部分金额按数量和单价计算，请确认计价单位。')
}
function queueScan(p,start=0){
 if(!http){p.info='仅存附件';p.stage='offline';return}
 let token=editorToken,run=batchRun;
 p.stage='queued';p.info='等待识别';busyCount++;
 reading=reading.then(async()=>{
  if(run!==batchRun||token!==editorToken||!dlg.open||!files.includes(p)||p.stage!=='queued')return;
  let ready=!start&&ahead?.file===p.file?ahead:null;
  let control=activeController=ready?.controller||new AbortController();
  if(ready)ahead=null;
  try{
   p.stage='reading';p.info='本机识别中…';fileList();
   let loaded=ready?await ready.ready:null;
   if(loaded?.err)throw loaded.err;
   let z=loaded?.z||await recognizeLocal(p.file,start,control);
   if(z.matched){
    const old=priorReceipts({hash:z.hash,scan:z})[0];
    const ref=old?.attach?.find(q=>q.hash===z.hash);
    z.text=ref?.text||pics[z.archivePhoto]?.ocr||'';
    z.takenAt=ref?.takenAt||''
   }
   if(!z.matched&&typeof autoReadPhoto==='function'&&token===editorToken&&run===batchRun&&files.includes(p))await autoReadPhoto(p,z,control);
   reviewImageFields(z);
   confirmCalculated(z.fields);for(let page of z.pages)confirmCalculated(page.fields);
   if(token!==editorToken||run!==batchRun||!dlg.open||!files.includes(p))return;
   if(start&&p.scan){
    z.pages=[...p.scan.pages,...z.pages];
    z.review=uniq([...(p.scan.review||[]),...z.review]);
    z.notes=uniq([...p.scan.notes.filter(t=>!t.includes('继续读图')),...z.notes])
   }
   p.takenAt=z.takenAt||'';p.hash=z.hash;p.scan=z;p.stage='done';
   // 图块只放在 scan 里，保存时随识别缓存一起丢弃。重读后重新核对，不能沿用旧的勾选。
   if(!start||z.fields.review){
    delete p.handCheck;delete p.handQuestions;delete p.handConfirmed;
    const review=z.fields.review;
    if(review?.proof)p.handCheck=review.proof;
    if(review?.questions?.length)p.handQuestions=uniq(review.questions.filter(Boolean))
   }
   if(files.some(x=>x!==p&&x.hash===p.hash))z.notes.push('本次已附加相同文件，请检查重复。');
   p.info=z.matched?'已匹配原件':z.type==='sheet'?'已读表格'+(z.embeddedCount?' · '+z.pages.length+' 张图':''):z.type==='pdf'?'PDF 已读取':z.text?'已识别':'待补录';
   p.text=scanText(p).slice(0,p.img?22000:1200);updateRaw();
   if(!chosen||chosen.p===p)fillScan(p,chosen?.which??null);reportToChat(p);
  }catch(err){
   p.stage='error';p.info=err.name==='AbortError'?'已停止或识别超时':err.message==='Failed to fetch'?'本机服务未连接，请重新启动工作台':err.message||'未识别';
   if(token===editorToken&&run===batchRun&&files.includes(p)){
    if(!chosen&&p.img&&!formBase.kind&&!formBase.id&&!wasTouched.has('kind'))requirePhotoKind();
    reportToChat(p)
   }
  }finally{
   if(activeController===control)activeController=null
  }
 }).finally(()=>{
  if(run!==batchRun||token!==editorToken)return;
  busyCount=Math.max(0,busyCount-1);
  if(!dlg.open)return;
  if(!busyCount){checkSceneImages();checkProcessImages();reportHandQuestions()}
  fileList();prefetch()
 }).catch(err=>{console.error(err);toast('识别未完成，请重试')})
}
function checkSceneImages(){
 const primary=chosen?.fields,source=chosen?.p;
 if(!primary||!source||!files.includes(source))return;
 // 先收到车照，随后才到来料/进货主单。只在没有人工改动的草稿中改用明确的主单。
 const tickets=files.filter(p=>p.scan?.fields?.items?.length&&p.scan.fields.docNo&&!p.scan?.matched);
 if(primary.scenePhoto&&tickets.length===1&&!formBase.id&&!wasTouched.size&&!getLines().length){
  clearSuggested();fillScan(tickets[0]);reportToChat(tickets[0])
 }
 const main=chosen?.fields,scene=main?.scenePhoto;
 const shots=files.filter(p=>p.scan?.fields?.scenePhoto);
 for(const p of shots){
  const f=p.scan.fields,photo=f.scenePhoto;
  let qs=[...(f.review?.questions||[])];
  const supporting=p!==chosen?.p&&main?.kind&&main.kind!=='发货'&&main.items?.length&&main.docNo;
  if(supporting)qs=[]; // 来料主单已明确，本张仅作现场附图，不单独记发货。
  else if(scene||main?.kind==='发货'){
   if(tickets.some(t=>t.scan.fields.kind&&t.scan.fields.kind!=='发货'))qs.push('本笔并有其他类别的主单，请检查车照是否属于该笔。');
   if(photo.date&&fval('date')&&photo.date!==fval('date'))qs.push('水印日期与归档日不同，请确认是否为另一天或补拍。');
   if(photo.project&&fval('project')&&photo.project!==fval('project'))qs.push('项目标签与当前项目不同，请核对归属。');
   if(photo.plate&&shots.some(q=>q.scan.fields.scenePhoto.plate&&q.scan.fields.scenePhoto.plate!==photo.plate))qs.push('同一笔中有多辆车，请核对是否分笔。')
  }
  if(JSON.stringify(p.handQuestions||[])!==JSON.stringify(qs)){
   p.handQuestions=qs;delete p.handConfirmed
  }
 }
}
// 同批照片读完再提问，避免尚未读到微信补充图就催用户确认。
const askedHandQuestions=new WeakMap();
function reportHandQuestions(){
 if(!$('#dialogFlow')||sameReceipt())return;
 for(const p of files){
  if(!p.scan||p.handConfirmed||!p.handQuestions?.length||p.scan.archiveIds?.length>1)continue;
  const questions=p.handQuestions.join('\n');
  if(askedHandQuestions.get(p)===questions)continue;
  askedHandQuestions.set(p,questions);
  chatBubble(p.name+' · 请对照原图核实\n'+questions,false,
   '<button type="button" class="btn link after" data-hand-open="'+e(p.id)+'">查看原图核对项</button>')
 }
}
function checkProcessImages(){
 const p=chosen?.p,review=p?.scan?.fields?.review,hint=review?.processHint;
 if(!hint||!p.handCheck||p.handConfirmed||!files.includes(p)||fval('kind')!=='来料')return;
 const {first,second,question}=hint,tag='①'+first+' ②'+second;
 const evidence=files.filter(x=>x!==p&&x.img&&x.stage==='done'&&x.hash!==p.hash&&/喷[沙砂]|喷中灰|喷漆|底漆|面漆/.test(x.text));
 const lines=evidence.flatMap(x=>x.text.split(/\r?\n/).map(t=>t.replace(/\s/g,'')).filter(t=>/喷|底漆|面漆/.test(t)));
 const covered=evidence.length===1&&lines.length===1&&['来料'+first+second,first+second].includes(lines[0])&&
   !/改为|不要|取消|更正|作废/.test(evidence[0].text)&&files.filter(x=>x.handCheck).length===1;
 const message='手写工序与同批截图核对一致 · '+tag;
 const note='；'+tag,items=getLines(),safe=!wasTouched.has('items')&&proposed.items===JSON.stringify(items);
 if(covered&&!p.handCheck.process&&safe&&items.length===p.handCheck.pieces.length&&p.handQuestions?.includes(question)){
  p.handCheck.process={hash:evidence[0].hash,tag};
  p.handQuestions=p.handQuestions.filter(q=>q!==question);
  review.checks.push(message);
  if($('#dialogFlow'))chatBubble(message,false);
 }else if(p.handCheck.process&&(!covered||evidence[0].hash!==p.handCheck.process.hash)){
  delete p.handCheck.process;
  p.handQuestions=uniq([...(p.handQuestions||[]),question]);
  review.checks=review.checks.filter(x=>x!==message)
 }else return;
 if(safe){
  for(const row of p.scan.fields.items){
   if(row.note.endsWith(note))row.note=row.note.slice(0,-note.length);
   if(p.handCheck.process)row.note+=note
  }
  $('#lines').innerHTML=p.scan.fields.items.map(lineRow).join('');proposed.items=JSON.stringify(getLines());summarize()
 }
 readout()
}
function attach(list,group=false){
 let input=[...list];if($('#attachments'))$('#attachments').value='';
 if(input.length!==1&&input.some(f=>/\.json$/i.test(f.name)))return toast('手机记录每次请单独导入一份');
 let errors=[],valid=[];
 for(let f of input){
  if(f.name.startsWith('~$')||!accepted.split(',').includes('.'+f.name.split('.').pop().toLowerCase())||!f.size){errors.push(f.name+'（格式不支持或空文件）');continue}
  let limit=/\.xlsx$/i.test(f.name)?210:20;
  if(f.size>limit*1024*1024){errors.push(f.name+'（超过 '+limit+' MB）');continue}
  if((dlg.open&&files.some(p=>p.file===f))||valid.includes(f))continue;
  valid.push(f)
 }
 if(errors.length)toast('已跳过 '+errors.length+' 份：'+errors.slice(0,2).join('、'));
 if(!valid.length)return;
 if(!dlg.open)form({conversation:true},true);
 if(/\.json$/i.test(valid[0].name)){
  if(batchTotal||formDirty)return toast('请从空白的「导入资料」单独打开手机记录');
  return readMobile(valid[0])
 }
 let separate=!group&&valid.length>1&&!$('#sameDoc')?.checked&&initialBlank()&&!formBase.demo&&!batchTotal;
 if(separate){batchProject=fval('project');batchTotal=valid.length;waiting=valid.slice(1);valid=valid.slice(0,1)}
 if(!formBase.id&&!wasTouched.has('status'))$('#editor [name="status"]').value='待核对';
 for(let f of valid){let p=makeScan(f);files.push(p);queueScan(p)}
 chatAttachments(files.slice(-valid.length));fileList()
}
function nextImport(skip=false){
 let n=waiting.shift();batchRun++;activeController?.abort();busyCount=0;
 if(skip)for(let p of files)if(p.file&&blobs.has(p.id)){URL.revokeObjectURL(blobs.get(p.id));blobs.delete(p.id)}
 if(!n){clearAhead();batchProject='';batchTotal=0;files=[];chosen=null;return false}
 form({project:batchProject,conversation:!!$('#dialogFlow')},true);attach([n]);return true
}
function stripScan(p){
 let {scan,stage,file,...rest}=p;return rest
}
function dropAttachment(i){
 let [p]=files.splice(i,1);if(!p)return;
 checkProcessImages();
 if(!p.file)formDirty=true;
 if(p.stage==='reading')activeController?.abort();
 if(p.file&&blobs.has(p.id)){URL.revokeObjectURL(blobs.get(p.id));blobs.delete(p.id)}
 if(chosen?.p===p){
  clearSuggested();let replacement=files.find(x=>x.scan);if(replacement)fillScan(replacement)
 }
 if(!files.some(x=>x.stage==='reading'||x.stage==='queued'))$$('#dialogFlow .talkLoading').forEach(x=>x.remove());
 if(!busyCount)checkSceneImages();
 updateRaw();fileList();toast('附件已移除，请核对手动修改过的内容。')
}
function checkScan(items){
 if(formBase.demo||files.some(p=>p.scan?.archiveIds?.length>1))return false;
 const old=sameReceipt();
 if(old){
  toast('原件已入账，未重复保存。'+old.date+' '+old.kind+' '+old.id+' '+old.title.slice(0,32));
  return false
 }
 if(files.some((p,i)=>p.file&&p.hash&&files.some((q,j)=>i!==j&&p.hash===q.hash))){
  toast('本笔已附相同原件，请移除重复附件后再保存。');return false
 }
 let alerts=[];
 if(files.some(p=>p.scan&&(p.scan.archivePhoto||p.scan.archiveIds?.length||p.scan.pages?.some(x=>x.photo)))||files.some(p=>p.hash&&state.records.some(r=>r.id!==formBase.id&&r.attach?.some(x=>x.hash===p.hash))))alerts.push('已匹配到相同原件，再保存可能造成重复统计。');
 if(files.some(p=>p.stage==='error'||p.scan?.nextPage!=null))alerts.push('部分附件未读完。');
 if((fval('date')>now()||fval('docDate')>now()))alerts.push('所填日期晚于今天，请确认。');
 if(files.length&&!formBase.id&&!formBase.fromPhone&&!wasTouched.has('date')&&!proposed.date)alerts.push('没有自动确定归档日，本次按 '+fval('date')+' 统计。');
 let t=chosen?.fields?.total;
 if(t!=null&&(items.length===0||items.some(x=>x.amount==null)||Math.abs(t-add(items,x=>x.amount))>.009))alerts.push('明细与票面合计不符，台账只统计已录入的明细金额。');
 const pending=files.filter(p=>p.handQuestions?.length&&p.handConfirmed!==true);
 if(pending.length){
  const questions=pending.map(p=>p.name+'\n'+p.handQuestions.join('\n')).join('\n\n');
  const message='还有原图信息未确认\n'+questions+'\n\n'+(alerts.length?alerts.join('\n')+'\n\n':'')+
   '点「取消」返回核对原图。点「确定」以「待核对」保存，已填金额仍会计入统计。';
  if(!confirm(message)){openHandReview(pending[0].id);return false}
  $('#editor [name="status"]').value='待核对';wasTouched.add('status');return true
 }
 return !alerts.length||confirm(alerts.join('\n')+'\n确定作为一笔业务保存？')
}
function receive(input){
 if(saveBusy||zoom.open||dlg.open&&(!$('#attachments')||formBase.demo))return toast('请先关闭当前窗口再导入。');
 if(input.length)attach(input);
 else toast('未取得文件，请从文件夹拖入或粘贴微信原图。')
}
function isFileEvent(ev){return Array.from(ev.dataTransfer?.types||[]).includes('Files')}
function resetDrag(){document.body.classList.remove('overFiles');dlg.classList.remove('overFiles')}
let fadeOverlay;
for(let event of ['dragenter','dragover','dragleave','drop'])document.addEventListener(event,ev=>{
 if(!isFileEvent(ev))return;
 ev.preventDefault();clearTimeout(fadeOverlay);
 if(event==='drop'){resetDrag();return receive([...ev.dataTransfer.files])}
 if(event==='dragleave'){fadeOverlay=setTimeout(resetDrag,110);return}
 ev.dataTransfer.dropEffect='copy';(dlg.open?dlg:document.body).classList.add('overFiles');fadeOverlay=setTimeout(resetDrag,700)
});
document.addEventListener('dragend',resetDrag);
document.addEventListener('paste',ev=>{
 let fs=Array.from(ev.clipboardData?.files||[]);if(!fs.length)return;
 ev.preventDefault();receive(fs)
});
document.addEventListener('input',ev=>{
 if(!ev.target.closest('#editor')||!$('#attachments'))return;
 formDirty=true;let k=ev.target.dataset.f?'items':ev.target.name||ev.target.id;
 if(k==='project'||k==='docDate')refreshScanPrompts();
 wasTouched.add(k);ev.target.classList.remove('prefilled')
 if(k==='kind'||k==='date')displayQueue()
},true);
window.addEventListener('beforeunload',ev=>{if(dlg.open&&$('#attachments')&&!formBase.demo&&(formDirty||waiting.length||files.some(p=>p.file))){ev.preventDefault();ev.returnValue=''}});
async function intakeAction(a,id){
 switch(a){
 case 'openReceipt':{
  if(saveBusy||waiting.length||sameReceipt()?.id!==id)return;
  if(formDirty&&!confirm('放弃当前未保存的修改，查看已入账的原记录？'))return;
  discardBatch();return detail(id)
 }
 case 'pickDirect':return $('#pickFiles').click();
 case 'demo':{
  if(dlg.open)return;
  let res=await fetch(photoURL('P1551'));if(!res.ok)return toast('请检查年度资料中的原图是否存在');
  let blob=await res.blob();if(dlg.open)return;
  form({demo:true},true);attach([new File([blob],'旧单试读.jpg',{type:'image/jpeg'})]);return
 }
 case 'retryRead':{let p=files.find(x=>x.id===id);if(p?.file&&p.stage==='error'){queueScan(p,p.scan?.nextPage??0);fileList()}return}
 case 'stopRead':activeController?.abort();for(let p of files)if(p.stage==='queued'){p.stage='error';p.info='已停止'}return;
 case 'skipScan':if(saveBusy)return;if(formDirty&&!confirm('跳过这份单据并放弃刚才的修改？'))return;if(!nextImport(true))dlg.close();return;
 case 'useScan':return fillScan(files.find(x=>x.id===id),null,true);
 case 'pageFill':return fillScan(chosen.p,Number(id),true);
 case 'morePages':{if(busyCount)return;let p=chosen.p;queueScan(p,p.scan.nextPage);fileList();return}
 case 'readPreview':{
  let v=chosen.p.scan.pages[Number(id)];if(v.photo)return view(v.photo,chosen.p.scan.pages.map(q=>q.photo).filter(Boolean));
  if(!v.preview)return toast('请打开原文件核对');
  zoom.innerHTML=`<div class="ztop"><b>内嵌图片 ${v.n}</b>${btn('zclose','','x','icon','','关闭')}</div><img alt="图片预览" style="width:100%;height:calc(100% - 60px);object-fit:contain" src="${e(v.preview)}">`;zset=[];zoom.showModal();return
 }
 default:return dialogAction(a,id)
 }
}
$('#pickFiles').accept=accepted;
$('#pickFiles').onchange=ev=>{let list=[...ev.target.files];ev.target.value='';if(list.length)receive(list)};

