'use strict';
const CACHE='swb-app-20261229-3';
const shell=['/','/app.webmanifest','/icon.png','/phone.css','/phone.js','/entry.js','/entry.css','/views.js','/views.css'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(CACHE);
 await c.addAll(shell.map(s=>new Request(s,{cache:'reload'})));
 await self.skipWaiting()
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const name of await caches.keys())if(name.startsWith('swb-app-')&&name!==CACHE)await caches.delete(name);
 await self.clients.claim()
})()));
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(e.request.method==='GET'&&url.origin===location.origin&&shell.includes(url.pathname)){
  e.respondWith(caches.open(CACHE).then(async c=>(await c.match(url.pathname))||fetch(e.request)))
 }
});
