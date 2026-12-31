'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const icons={
 chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M7 9h9 M7 13h6',
 clip:'M7 12l7.5-7.5a4 4 0 0 1 6 6L11 20a6 6 0 0 1-8-9l9-9 M8 14l7.5-7.5a1.6 1.6 0 0 1 2.3 2.3L10 16.6a2 2 0 0 1-3-3',
 send:'M3 4l19 8-19 8 4-8z M7 12h15',
home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
book:'M5 3h15v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2 M8 3v18 M11 8h6 M11 12h5',
box:'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10 M7 5l10 4',
img:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2 M3 17l6-6 5 5 3-3 4 4 M17 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
file:'M6 2h8l5 5v15H5V2z M14 2v6h5 M9 12h6m-6 4h6',
chart:'M3 3v18h18 M8 16V9m5 7V4m5 12v-5',
check:'M8 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3 M8 2h8v5H8z M8 14l3 3 5-6',
upload:'M4 15v4q0 2 2 2h12q2 0 2-2v-4 M12 16V3 M6.5 8.5L12 3l5.5 5.5',
down:'M4 15v4q0 2 2 2h12q2 0 2-2v-4 M12 3v13 M6.5 10.5L12 16l5.5-5.5',
plus:'M12 5v14 M5 12h14',x:'M6 6l12 12 M6 18L18 6',next:'M9 6l6 6-6 6',prev:'M15 6l-6 6 6 6',v:'M6 9l6 6 6-6',arr:'M4 12h16m-6-6 6 6-6 6',
menu:'M3 5h18M3 12h18M3 19h18',side:'M3 4h18v16H3z M9 4v16',
search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
bell:'M6 9a6 6 0 0 1 12 0c0 6 3 6 3 8H3c0-2 3-2 3-8 M10 20q2 3 4 0',
cal:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M7 3v4 M17 3v4 M3 10h18 M8 14h2 M14 14h2 M8 17h2',
store:'M3 21V8l9-5 9 5v13 M2 21h20 M7 21V11h10v10 M7 14h10 M7 17h10',
truck:'M2 17V5h12v12H8 M14 9h4l4 5v3h-2 M4 17H2 M8 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M20 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M14 17h2',
coin:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0 M8 7l4 5 4-5 M8 12h8 M8 15h8 M12 12v6',
alert:'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9v4m0 4h.01',
dir:'M3 5h7l2 3h9v12H3z M3 11h18',
backup:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0',
edit:'M14 5l5 5 M4 20l5-1L21 7l-4-4L5 15z M13 21h8',
rotate:'M21 12a9 9 0 1 1-3-6l2 2 M20 2v6h-6',
minus:'M5 12h14',tick:'M4 12l5 5L20 6',
print:'M6 9V3h12v6 M6 17H3V9h18v8h-3 M6 14h12v7H6z M17 12h1',
bin:'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7m4 0v-7',
swap:'M3 7h17l-4-4 M21 17H4l4 4',pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0 M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
calc:'M5 2h14v20H5z M8 6h8v3H8z M9 13h.1m3 0h.1m3 0h.1M9 17h.1m3 0h.1m3 0h.1'
};
const I=(n,z=18)=>`<svg aria-hidden="true" width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[n]||icons.file}"/></svg>`;
const e=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const fmt=(n,p=3)=>n==null||n===''?'—':Number(n).toLocaleString('zh-CN',{maximumFractionDigits:p}),money=n=>n==null?'—':'¥'+fmt(n,2);
const add=(a,f)=>+a.reduce((t,x)=>t+(Number(f(x))||0),0).toFixed(4),uniq=a=>[...new Set(a.filter(Boolean))];
function btn(act,text='',icon='',cls='',id='',label=''){return `<button type="button" class="btn ${cls}" data-act="${act}" data-id="${e(id)}" ${label?'title="'+e(label)+'" aria-label="'+e(label)+'"':''}>${icon?I(icon):''}${text?'<span>'+e(text)+'</span>':''}</button>`}
const opt=(vals,v)=>vals.map(a=>{let [k,t]=Array.isArray(a)?a:[a,a];return `<option value="${e(k)}" ${k===v?'selected':''}>${e(t)}</option>`}).join('');
const now=()=>{let d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
const db=window.SEED||{records:[],photos:{},issues:[],months:[],projects:[]};
const http=location.protocol==='http:',key='swb-solo-v1',dlg=$('#dlg'),zoom=$('#zoom');
const emptyLedger=()=>({records:[],projects:[],resolutions:{},drafts:[]});
let state=emptyLedger(),page='home',period=now().slice(0,4),mode='记录数',filter='',settleFilter='',kind='',query='',pg=1,homeTab='',issueTab='待核对',photoMode='date',sortDir=-1,projectFilter='',draft=null,saveBusy=false;
let stateVersion=null;
const defs=[['home','经营总览','home'],['ledger','业务台账','book'],['projects','项目管理','dir'],['photos','凭证相册','img'],['issues','单据核对','check'],['bills','开单中心','file'],['reports','统计报表','chart'],['calc','材料计算','calc'],['backup','数据管理','backup']];
let all=[],pics={},issues=[],proj=[],periodList=[],index=[],searchIndex=new Map(),live=false,timeout,selected=new Set();
const get=id=>all.find(r=>r.id===id),priority=t=>t.level==='优先',pending=t=>t&&t.level!=='已处理'&&!state.resolutions[t.uid],unitName=k=>k==='发货'?'份':'条';
const kinds=['进货','发货','来料','焊材','涂料','气体','其他','错贴','退回'];
const norm=s=>String(s??'').toLowerCase().replace(/[\s，、·]/g,'');
const has=(s,q)=>q.trim().split(/\s+/).every(w=>norm(s).includes(norm(w)));
function build(){
 all=[...state.records,...db.records];pics={...db.photos};issues=db.issues.map((x,j)=>({...x,uid:'a'+j}));
 issues.unshift({uid:'june',record:'Y233',title:'H 型钢数量差异',date:'2026-06-12',level:'复核',otherDate:'2026-06-11',problem:'350×175 型钢合同备注 32 支，电子清单列 21 支。两份清单相差 11 支，聊天中对是否少发说法不同。',action:'对照合同和签收单确认实收数量。核对前保留两套数字。',photos:['P1681','P1685','P1680','P1683','P1684']});
 for(const r of state.records){
  for(const [j,p] of (r.attach||[]).entries())if(p.img)pics[p.id]={date:r.date,docDate:r.docDate,kind:r.kind,name:p.name,time:p.takenAt||'',timeSource:'照片拍摄时间',num:r.docNo,type:'本机导入',records:[r.id],local:true,ocr:p.text||''};
  if(r.status==='待核对')issues.unshift({uid:r.id,record:r.id,title:r.title,date:r.date,level:'复核',problem:r.note||'待确认本机录入资料',action:'核对品名、实收数量和单价，必要时先编辑本机记录。',photos:r.photos});
 }
 all.sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));index=Object.keys(pics).sort((a,b)=>pics[b].date.localeCompare(pics[a].date)||b.localeCompare(a));
 proj=[...state.projects.map(x=>({...x,custom:true,records:[],guessed:0,explicit:0})),...db.projects.map(x=>({...x,records:[...x.records]}))];
 for(let r of state.records)if(r.project){
  let p=proj.find(x=>x.name===r.project);
  if(!p){p={name:r.project,records:[],custom:true,explicit:0,guessed:0};proj.unshift(p)}p.records.unshift(r.id);p.explicit++;
 }
 for(let p of proj){p.count=p.records.length;let ds=p.records.map(id=>get(id)?.date).filter(Boolean).sort();p.first=ds[0]||'';p.last=ds.at(-1)||''}
 periodList=uniq(all.map(r=>r.date.slice(0,7))).sort().reverse();
 if(period&&!periodList.some(m=>m.startsWith(period)))period=((periodList.find(m=>m<=now().slice(0,7))||periodList[0]||now()).slice(0,4));
 searchIndex.clear()
 for(let r of all)searchIndex.set(r.id,norm([r.id,r.date,r.kind,r.source,r.project,r.guess,r.title,r.note,r.docDate,r.docNo,r.partner,r.material,...(Array.isArray(r.conversation)?r.conversation:[]),r.raw,r.method,r.payment,...r.items.flatMap(i=>[i.name,i.spec,i.note]),...r.photos.flatMap(id=>[id,pics[id]?.num,pics[id]?.ocr,pics[id]?.time])].join('|')));
}
function toast(s){clearTimeout(timeout);let t=$('#toast');(dlg.open?dlg:document.body).append(t);t.textContent=s;t.classList.add('show');timeout=setTimeout(()=>t.classList.remove('show'),3300)}
const badge=k=>`<span class="tag k${kinds.indexOf(k)}">${e(k)}</span>`;
const inPeriod=(d,t=period)=>!t||d.startsWith(t);
const rowsFor=t=>all.filter(x=>inPeriod(x.date,t));
const sortRows=()=>all.filter(r=>inPeriod(r.date,filter)&&(!kind||r.kind===kind)&&(!settleFilter||paymentStatus(r)===settleFilter)&&(!projectFilter||proj.find(p=>p.name===projectFilter)?.records.includes(r.id))&&(!query||has(searchIndex.get(r.id),query))).sort((a,b)=>sortDir*a.date.localeCompare(b.date));
function monthOpts(v,zero='全部日期',only=false){
 let months=periodList;
 if(page==='photos'&&photoMode!=='date'){
  months=uniq(index.map(id=>(pics[id][photoMode]||'').slice(0,7)).filter(v=>/^\d{4}-\d{2}$/.test(v))).sort().reverse()
 }
 let years=uniq(months.map(t=>t.slice(0,4)));
 const active=v&&(!months.some(m=>m.startsWith(v)))?[[v,v+(v.length===10?' 当日':'')]]:[];
 return opt([['',zero],...active,...years.flatMap(y=>[[y,y+' 年度'],...months.filter(m=>m.startsWith(y)).map(m=>[m,y+' 年 '+Number(m.slice(5))+' 月'])])],v);
}
function pick(v,id='filter'){return `<label class="selectIcon">${I('cal',16)}<select id="${id}" aria-label="筛选日期">${monthOpts(v)}</select>${I('v',14)}</label>`}
function showDialog(title,html,footer='',cls=''){
 if(dlg.contains($('#toast')))document.body.append($('#toast'));
 dlg.className=cls;dlg.innerHTML=`<div class="dh"><h2>${e(title)}</h2>${btn('close','','x','icon','','关闭')}</div><div class="dc">${html}</div>${footer?'<div class="df">'+footer+'</div>':''}`;
 if(!dlg.open)dlg.showModal();$('.dc').scrollTop=0;document.body.classList.add('locked')
}
function shut(){if(!saveBusy&&cancelIntake())dlg.close()}
dlg.onclose=()=>{if(dlg.open)return;document.body.classList.remove('locked');if(dlg.contains($('#toast')))document.body.append($('#toast'));dlg.replaceChildren();if(page==='photos')shownPics=galleryPics};
dlg.oncancel=ev=>{if(!cancelIntake())ev.preventDefault()};
function header(title,actions,sub=''){
 return `<div class="heading"><div><h1>${e(title)}</h1>${sub?'<p>'+e(sub)+'</p>':''}</div><div class="actions">${actions||''}</div></div>`
}
const entryBtns=()=>btn('import','导入资料','upload')+btn('add','新增记录','plus','primary');
function frame(){
 let c=issues.filter(pending).length,t=defs.find(v=>v[0]===page)?.[1];
 $('#side').innerHTML=`<div class="brand"><img src="logo.svg" alt=""><div><b>进发货工作台</b><small>进发货管理系统</small></div></div><nav>${defs.map(([k,n,icon],i)=>`${i===0?'<h5>工作台</h5>':i===4?'<h5>业务工具</h5>':i===8?'<h5>系统</h5>':''}<button data-act="nav" data-id="${k}" title="${n}" class="${page===k?'active':''}">${I(icon,19)}<span>${n}</span>${i===4&&c?'<em>'+c+'</em>':''}</button>`).join('')}</nav><div class="sidefoot"><div class="local"><i></i><b>本机工作台</b></div><small>个人版 · E 盘数据库</small></div>`;
 $('#header').innerHTML=`<div class="left">${btn('toggle','','side','icon desktop','','折叠菜单')}${btn('toggle','','menu','icon mobile','','菜单')}<span class="breadcrumb">工作台 ${I('next',14)}</span><strong>${t}</strong></div><div class="right">${btn('talk','对话助手','chat','pale topTalk')}<button class="searchbar" data-act="search" aria-label="搜索">${I('search',17)}<span>搜索人名、工地、材料或单号</span><kbd>Ctrl K</kbd></button><button class="bell icon btn" data-act="nav" data-id="issues" aria-label="待核对">${I('bell',20)}${c?'<i></i>':''}</button><button data-act="nav" data-id="backup" class="profile"><span class="avatar">悦</span><b>管理员</b>${I('v',14)}</button></div>`;
 $('#mobile').innerHTML=[['home','总览','home'],['ledger','台账','book'],['new','录入','plus'],['photos','相册','img'],['issues','核对','check']].map(([id,t,i])=>`<button data-act="${id==='new'?'add':'nav'}" data-id="${id}" class="${id===page?'active':''}">${I(i,20)}${t}</button>`).join('')
}
function go(p,cfg={}){
 if(dlg.open){shut();if(dlg.open)return}document.body.classList.remove('expanded');page=p;settleFilter='';filter=cfg.filter||'';query=cfg.query||'';kind=cfg.kind||'';projectFilter=cfg.project||'';issueTab=cfg.tab||'待核对';pg=1;sortDir=-1;selected.clear();photoMode='date';render();window.scrollTo(0,0)
}
function render(){frame();showStorageStatus();document.title='进发货工作台 · '+defs.find(d=>d[0]===page)[1];
 $('#main').innerHTML=({home:dash,ledger,projects,photos,issues:checks,reports,bills,calc:calculator,backup})[page]();paintPhotos();if(page==='calc')calcRun()}
