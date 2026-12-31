'use strict';
const voiceLabels={date:'归档日期',docDate:'单据日期',project:'项目',kind:'类型',partner:'往来单位',title:'业务摘要',docNo:'原单号',direction:'收付方向',payment:'收付渠道',method:'结算方式',paid:'已结金额',paidDate:'收付日期',note:'备注'};
let conversationNotes=[],chatSuggestions=[],chatResults=[],lastSearch=null;
let typedDate='',typedTicket='';
function freshConversation(){
 conversationNotes=[];chatSuggestions=[];chatResults=[];lastSearch=null;typedDate='';typedTicket='';
}
function localTime(){return new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}
function chatBubble(message,me=false,extra=''){
 const feed=$('#dialogFlow');if(!feed)return;
 let row=document.createElement('div');row.className='bubbleRow'+(me?' mine':'');
 row.innerHTML=`<div class="bubble"><div class="speaker">${me?'我':'单据助手'}<time>${localTime()}</time></div>${message?'<div class="message">'+e(message)+'</div>':''}${extra}</div>`;
 feed.append(row);feed.scrollTop=feed.scrollHeight
}
function showPane(name){
 const small=name==='sheet';dlg.classList.toggle('showSheet',small);
 if(small){const host=dlg.querySelector('.dc'),fields=$('#editor>.formgrid');if(host&&fields)host.scrollTop+=fields.getBoundingClientRect().top-host.getBoundingClientRect().top-12}
 for(let el of dlg.querySelectorAll('[data-act="chatTab"]'))el.classList.toggle('on',el.dataset.id===name)
}
function launchConversation(){
 if(saveBusy)return;
 if(!dlg.open){form({conversation:true},true);return}
 if(!$('#attachments')||$('#dialogFlow')||formBase.demo)return;
 mountConversation()
}
function mountConversation(){
 if(!$('#editor')||$('#dialogFlow'))return;
 dlg.querySelector('[data-act="talk"]')?.remove();
 dlg.classList.add('conversing');
 dlg.querySelector('.dh h2').innerHTML=I('chat',21)+' 对话助手';
 dlg.querySelector('.dh h2').insertAdjacentHTML('afterend',`<div class="seg talkTabs">${btn('chatTab','对话','','on','chat')+btn('chatTab','核对单据','','','sheet')}</div><span class="talkState"><i></i>本机 Qwen3　·　${now()}</span>`);
 dlg.querySelector('.dc').insertAdjacentHTML('beforebegin',`<aside id="talkArea">
  <div id="dialogFlow" role="log" aria-label="单据对话" aria-live="polite"></div>
  <div class="composer"><div class="talkQuick">${['查本月进货','单据日期','怎么用'].map((t,i)=>btn('talkExample',t,'','',i)).join('')}</div>
  <div class="typeBox"><textarea rows="2" id="talkInput" maxlength="2000" aria-label="给单据助手发消息" placeholder="输入说明，或把图片、文件拖到这里…"></textarea>
  <div>${btn('attach','加附件','clip','bare')}<span></span>${btn('talkAsk','问 AI','','askOnly','','问 AI · 只对话，不改草稿（Ctrl + Enter）')}${btn('talkSend','发送','send','primary')}</div></div>
  <div id="askStatus" role="status" aria-live="polite" aria-atomic="true"></div>
  <div class="talkCaption">发送可填草稿 · 问 AI 只聊天 · 保存后才入账</div></div>
 </aside>`);
 dlg.querySelector('.dc').insertAdjacentHTML('afterbegin',`<div class="sheetHead"><b>${formBase.id?'编辑单据':'单据草稿'}</b><small>可以直接修改下方内容</small></div>`);
 if(!formBase.id&&!dialogHasDraft()&&!formBase.fromPhone)$('#editor [name="status"]').value='待核对';
 chatBubble('你可以直接和我聊，也可以把微信照片或文件拖进来。我能看识别出的内容、核对数量，或帮你写给供应商的话。\\n\\n比如“昨天给周磊发了 20 支方管，每支 80 元”，接着说“项目改成新鹤厂房”。'.replaceAll('\\n','\n'));
 if(files.length)chatAttachments(files);
 if(chosen)reportToChat(chosen.p);
 if(formBase.id||formBase.fromPhone||(!files.length&&dialogHasDraft()))chatBubble('已带入当前单据。\n'+draftSummary());
 $('#talkInput').setAttribute('aria-describedby','askStatus');
 $('[data-act="talkAsk"]').setAttribute('aria-keyshortcuts','Control+Enter Meta+Enter');
 renderDatePanel();$('#talkInput').focus({preventScroll:true})
}
function dialogHasDraft(){
 return !!(files.length||getLines().length||['project','docDate','docNo','title','note','partner','paid'].some(fval)||['kind','date','direction','paidDate','method','payment','raw'].some(k=>wasTouched.has(k)))
}
function draftSummary(){
 let a=getLines(),known=a.filter(x=>x.amount!=null),line=known.length?'，已列 '+money(add(known,x=>x.amount)):'';
 return [fval('date'),fval('kind'),fval('project')||'项目待填'].join(' · ')+'\n'+(fval('docDate')?'单据日期 '+fval('docDate')+'　':'')+a.length+' 行明细'+line+(a.length>known.length?'，有缺价行':'')
}
function chatAttachments(added){
 if(!$('#dialogFlow')||!added.length)return;
 lastSearch=null;
 let previews=added.slice(0,5).map(p=>`<button type="button" class="miniFile" data-act="talkFile" data-id="${e(p.id)}">${p.img?img(p.id):I('file',18)}<span>${e(p.name)}</span></button>`).join('');
 chatBubble((added.length>1?'本单共 '+added.length+' 份附件':'')+(waiting.length?'　另有 '+waiting.length+' 份排队':''),true,previews);
 if(added.some(x=>x.stage==='queued'||x.stage==='reading'))$('#dialogFlow').insertAdjacentHTML('beforeend','<div class="talkLoading">正在识别，可以继续补充说明…</div>');
 $('#dialogFlow').scrollTop=$('#dialogFlow').scrollHeight;paintPhotos()
}
function reportToChat(p){
 if(!$('#dialogFlow'))return;
 $$('#dialogFlow .talkLoading').forEach(x=>x.remove());
 if(p.stage==='error'){chatBubble(p.name+' 识别未完成。'+p.info+'，可在单据栏重试或手工补录。');return}
 if(!p.scan)return;
 const z=p.scan;
 if(z.archiveIds.length>1){chatBubble('这份表对应已有的 '+z.archiveIds.length+' 笔历史业务，只供查阅，不重复入账。');return}
 const original=sameReceipt();
 if(original){
  chatBubble('原件已入账，不用再保存。\n'+original.date+' · '+original.kind+' · '+original.id+'\n'+original.title+
   (waiting.length?'\n请点「跳过本份」继续。':'\n点「查看原记录」即可核对或补充。'));
  return
 }
 let current=chosen?.p===p;
 let warnings=[];
 if(current){
  if(!fval('docDate'))warnings.push('未读出单据日期。');
  if(!fval('project')&&!chosen.projectHint)warnings.push('请补充项目、人名或工地。');
  warnings.push(...scanHints(chosen));
  if(fval('date')&&fval('docDate')&&fval('date')!==fval('docDate'))warnings.push('归档日期与票面不同，请核对。');
  if(z.archivePhoto||z.archiveIds.length||state.records.some(r=>r.id!==formBase.id&&r.attach?.some(q=>q.hash&&q.hash===p.hash)))warnings.push('发现相同原件，留意重复入账。');
  warnings.push(...(chosen.fields.warnings||[]).slice(0,2))
 }
 let answer=current?'已读取 '+p.name+'\n'+draftSummary()+(warnings.length?'\n'+warnings.join(' '):''):'已追加 '+p.name+'。沿用当前明细，避免重复计价。';
 chatBubble(answer,false,btn('chatTab','查看单据草稿','next','link after','sheet'))
}
function photoStamps(){return uniq(files.map(p=>p.takenAt).filter(Boolean))}
function renderDatePanel(){
 let area=$('#datePanel');if(!area)return;
 let a=fval('date'),b=fval('docDate'),stamps=photoStamps(),notes=[];
 if(!a)notes.push('请先核对归档日期。');
 if(a>now()||b>now())notes.push('有日期晚于今天。');
 if(a&&b&&a!==b)notes.push('票面与归档日期不同，月报和原件目录按归档日期。');
 if(files.length&&!b&&!busyCount)notes.push('票面日期待补。');
 if(stamps.some(t=>t.slice(0,10)!==a))notes.push('照片拍摄时间与归档日不同。');
 if(typedTicket&&chosen?.fields.docDate&&chosen.fields.docDate!==b)notes.push('原识别日期 '+chosen.fields.docDate+'，已保留你的修改。');
 let basis=wasTouched.has('date')?typedDate||'手填':formBase.fromPhone?'手机录入':formBase.id?'已保存':proposed.date===a&&a?chosen?.archiveDay===a?'按整单建议':'按单据建议':'默认今天';
 area.innerHTML=`<div class="dateBand"><span>${I('cal',16)}<b>${e(a||'待填')}</b> 归档 · ${e(basis)}</span>${b?'<span>单据 '+e(b)+'</span>':''}
 ${stamps.length?'<span>拍摄 '+e(stamps.join('、'))+'</span>':''}${b&&b!==a?btn('useDay','按票面归档','','link',b):''}
 ${stamps.length===1&&stamps[0].slice(0,10)!==a?btn('useDay','按拍摄日归档','','link',stamps[0].slice(0,10)):''}</div>
 ${notes.length?'<div class="dateCaution">'+e(notes.join('　'))+'</div>':''}`;
 area.classList.toggle('warned',notes.length>0);
 let short=$('#talkFoot');if(short)short.textContent=a?'归档 '+a:'归档日待填'
}
function setDialogField(k,val,source='对话指定'){
 let x=$('#editor [name="'+k+'"]');
 if(!x||val==null||val===''||!Object.hasOwn(voiceLabels,k))return false;
 if(x.tagName==='SELECT'&&![...x.options].some(v=>v.value===String(val)))return false;
 if(x.type==='date'&&!/^\d{4}-\d\d-\d\d$/.test(val))return false;
 let was=x.value;x.value=String(val);
 if(!x.value||!x.validity.valid){x.value=was;return false}
 if(k==='date')typedDate=source;if(k==='docDate')typedTicket=source;
 x.classList.remove('prefilled');wasTouched.add(k);formDirty=true;
 if(k==='kind')formInput(x);
 if(k==='kind'||k==='date')displayQueue();
 if(k==='project'||k==='docDate')refreshScanPrompts();
 if(x.closest('.pay'))x.closest('.pay').open=true;
 return true
}
function cleanItem(v,kind=fval('kind')){
 let result=emptyLine();
 if(v.fixedAmount)result.fixedAmount=true;
 if(v.fixedWeight)result.fixedWeight=true;
 for(let k of itemFields)if(v[k]!=null)result[k]=['qty','price','weight','amount'].includes(k)?num(v[k]):String(v[k]);
 const paint=kind==='涂料';
 if(result.weight==null)result.weight=paint?paintWeight(result):unitWeight(result.qty,result.unit);
 if(result.amount==null)result.amount=lineAmount(result,paint);
 return result
}
function applyDialogLines(parsed,alerts){
 let rows=getLines(),addition=(parsed.items||[]).map(v=>cleanItem(v)),patch=parsed.patch;
 const paint=fval('kind')==='涂料';
 if(!patch&&!addition.length)return false;
 if(patch){
  let n=patch.index??(rows.length===1?0:-1);
  if(!Number.isInteger(n)||n<0||n>=rows.length){alerts.push('请指明确切行号，或直接在材料明细中修改。');return false}
  let next={...rows[n],...patch};
  if(patch.amount!=null)next.fixedAmount=true;
  if(patch.weight!=null)next.fixedWeight=true;
  if((patch.qty!=null||patch.price!=null||paint&&(patch.weight!=null||patch.spec!=null))&&patch.amount==null&&next.qty!=null&&next.price!=null){
   const prev=rows[n];
   if(prev.fixedAmount||prev.amount!=null&&prev.amount!==lineAmount(prev,paint))alerts.push('已保留手填金额 '+money(next.amount)+'，请核对。');
   else next.amount=null
  }
  if((patch.qty!=null||patch.unit!=null||paint&&patch.spec!=null)&&patch.weight==null){
   if(!next.fixedWeight&&(paint?paintWeight(rows[n])===rows[n].weight:/^(kg|公斤|千克|吨|t)$/i.test(next.unit)))next.weight=null;
   else if(next.weight!=null)alerts.push('已保留原总重量 '+next.weight+' kg，请核对。')
  }
  if(patch.qty!=null&&patch.amount==null&&next.price==null&&next.amount!=null)alerts.push('没有单价，已保留手填金额 '+money(next.amount)+'，请核对。');
  parsed.changedIndex=n;
  rows[n]=cleanItem(next)
 }else{
  rows=rows.concat(addition)
 }
 return writeDialogLines(rows)
}
function writeDialogLines(rows){
 if(rows.length>500||rows.some(r=>['qty','price','amount','weight'].some(k=>r[k]!=null&&(!Number.isFinite(r[k])||r[k]<0))))return false;
 $('#lines').innerHTML=rows.map(lineRow).join('');wasTouched.add('items');formDirty=true;summarize();return true
}

