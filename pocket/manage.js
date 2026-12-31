const $=s=>document.querySelector(s);
let tick;
const e=x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
async function command(op){
 if(op==='revoke'&&!confirm('解绑后手机将不能同步，已下载的离线内容仍留在手机。确定解绑？'))return;
 if(op==='renew'&&!confirm('更新后所有手机都要重新安装证书。请先完成同步，确定更新？'))return;
 for(let b of document.querySelectorAll('button'))b.disabled=true;
 try{
  const r=await fetch('/'+op,{method:'POST',body:'{}',headers:{'Content-Type':'application/json'}}),s=await r.json();
  if(!r.ok)throw Error(s.error);
  clearInterval(tick);
  const live=s.routes.some(a=>a.live),paired=s.paired?'已配对 · '+e(s.paired):'尚未配对';
  $('#status').innerHTML='<h2>'+(live?'电脑可连接':s.enabled?'正在等待网络':'手机服务已停用')+'　<small>'+paired+'</small></h2>'+
  s.routes.map(a=>'<p><b>'+(/^(192\.168|172\.|10\.)/.test(a.host)?'内网':'私人网络')+'</b>　'+e(a.url)+'　'+(a.live?'可用':'未启动')+'　证书至 '+e(a.expires)+'</p>').join('')+
  (!s.routes.length?'<p class="warn">请先双击工作台目录中的「配置手机网络.cmd」。</p>':'')+
  s.alerts.map(a=>'<p class="warn">'+e(a)+'</p>').join('')+
  (live?'<button data-op="pair">'+(s.pin?'重新生成':'生成配对码')+'</button>':'')+
  (s.pin?'<button data-op="cancel">关闭配对</button>':'')+
  (s.routes.length?'<button data-op="'+(s.enabled?'off':'on')+'">'+(s.enabled?'暂停手机服务':'启用手机服务')+'</button>':'')+
  (s.paired?'<button data-op="revoke">解绑手机</button>':'')+'<button data-op="status">刷新状态</button>';
  $('#pairing').innerHTML=s.pin?'<section><h2>1　用相机扫码下载电脑证书</h2>'+
  '<p>只在自己信任的 Wi-Fi 下操作。用 Safari 下载，前往「设置 → 已下载描述文件」。查看证书详情，逐位比对下方 SHA-256，完全一致后再安装。再到「设置 → 通用 → 关于本机 → 证书信任设置」开启对应证书的信任。已有相同证书可以跳过。</p>'+
  '<p class="warn">安装根证书会改变手机的系统信任设置。请勿信任来源不明或指纹不符的证书。此电脑只在签发时使用一次根私钥，随后丢弃。</p><div class="columns">'+s.certs.map(c=>'<article><b>'+e(c.name)+'</b><img alt="下载证书二维码" src="'+c.qr+'"><small>SHA-256　'+c.sha.match(/.{4}/g).join(' ')+'</small></article>').join('')+'</div></section>'+
  '<section><h2>2　扫描工作台二维码，在 Safari 中添加到主屏幕</h2><p>首次优先扫同一 Wi-Fi 的地址。点浏览器「共享 → 添加到主屏幕」，如有「作为网页 App 打开」请打开。不要忽略浏览器的证书错误。</p><div class="columns">'+s.routes.filter(a=>a.live).map(a=>'<article>'+e(a.url)+'<img alt="工作台二维码" src="'+a.qr+'"></article>').join('')+'</div></section>'+
  '<section><h2>3　从主屏幕打开「进发货工作台」并输入</h2><code>'+s.pin.slice(0,4)+' '+s.pin.slice(4)+'</code><p>配对码只能使用一次，<b id="left"></b>。新配对会替换原手机授权。请勿转发或拍给他人。</p></section>':'';
  if(s.pin){
   const end=Date.now()+s.remaining*1000;
   function countdown(){let left=Math.ceil((end-Date.now())/1000);if(left<=0){clearInterval(tick);command('status');return}$('#left').textContent=Math.floor(left/60)+' 分 '+left%60+' 秒后失效'}
   tick=setInterval(countdown,1000);countdown()
  }
 }catch(e){$('#status').textContent='无法读取手机服务，请双击「连接iPhone.cmd」后重试。'+e.message}
 finally{for(let b of document.querySelectorAll('button'))b.disabled=false}
}
document.addEventListener('click',ev=>{const op=ev.target.closest('[data-op]')?.dataset.op;if(op)command(op)});
command('status');