function refresh(){let el=$('#results');if(!el)return;el.innerHTML=({ledger:ledgerData,projects:projectData,photos:photoData,issues:checkData,bills:billData})[page]();paintPhotos()}
function photoURL(id){let x=pics[id];if(!x||x.local)return '';return http?'/photo/'+encodeURIComponent(x.file.split('/').pop()):'../进发货整理/'+x.file.split('/').map(encodeURIComponent).join('/')}
const blobs=new Map();
function img(id,cl='',alt='凭证'){let u=photoURL(id)||blobs.get(id);return `<img loading="lazy" decoding="async" class="${cl}" alt="${e(alt)}" ${u?'src="'+e(u)+'"':'data-local="'+e(id)+'"'}>`}
async function paintPhotos(){for(let a of $$('img[data-local]')){let id=a.dataset.local;let u=await fileURL(id);if(u)a.src=u}}
function empty(t='没有找到相符的记录',s='可换个关键词或调整日期范围'){return `<div class="empty">${I('dir',34)}<b>${e(t)}</b><span>${e(s)}</span></div>`}
function tab(action,list,val){return `<div class="seg">${list.map(s=>btn(action,s||'全部','',s===val?'on':'',s)).join('')}</div>`}
function pag(total,n=15){let cnt=Math.max(1,Math.ceil(total/n));return `<div class="pager"><span>共 ${fmt(total)} 项</span><div>${btn('pg','','prev','icon',Math.max(1,pg-1),'上一页')}<b>${pg} / ${cnt}</b>${btn('pg','','next','icon',Math.min(cnt,pg+1),'下一页')}</div></div>`}
const mini=(a,color,i)=>{let max=Math.max(...a,1),min=Math.min(0,...a);let line=a.map((v,k)=>[3+88*k/Math.max(1,a.length-1),30-26*(v-min)/(max-min)]);let dd='M'+line.map(z=>z.join(',')).join(' L');return `<svg class="spark" viewBox="0 0 94 34" aria-hidden="true"><defs><linearGradient id="s${i}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".2"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs><path d="${dd}V34H3Z" fill="url(#s${i})"/><path d="${dd}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`};
function metrics(d){
 let list=rowsFor(d),f=list.filter(r=>r.kind==='发货'),inrows=list.filter(r=>r.kind==='进货');
 return {d,out:f.length,days:uniq(f.map(r=>r.date)).length,incoming:inrows.length,arrivals:uniq(inrows.map(r=>r.date)).length,amount:add(list.filter(r=>['焊材','涂料'].includes(r.kind)),r=>r.amount),pics:index.filter(id=>inPeriod(pics[id].date,d)).length,tons:add(inrows,r=>r.tons),count:list.length}
}
function trend(ms){
 let isAmt=mode==='金额',max=Math.max(1,...ms.flatMap(m=>isAmt?[m.amount]:[m.out,m.incoming])),step=Math.max(1,Math.ceil(max/5/(max>1000?10000:max>25?5:1))*(max>1000?10000:max>25?5:1)),top=5*step;
 let x=ms.map((m,i)=>{let v=isAmt?[m.amount]:[m.out,m.incoming];return `<button class="cluster" data-act="chart" data-id="${m.d}" aria-label="${m.d} 查看明细"><span class="bars">${v.map((n,j)=>`<i style="height:${100*n/top}%;background:${isAmt?'#7657df':j?'#12b99b':'#3975ee'}"></i>`).join('')}</span><small>${period.length===7?m.d.slice(8)+' 日':period?Number(m.d.slice(5))+'月':m.d.slice(2).replace('-','/')}</small><em class="${i>ms.length*.65?'reverse':''}">${m.d}<br>${isAmt?'三类票额 '+money(m.amount):'发货 '+m.out+' 份　进货 '+m.incoming+' 条'}</em></button>`}).join('');
 return `<div class="chart"><div class="ax">${Array.from({length:6},(_,i)=>'<div><span>'+fmt((5-i)*step/(isAmt&&max>1000?10000:1))+'</span></div>').join('')}</div><div class="columns" style="--nc:${ms.length}">${x}</div></div>`
}
function dash(){
 let v=metrics(period),rows=rowsFor(period),ms=(period.length===7?uniq(rows.map(r=>r.date)):periodList.filter(d=>d.startsWith(period))).sort().map(metrics);
 let units=mode==='金额'&&ms.some(m=>m.amount>1000)?'万元':'元';
 let cards=[['发货文件','truck',v.out,'份','覆盖 '+v.days+' 个发货日','out','#3274f3'],['进货记录','box',v.incoming,'条','覆盖 '+v.arrivals+' 个进货日','incoming','#0dac92'],['辅材票额','coin',v.amount,'元','焊材、油漆及稀释剂','amount','#805be3'],['凭证照片','img',v.pics,'张','按原图去重','pics','#ec9123']];
 let todo=issues.filter(t=>pending(t)&&inPeriod(t.date)).sort((a,b)=>+priority(b)-+priority(a)||b.date.localeCompare(a.date));
 let featured=period===''||period==='2026'?['june',...todo.filter(t=>priority(t)).slice(0,3).map(t=>t.uid)].map(id=>todo.find(t=>t.uid===id)).filter(Boolean):[];
 featured=[...new Set([...featured,...todo])].slice(0,4);
 return header('经营总览',pick(period,'period')+entryBtns())+autoDrop()+originalBookQueue()+
 `<div class="kpis">${cards.map(([name,icon,v,u,sub,k,c],i)=>`<button class="panel kpi" data-act="kpi" data-id="${k}" style="--c:${c}"><div><span class="tile">${I(icon,20)}</span>${name}</div><strong>${fmt(v)}<small>${u}</small></strong><footer>${sub}</footer>${mini(ms.map(d=>d[k]),c,i)}</button>`).join('')}</div>
 <div class="middle"><section class="panel chartpanel"><div class="ph"><h2>进发货趋势</h2>${tab('mode',['记录数','金额'],mode)}</div>
 <div class="legend">${mode==='金额'?'<span><i style="background:#7657df"></i>辅材票额（'+units+'）</span>':'<span><i></i>发货文件（份）</span><span><i></i>进货记录（条）</span>'}</div>
 ${ms.length?trend(ms):empty()}</section>
 <section class="panel todo"><div class="ph"><h2>待核对事项 <span class="count">${todo.length}</span></h2>${btn('allchecks','查看全部','next','link after')}</div>
 ${featured.map(t=>issueRow(t)).join('')||empty('本期事项已核对','可在单据核对中查看处理记录')}</section></div>
 <section class="panel recent"><div class="ph"><h2>最近业务</h2>${tab('homeTab',['','进货','发货'],homeTab)}${btn('allledger','全部台账','next','link after')}</div>${recordTable(rows.filter(r=>!homeTab||r.kind===homeTab).slice(0,7),true)}</section>`
}
function issueRow(t){
 let done=!pending(t);return `<button class="todoRow" data-act="issue" data-id="${t.uid}"><span class="itile ${done?'good':t.uid==='june'?'blue':priority(t)?'urgent':''}">${I(done?'tick':t.uid==='june'?'swap':/退回|退货/.test(t.title)?'rotate':/欠货|缺/.test(t.title)?'box':'alert',18)}</span><div><strong>${e(t.title)}</strong><small>${e(t.problem)}</small></div><time>${t.date.slice(5)}</time>${I('next',15)}</button>`
}