function dialogSearch(q,question,warnings){
 if((!q.from&&warnings.length)||warnings.some(s=>/无效|多个不同|未指定|起始日期|不是有效|请确认查询/.test(s)))return chatBubble(warnings.join(' '));
 let {from,to,kind,keyword,metric}=q;
 if(lastSearch&&/^(那|再查|换成|只看)/.test(question)){
  if(!keyword)keyword=lastSearch.keyword;
  if(!kind)kind=lastSearch.kind;
  if(!from&&!to){from=lastSearch.from;to=lastSearch.to}
 }
 let keywords=String(keyword||'').trim(), periodName=from&&to&&from===to?from:(from||to)?[from||'最早',to||'至今'].join(' 至 '):'全部日期';
 let p=proj.find(t=>t.name===keywords);
 let matches=all.filter(r=>(!from||r.date>=from)&&(!to||r.date<=to)&&(!kind||r.kind===kind)&&(!keywords||(p?p.records.includes(r.id):has([r.project,r.guess,r.partner,r.title,r.docNo,r.id,r.note,...r.items.flatMap(i=>[i.name,i.spec]),...r.photos].join(' '),keywords))));
 lastSearch={from,to,keyword:keywords,kind,metric,matches};
 let scope=[periodName,keywords,kind].filter(Boolean).join(' · '),photos=uniq(matches.flatMap(r=>r.photos));
 if(!matches.length)return chatBubble(scope+'\n没有匹配的记录。可以缩短项目名称，或换个时间范围再查。');
 let priced=matches.filter(r=>r.amount!=null),kg=matches.filter(r=>r.tons!=null||r.items.some(i=>i.weight!=null));
 let summary=scope+'\n共 '+fmt(matches.length)+' '+(kind==='发货'?'份发货记录':'条记录')+'，涉及 '+uniq(matches.map(r=>r.date)).length+' 天、'+fmt(photos.length)+' 张凭证。';
 if(priced.length||metric==='amount')summary+=priced.length?'\n有金额的 '+priced.length+' 条合计 '+money(add(priced,r=>r.amount))+'。':'\n没有已登记的金额。';
 if(metric==='amount'&&priced.length<matches.length)summary+='缺少金额的记录没有计入。';
 if(metric==='weight')summary+='\n'+(kg.length?'已列重量 '+fmt(add(kg,r=>r.tons!=null?r.tons*1000:add(r.items,i=>i.weight)))+' kg，来自 '+kg.length+' 条记录。':'没有可汇总的重量。');
 if(metric==='balance'){
  summary+='\n'+['应付','应收'].map(d=>{let a=matches.filter(r=>r.direction===d&&balance(r)!=null);return d+'余额 '+(a.length?money(add(a,r=>Math.max(0,balance(r)))):'未登记')}).join('，')+'。仅含结算金额完整的记录。'
 }
 if(kind==='发货')summary+='\n发货按文件或新增记录计，无法直接推算车次。';
 if(matches.some(r=>r.guess&&!r.project)&&keywords)summary+='\n部分归属来自图片线索，请查看原件核实。';
 if(warnings.length)summary+='\n'+warnings.join(' ');
 let token=chatResults.push({matches,photos})-1;
 let gallery=photos.slice(0,4).map(id=>`<button type="button" data-act="talkPic" data-id="${token}:${e(id)}">${img(id)}</button>`).join('');
 let rows=matches.slice(0,10).map(r=>`<p><b>${e(r.date)}　${e(r.kind)}　${money(r.amount)}</b><br>${e([r.id,r.project,r.title].filter(Boolean).join('　'))}</p>`).join('');
 chatBubble(summary,false,(gallery?'<div class="talkPhotos">'+gallery+'</div>':'')+'<details class="chatRows"><summary>查看'+(matches.length>10?'最近 10 条':'明细')+'</summary>'+rows+'</details>');
 paintPhotos()
}
function noteSuggestion(text){
 const n=chatSuggestions.push({text})-1;
 chatBubble('这句我还不能准确拆出单据字段。可以说“项目改成新鹤厂房”或“昨天进货”，也可以直接保留原话。',false,btn('talkMemo','作为备注加入本单','plus','link',n))
}
function unitCode(unit){
 let u=(unit||'').toLowerCase().trim();
 return ({公斤:'kg',千克:'kg',吨:'t',米:'m',升:'l'}[u]||u)
}
function processEntry(data,text){
 let notices=[...(data.warnings||[])],changed=[],v=data.fields||{};
 if((files.length||wasTouched.has('kind')||formBase.id)&&/^(进货|发货)$/.test(v.kind)&&/送到|收到|到货/.test(text)&&!/出库|发货|进货|来料|入库|采购|买了|发了|发给|类型/.test(text)){
  delete v.kind;
  notices.push('收发方向请在业务类型中核对。')
 }
 if(data.patch&&data.priceUnit){
  let rows=getLines(),current=rows[data.patch.index??(rows.length===1?0:-1)];
  let u=data.patch.unit||current?.unit;
  if((v.kind||fval('kind'))==='涂料')u='kg';
  if(current&&unitCode(u)!==unitCode(data.priceUnit)){
   let scale=unitCode(u)==='t'&&unitCode(data.priceUnit)==='kg'?1000:unitCode(u)==='kg'&&unitCode(data.priceUnit)==='t'?0.001:null;
   let hint=scale?'换算为每'+u+' '+round(data.patch.price*scale,6)+' 元。确认后可说“每'+u+round(data.patch.price*scale,6)+'元”。':'请先核对数量单位和单价。';
   return chatBubble((u?'明细数量按“'+u+'”记录':'明细未填数量单位')+'，这次的单价按“'+data.priceUnit+'”计算。'+hint+'草稿暂未修改。')
  }
 }
 if(data.patch&&data.patch.unit&&data.patch.qty!=null){
  let rows=getLines(),current=rows[data.patch.index??(rows.length===1?0:-1)];
  if(current?.unit&&current.unit!==data.patch.unit&&current.price!=null&&data.patch.price==null)return chatBubble('原单价按“'+current.unit+'”计算。改成“'+data.patch.unit+'”时，请在明细中一起核对单价和重量，草稿暂未修改。')
 }
 if(data.items?.length&&getLines().length&&!data.patch&&!/(再加|另加|新增|加一行|还有|另外|追加|再来)/.test(text)){
  const choice={text,addition:data.items.map(i=>cleanItem(i,v.kind||fval('kind'))),fields:{...v},old:Object.fromEntries(Object.keys(v).map(k=>[k,fval(k)]))};
  const id=chatSuggestions.push(choice)-1,summary=choice.addition.map(r=>[r.name,r.qty,r.unit,money(r.amount)].join(' ')).join('、');
  const changed=Object.entries(v).filter(([k,val])=>voiceLabels[k]&&String(val)!==fval(k)).map(([k,val])=>voiceLabels[k]+' '+val);
  return chatBubble(['已有明细，草稿暂未修改。请选择追加或替换。',summary,changed.length?'同时会更新 '+changed.join('、'):'',...notices].filter(Boolean).join('\n'),false,btn('talkAppend','追加明细','','link',id)+btn('talkReplace','替换明细','','link',id))
 }
 if(v.note&&fval('note')&&!/备注.{0,3}(改|换)/.test(text))v.note=fval('note')+'；'+v.note;
 for(let [k,value] of Object.entries(v)){
  if(value==null||value==='')continue;
  if(setDialogField(k,value))changed.push(voiceLabels[k]+' '+value)
 }
 let lines=applyDialogLines(data,notices);
 if(lines)changed.push((data.changedIndex!=null?[getLines()[data.changedIndex]]:getLines().slice(-3)).map(i=>[i.name,(i.qty??'')+(i.unit||''),i.amount!=null?money(i.amount):''].filter(Boolean).join(' ')).join('、'));
 if(!changed.length&&!notices.length)return noteSuggestion(text);
 if(changed.length){lastSearch=null;conversationNotes.push(text);summarize();renderDatePanel()}
 if(fval('date')&&fval('docDate')&&fval('date')!==fval('docDate'))notices.push('两个日期不同，统计按 '+fval('date')+'，票面保留 '+fval('docDate')+'。');
 let feedback=changed.length?'已写入草稿\n'+changed.join(' · '):'这一步还没修改草稿。';
 if(lines)feedback+='\n'+draftSummary();
 chatBubble([feedback,...notices].join('\n'))
}

