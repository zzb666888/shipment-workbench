(function(){
 'use strict';
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const norm=v=>String(v??'').toLowerCase().replace(/[\s、，·]/g,'');
 const uniq=a=>[...new Set(a.filter(Boolean))];
 const num=(v,n=3)=>v==null?'—':Number(v).toLocaleString('zh-CN',{maximumFractionDigits:n});
 const yuan=v=>v==null?'—':'¥'+num(v,2);
 const sum=(a,f)=>+a.reduce((t,x)=>t+(Number(f(x))||0),0).toFixed(4);
 const amount=rows=>rows.some(r=>r.amount!=null)?yuan(sum(rows,r=>r.amount)):'—';
 const registered=r=>['应付','应收'].includes(r.direction);
 function balance(r){
   if(!registered(r)||r.paid==null||r.amount==null||r.items?.some(i=>i.amount==null)) return null;
   const diff=r.amount-r.paid;
   return Math.sign(diff)*Math.round(Math.abs(diff)*100+1e-8)/100;
 }
 function status(r){
   if(!registered(r)) return '未登记';
   const b=balance(r);
   return b==null?'缺金额':b<0?'超额':b===0?'已结清':r.paid>0?'部分结算':'未结';
 }
 function dueText(r){
   const b=balance(r);
   return status(r)+(b?' · '+(b<0?'超出':r.direction==='应收'?'待收':'待付')+' '+yuan(Math.abs(b)):'');
 }
 const paths={
   search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
   tune:'M3 7h8m4 0h6M3 17h4m4 0h10M15 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M11 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
   x:'M6 6l12 12M18 6L6 18', next:'M9 5l7 7-7 7',prev:'M15 5l-7 7 7 7',down:'M6 9l6 6 6-6',
   img:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M3 17l6-6 5 5 3-3 4 4M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
   save:'M4 15v4q0 2 2 2h12q2 0 2-2v-4 M12 3v13 M6.5 10.5L12 16l5.5-5.5',
   reverse:'M8 4v16m-4-4 4 4 4-4M16 20V4m-4 4 4-4 4 4'
 };
 const icon=(name,n=18)=>`<svg width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
 const btn=(act,html,val='',cls='',label='')=>`<button type="button" data-vdo="${act}" data-vid="${esc(val)}" class="${cls}"${label?' aria-label="'+esc(label)+'"':''}>${html}</button>`;
 const tag=k=>`<span class="pv-tag ${k==='发货'?'pv-out':k==='进货'?'pv-in':''}">${esc(k)}</span>`;
 const option=(label,value,current)=>`<option value="${esc(value)}"${value===current?' selected':''}>${esc(label)}</option>`;
 const pick=(key,label,options,val)=>`<span class="pv-select"><select data-vfield="${key}" aria-label="${esc(label)}">${option(label,'',val)+options.map(o=>Array.isArray(o)?option(o[1],o[0],val):option(o,o,val)).join('')}</select>${icon('down',15)}</span>`;
 const pair=(label,value)=>value==null||value===''?'':`<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`;
 const defaults=()=>({q:'',period:'',start:'',end:'',kind:'',project:'',pay:'',direction:'',by:'date',linked:'',order:-1,page:0});
 const filters={ledger:defaults(),photos:defaults(),stats:defaults()};
 let group='kind',disposePrevious;
 function indexData(seed,state){
   const list=[...(state.records||[]),...(seed.records||[])];
   const records=new Map(list.map(r=>[r.id,r]));
   const photos=new Map(Object.entries(seed.photos||{}));
   const projects=new Map(),related=new Map(),projectText=new Map();
   function label(name,ids){
     if(!name) return;
     if(!projects.has(name)) projects.set(name,new Set());
     for(const id of ids){
       projects.get(name).add(id);
       if(!related.has(id)) related.set(id,new Set());
       related.get(id).add(name);
     }
   }
   for(const p of seed.projects||[]) label(p.name,p.records||[]);
   for(const p of state.projects||[]) projectText.set(p.name,[p.person,p.place,p.desc].join(' '));
   for(const r of state.records||[]){
     label(r.project,[r.id]);
     for(const a of r.attach||[]) if(a.img) photos.set(a.id,{date:r.date,docDate:r.docDate,kind:r.kind,name:a.name,time:a.takenAt,num:r.docNo,records:[r.id],ocr:a.text});
   }
   const search=new Map();
   for(const r of list) {
     const names=[...(related.get(r.id)||[])];
     search.set(r.id,norm([r.id,r.date,r.kind,r.source,r.title,r.project,r.guess,r.note,r.docNo,r.docDate,r.partner,r.material,r.raw,r.method,r.payment,
       ...names,...names.map(n=>projectText.get(n)),...(Array.isArray(r.conversation)?r.conversation:[]),
       ...(r.items||[]).flatMap(i=>[i.name,i.spec,i.note]),...(r.attach||[]).map(a=>a.name),
       ...(r.photos||[]).flatMap(id=>[id,photos.get(id)?.num,photos.get(id)?.ocr,photos.get(id)?.time])].join('|')));
   }
   return {list,records,photos,projects,search};
 }
window.pocketViews=function(root,tab,ctx){
 disposePrevious?.();
 const seed=ctx.seed||{},state=ctx.state||{},f=filters[tab];
 const album=tab==='photos',stats=tab==='stats';
 const {list,records,photos,projects,search}=indexData(seed,state);
 const photoKeys=[...photos.keys()],photoIndex=new Map();
 const photoMatch=id=>{
   if(!photoIndex.has(id)){
     const p=photos.get(id);
     const links=(p.records||[]).map(k=>records.get(k)).filter(Boolean);
     photoIndex.set(id,norm([id,p.date,p.docDate,p.time,p.num,p.name,p.ocr,p.kind,p.file,...links.flatMap(r=>[r.id,r.title,r.project,r.guess,r.partner,r.docNo])].join('|')));
   }
   return photoIndex.get(id);
 };
 const photoDate=id=>(photos.get(id)?.[f.by]||'').slice(0,10);
 const host=document.createElement('div');
 host.className='pv';
 root.replaceChildren(host);
 const $=s=>host.querySelector(s);
 const alive=()=>root.contains(host)&&!disposed;
 let disposed=false,searchTimer,shownPhotos=[],groups=[];
 const resources=new Map(),pending=new Set();
 let concurrent=0;
 function release(el){
   if(resources.has(el)) URL.revokeObjectURL(resources.get(el));
   resources.delete(el);
 }
 function releaseWithin(el){
   if(!el) return;
   for(const key of resources.keys()) if(el.contains(key)) release(key);
   for(const thumb of el.querySelectorAll('[data-vthumb]')){
     observer?.unobserve(thumb);
     pending.delete(thumb);
   }
 }
 const observer=window.IntersectionObserver?new IntersectionObserver(entries=>{
   for(const entry of entries) {
     const el=entry.target;
     if(!entry.isIntersecting||!host.contains(el)) pending.delete(el);
     else if(!resources.has(el)&&!el.dataset.loading) pending.add(el);
   }
   pump();
 },{rootMargin:'120px 0px'}):null;
 function pump(){
   while(alive()&&pending.size&&concurrent<3){
     const el=pending.values().next().value;
     pending.delete(el);
     if(!host.contains(el)) continue;
     el.dataset.loading='1';
     concurrent++;
     Promise.resolve().then(()=>ctx.asset(el.dataset.vthumb,true)).then(blob=>{
       if(!alive()||!host.contains(el)) return;
       const url=URL.createObjectURL(blob);
       resources.set(el,url);
       const img=document.createElement('img');
       img.alt='';
       img.decoding='async';
       img.onerror=()=>{release(el);el.textContent='点开查看';};
       img.src=url;
       el.replaceChildren(img);
     }).catch(()=>{el.textContent='点开重试';}).finally(()=>{concurrent--;delete el.dataset.loading;pump();});
   }
 }
 function lazy(el){
   for(const thumb of el.querySelectorAll('[data-vthumb]')) {
     if(observer) observer.observe(thumb);
     else pending.add(thumb);
   }
   pump();
 }
 const unmount=new MutationObserver(()=>{if(!root.contains(host)) dispose();});
 unmount.observe(root,{childList:true});
 function dispose(){
   disposed=true;
   unmount.disconnect();
   clearTimeout(searchTimer);
   observer?.disconnect();
   pending.clear();
   for(const el of resources.keys()) release(el);
   for(const dlg of host.querySelectorAll('dialog[open]')) dlg.close();
   if(disposePrevious===dispose) disposePrevious=null;
 }
 disposePrevious=dispose;
 function dialog(title,body,cls=''){
   const dlg=document.createElement('dialog');
   dlg.className='pv-sheet '+cls;
   dlg.innerHTML=`<div class="pv-cap"><b>${esc(title)}</b>${btn('close',icon('x',22),'','pv-icon','关闭')}</div><div class="pv-body">${body}</div>`;
   dlg.setAttribute('aria-label',title);
   host.append(dlg);
   dlg.addEventListener('close',()=>{releaseWithin(dlg);dlg.remove();},{once:true});
   dlg.showModal();
   return dlg;
 }
 function filterLabels(){
   return [f.start||f.end?(f.start||'最早')+' 至 '+(f.end||'最新'):'',f.project,f.pay,f.direction,
     f.by==='docDate'?'单据日期':f.by==='time'?'拍摄时间':'',f.linked].filter(Boolean);
 }
 function renderFilters(){
   clearTimeout(searchTimer);
   releaseWithin(host);
   const dates=album?photoKeys.map(photoDate):list.map(r=>r.date);
   const months=uniq(dates.map(d=>(d||'').slice(0,7)).filter(s=>/^\d{4}-\d\d$/.test(s))).sort().reverse();
   const periods=uniq(months.map(m=>m.slice(0,4))).flatMap(y=>[[y,y+' 年'],...months.filter(m=>m.startsWith(y)).map(m=>[m,m])]);
   const kinds=uniq(album?photoKeys.map(id=>photos.get(id).kind):list.map(r=>r.kind));
   const extra=filterLabels();
   host.innerHTML=`<div class="pv-heading"><h1>${album?'凭证相册':stats?'经营统计':'业务台账'}</h1>${btn('clear','重置筛选','','pv-quiet')}</div>
     <label class="pv-search">${icon('search',19)}<input type="search" autocomplete="off" aria-label="搜索" value="${esc(f.q)}" placeholder="${album?'搜单号、图片编号、识别文字':'搜项目、人名、工地、材料或单号'}"></label>
     <div class="pv-tool">${pick('period',f.start||f.end?'自选日期':'全部日期',periods,f.period)}${pick('kind','全部分类',kinds,f.kind)}${btn('filter',icon('tune',17)+' 筛选'+(extra.length?' '+extra.length:''),'',extra.length?'pv-active':'')}</div>
     ${extra.length?`<div class="pv-fnote">${esc(extra.join(' · '))}</div>`:''}
     <div class="pv-results"></div>`;
   results();
 }
 function more(){
   const names=[...projects.keys()].sort((a,b)=>a.localeCompare(b,'zh-CN'));
   const field=(text,control)=>`<label>${text}${control}</label>`;
   const dateInput=k=>`<input type="date" data-vfield="${k}" value="${esc(f[k])}">`;
   dialog('筛选条件',`<div class="pv-fields">
     ${field('按项目、人名或工地',pick('project','全部项目',names,f.project))}
     ${album?field('日期依据',pick('by','归档日期',[['docDate','单据日期'],['time','拍摄时间']],f.by))+field('关联状态',pick('linked','全部照片',['已关联','未关联'],f.linked)):
       field('收付方向',pick('direction','全部方向',['应付','应收','未登记'],f.direction))+field('结算状态',pick('pay','全部状态',['未结','部分结算','已结清','超额','缺金额','未登记'],f.pay))}
     <div>${field('起始日期',dateInput('start'))}${field('结束日期',dateInput('end'))}</div>
     <small>自选日期会替换当前年月筛选。</small>
     <div role="alert" class="pv-err"></div>
     ${btn('apply','查看结果','','pv-main')}</div>`);
 }
 function apply(dlg){
   const next=Object.fromEntries([...dlg.querySelectorAll('[data-vfield]')].map(el=>[el.dataset.vfield,el.value]));
   if(next.start&&next.end&&next.start>next.end){
     dlg.querySelector('.pv-err').textContent='结束日期要在起始日期当天或之后。';
     return;
   }
   if(album) next.by=next.by||'date';
   if(next.start||next.end||album&&next.by!==f.by) next.period='';
   Object.assign(f,next,{page:0});
   dlg.close();
   renderFilters();
 }
 const datesMatch=d=>(!f.period||d.startsWith(f.period))&&(!f.start||d>=f.start)&&(!f.end||d&&d<=f.end);
 const words=()=>f.q.trim().split(/\s+/).map(norm).filter(Boolean);
 const projectMatch=id=>!f.project||projects.get(f.project)?.has(id);
 const filtered=()=>{
   const terms=words();
   return list.filter(r=>datesMatch(r.date)&&(!f.kind||r.kind===f.kind)&&projectMatch(r.id)&&(!f.pay||status(r)===f.pay)&&(!f.direction||(r.direction||'未登记')===f.direction)&&terms.every(w=>search.get(r.id).includes(w)))
     .sort((a,b)=>f.order*(a.date.localeCompare(b.date)||a.id.localeCompare(b.id)));
 };
 const gallery=()=>{
   const terms=words();
   return photoKeys.filter(id=>{
     const p=photos.get(id),d=photoDate(id),links=p.records||[];
     return (d||f.by==='date')&&datesMatch(d)&&(!f.kind||p.kind===f.kind)&&(!f.project||links.some(projectMatch))&&(!f.linked||(f.linked==='已关联')===!!links.length)&&terms.every(w=>photoMatch(id).includes(w));
   }).sort((a,b)=>f.order*(photoDate(a).localeCompare(photoDate(b))||a.localeCompare(b)));
 };
 function paginate(a,size,body){
   const pages=Math.ceil(a.length/size);
   f.page=Math.min(Math.max(0,f.page),pages-1);
   const rows=a.slice(f.page*size,(f.page+1)*size);
   return body(rows)+(pages<=1?'':`<div class="pv-pages">
     <button type="button" data-vdo="page" data-vid="-1"${f.page===0?' disabled':''}>${icon('prev')}上页</button>
     ${pick('jump',`第 ${f.page+1} / ${pages} 页`,Array.from({length:pages},(_,i)=>[String(i),'第 '+(i+1)+' 页']),'')}
     <button type="button" data-vdo="page" data-vid="1"${f.page===pages-1?' disabled':''}>下页${icon('next')}</button></div>`);
 }
 const sortButton=()=>btn('order',icon('reverse',16)+(f.order===-1?'最新在前':'最早在前'),'','pv-quiet');
 const thumb=(id,small=false)=>`<button type="button" class="pv-thumb" data-vdo="picture" data-vid="${esc(id)}" aria-label="${esc('查看凭证 '+id+' '+(photos.get(id)?.name||''))}"><span data-vthumb="${esc(id)}">${icon('img',22)}</span>${small?'':`<small>${esc(photos.get(id)?.kind)}</small>`}</button>`;
 function galleryHtml(ids){
   return `<div class="pv-caption"><b>${num(ids.length)} 张照片</b>${sortButton()}</div>`+paginate(ids,24,rows=>{
     let day='';
     return `<div class="pv-gallery">${rows.map(id=>{
       const d=photoDate(id)||'未标日期',header=d!==day?`<h3>${esc(d)}</h3>`:'';
       day=d;
       return header+thumb(id);
     }).join('')}</div>`;
   });
 }
 function ledgerHtml(rows){
   return `<div class="pv-caption"><span><b>${num(rows.length)} 条</b> · 已知金额 <b>${amount(rows)}</b></span>${sortButton()}</div>`+paginate(rows,24,items=>{
     let day='';
     return items.map(r=>{
       const header=day===r.date?'':`<h3 class="pv-day">${esc(r.date)}</h3>`;
       day=r.date;
       const label=r.project||r.partner||(r.guess?'图片线索 · '+r.guess:'');
       const files=r.photos?.length||0;
       const line=[registered(r)?dueText(r):'',r.docNo||'',r.id.length<12?r.id:'',r.status==='待核对'&&!state.resolutions?.[r.id]?'待核对':''].filter(Boolean).join(' · ');
       return header+btn('record',`<span class="pv-line">${tag(r.kind)}<b>${esc(label||r.title||r.id)}</b>${r.amount!=null?`<strong>${yuan(r.amount)}</strong>`:''}</span>
         ${label?`<span class="pv-title">${esc(r.title)}</span>`:''}
         <span class="pv-sub"><span>${esc(line||r.source||'查看明细')}</span>${files?`${icon('img',15)} ${files}`:''}${icon('next',15)}</span>`,r.id,'pv-row');
     }).join('');
   });
 }
 function statsHtml(rows){
   const count=k=>rows.filter(r=>r.kind===k).length;
   const costs=rows.filter(r=>['进货','气体','焊材','涂料'].includes(r.kind));
   const paid=d=>{
     const known=rows.filter(r=>r.direction===d&&balance(r)!=null);
     return known.length?yuan(sum(known,r=>Math.max(0,balance(r)))):'—';
   };
   const ton=items=>num(sum(items.filter(r=>r.kind==='进货'),r=>r.tons));
   const aux=items=>amount(items.filter(r=>['焊材','涂料'].includes(r.kind)));
   const selected=new Set(rows.map(r=>r.id));
   const keys=photoKeys.filter(k=>{
     const p=photos.get(k);
     return datesMatch(p.date||'')&&(!f.kind||p.kind===f.kind)&&(!(f.pay||f.direction||f.project||words().length)||(p.records||[]).some(id=>selected.has(id)));
   });
   const metric=(text,value)=>`<div><small>${text}</small><strong>${value}</strong></div>`;
   const by=(getter)=>uniq(rows.map(getter)).map(k=>[k,rows.filter(r=>getter(r)===k)]);
   const titles={kind:'分类',period:'月度',project:'项目',pay:'结算'};
   groups=group==='project'?[...projects].map(([name,ids])=>[name,rows.filter(r=>ids.has(r.id))]).filter(([,a])=>a.length&&(!f.project||name===f.project)):
     by(group==='kind'?r=>r.kind:group==='period'?r=>r.date.slice(0,7):status);
   groups.sort(([a,x],[b,y])=>group==='period'?b.localeCompare(a):y.length-x.length);
   const max=Math.max(1,...groups.map(g=>g[1].length));
   const bars=groups.map(([name,a],i)=>{
     const details=group==='period'?`发货 ${a.filter(r=>r.kind==='发货').length} 份 · ${uniq(a.filter(r=>r.kind==='发货').map(r=>r.date)).length} 天 · 进货 ${a.filter(r=>r.kind==='进货').length} 条 · ${ton(a)} 吨<br>焊材及涂料 ${aux(a)} · ${keys.filter(k=>photos.get(k).date?.startsWith(name)).length} 张图`:
       `涉及 ${uniq(a.map(r=>r.date)).length} 天 · 已知金额 ${amount(a)}`;
     return btn('drill',`<span class="pv-line"><b>${esc(name)}</b><strong>${num(a.length)} 条</strong>${icon('next',15)}</span><progress max="${max}" value="${a.length}" aria-label="记录数"></progress><span class="pv-bdetail">${details}</span>`,i,'pv-bar');
   }).join('');
   return `<div class="pv-report"><div class="pv-total"><small>按归档日期 · 已知金额</small><strong>${amount(rows)}</strong>${btn('drill',num(rows.length)+' 条记录'+icon('next',16),'all')}</div>
       <div class="pv-metrics">${metric('进货及辅材已列金额',amount(costs))}${metric('焊材及涂料票额',aux(rows))}${metric('待收余额',paid('应收'))}${metric('待付余额',paid('应付'))}${metric('进货 / 发货',count('进货')+' 条 / '+count('发货')+' 份')}${metric('钢材已列重量',ton(rows)+' 吨')}${metric('发货天数',uniq(rows.filter(r=>r.kind==='发货').map(r=>r.date)).length+' 天')}${metric('凭证照片',num(keys.length)+' 张')}</div>
       <details><summary>查看统计口径</summary><p>已知金额合计全部已列金额，进货及辅材包括进货、气体、焊材和涂料。缺金额的记录不计入金额，部分钢材没有重量。余额仅计已登记方向、明细金额齐全并填了累计收付的记录，不扣超额收付。</p></details></div>
     <div class="pv-tabs">${Object.entries(titles).map(([k,t])=>btn('group',t,k,k===group?'pv-on':'')).join('')}</div>
     ${group==='project'?'<p class="pv-fnote">历史项目含图片线索。同一张单可关联多个项目，分项金额不能直接相加。</p>':''}
     <div class="pv-bars">${bars||'<p>当前记录没有关联项目。</p>'}</div>`;
 }
 function drill(id){
   const next={...f,page:0};
   if(id!=='all'){
     const key=groups[Number(id)][0];
     next[group]=key;
   }
   Object.assign(filters.ledger,next);
   ctx.go('ledger');
 }
 function results(){
   const el=$('.pv-results');
   releaseWithin(el);
   const rows=album?(shownPhotos=gallery()):filtered();
   if(rows.length) el.innerHTML=album?galleryHtml(rows):stats?statsHtml(rows):ledgerHtml(rows);
   else el.innerHTML=`<div class="pv-empty">${icon(album?'img':'search',30)}<b>${(album?photoKeys:list).length?'没有符合条件的结果':'尚无同步数据'}</b>${(album?photoKeys:list).length?btn('clear','重置筛选','','pv-quiet'):'连接电脑同步后，即可在这里查看。'}</div>`;
   lazy(el);
 }
 function record(id){
   const r=records.get(id);
   if(!r) return ctx.notify('未找到该记录。');
   const photosHere=uniq(r.photos||[]),files=(r.attach||[]).filter(p=>!p.img);
   const doc=r.docDate||uniq(photosHere.map(k=>photos.get(k)?.docDate)).join('、');
   const problems=(seed.issues||[]).map((v,i)=>({...v,uid:'a'+i})).filter(v=>v.record===id);
   if(id==='Y233') problems.unshift({uid:'june',title:'H 型钢数量差异',problem:'合同备注 32 支，电子清单列 21 支。请对照合同及签收单核实。'});
   const head=`<h2>${tag(r.kind)} ${esc(r.title)}</h2>
     <dl>${pair('业务归档日',r.date)}${pair('单据参考日',doc)}${pair('项目 / 人名',r.project)}${pair('图片线索',r.guess)}${pair('往来单位',r.partner)}${pair('已知金额',yuan(r.amount))}${pair('原单号',r.docNo)}${pair('来源',r.source)}${pair('状态',state.resolutions?.[r.id]?'已处理':r.status)}${pair('记录编号',r.id)}</dl>
     ${registered(r)?`<h3>收付情况</h3><dl>${pair('收付方向',[r.direction,r.method,r.payment].filter(Boolean).join(' · '))}${pair('累计已结',yuan(r.paid))}${pair('收付日期',r.paidDate)}${pair('结算状态',dueText(r))}</dl>`:''}
     ${r.note?`<p>${esc(r.note)}</p>`:''}
     ${problems.map(v=>`<details><summary>${esc(v.title)} · ${state.resolutions?.[v.uid]||v.level==='已处理'?'已处理':'待核对'}</summary><p>${esc([v.problem,v.action,state.resolutions?.[v.uid]?.text].filter(Boolean).join(' '))}</p></details>`).join('')}`;
   const body=`${photosHere.length+files.length?`<h3>凭证附件 · ${photosHere.length+files.length}</h3><div class="pv-gallery">${photosHere.map(k=>thumb(k,true)).join('')}</div>${files.map(a=>btn('file',icon('save')+esc(a.name),a.id,'pv-file')).join('')}`:''}
     ${r.items?.length?'<h3>材料明细 · '+r.items.length+'</h3>':''}
     ${(r.items||[]).map(i=>`<div class="pv-item"><b>${esc(i.name)} ${esc(i.spec)}</b><span>${esc(i.qty==null?'数量未列':i.qty+(i.unit||''))} × ${yuan(i.price)}<strong>${yuan(i.amount)}</strong></span>${i.weight!=null?`<small>${num(i.weight,4)} kg</small>`:''}${i.note?`<p>${esc(i.note)}</p>`:''}</div>`).join('')}
     ${r.raw?`<details><summary>导入文字</summary><pre>${esc(r.raw)}</pre></details>`:''}`;
   const dlg=dialog('单据详情',head+body);
   dlg.photoList=photosHere;
   lazy(dlg);
 }
 async function download(el,id){
   const original=el.innerHTML,name=el.textContent;
   el.disabled=true;
   el.textContent='正在读取附件…';
   try{
     const blob=await ctx.asset(id);
     if(!alive()||!host.contains(el)) return;
     const a=document.createElement('a');
     a.className='pv-file';
     a.href=URL.createObjectURL(blob);
     a.download=name;
     a.textContent='保存到文件 · '+name;
     resources.set(a,a.href);
     el.replaceWith(a);
   }catch(err){
     el.innerHTML=original;
     el.disabled=false;
     el.nextElementSibling?.classList.contains('pv-err')&&el.nextElementSibling.remove();
     el.insertAdjacentHTML('afterend',`<div role="alert" class="pv-err">${esc(err.message||'读取失败，点上方附件重试。')}</div>`);
   }
 }
 async function picture(dlg,ids,id){
   const p=photos.get(id);
   if(!p) return ctx.notify('照片索引缺失，请重新同步。');
   if(!dlg) dlg=dialog('凭证照片','','pv-viewer');
   dlg.photoList=ids;
   const i=ids.indexOf(id);
   const body=dlg.querySelector('.pv-body');
   releaseWithin(body);
   dlg.querySelector('.pv-cap b').textContent=`凭证照片 · ${i+1} / ${ids.length}`;
   body.innerHTML=`<div class="pv-controls">${i>0?btn('flip',icon('prev'),ids[i-1],'','上一张'):'<span></span>'}${btn('zoom','放大')}<span class="pv-save"></span>${i<ids.length-1?btn('flip',icon('next'),ids[i+1],'','下一张'):'<span></span>'}</div>
     <div class="pv-stage" aria-live="polite">正在读取照片…</div>
     <h2>${tag(p.kind)} ${esc(p.date)}</h2><p>${esc(p.name)}</p>
     <dl>${pair('单据参考日',p.docDate)}${pair(p.timeSource||'拍摄时间',p.time)}${pair('原单号',p.num)}${pair('照片编号',id)}</dl>
     ${(p.records||[]).map(k=>btn('linked','查看单据 · '+esc(records.get(k)?.title||k),k,'pv-file')).join('')||'<p>未关联台账</p>'}
     ${p.ocr?`<details><summary>识别文字 · 仅供参考</summary><pre>${esc(p.ocr)}</pre></details>`:''}`;
   body.scrollTop=0;
   const stage=body.querySelector('.pv-stage');
   try{
     const blob=await ctx.asset(id);
     if(!alive()||!host.contains(stage)||!dlg.open) return;
     const a=document.createElement('a');
     a.href=URL.createObjectURL(blob);
     resources.set(a,a.href);
     a.download=p.file?.split('/').pop()||p.name||id+'.jpg';
     a.textContent='下载';
     body.querySelector('.pv-save').append(a);
     const img=document.createElement('img');
     img.alt='凭证 '+id;
     img.src=a.href;
     img.onerror=()=>{stage.textContent='无法预览此格式，请下载查看。';};
     stage.replaceChildren(img);
   }catch(err){
     stage.innerHTML=`<span>${esc(err.message||'照片读取失败')}</span>${btn('flip','重试',id)}`;
   }
 }
 function gotoPage(n){
   f.page=n;
   results();
   host.scrollIntoView?.({block:'start'});
 }
 host.addEventListener('input',ev=>{
   const el=ev.target;
   if(el.type!=='search') return;
   f.q=el.value;
   f.page=0;
   clearTimeout(searchTimer);
   searchTimer=setTimeout(results,160);
 });
 host.addEventListener('change',ev=>{
   const el=ev.target,key=el.dataset.vfield;
   if(!key||el.closest('dialog')) return;
   if(key==='jump') return gotoPage(Number(el.value));
   f[key]=el.value;
   f.page=0;
   if(key==='period') f.start=f.end='';
   renderFilters();
 });
 host.addEventListener('click',ev=>{
   const el=ev.target.closest('[data-vdo]');
   if(!el) return;
   const id=el.dataset.vid,dlg=el.closest('dialog');
   switch(el.dataset.vdo){
     case 'clear': Object.assign(f,defaults());renderFilters();break;
     case 'order': f.order*=-1;f.page=0;results();break;
     case 'group': group=id;results();break;
     case 'drill': drill(id);break;
     case 'page': gotoPage(f.page+Number(id));break;
     case 'filter': more();break;
     case 'apply': apply(dlg);break;
     case 'close': dlg.close();break;
     case 'file': download(el,id);break;
     case 'record':record(id);break;
     case 'linked':
       for(const d of host.querySelectorAll('dialog[open]')) d.close();
       record(id);break;
     case 'picture':picture(null,dlg?.photoList||shownPhotos,id);break;
     case 'flip':picture(dlg,dlg.photoList,id);break;
     case 'zoom':{
       const stage=dlg.querySelector('.pv-stage');
       if(!stage.querySelector('img')) break;
       el.textContent=stage.classList.toggle('pv-zoomed')?'还原':'放大';
       stage.scrollLeft=(stage.scrollWidth-stage.clientWidth)/2;
       stage.scrollTop=(stage.scrollHeight-stage.clientHeight)/2;
       break;
     }
   }
 });
 renderFilters();
 return dispose;
};
})();
