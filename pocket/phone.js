'use strict';
(()=>{
const $=s=>document.querySelector(s), root=$('#pocket'), tabs=$('#tabs'), signal=$('#signal');
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const uid=prefix=>prefix+Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('').toUpperCase();
const db=new Promise((resolve,reject)=>{
 let r=indexedDB.open('swb-phone',1);
 r.onupgradeneeded=()=>{for(const name of ['prefs','orders','media'])r.result.createObjectStore(name)};
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
});
async function persist(actions){
 const d=await db;
 return new Promise((resolve,reject)=>{
  const t=d.transaction([...new Set(actions.map(([name])=>name))],'readwrite');
  t.oncomplete=()=>resolve();t.onabort=t.onerror=()=>reject(Error('手机存储失败，请检查剩余空间，先保留原件。'));
  try{for(const [name,key,value] of actions){let s=t.objectStore(name);if(value==null)s.delete(key);else s.put(value,key)}}
  catch(e){t.abort();reject(e)}
 })
}
async function get(name,key,method='get'){
 const d=await db;
 return new Promise((resolve,reject)=>{
  let r=d.transaction(name).objectStore(name)[method](...(key===undefined?[]:[key]));
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)
 })
}
const pref=key=>get('prefs',key),setPref=(key,value)=>persist([['prefs',key,value]]);
let timer;
function notify(msg){
 clearTimeout(timer);const box=$('#notice');box.hidden=false;box.textContent=msg;
 timer=setTimeout(()=>box.hidden=true,5200)
}
const nav=[['ledger','台账','M5 4h15v16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 4v16m4-11h4m-4 4h4'],['stats','统计','M4 3v17h17M9 16V9m5 7V4m5 12v-5'],['entry','记一笔','M12 4v16M4 12h16'],['photos','照片','M3 4h18v16H3ZM3 16l5-5 5 5 3-3 5 5M14 8h.1v.1H14Z'],['sync','同步','M20 10A8 8 0 0 0 6 6L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6']];
let auth={},data={},draft=null,queue=[],history=[],tab='',dispose,endpoint='',busy=false,offlineReady=false;
let syncInfo='',problem='',mediaKeys=new Set(),preparing=false,stopping=false,renderVersion=0,online=false,reAuth=false,lastRoute='';
const jobs=new Map();
const validRoute=v=>/^https:\/\/(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}:18728$/.test(v)||v===location.origin;
function top(){
 signal.textContent=busy?'同步中…':!auth.token||reAuth?'待配对':queue.length?queue.length+' 单待同步':online?'已连接电脑':'离线使用';
 signal.className=online&&auth.token&&!reAuth?'ok':'';
 tabs.innerHTML=auth.token?nav.map(([id,name,d])=>'<button type="button" data-tab="'+id+'" '+(tab===id?'aria-current="page"':'')+'><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+d+'"/></svg>'+name+(id==='sync'&&queue.length?'<b>'+queue.length+'</b>':'')+'</button>').join(''):'';
}
async function request(base,path,options={},ms=30000,anon=false){
 let c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
 try{
  let headers={...options.headers};
  if(!anon)headers.Authorization='Bearer '+auth.token;
  const response=await fetch(base+path,{...options,headers,signal:c.signal,credentials:'omit',redirect:'error',cache:'no-store'});
  if(!response.ok){
   let json=await response.json().catch(()=>({}));
   if(response.status===401&&!anon)reAuth=true;
   const error=Error(json.error||'电脑暂时无法处理，请稍后重试。');error.status=response.status;throw error
  }
  if(path.startsWith('/asset/'))return await response.blob();
  return await response.json()
 }catch(err){
  if(err.status)throw err;
  online=false;
  throw Error('暂未连上电脑，已保留本机内容。请确认电脑和手机同步服务已开启。')
 }finally{clearTimeout(t)}
}
async function connect(){
 const choices=[...new Set([endpoint,location.origin,...(auth.routes||[])].filter(v=>v&&validRoute(v)))];
 for(const base of choices){
  try{
   const reply=await request(base,'/who',{},4200,true);
   if(reply.code===auth.code){endpoint=base;online=true;lastRoute=base===location.origin?'主连接':'备用连接';return}
  }catch{}
 }
 online=false;throw Error('电脑未连接。待同步单据会留在手机，打开本页面并连上电脑后将自动重试。')
}
async function sendFile(path,f){
 if(!online)await connect();
 return request(endpoint,path,{method:'POST',body:f,headers:{'X-File-Name':encodeURIComponent(f.name),'Content-Type':'application/octet-stream'}},260000)
}
async function asset(key,preview=false,force=false){
 const cache=(preview?'p:':'o:')+key;
 let saved=await get('media',cache);
 if(saved?.size)return saved;
 if(preview&&!force&&mediaKeys.has('o:'+key))return get('media','o:'+key);
 if(jobs.has(cache))return jobs.get(cache);
 let job=(async()=>{
  try{
   if(!online&&!force)throw Error('本张照片未离线保存，请连接电脑后查看。');
   let file=await request(endpoint,'/asset/'+encodeURIComponent(key)+(preview?'?preview=1':''),{},90000);
   if(!file.size)throw Error('未读取到附件。');
   if(preview||file.type.startsWith('image/')){
    try{await persist([['media',cache,file]]);mediaKeys.add(cache)}
    catch(e){if(force)throw e;notify('手机空间不足，本次只在线查看。')}
   }
   return file
  }catch(e){
   if(!preview&&mediaKeys.has('p:'+key)){
    notify('原图暂时不可用，当前显示已缓存的预览图。');return get('media','p:'+key)
   }
   throw e
  }finally{jobs.delete(cache)}
 })();jobs.set(cache,job);job.finally(()=>jobs.delete(cache)).catch(()=>{});return job
}
function photos(){
 return [...Object.keys(data.seed?.photos||{}),...(data.state?.records||[]).flatMap(r=>r.photos||[])]
}
function progress(){
 let all=photos(),done=all.filter(k=>mediaKeys.has('p:'+k)||mediaKeys.has('o:'+k)).length;
 if($('#phCount')){$('#phCount').textContent=done+' / '+all.length+' 张可离线查看';$('#phProg').max=all.length||1;$('#phProg').value=done}
 return all.filter(k=>!mediaKeys.has('p:'+k)&&!mediaKeys.has('o:'+k))
}
async function prepare(){
 if(preparing){stopping=true;return}
 preparing=true;stopping=false;syncPage();
 try{
  await connect();
  await navigator.storage?.persist?.().catch(()=>{});
  const missing=progress();
  let index=0,fail=0;
  async function next(){
   while(!stopping&&index<missing.length&&online){
    let key=missing[index++];
    try{await asset(key,true,true)}catch(e){fail++;if(!online||fail>5){stopping=true;throw e}}
    if(index%5===0)progress()
   }
  }
  const states=await Promise.allSettled([next(),next(),next()]);
  let err=states.find(s=>s.status==='rejected');if(err)throw err.reason;
  notify(progress().length?'已保存进度，下次点继续即可。':'照片预览已全部保存在手机。')
 }finally{preparing=false;syncPage()}
}
async function saveDraft(v){
 await setPref('draft',v);
 draft=v
}
async function submit({record,files}){
 const id=uid('R'),order={id,record:{...record,id},files,ids:files.map(()=>uid('F')),time:Date.now()};
 const brief={id,date:record.date,name:record.project||record.title||files[0]?.name||'手机单据',count:files.length};
 // 同一事务移走草稿并保留所有原件，电脑确认前不得移除。
 await persist([['orders',id,order],['prefs','draft',null],['prefs','q'+id,brief]]);
 draft=null;queue.push(brief);
 await go('sync',true);notify('已保存到本机，电脑确认后会显示同步结果。');sync()
}
async function sendOrder(q){
 const o=await get('orders',q.id);
 if(!o)return;
 let attach=[];
 for(let i=0;i<o.files.length;i++){
  const f=o.files[i],r=await sendFile('/upload',f);
  if(!r.hash||r.size!==f.size)throw Error('附件传输未完成，已保留待同步单据。');
  attach.push({id:o.ids[i],name:f.name,hash:r.hash,size:r.size})
 }
 let r=await request(endpoint,'/append',{method:'POST',body:JSON.stringify({record:{...o.record,attach}}),headers:{'Content-Type':'application/json'}},120000);
 if(r.id!==o.id||!r.version)throw Error('未收到完整回执，稍后会自动重试。');
 const done={...q,time:new Date().toLocaleString('zh-CN'),tip:r.deleted?'电脑已删除此单，未重复添加':r.warning||r.bookStatus||'已入库，待核对'};
 let recent=[done,...history.filter(h=>h.id!==o.id)].slice(0,12);
 await persist([['orders',q.id,null],['prefs','q'+q.id,null],['prefs','recent',recent]]);
 history=recent;queue=queue.filter(o=>o.id!==q.id)
}
async function sync(manual=false){
 if(busy||!auth.token||reAuth)return;
 busy=true;problem='';top();syncPage();
 try{
  await connect();
  for(let q of [...queue]){
   try{await sendOrder(q)}
   catch(e){problem=q.name+' · '+e.message;if(!online||reAuth)throw e}
   top();syncPage()
  }
  const next=await request(endpoint,'/snapshot'+(!manual&&data.version?'?v='+data.version:''));
  const latest={...(next.seed?next:data),at:new Date().toLocaleString('zh-CN')};
  const creds={...auth,routes:(next.routes||[]).filter(validRoute)};
  await persist([['prefs','data',latest],['prefs','auth',creds]]);
  data=latest;auth=creds;online=true;
  if(next.seed&&tab&&tab!=='sync'&&tab!=='entry'){
   if(!root.querySelector('dialog[open]')&&!root.contains(document.activeElement))await go(tab);
   else notify('台账已更新，下次打开页面时显示新记录。')
  }
  if(manual)notify(problem||'已与电脑核对台账。')
 }catch(e){problem=e.message}
 finally{busy=false;top();syncPage()}
}

function pairBox(){
 return '<section class="ph-box"><h1>连接你的电脑</h1><p>在电脑「数据管理 → 连接 iPhone」生成配对码。首次请在同一 Wi-Fi 下操作。</p>'+
 (!navigator.standalone&&!matchMedia('(display-mode: standalone)').matches?'<p class="ph-warn">请先用 Safari 的共享菜单「添加到主屏幕」，再从进发货工作台图标打开并配对。Safari 页面和主屏幕可能各自保存数据。</p>':'')+
 '<label for="pin">电脑上的 8 位配对码</label><input id="pin" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="请输入配对码"><button class="ph-main" id="bind">配对并下载台账</button></section>'
}
function syncPage(){
 if(tab!=='sync')return;
 if(root.querySelector('input:focus,details[open]')&&auth.token&&!reAuth)return;
 const needs=!auth.token||reAuth;
 root.innerHTML=(needs?pairBox():'')+(auth.token?
 '<section class="ph-box"><h1>'+(busy?'正在同步':queue.length?queue.length+' 张单据待同步':online?'已连接电脑':'离线使用')+'</h1>'+
 '<p>'+(data.seed?'已缓存 '+(data.seed.records.length+data.state.records.length)+' 条记录，最近同步 '+esc(data.at):'首次同步后即可离线查看历史台账。')+'</p>'+
 (problem?'<p class="ph-warn">'+esc(problem)+'</p>':'')+
 '<button id="syncNow" class="ph-main" '+(busy||reAuth?'disabled':'')+'>立即同步</button><p class="ph-small">在前台打开时自动重试。未同步前请勿删除主屏幕图标或清理网站数据。</p>'+
 (draft?'<button id="resume">继续填写未完成的草稿</button>':'')+
 queue.map(q=>'<div class="ph-line"><div><b>'+esc(q.name)+'</b><br>'+esc(q.date)+' · '+q.count+' 份附件</div><button data-review="'+q.id+'">核对</button></div>').join('')+'</section>'+
 '<section class="ph-box"><h2>出差前下载照片</h2><strong id="phCount"></strong><progress id="phProg"></progress><p>先在 Wi-Fi 下把所有照片预览存到本机。请保持前台运行，中断后可以继续。原图和表格可在连接电脑时打开。</p><button id="prepare">'+(preparing?'暂停下载':'下载或继续保存预览')+'</button></section>'+
 (history.length?'<section class="ph-box"><h2>最近回执</h2>'+history.map(r=>'<div class="ph-line"><div><b>'+esc(r.name)+'</b><br>'+esc(r.date)+' · '+esc(r.tip)+'<br><small>'+esc(r.time)+'</small></div></div>').join('')+'</section>':'')+
 '<section class="ph-box"><h2>连接管理</h2><p>当前'+(online?lastRoute+' '+esc(endpoint):'离线')+'</p><p>可用地址<br>'+auth.routes.map(esc).join('<br>')+'</p><details><summary>新增或更新电脑地址</summary><p>仅填写电脑「连接 iPhone」显示的私人地址。先在手机安装对应证书，原图标继续使用。</p><input id="address" placeholder="例如 192.168.110.112" inputmode="decimal"><button id="route">验证地址</button></details></section>':'')+
 '<section class="ph-box"><h2>离线使用</h2><p id="ready" class="'+(offlineReady?'':'ph-warn')+'">'+(offlineReady?'离线页面已就绪。使用主屏幕图标可在电脑关机时继续录入。':'离线页面尚未就绪，请保持连接并用 Safari 主屏幕图标打开。')+'</p><p>微信照片保存到相册或复制后粘贴，表格和 PDF 请先「存储到文件」，然后点「记一笔」。</p></section>';
 if(auth.token)progress();
 if($('#bind'))$('#bind').onclick=async()=>{
  let pin=$('#pin').value.trim();
  if(!/^\d{8}$/.test(pin))return notify('配对码应为 8 位数字。');
  const btn=$('#bind');btn.disabled=true;
  try{
   const base=endpoint||location.origin;
   if(auth.code&&(await request(base,'/who',{},5000,true)).code!==auth.code)throw Error('这不是原先配对的电脑。');
   const creds=await request(base,'/pair',{method:'POST',body:JSON.stringify({pin}),headers:{'Content-Type':'application/json'}},10000,true);
   await setPref('auth',creds);auth=creds;endpoint=base;online=true;reAuth=false;
   await navigator.storage?.persist?.().catch(()=>{});
   btn.blur();root.innerHTML='';await sync(true);if(data.seed)await go('ledger')
  }catch(e){btn.disabled=false;notify(e.message)}
 };
 if($('#syncNow'))$('#syncNow').onclick=()=>sync(true);
 if($('#resume'))$('#resume').onclick=()=>go('entry');
 if($('#prepare'))$('#prepare').onclick=()=>prepare().catch(e=>notify(e.message));
 if($('#route'))$('#route').onclick=async()=>{
  const base='https://'+$('#address').value.trim().replace(/^https:\/\//,'').replace(/:18728\/?$/,'')+':18728';
  try{
   if(!validRoute(base)||(await request(base,'/who',{},8000,true)).code!==auth.code)throw Error('未确认该地址属于你的电脑。');
   auth={...auth,routes:[...new Set([...auth.routes,base])]};await setPref('auth',auth);
   endpoint=base;root.innerHTML='';sync(true)
  }catch(e){notify(e.message)}
 };
 for(let link of root.querySelectorAll('[data-review]'))link.onclick=async()=>{
  const o=await get('orders',link.dataset.review);if(!o)return syncPage();
  let r=o.record;
  let dialog=document.createElement('dialog');dialog.className='ph-box';dialog.style.cssText='width:min(90vw,440px);margin:auto;max-height:85dvh';
  dialog.innerHTML='<h2>待同步单据</h2><p>'+esc([r.project,r.date,r.kind,r.partner,r.title,r.note].filter(Boolean).join(' · '))+'</p>'+
  (r.items||[]).map(row=>'<p>'+esc([row.name,row.spec,row.qty,row.unit,row.amount!=null?'¥'+row.amount:''].join(' '))+'</p>').join('')+
  o.files.map((f,i)=>'<button data-i="'+i+'">'+esc(f.name)+' · 导出</button>').join('')+'<button class="ph-main">关闭</button>';
  document.body.append(dialog);dialog.showModal();dialog.lastElementChild.onclick=()=>dialog.close();
  for(let b of dialog.querySelectorAll('[data-i]'))b.onclick=()=>{
   let f=o.files[b.dataset.i],a=document.createElement('a');a.download=f.name;a.href=URL.createObjectURL(f);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),45000)
  };
  dialog.onclose=()=>dialog.remove()
 }
}
async function go(which,submitted=false){
 const stamp=++renderVersion;
 try{
  if(!submitted&&tab==='entry')await root.querySelector('.pe-form')?.flush?.();
  if(stamp!==renderVersion)return;
  if(typeof dispose==='function')dispose();dispose=null;
  tab=auth.token?which:'sync';root.replaceChildren();top();window.scrollTo(0,0);
  if(tab==='sync')return syncPage();
  let ctx={seed:data.seed||{records:[],photos:{},issues:[],months:[],projects:[]},state:data.state||{records:[],projects:[],drafts:[],resolutions:{}},notify,go,asset,online,draft,submit,saveDraft,read:f=>sendFile('/read',f)};
  dispose=tab==='entry'?window.pocketEntry(root,ctx):window.pocketViews(root,tab,ctx)
 }catch(e){notify(e.message||'打开页面失败，请返回同步页重试。')}
}
async function start(){
 [auth,data,draft,history,mediaKeys]=await Promise.all([pref('auth'),pref('data'),pref('draft'),pref('recent'),get('media',undefined,'getAllKeys').then(keys=>new Set(keys))]);
 auth=auth||{};data=data||{};history=history||[];
 queue=(await Promise.all((await get('orders',undefined,'getAllKeys')).map(k=>pref('q'+k)))).filter(Boolean);
 tabs.onclick=e=>{let b=e.target.closest('button');if(b)go(b.dataset.tab)};
 signal.onclick=()=>go('sync');
 await go(auth.token&&data.seed?'ledger':'sync');
 if('serviceWorker' in navigator){
  navigator.serviceWorker.register('/offline.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready).then(()=>{
   offlineReady=true;
   if($('#ready')){$('#ready').textContent='离线页面已就绪，可从主屏幕图标打开。';$('#ready').className=''}
  }).catch(()=>notify('离线准备失败，请检查证书、空间和 Safari 设置。'))
 }
 const retry=()=>{if(!document.hidden&&!preparing)sync()};
 window.addEventListener('online',retry);window.addEventListener('pageshow',retry);
 document.addEventListener('visibilitychange',retry);setInterval(retry,45000);retry()
}
start().catch(e=>{root.textContent='无法打开本机存储，请使用 Safari 普通窗口，检查可用空间。'+e.message})
})();