function conversationHistory(){
 return $$('#dialogFlow .bubbleRow').slice(0,-1).slice(-10).map(n=>({role:n.classList.contains('mine')?'user':'assistant',text:n.querySelector('.message')?.textContent||''})).filter(m=>m.text)
}
function arrivalReply(result,text){
 const {project,material,ordered,arrived,left,unit,detail}=result;
 const label=[project,material].filter(Boolean).join(' · ');
 let msg=(label?label+'\n':'')+detail;
 if(/微信|催|提醒对方/.test(text)){
  let what=[project,material].filter(Boolean).join('的')||'这批货';
  msg+='\n\n可以这样发微信\n“您好，'+what+'共订了 '+ordered+' '+unit+'，目前收到 '+arrived+' '+unit+'。'+(left?'剩下的 '+left+' '+unit+'，麻烦确认一下什么时候能送到，谢谢！':'已全部收到，谢谢！')+'”'
 }
 return chatBubble(msg,false,'<div class="modelTag">按对话中的数量核算 · 未入账</div>')
}
function draftChecks(){
 let rows=getLines(),known=rows.filter(r=>r.amount!=null),total=chosen?.fields?.total;
 let m=[draftSummary()];
 if(files.some(p=>p.scan?.archivePhoto||p.scan?.archiveIds?.length||p.scan?.pages?.some(x=>x.photo)||p.hash&&state.records.some(r=>r.id!==formBase.id&&r.attach?.some(x=>x.hash===p.hash))))m.push('发现相同原件，请先确认是否已入账。');
 if(files.some(p=>p.stage==='error'||p.scan?.nextPage!=null))m.push('有附件尚未读完。');
 if(!fval('docDate')&&files.length)m.push('未填写单据日期。');
 if(fval('date')&&fval('docDate')&&fval('date')!==fval('docDate'))m.push('票面日期和归档日期不同，统计按 '+fval('date')+'。');
 if(fval('date')>now()||fval('docDate')>now())m.push('有日期晚于今天。');
 if(!fval('project'))m.push('请补充项目或工地。');
 const paint=fval('kind')==='涂料';
 let calc=add(known,r=>r.amount),bad=rows.flatMap((r,i)=>lineAmount(r,paint)!=null&&r.amount!=null&&Math.abs(lineAmount(r,paint)-r.amount)>.009?[i+1]:[]);
 if(!rows.length)m.push('没有明细，无法复核金额。');
 else if(known.length<rows.length)m.push('有 '+(rows.length-known.length)+' 行未填金额，不计入合计。');
 if(bad.length)m.push('第 '+bad.join('、')+' 行金额与'+(paint?'公斤数':'数量')+'乘单价不符。');
 if(total!=null)m.push('识别的票面合计为 '+money(total)+(rows.length&&known.length===rows.length?(Math.abs(calc-total)<.01?'，与明细合计一致。':'，与明细相差 '+money(Math.abs(calc-total))+'。'):'，待补齐明细再核对。'));
 else if(files.length)m.push('没有可靠的票面合计可对比。');
 m.push(...scanHints(chosen));
 if(chosen?.fields?.warnings?.length)m.push(...chosen.fields.warnings.slice(0,2));
 return m.join('\n')
}
async function reviewDraft(){
 const token=editorToken;
 if(busyCount)await reading;
 if(token!==editorToken||!$('#dialogFlow'))return;
 if(!dialogHasDraft())return chatBubble('请先拖进一张单据，或告诉我项目、数量和单价。');
 chatBubble(draftChecks(),false,btn('chatTab','核对单据','next','link after','sheet'))
}