function findBox(h){return `<label class="find">${I('search',16)}<input id="q" type="search" autocomplete="off" value="${e(query)}" placeholder="${e(h)}" aria-label="${e(h)}"></label>`}
function reportButton(){return btn('export',exportLabel(),'down')}
function recordTable(rs,small=false){
 if(!rs.length)return empty();
 return `<div class="scroll"><table class="rows ${small?'compact':''}"><thead><tr>${small?'':'<th><input id="selectAll" type="checkbox" aria-label="选中本页" '+(rs.every(r=>selected.has(r.id))?'checked':'')+'></th>'}<th>${small?'日期':'<button data-act="sort">日期 '+(sortDir===-1?'↓':'↑')+'</button>'}</th><th>类型</th><th>项目 / 业务摘要</th><th>凭证</th><th class="num">已知金额（元）</th><th>状态</th><th>操作</th></tr></thead><tbody>${rs.map(r=>{
 let id=r.preferred||r.photos[0],s=issues.some(t=>t.record===r.id&&pending(t))?'待核对':r.local?'已确认':'已归档',title=r.project||r.guess||r.partner||r.title;
 return `<tr data-act="detail" data-id="${r.id}">${small?'':`<td><input type="checkbox" aria-label="选择 ${r.id}" value="${r.id}" class="sel" ${selected.has(r.id)?'checked':''}></td>`}<td class="date">${r.date}</td><td>${badge(r.kind)}</td><td><div class="summary" title="${e(r.title)}">${e(title)}${r.guess&&!r.project?'<i>图片线索</i>':''}</div>${!small?'<small class="subline">'+e(r.id+' · '+(title===r.title?r.source:r.title))+'</small>':''}</td><td>${id?`<button class="thumb" data-act="viewRecord" data-id="${r.id}" title="查看本组照片">${img(id)}<span>${r.photos.length} 张</span></button>`:'—'}</td><td class="num">${fmt(r.amount,2)}</td><td><span class="status ${s==='待核对'?'wait':''}">${s}</span></td><td>${btn('detail','详情','','link',r.id)}</td></tr>`}).join('')}</tbody></table></div>`
}
function ledger(){return header('业务台账',reportButton()+entryBtns())+originalBookQueue()+`<section class="panel"><div class="tools">${findBox('人名、工地、材料、单号或图号')}${pick(filter)}<select id="kind" aria-label="业务类型">${opt([['','全部类型'],...kinds],kind)}</select><select id="settleFilter" aria-label="结算状态">${opt([['','全部结算状态'],'未结','部分结算','已结清','超额','未登记','缺金额'],settleFilter)}</select>${btn('reset','重置','','bare')}${projectFilter?btn('reset',projectFilter,'x','pale'):''}</div><div id="results">${ledgerData()}</div></section>`}
function ledgerData(){let a=sortRows();return settlementSummary(a,true)+`<div class="selectline"><span>共 <b>${fmt(a.length)}</b> 条　已知金额 <b>${money(a.some(r=>r.amount!=null)?add(a,r=>r.amount):null)}</b></span>${btn('useSelected','选中开单 ('+selected.size+')','file','pale')}</div>`+recordTable(a.slice((pg-1)*14,pg*14))+pag(a.length,14)}
function projectData(){
 let a=proj.filter(p=>has([p.name,p.person,p.place,p.desc].join(' '),query));return a.length?`<div class="scroll"><table class="rows"><thead><tr><th>名称 / 工地</th><th>来源</th><th>关联记录</th><th>其中仅见图片</th><th>最早日期</th><th>最近日期</th><th>操作</th></tr></thead><tbody>${a.slice((pg-1)*15,pg*15).map(p=>`<tr data-act="project" data-id="${e(p.name)}"><td><b>${e(p.name)}</b> ${e(p.person||'')}</td><td>${p.custom?'本机项目':'历史关键词'}</td><td>${p.count}</td><td>${p.guessed}</td><td>${p.first||'—'}</td><td>${p.last||'—'}</td><td>${btn('project','查看','','link',p.name)}</td></tr>`).join('')}</tbody></table></div>${pag(a.length)}`:empty()
}
function projects(){return header('项目管理',btn('projectNew','新建项目','plus','primary'),'可直接用人名、工地名称建档。历史关键词来自文件和照片，同一记录可能关联多个词。')+`<section class="panel"><div class="tools">${findBox('搜索人名、项目或工地')}${btn('reset','显示全部','','bare')}</div><div id="results">${projectData()}</div></section>`}
function project(id){
 let p=proj.find(x=>x.name===id),rs=all.filter(r=>p.records.includes(r.id));showDialog(id,`<p class="note">${e(p.custom?[p.person,p.place,p.desc].filter(Boolean).join(' · ')||'本机项目':'历史检索词。仅图片命中 '+p.guessed+' 条，需结合原图确认归属。')}</p>
 <div class="facts">${fact('关联记录',p.count+' 条')+fact('发货文件',rs.filter(r=>r.kind==='发货').length+' 份')+fact('凭证照片',uniq(rs.flatMap(r=>r.photos)).length+' 张')}</div>${settlementSummary(rs)}${recordTable(rs.slice(0,5),true)}`,btn('projectAll','查看台账','book','',id)+btn('projectAdd','为此项目录入','plus','primary',id),'wide')
}
let shownPics=[],galleryPics=[];
function photos(){return header('凭证相册',btn('import','导入资料','upload','primary'))+`<section class="panel"><div class="tools">${findBox('输入图号、人名、日期或图片文字')}<select id="photoMode" aria-label="日期口径">${opt([['date','按归档日'],['docDate','按单据日'],['time','按拍摄或水印日']],photoMode)}</select>${pick(filter)}<select id="kind" aria-label="类型">${opt([['','全部类型'],...kinds],kind)}</select>${btn('reset','重置','','bare')}</div><div id="results">${photoData()}</div></section>`}
function photoData(){
 shownPics=index.filter(id=>{let p=pics[id];return (!kind||p.kind===kind)&&p[photoMode]&&inPeriod(p[photoMode],filter)&&(!query||has([p.date,p.docDate,p.time,id,p.name,p.ocr,p.num,p.records.join(' '),...p.records.map(a=>{let r=get(a);return [r?.project,r?.guess,r?.title].join(' ')})].join(' '),query))});
 let a=galleryPics=shownPics;return !a.length?empty():`<div class="pgallery">${a.slice((pg-1)*20,pg*20).map(id=>{let p=pics[id];return `<button class="pcard" data-act="photo" data-id="${id}">${img(id)}<b>${e(p[photoMode])}　${badge(p.kind)}</b><span>${e(p.name||p.type)}</span><small>${id}　${e(p.type)}</small></button>`}).join('')}</div>${pag(a.length,20)}`
}
const issueTabs=['待核对','优先','已处理','全部'];
function checks(){return header('单据核对',btn('issue','查看 11 支差异','swap','pale','june'))+`<section class="panel"><div class="tools">${tab('issueTab',issueTabs,issueTab)}${findBox('搜索核对事项或图号')}${pick(filter)}</div><div id="results">${checkData()}</div></section>`}
function checkData(){
 let a=issues.filter(t=>inPeriod(t.date,filter)&&(!query||has([t.title,t.date,t.problem,t.action,...t.photos].join(' '),query))&&(issueTab==='全部'||(issueTab==='已处理'?!pending(t):pending(t)&&(issueTab==='待核对'||priority(t)))));
 return a.length?`<div class="scroll"><table class="rows issues"><thead><tr><th>状态</th><th>归档日期</th><th>事项</th><th>差异说明</th><th>图号</th><th>操作</th></tr></thead><tbody>${a.slice((pg-1)*12,pg*12).map(t=>`<tr data-act="issue" data-id="${t.uid}"><td><span class="tag ${!pending(t)?'k0':priority(t)?'k7':'k4'}">${pending(t)?t.level:'已处理'}</span></td><td>${t.date}</td><td>${e(t.title)}</td><td>${e(t.problem)}</td><td>${e(t.photos[0]||'—')}</td><td>${btn('issue',pending(t)?'核对':'查看','','link',t.uid)}</td></tr>`).join('')}</tbody></table></div>${pag(a.length,12)}`:empty('本范围没有核对事项','可切换“全部”或选择其他日期')
}
function fact(k,v){return `<div><small>${e(k)}</small><b>${e(v||'—')}</b></div>`}
function strip(a,labels=[]){return `<div class="strip">${a.map((id,i)=>`<button data-act="photo" data-id="${id}">${img(id)}<span>${e(labels[i]||id)}</span></button>`).join('')}</div>`}
function issue(id){
 let t=issues.find(t=>t.uid===id);if(!t)return;
 let june=id==='june',decision=state.resolutions[id];
 shownPics=t.photos.slice();
 showDialog(t.title,`<div class="facts">${fact('归档日期',t.date)+fact('关联记录',t.record)+fact('当前状态',pending(t)?t.level+'核对'.replace(t.level==='复核'?'核对':'无',''):'已处理')}</div>
 <div class="hint warn">${e(t.problem)}</div>${june?`<h3>合同与清单逐项对照</h3><div class="scroll"><table class="rows"><thead><tr><th>材料规格</th><th>合同备注（支）</th><th>清单（支）</th><th>相差（支）</th></tr></thead><tbody>${[['低合金 H 型钢 350×175',32,21],['其余 7 项',41,41],['合计',73,62]].map(([n,a,b])=>'<tr><td>'+n+'</td><td>'+a+'</td><td>'+b+'</td><td class="orange">'+(a-b)+'</td></tr>').join('')}</tbody></table></div><p class="note">2026-06-11 购销合同 SW2606000021，合同额 ¥128,000。此处只对比支数，不计入实际收货或付款。</p>`:''}
 <h3>相关凭证</h3>${strip(t.photos,june?['购销合同','电子清单','手写记录','聊天一','聊天二']:[])}
 <p>${e(t.action)}</p>${decision?`<div class="hint">${e(decision.date)} 核对记录　${e(decision.text)}</div>`:pending(t)?'<label class="field">核对结果<textarea id="decision" rows="2" placeholder="填写核实结果，仅保存到本机，不改原表"></textarea></label>':''}`,btn('detail','关联台账','book','',t.record)+(pending(t)?btn('resolve','确认处理','tick','primary',id):decision?btn('unresolve','撤回处理','rotate','',id):''),'mid');paintPhotos()
}
function detail(id){
 let r=get(id);if(!r)return;
 let miss=issues.filter(t=>t.record===id);
 shownPics=r.photos.slice();
 let doc=r.docDate||uniq(r.photos.map(id=>pics[id]?.docDate)).join('、');
 let attached=(r.attach||[]).filter(x=>!x.img);
 showDialog('业务详情　'+r.id,`<div class="detailhead">${badge(r.kind)}<b>${e(r.title)}</b></div>
 <div class="facts">${fact('业务归档日',r.date)+fact('单据参考日',doc)+fact('已知金额',money(r.amount))+fact(r.project?'项目 / 人名':'图片项目线索',r.project||r.guess)+fact('往来单位',r.partner)+fact('来源',r.source)+(r.docNo?fact('原单号',r.docNo):'')}</div>${settlementDetail(r)}
 ${r.note?'<p class="note">'+e(r.note)+'</p>':''}${miss.map(t=>btn('issue',t.title+' · '+(pending(t)?'去核对':'已处理'),'check','pale',t.uid)).join(' ')}
 ${r.items.length?'<h3>材料明细</h3>'+itemsTable(r.items):''}
 <h3>凭证附件（${r.photos.length+attached.length}）</h3>${strip(r.photos)}${attached.map(p=>btn('downloadFile',p.name,'down','',p.id)).join('')}
 ${archiveInfo(r)}${r.raw?'<details><summary>导入文字</summary><pre>'+e(r.raw)+'</pre></details>':''}`,
 (r.local?originalBookButton(r)+btn('dropRec','移除本机记录','bin','danger',r.id)+btn('edit','编辑','edit','',r.id):btn('copy','复制为新记录','plus','',r.id))+btn('billRecord','按此单开单','file','primary',r.id),'wide');paintPhotos()
}
const itemHeaders=['品名 / 编号','规格','数量','单位','重量 kg','单价','金额','备注'];
const itemFields=['name','spec','qty','unit','weight','price','amount','note'];
function itemsTable(a){return `<div class="scroll"><table class="rows parts"><thead><tr>${itemHeaders.map(t=>'<th>'+t+'</th>').join('')}</tr></thead><tbody>${a.map(i=>'<tr>'+itemFields.map(k=>'<td>'+e(i[k]??'—')+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`}
let zset=[],zp=0,angle=0,scale=1;
async function view(id,arr=shownPics){
 zset=arr.includes(id)?arr:[id];zp=zset.indexOf(id);let p=pics[id];if(!p)return;
 angle=0;scale=1;
 zoom.innerHTML=`<div class="ztop"><b>${e(id)} · ${zp+1} / ${zset.length}</b>${btn('zprev','','prev','icon','','上一张')+btn('znext','','next','icon','','下一张')+btn('zin','','plus','icon','','放大')+btn('zout','','minus','icon','','缩小')+btn('zrot','','rotate','icon','','旋转')+btn('zclose','','x','icon','','关闭')}</div><div class="zbody"><div class="stage"><div id="frame"><img id="full" alt="凭证"></div></div><div class="zinfo"><h3>${e(p.kind)} · ${e(p.date)}</h3><p>${e(p.name)}</p>${p.num?fact('单号',p.num):''}${p.time?fact(p.timeSource||'拍摄时间',p.time):''}${p.docDate?fact('单据参考日',p.docDate):''}<h3>关联台账</h3>${p.records.map(id=>btn('openRef',id,'book','pale',id)).join(' ')}<details><summary>识别文字（仅供检索）</summary><pre>${e(p.ocr||'无文字')}</pre></details></div></div>`;
 if(!zoom.open)zoom.showModal();let a=$('#full');a.onload=resizePhoto;a.src=photoURL(id)||await fileURL(id)||'';
}
function resizePhoto(){
 let a=$('#full'),c=$('.stage'),f=$('#frame');if(!a||!a.naturalWidth||!zoom.open)return;
 let r=angle%180,w=r?a.naturalHeight:a.naturalWidth,h=r?a.naturalWidth:a.naturalHeight,k=scale*Math.min((c.clientWidth-14)/w,(c.clientHeight-14)/h);
 a.style.width=a.naturalWidth*k+'px';a.style.transform='translate(-50%,-50%) rotate('+angle+'deg)';f.style.width=w*k+'px';f.style.height=h*k+'px';c.scrollLeft=(c.scrollWidth-c.clientWidth)/2;c.scrollTop=(c.scrollHeight-c.clientHeight)/2;
}
function search(){
 showDialog('全局搜索',findBox('搜人名、工地、单号、图号或材料')+'<div id="hits"></div>','','mid');let q=dlg.querySelector('#q');q.id='globalQ';q.value='';q.focus();hits('')
}
function hits(s){
 let a=s?all.filter(r=>has(searchIndex.get(r.id),s)):all.slice(0,6);
 $('#hits').innerHTML=`<p class="note">${s?'匹配 '+a.length+' 条业务记录':'最近业务'}</p>${a.slice(0,7).map(r=>`<button class="hit" data-act="detail" data-id="${r.id}">${badge(r.kind)}<span>${e(r.title)}</span><time>${r.date}</time></button>`).join('')}${s?btn('searchAll','在业务台账中查看','arr','link after',s):''}`
}
function reports(){
 let d=periodList.filter(x=>x.startsWith(filter)).sort().map(metrics),r=metrics(filter);
 return header('统计报表',pick(filter)+reportButton(),'按归档日期统计。不同单位分列，部分钢材缺重，三类辅材票额不代表全部采购支出。')+`<section class="panel"><div class="ph"><h2>月度统计</h2></div><div class="scroll"><table class="rows" id="rep"><thead><tr>${reportHead.map(t=>'<th>'+t+'</th>').join('')}</tr></thead><tbody>${[...d,{...r,d:'合计'}].map(m=>`<tr data-act="periodRows" data-id="${m.d==='合计'?filter:m.d}">${reportValues(m).map(x=>'<td>'+(typeof x==='number'?fmt(x):x)+'</td>').join('')}</tr>`).join('')}</tbody></table></div></section><section class="panel"><div class="ph"><h2>业务分类</h2></div><div class="scroll"><table class="rows"><thead><tr><th>业务类型</th><th>记录数</th><th>涉及日期</th><th>已知金额（元）</th><th>查看明细</th></tr></thead><tbody>${kinds.map(k=>{let a=rowsFor(filter).filter(r=>r.kind===k);return !a.length?'':`<tr><td>${badge(k)}</td><td>${a.length}</td><td>${uniq(a.map(r=>r.date)).length}</td><td>${a.some(r=>r.amount!=null)?fmt(add(a,r=>r.amount)):'—'}</td><td>${btn('reportkind','查看','','link',k)}</td></tr>`}).join('')}</tbody></table></div></section>`
}
const reportHead=['月份','发货文件','发货天数','进货记录','部分钢材（吨）','辅材票额（元）','凭证图数','全部记录'],reportValues=m=>[m.d,m.out,m.days,m.incoming,m.tons,m.amount,m.pics,m.count];