const draftReference=/这(?:一?[张份笔个])?(?:进货|发货|出库|入库|送货|提货|采购|收货|销货)?单(?:据|子)?|这张票|当前(?:单据|草稿)|本单|刚才那张(?:单据|单)?/;
function asksDraftQuantity(text){
 return draftReference.test(text)
  && /(?:多少|几)(?:件|支|根|包|组|箱|桶|套|袋|个|吨|公斤|千克|kg)|(?:件数|数量|重量|总重)(?:是|有|为)?多少|多重/i.test(text)
  && !/写|措辞|台账|历史|改成|修改|还欠|还差|未到|补送|还剩|如果|假设|单价|多少钱|多少元|为什么|怎么|备注[：:]|几张|多少张|附件|照片|图片/.test(text)
}
function quantityScope(text,rows){
 // 去掉问句后仍有品名、行号或筛选条件时，不可退回整单合计。
 const key=norm(text.replace(draftReference,'').replace(/(?:多少|几)(件|支|根|包|组|箱|桶|套|袋|个|吨|公斤|千克|kg)|多少|多重/gi,'')
  .replace(/请问|请帮我|麻烦|帮我|我想知道|算一下|看一下|告诉我|查一下|统计一下|加起来|一共|合计|总共|整单|全部|共计|总计|总重|重量|件数|数量|明细|发了|发货|收了|收货|进了|采购了|买了|里面|其中|[？?，。！!：:、“”「」]/g,'')).replace(/^[中的里]+|[的是有共为呢吗啊]+$/g,'');
 if(!key)return {rows,label:'整单'};
 const ordinal=key.match(/^第(\d+|[一二三四五六七八九十])(?:行|项|条)$/);
 if(ordinal){
  const n=Number(ordinal[1])||'零一二三四五六七八九十'.indexOf(ordinal[1]);
  return {rows:rows.slice(n-1,n),label:'第 '+n+' 行'}
 }
 const hits=rows.filter(r=>[r.name,r.spec,(r.name||'')+(r.spec||''),(r.spec||'')+(r.name||'')].some(s=>norm(s).includes(key)));
 return {rows:hits,label:'匹配 '+hits.length+' 行，'+uniq(hits.map(r=>r.name||r.spec)).join('、')}
}
function packingCount(row){
 const original=String(row.note||'').match(/原单数量\s*(\d+(?:\.\d+)?)\s*(组|桶|包|件|袋|箱)/);
 if(original)return {count:Number(original[1]),unit:original[2]};
 const spec=String(row.spec||'').replace(/\s/g,'').match(/^(\d+(?:\.\d+)?(?:\+\d+(?:\.\d+)?)*)(?:kg|公斤|千克)\/(组|桶|包|件|袋|箱)$/i);
 if(!spec||unitCode(row.unit)!=='kg'||row.qty!==row.weight||!(row.weight>0))return null;
 const kg=spec[1].split('+').reduce((s,v)=>s+Number(v),0);
 const count=Math.round(row.weight/kg);
 if(!Number.isSafeInteger(count)||count<=0||Math.abs(row.weight-count*kg)>1e-6)return null;
 return {count,unit:spec[2],estimated:true}
}
function answerDraftQuantity(text){
 if(!dialogHasDraft()||!asksDraftQuantity(text))return false;
 const allRows=getLines(),summary=[],{rows,label}=quantityScope(text,allRows);
 if(!allRows.length)summary.push('这张单还没有可核算的材料明细，无法确定总件数或重量。请对照原单补录数量和单位。');
 else if(!rows.length)summary.push('当前草稿没有匹配到这项明细。请核对品名或直接问“这张单第二行多少公斤”。');
 else{
  summary.push(label);
  const groups=new Map();
  for(const row of rows){
   if(row.qty==null||!row.unit)continue;
   const u=unitCode(row.unit);
   if(!groups.has(u))groups.set(u,[]);
   groups.get(u).push(row)
  }
  const counts=Array.from(groups,([u,items])=>add(items,r=>r.qty)+' '+u);
  if(counts.length)summary.push('已列数量 '+counts.join('、')+'。');
  if(rows.some(r=>r.qty==null||!r.unit))summary.push('有明细缺数量或单位，不能确定完整合计。');
  const pack=rows.map(packingCount);
  const packed=pack.every(a=>a&&a.unit===pack[0].unit)?pack[0].unit:'';
  if(packed&&!groups.has(packed)){
   const estimates=pack.filter(x=>x.estimated);
   summary.push((estimates.length?'包装数量估算合计 ':'原单备注的包装数量合计 ')+add(pack,x=>x.count)+' '+packed+'。');
   if(estimates.length)summary.push('其中 '+add(estimates,x=>x.count)+' '+packed+'按重量和包装规格推算，请核对原单。')
  }
  const unit=text.match(/(?:多少|几)(件|支|根|包|组|箱|桶|套|袋|个)/)?.[1]||(/件数/.test(text)?'件':'');
  if(unit&&unit!==packed&&!groups.has(unit))summary.push('明细中没有以“'+unit+'”计的数量，不能直接折算。');
  if(/重量|多重|总重|吨|千克|公斤|kg/i.test(text)){
   const kg=add(rows,r=>r.weight);
   summary.push(rows.every(r=>r.weight!=null)?'明细总重 '+kg+' 公斤（'+round(kg/1000,7)+' 吨）。':'有明细未填重量，无法确定总重。')
  }
 }
 chatBubble(summary.join('\n'),false,btn('chatTab','核对单据','next','link after','sheet'));
 return true
}
function answerSourceQuestion(text){
 if(answerDraftQuantity(text))return true;
 if(!chosen||!files.includes(chosen.p))return false;
 const ask=/几张|多少张|哪天|几号|日期|时间|哪一天|第[一二三四五六七八九十\d]+张|哪个项目|项目能确定|什么项目|哪个工地|哪一个项目|是哪个|水印|项目名称|日子/.test(text);
 if(!ask||!/吗|几张|多少张|哪|什么|[?？]|告诉我|看一下|查一下|核对一下/.test(text)||/写|措辞|润色|改成|修改|改为|翻译|建议|是否需要|查台账|按月|统计|多少(?:元|钱)|单价|怎么|为什么/.test(text))return false;
 const rows=embeddedFacts(chosen.p);
 if(!rows.length&&!chosen.watermark&&!chosen.projectHint)return false;
 if(!/这(?:张|个|份|笔|单)|第[一二三四五六七八九十\d]+张|图\s*\d|原单|文件内|表内|表里|图片|水印|票面|归档|工地能|项目能|Excel/i.test(text))return false;
 const result=[];
 if(rows.length){
  const total=chosen.p.scan.embeddedCount;
  result.push(total?'这个文件共 '+total+' 张图片，已读 '+rows.length+' 张。':'已读 '+rows.length+' 张图片。')
 }
 result.push('草稿归档日 '+(fval('date')||'待填')+'。'+(fval('docDate')?'当前单据日期 '+fval('docDate')+'。':''));
 const match=text.match(/(?:第|图)\s*(\d+|[一二三四五六七八九十])/);
 const n=match?(Number(match[1])||'零一二三四五六七八九十'.indexOf(match[1])):0;
 if(n&&!rows.some(x=>x.n===n))result.push('还没读到第 '+n+' 张内嵌图。');
 for(let x of rows.filter(x=>n?x.n===n:x.doc||x.stamp).slice(0,10)){
  result.push('图 '+x.n+(x.kind?'（'+x.kind+'）':'')+'　'+[x.doc?'单据参考日 '+x.doc:'单据日期待核实',x.stamp?(x.timeSource||'图上时间')+' '+x.stamp:''].filter(Boolean).join('，'))
 }
 if(chosen.watermark)result.push('照片水印 '+chosen.watermark+'，不代表实际收货日。');
 if(chosen.p.scan.review?.length)result.push(...chosen.p.scan.review);
 result.push(fval('project')?'草稿项目为“'+fval('project')+'”，请与原单核对。':chosen.projectHint?'项目尚未确认。“'+chosen.projectHint+'”是图片线索。':'没有确认的项目，请补充人名或工地。');
 if(chosen.archiveNote)result.push('历史备注（需核实）'+chosen.archiveNote+'。');
 if(chosen.p.scan.archivePhoto||chosen.p.scan.archiveIds?.length)result.push('已匹配到历史原件，注意不要重复入账。');
 chatBubble(result.join('\n'),false,btn('chatTab','核对单据','next','link after','sheet'));
 return true
}

const questionPhoto=p=>p.img||/\.(heic|heif|tiff?)$/i.test(p.name);
function replyMessage(text,chatOnly=false){
 const input=$('#talkInput'),hint=$('#askStatus');
 if(!input||input.readOnly)return;
 if(saveBusy){if(hint)hint.textContent='正在保存单据，请稍后再问。';return}
 text=text.trim();
 if(!text&&chatOnly){
  if(files.length)text=files.some(questionPhoto)?'请看这张单据照片，读出单据日期、品名、数量和金额，标出看不清或需要核对的地方。':'请根据附件识别文字，梳理单据日期、品名、数量和金额，列出需要核对的地方。';
  else if(dialogHasDraft())text='请核对当前草稿，列出缺少或需要确认的信息。';
  else{
   if(hint)hint.textContent='已进入提问模式。输入问题后按回车，或加附件再点“问 AI”。';
   input.dataset.askOnce='1';
   input.placeholder='例如，帮我写一条向供应商催货的微信';
   input.focus({preventScroll:true});
   return
  }
 }
 if(!text)return;
 if(hint)hint.textContent='';
 if(input.dataset.askOnce){
  delete input.dataset.askOnce;
  input.placeholder='输入说明，或把图片、文件拖到这里…';
 }
 input.value='';chatBubble(text,true);
 if(chatOnly)return askLocalModel(text,true);
 let order=window.checkArrival?.(conversationHistory(),text);
 if(order)return arrivalReply(order,text);
 if(busyCount&&asksDraftQuantity(text))return askLocalModel(text);
 if(!busyCount&&answerSourceQuestion(text))return;
 if(!/说明|备注/.test(text)&&/^(?:问一下|请问)?(?:你|系统|这里|助手|这个)?(?:会|能|可以|有没有)?(?:自动)?(?:保存|保留|存下).{0,25}(?:图片|照片|原件|附件|文件)/.test(text))return chatBubble('点“保存记录”后，收到的图片和文件会附在台账里，并在 E 盘“单据原件”中按归档年月另存一份。只拖进来还没保存，退出会丢失草稿。');
 if(/这张单|这份单|这笔|当前单据|当前草稿|这单|这张图|这张票|本单/.test(text)&&/核对|复核|合不合|正确吗|对不对|注意|问题|异常|有错|算错|检查/.test(text)&&!/写|翻译|解释|为什么|怎么办/.test(text))return reviewDraft();
 if(/^(?:图片|附件|照片|原件|文件)(?:会|能|怎么|可以|有没有)?(?:保存|存哪|存在|放哪)|^(?:能|会|可以)(?:保存|保留).*(?:图|原件|文件)/.test(text))return chatBubble('点击保存记录后，收到的图片和文件会附在本机台账里。工作台还会按归档年月另存一份到 E 盘的“单据原件”文件夹。未保存的草稿关闭后会丢失。');
 if(/^(?:查看|核对|看一下|看看)?(?:这张单|这份单|这笔|当前单据|这单|当前草稿|本单|草稿)(?:的)?(?:是多少|有多少|日期|金额|内容|明细|合计|多少钱|是什么)?[？?。]*$/.test(text))return chatBubble(dialogHasDraft()?draftSummary():'目前还没有填写单据。可以直接拖入一张图。');
 if(/^(?:这张单|这份单|这单|这笔|本单|当前草稿|当前单据)(?:的)?(?:还差|还欠|还剩|还要付|还要收|待付|待收|未付|未收|余额|未结)(?:多少|多少元|多少钱|是多少|是多少元)?[？?。]*$/.test(text)){
  let rows=getLines(),paid=num(fval('paid')),direction=fval('direction');
  if(!rows.length||rows.some(r=>r.amount==null)||paid==null||direction==='未登记')return chatBubble('这笔还不能确定余额。请先核对每行金额，在“结算登记”里选应收或应付，并填累计已结金额。确定还没结算时填 0。');
  let amount=add(rows,r=>r.amount);
  return chatBubble('草稿金额 '+money(amount)+'，累计已结 '+money(paid)+'。\n'+paymentText({amount,items:rows,paid,direction}))
 }
 if(/^怎么用|^你能做什么/u.test(text))return explainDialog();
 let follow=lastSearch&&/^(那|只看|换成|再看|再查)?(上个?月|这个?月|本月|下个?月|去年|今年|昨天|今天|前天|\d{1,2}月(?:\d{1,2}[日号])?)(?:呢|的呢)?[？?。]*$/.exec(text);
 let data=window.parseBusinessMessage(follow?'查'+follow[2]:text,now(),proj.map(p=>p.name),dialogHasDraft(),fval('kind'));
 if(follow&&data.intent==='query'){data.query.metric=lastSearch.metric;return dialogSearch(data.query,'那',data.warnings||[])}
 if(needsDiscussion(text,data))return askLocalModel(text);
 switch(data.intent){
  case 'query':return dialogSearch(data.query,text,data.warnings||[]);
  case 'help':return explainDialog();
  case 'calculate':return chatBubble(data.answer||'请输入算式，例如 23 × 460。');
  case 'new':return newConversation();
  case 'save':return !dialogHasDraft()?chatBubble('先拖入单据，或告诉我具体业务。'):busyCount?chatBubble('原件还在识别，请稍候再核对。'):chatBubble('请核对这份草稿。\n'+draftSummary()+'\n无误后点“保存记录”，再写入台账。',false,btn('chatTab','核对单据','next','link after','sheet'));
  case 'entry':return processEntry(data,text);
  default:if(data.warnings?.length)return chatBubble(data.warnings.join(' '));return noteSuggestion(text)
 }
}
function newConversation(){
 if(!cancelIntake())return;
 form({conversation:true},true)
}
function explainDialog(){
 chatBubble('我能帮你记单、改草稿、查台账和算金额。试试这样说\n\n“昨天进了 3 吨钢板，每吨 3800 元”\n“单据日期是 12 月 20 日，实际昨天收到”\n“查 6 月 12 日的照片”\n“今年进了多少焊材”\n\n需要写微信或讨论事情时，点“问 AI”只聊天，不改草稿。按 Enter 发送，Shift + Enter 换行。查账不会更改单据。')
}
function dialogAction(a,id){
 switch(a){
  case 'talk':return launchConversation();
  case 'chatTab':showPane(id);if(id==='chat')$('#talkInput').focus();return;
  case 'talkAsk':return replyMessage($('#talkInput').value,true);
  case 'talkSend':return replyMessage($('#talkInput').value,$('#talkInput').dataset.askOnce==='1');
  case 'talkExample':if(id==='1'){$('#talkInput').value='单据日期是';$('#talkInput').focus();return}return replyMessage(id==='0'?'查本月进货':'怎么用');
  case 'talkFile':{
   let j=files.findIndex(p=>p.id===id);if(j<0)return toast('附件已移除');
   if(!files[j].img){showPane('sheet');return toast('文件和识别结果在单据栏中')}
   return extraAct('previewFile',String(j))
  }
  case 'talkPic':{let [j,pid]=id.split(':');return view(pid,chatResults[+j].photos)}
  case 'talkMemo':case 'talkAppend':case 'talkReplace':{
   let choice=chatSuggestions[+id];if(!choice||choice.used)return toast('这条内容已经处理过了。');
   if(a==='talkMemo')setDialogField('note',[fval('note'),choice.text].filter(Boolean).join('；'));
   else{
    if(a==='talkReplace'&&!confirm('用这条消息中的明细替换草稿里现有的明细？'))return;
    if(!writeDialogLines((a==='talkAppend'?getLines():[]).concat(choice.addition)))return toast('请检查明细数量和数值。');
    const skipped=[];
    for(let [k,val] of Object.entries(choice.fields||{})){
     if(fval(k)!==choice.old[k]){skipped.push(voiceLabels[k]);continue}
     if(k==='note'&&fval(k)&&!/备注.{0,3}(改|换)/.test(choice.text))val=fval(k)+'；'+val;
     if(!setDialogField(k,val))skipped.push(voiceLabels[k])
    }
    if(skipped.length)chatBubble('保留了后来填写的内容，请核对 '+skipped.join('、')+'。');
    renderDatePanel();summarize()
   }
   lastSearch=null;conversationNotes.push(choice.text);choice.used=true;chatBubble(a==='talkMemo'?'已把原话加入备注。':'明细已更新。\n'+draftSummary());return
  }
  case 'useDay':if(setDialogField('date',id,'已指定')){renderDatePanel();chatBubble('归档日期已改为 '+id+'。')}return;
  case 'archiveAgain':return retryArchive(id)
 }
}
document.addEventListener('keydown',ev=>{
 if(ev.target.id!=='talkInput'||ev.key!=='Enter'||ev.isComposing||ev.keyCode===229||ev.shiftKey)return;
 ev.preventDefault();replyMessage(ev.target.value,ev.ctrlKey||ev.metaKey||ev.target.dataset.askOnce==='1')
});
document.addEventListener('input',ev=>{
 if(!ev.target.closest('#editor')||!$('#datePanel'))return;
 if(ev.target.name==='date')typedDate='手填';
 if(ev.target.name==='docDate')typedTicket='手填';
 if(['date','docDate'].includes(ev.target.name))renderDatePanel()
});