async function act(a,id,b){
 if(saveBusy)return;
 if(a==='retryLedger')return startLedger();
 if(a==='oldExport')return exportLegacy();
 if(!ledgerInfo)return;
 switch(a){
 case 'nav':
  go(id);
  if(id==='backup')await syncLedger();
  return;
 case 'toggle':return document.body.classList.toggle(innerWidth<=900?'expanded':'closed');
 case 'close':return shut();
 case 'mode':mode=id;return render();
 case 'homeTab':homeTab=id;return render();
 case 'kpi':return id==='pics'?go('photos',{filter:period}):id==='amount'?go('reports',{filter:period}):go('ledger',{filter:period,kind:id==='incoming'?'进货':'发货'});
 case 'chart':case 'periodRows':return go('ledger',{filter:id});
 case 'reportkind':return go('ledger',{filter,kind:id});
 case 'allledger':return go('ledger',{filter:period,kind:homeTab});
 case 'allchecks':return go('issues',{filter:period});
 case 'reset':return go(page);
 case 'issueTab':issueTab=id;pg=1;return render();
 case 'issue':return issue(id);
 case 'detail':return detail(id);
 case 'project':return project(id);
 case 'projectAll':return go('ledger',{project:id});
 case 'projectAdd':return form({project:id});
 case 'viewRecord':{let r=get(id);return view(r.preferred||r.photos[0],r.photos)}
 case 'photo':return view(id);
 case 'openRef':zoom.close();if($('#attachments'))return toast('正在导入，保存或关闭后可在台账中查找 '+id);return detail(id);
 case 'zclose':return zoom.close();
 case 'zrot':angle+=90;return resizePhoto();
 case 'zin':case 'zout':scale=Math.min(7,Math.max(.5,scale*(a==='zin'?1.4:1/1.4)));return resizePhoto();
 case 'zprev':case 'znext':return view(zset[(zp+(a==='znext'?1:-1)+zset.length)%zset.length],zset);
 case 'pg':pg=Number(id);refresh();return window.scrollTo(0,0);
 case 'sort':sortDir*=-1;pg=1;return refresh();
 case 'search':return search();
 case 'searchAll':return go('ledger',{query:id});
 case 'resolve':{
  let text=$('#decision').value.trim();if(!text)return toast('请先填写核对结果');
  const resolutions={...state.resolutions,[id]:{text,date:now()}};
  if(!await persist({...state,resolutions}))return;
  shut();render();return toast('核对结果已保存到数据库')
 }
 case 'unresolve':{
  const resolutions={...state.resolutions};
  delete resolutions[id];
  if(!await persist({...state,resolutions}))return;
  shut();render();return toast('已恢复到待核对')
 }
 default:return extraAct(a,id,b)
 }
}
document.addEventListener('click',ev=>{
 if(ev.target.closest('input,select,textarea,label'))return;
 const b=ev.target.closest('[data-act]');if(!b||b.disabled)return;
 Promise.resolve().then(()=>act(b.dataset.act,b.dataset.id||'',b)).catch(err=>{console.error(err);toast(err.message||'操作失败，请重试')})
});
document.addEventListener('input',ev=>{
 let el=ev.target;
 if(el.id==='globalQ')return hits(el.value);
 if(el.id==='q'){query=el.value.trim();pg=1;selected.clear();return refresh()}
 if(el.closest('#editor'))formInput(el);
 if(el.closest('#calculator'))calcRun()
});
document.addEventListener('change',ev=>{
 let x=ev.target;
 if(x.id==='settleFilter'){settleFilter=x.value;pg=1;selected.clear();return refresh()}
 if(x.id==='shape')return calcRun();
 if(x.id==='period'){period=x.value;return render()}
 if(x.id==='filter'||x.id==='kind'||x.id==='photoMode'){
  if(x.id==='filter')filter=x.value;if(x.id==='kind')kind=x.value;if(x.id==='photoMode'){photoMode=x.value;$('#filter').innerHTML=monthOpts(filter)}pg=1;selected.clear();return refresh()|| (page==='reports'&&render())
 }
 if(x.id==='selectAll'||x.classList.contains('sel')){
  for(let item of x.id==='selectAll'?$$('.sel'):[x]){if(x.checked)selected.add(item.value);else selected.delete(item.value)}refresh()
 }
 if(x.id==='attachments')attach(x.files);
 if(x.id==='restore'||x.id==='mergeLegacy')restore(x.files[0],x.id==='mergeLegacy');
});
document.addEventListener('keydown',ev=>{
 if(!ledgerInfo||saveBusy)return;
 if(zoom.open){if(!zset.length)return;if(ev.key==='ArrowLeft'||ev.key==='ArrowRight')act(ev.key==='ArrowLeft'?'zprev':'znext');return}
 if(dlg.open){if(ev.key==='Enter'&&ev.target.id==='globalQ')go('ledger',{query:ev.target.value});return}
 if((ev.ctrlKey||ev.metaKey)&&ev.key.toLowerCase()==='k'){ev.preventDefault();search()}
 if(ev.key==='Escape')document.body.classList.remove('expanded')
});
window.addEventListener('resize',resizePhoto);