async function archiveOriginals(record,added=[]){
 if(!record.attach.length)return '';
 const r={...record,attach:record.attach.map(p=>({...p}))};
 let count=0,missing=0,problem='';
 for(let p of r.attach){
  if(p.archivePath)continue;
  try{
   let body=added.find(x=>x.id===p.id)?.file||await readBlob(p.id);
   if(!body)throw Error('找不到数据库附件');
   let res=await fetch('/api/archive',{method:'POST',headers:{'X-Record-Date':r.date,'X-File-Name':encodeURIComponent(p.name),'X-Project':encodeURIComponent(r.project||r.partner||''),'X-Attachment-Id':p.id},body,signal:AbortSignal.timeout(120000)});
   let info=await res.json();
   if(!res.ok||info.size!==body.size||!info.path)throw Error(info.error||'写入失败');
   p.archivePath=info.path;count++
  }catch(err){missing++;problem=err.message}
 }
 if(count){
  try{
   await writeLedger({...state,records:state.records.map(row=>row.id===r.id?r:row)});
  }catch(err){
   return '台账和原件已保存，路径登记失败。请在详情重试。'+err.message
  }
 }
 if(missing)return '台账和附件已保存到数据库，有 '+missing+' 份原件未按年月另存。请在详情重试。'+(problem?.length<48?problem:'');
 return count?'已保存台账和 '+count+' 份原件 · 单据原件 / '+r.date.slice(0,4)+'年 / '+r.date.slice(5,7)+'月':''
}
async function retryArchive(id){
 const r=get(id);
 if(saveBusy||!r?.local)return;
 toast('正在另存原件…');
 let feedback;
 if(await ledgerTask(async()=>{feedback=await archiveOriginals(r)})){
  detail(id);toast(feedback||'原件已存档')
 }
}
function archiveInfo(r){
 if(!r.local)return '';
 let copies=(r.attach||[]).filter(p=>p.archivePath),images=(r.attach||[]).filter(p=>p.img),n=(r.attach?.length||0)-copies.length;
 let stamp=uniq((r.attach||[]).map(p=>p.takenAt)).join('、');
 return (stamp?'<p class="note">照片拍摄时间　'+e(stamp)+'</p>':'')+
 (copies.length?'<details class="originals"><summary>已另存 '+copies.length+' 份原件 · 首次归档路径</summary><pre>'+e(copies.map(p=>p.archivePath).join('\n'))+'</pre></details>':'')+
 (images.length?'<details><summary>下载台账里的图片原件（'+images.length+' 张）</summary><div class="originalFiles">'+images.map(p=>btn('downloadFile',p.name,'down','link',p.id)).join('')+'</div></details>':'')+
 (n&&http?'<div class="hint warn">还有 '+n+' 份附件尚未登记磁盘副本。'+btn('archiveAgain','另存原件','down','link',r.id)+'</div>':'')+
 (Array.isArray(r.conversation)&&r.conversation.length?'<details><summary>本单对话说明</summary><pre>'+e(r.conversation.join('\n'))+'</pre></details>':'')
}


function languageContext(text){
 let lines=getLines(),myDraft=dialogHasDraft()?{
  ...Object.fromEntries(Object.entries(voiceLabels).map(([k,label])=>[label,fval(k)]).filter(([_,v])=>v&&v!=='未指定'&&v!=='未登记')),
  附件:files.map(f=>f.name).slice(0,6),拍摄时间:photoStamps(),明细行数:lines.length,明细:lines.slice(0,10),
  已列金额:lines.some(x=>x.amount!=null)?add(lines,x=>x.amount):'未知',票面合计:chosen?.fields?.total??'未读出',识别提醒:chosen?.fields?.warnings||[]
 }:null;
 let previous=lastSearch?.matches||[];
 let refs=proj.filter(p=>p.name.length>=2&&text.includes(p.name)).flatMap(p=>p.records);
 let context=[];
 if(myDraft&&chosen){
  let sources=embeddedFacts(chosen.p).filter(x=>x.doc||x.stamp).slice(0,6);
  context.push('只按当前表单回答。以下日期和线索优先于OCR和之前消息。归档日 '+fval('date')+'，当前单据日期 '+(fval('docDate')||'未知')+'。'+(!fval('project')?'项目未确认，不能把收货地址或历史线索说成确定项目。':'')+scanHints(chosen).join(' ')+(sources.length?' 各图信息 '+JSON.stringify(sources):''))
 }
 if(myDraft)context.push('当前是尚未保存的草稿，归档日期仅是拟采用的业务日，不能声称已归档、已入账或保存成功。\n程序核对结果 '+draftChecks().slice(0,350)+'\n草稿内容 '+JSON.stringify(myDraft).slice(0,1100));
 if($('#raw')?.value.trim()&&(!lines.length||/文字|原文|抄|抬头|原单|联系人|地址|电话|条款|供应商|写的什么|原件|收货人|送货人|翻译/.test(text))){
  if(chosen?.p.scan?.review?.length)context.push('识别结果存在疑问，不得从原文推断日期、重量或件数。请提示用户核对原图。');
  else context.push('单据文字节选 '+$('#raw').value.trim().slice(0,700))
 }
 if(!refs.length&&lastSearch)context.push('上次台账查询 '+[lastSearch.from,lastSearch.to,lastSearch.keyword,lastSearch.kind].filter(Boolean).join(' ')+'，共 '+previous.length+' 条。');
 if(previous.length||refs.length){
  let data=refs.length?all.filter(r=>refs.includes(r.id)):previous;
  context.push('已查到 '+data.length+' 条，最近部分记录 '+data.slice(0,5).map(x=>[x.date,x.kind,x.title,x.amount==null?'缺价':x.amount+' 元'].join(' ')).join('\n'))
 }
 return context.join('\n')
}
function questionImage(text){
 if(!/图|照片|拍的|票|单据|这张|这份|这笔|这单|附件|看一下|看看|识别|写的|水印|日期|金额|单价|项目|工地|数量|件数|明细|材料|规格|核对|合计|重量|几吨|多少|发货单|进货单|送货单|供应商|收货人/.test(text))return null;
 const images=files.filter(questionPhoto);
 const match=text.match(/(?:第(?=\s*(?:\d+|[一二三四五六七八九十])\s*张)|图)\s*(\d+|[一二三四五六七八九十])/);
 const n=match?(Number(match[1])||'零一二三四五六七八九十'.indexOf(match[1])):0;
 if(n>0)return images[n-1]||null;
 return images.includes(chosen?.p)?chosen.p:images[0]
}
async function askLocalModel(text,explicit=false){
 let flow=$('#dialogFlow'),input=$('#talkInput'),send=$('[data-act="talkSend"]'),token=editorToken;
 if(!flow||input.readOnly)return;
 let history=conversationHistory().map(m=>({...m,text:m.text.slice(0,420)})),ask=$('[data-act="talkAsk"]');ask.disabled=true;
 input.readOnly=true;send.disabled=true;
 const active=()=>token===editorToken&&flow.isConnected&&dlg.open;
 const hint=$('#askStatus'),label=ask.querySelector('span');
 const busy=document.createElement('div');busy.className='llmLoading';
 flow.append(busy);
 const start=Date.now();
 let phrase='',finish='';
 function progress(s){
  phrase=s;busy.textContent=s;
  if(hint)hint.textContent=s;
  flow.scrollTop=flow.scrollHeight
 }
 if(label)label.textContent='回答中…';
 progress(busyCount?'正在读取附件，识别完再回答…':'正在启动本机助手，首次加载会稍慢…');
 const timer=setInterval(()=>{
  if(!active()){clearInterval(timer);return}
  busy.textContent=phrase+' 已等待 '+Math.floor((Date.now()-start)/1000)+' 秒';
 },5000);
 try{
  if(busyCount)await reading;
  if(!active())return;
  const target=explicit&&questionImage(text);
  let fallback='';
  if(target){
   progress('正在用本机视觉模型查看 '+target.name+'…');
   try{
    if(typeof window.viewQuestion!=='function')throw Error('视觉组件未加载');
    const file=target.file||new File([await readBlob(target.id)],target.name);
    if(!active())return;
    const result=await window.viewQuestion(file,text);
    if(!active())return;
    if(!result?.answer?.trim())throw Error('未读到图片内容');
    const known=state.records.filter(r=>r.attach?.some(f=>f.id===target.id||(target.hash&&f.hash===target.hash)));
    const link=target.scan?.archivePhoto;
    if(link)for(const id of pics[link]?.records||[]){const r=get(id);if(r)known.push(r)}
    const matched=known.length?'同一原图已在台账中保存。请优先核对以下已登记信息，避免重复入账。\n'+known.slice(0,3).map(r=>[r.date,r.project,r.kind,r.docNo,r.title].filter(Boolean).join(' · ').slice(0,175)).join('\n')+'\n\n以下是单独读图的结果，字迹可能有误。\n':'';
    chatBubble(matched+result.answer.trim(),false,'<div class="modelTag">本机 Qwen3-VL · '+e(target.name)+' · 仅供核对，未新增记录</div>');
    return
   }catch(err){
    if(!active())return;
    fallback='视觉模型暂不可用，以下仅依据识别文字或草稿回答。';
    chatBubble(fallback);
   }
  }
  if(!active()||(!fallback||target===chosen?.p)&&answerSourceQuestion(text))return;
  progress(fallback?'正在根据识别文字和草稿回答…':'本机助手正在回答，首次加载会稍慢…');
  let context=languageContext(text);
  if(fallback){
   if(files.length>1&&target!==chosen?.p)context='当前附件 '+target.name+'\n'+(target.text||'未识别出文字');
   context='本轮无法直接查看原图。只能依据以下识别文字和用户草稿。信息不足时明确说明缺少什么，勿猜测。\n'+context
  }
  let res=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({today:now(),message:text,history,context}),signal:AbortSignal.timeout(260000)});
  let obj=await res.json().catch(()=>({}));
  if(!obj.answer||!res.ok)throw Error(obj.error||'请从“启动工作台.cmd”打开新版工作台。');
  if(!active())return;
  let n=chatSuggestions.push({text})-1;
  chatBubble(obj.answer.replace(/\*\*([^*\n]+)\*\*/g,'$1'),false,'<div class="modelTag">本机 Qwen3 · '+e(obj.engine==='vulkan'?'显卡':'CPU')+(dialogHasDraft()?' · 当前草稿尚未保存':'')+' · 请核对数字</div>'+btn('talkMemo','把我的原话加到备注','','link',n))
 }catch(err){
  if(active()){
   input.value=text;
   input.dataset.askOnce='1';
   finish='问题已保留。按回车或点“问 AI”重试。';
   chatBubble('本机助手暂时未能回答。'+(http?(err.name==='TimeoutError'?'等待超时，请稍后重试。':err.message==='Failed to fetch'?'请检查工作台服务是否已启动。':err.message||'请稍后再试。'):'请双击启动工作台.cmd 打开。')+' '+finish)
  }
 }finally{
  clearInterval(timer);
  busy.remove();input.readOnly=false;send.disabled=false;ask.disabled=false;
  if(label)label.textContent='问 AI';
  if(hint)hint.textContent=finish;
  if(active()&&!zoom.open)input.focus({preventScroll:true})
 }
}
function needsDiscussion(text,data){
 if(/^(?:备注|附注|补充说明)[：:]/.test(text))return false;
 if(/(?:先|暂时|这次)?(?:不|不要|别|不用|无需|暂缓|不必|不能|不想|不需要)(?:用|再|帮我|给我|自动|直接|给|把这单)?(?:记|写入|填|录|改|保存|入账|统计|登记|处理|动|加)|(?:先|暂时)?不要了|暂不|取消|作废|撤销|不是|别动|假如|假设|如果|打算|预计|打个比方|比如说|只问|只聊/.test(text))return true;
 if(data.intent==='calculate'||data.intent==='save'||data.intent==='new')return false;
 if(data.intent==='query'&&/(查|搜|找一下|统计|汇总)/.test(text)&&!/(写|润色|建议|怎么|如何|为什么|原因|解释|能否|检查)/.test(text))return false;
 if(data.intent==='entry'&&(/^(?:你|我们|今天|刚刚|刚才|刚|我)?(?:想|要|准备|打算)(?:做|订|买|采购|付|进货|出货|发|收)/.test(text)||/对吗|是不是|行吗|你(?:能|会|看|觉得)|[吗呢][。！!]*$|[？?]|什么意思|有没有|是否|合适|可以不|算不算|还记得|有必要|你认为|感觉|知道|应该|要不要/.test(text)))return true;
 if(/润色|优化|委婉|客气|口语|换个说法|换一种|说法|简短|简洁|精简|语气|措辞|文案|表达|组织一下|回复|转告|这段话|这句话|记得|记住|聊聊|聊天|帮我发|(?:微信|短信|消息).{0,6}(?:写|改|发|说)|(?:改|写|编|发|回).{0,8}(?:微信|短信|话术|消息)|改得|我想知道|我想了解|你说|你看|可以吗|行不行|怎么办|想想|商量|推荐|天气|给个.{0,5}(?:方案|思路)|你还/.test(text))return true;
 if(data.intent==='entry'&&!data.fields.note&&data.fields.payment==='微信'&&!/收付|付款|已付|收款|付了|收了|已收|转账|支付|结算|结清|微信付|微信收|渠道|^微信$/.test(text))return true;
 if(data.intent==='entry'&&/(?:订|定|下单|订购).{0,12}\d.{0,18}(?:收到|来|到货|到了|未到|只到)/.test(text))return true;
 if(/^(?:聊聊|请教|聊一下|我想问|你觉得|帮我想|帮我分析|解释|建议|讨论|为什么|你好|怎么回事|怎么处理|帮我写|帮我算一下还|你能|你是|你会|还有呢)/.test(text))return true;
 if(/帮我(?:整理|措辞|写|起草|核实|对比|分析|检查|核对)|能不能|如何|为啥|合不合理|下一步|怎么(?!用)|有什么问题|有没有问题|发给对方|告诉他|催一下|可不可以|你认为|说得|之前说|刚才说|上面说|刚说的|没到|差多少|还差|少了|差几|还剩|这事|这几个|解释|翻译|建议|要不要|注意什么|哪些风险|分析|不对劲/.test(text))return true;
 if(data.intent==='entry'&&(data.patch||data.items?.length||data.warnings?.length||Object.keys(data.fields).length))return false;
 if(/^(?:这单|这一单|这张单|这份单|这个单|这张图|那|它|他|他们|对方)/.test(text)&&/[?？]|吗$|呢$|多少/.test(text)&&!/(?:查|月|年|发货|进货)/.test(text))return true;
 if(data.intent==='query'&&!data.query.kind&&!data.query.from&&!data.query.to&&!/查|统计|搜|台账|欠款|记录|余额|发货|进货|照片|原图|材料|单子|供应商|明细|汇总|单号|找一下|几次/.test(text)&&!proj.some(p=>text.includes(p.name)))return true;
 return data.intent==='unknown'&&!data.warnings?.length
}
function openChatLink(){
 if(location.hash!=='#talk'||dlg.open||zoom.open||!http||!ledgerInfo||saveBusy)return;
 launchConversation();
 if($('#dialogFlow'))history.replaceState(null,'',location.pathname+location.search)
}
window.addEventListener('hashchange',openChatLink);


