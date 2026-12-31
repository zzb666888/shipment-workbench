'use strict';

// 旧版浏览器存储只在迁移和导出时读取。数据库提交成功后才切换当前台账。
let ledgerInfo = null;
let migrationError = '';
let migrationStatus = '';
let syncPending = false;

async function ledgerRequest(path = '', options = {}) {
  let response;
  try {
    response = await fetch('/api/ledger' + path, {
      cache: 'no-store',
      signal: AbortSignal.timeout(300000),
      ...options
    });
  } catch {
    throw Error('本机服务连接中断。请重新启动工作台，核对保存结果后再试。');
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    if (response.status === 409) {
      syncPending = true;
      throw Error(detail.error || '其他窗口已更新台账，请核对新数据后再保存。');
    }
    throw Error(detail.error || '无法读取本机数据库，请通过「启动工作台.cmd」重新启动。');
  }
  return response;
}

async function ledgerJSON(path = '', body) {
  const options = body === undefined ? {} : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body)
  };
  const result = await (await ledgerRequest(path, options)).json();
  if (!path && (!Number.isInteger(result.version) || !result.state || !Array.isArray(result.state.records))) {
    throw Error('台账数据不完整，请检查本机服务和备份。');
  }
  return result;
}

function attachmentPath(id) {
  return '/file/' + encodeURIComponent(id);
}

async function readBlob(id) {
  const response = await ledgerRequest(attachmentPath(id));
  return response.blob();
}

async function uploadAttachment(entry) {
  const blob = entry.file;
  if (!blob || !blob.size || (entry.size != null && entry.size !== blob.size)) {
    throw Error('附件缺失或大小不符，请核对原件「' + entry.name + '」。');
  }
  const response = await ledgerRequest('/file', {
    method: 'POST',
    headers: {'X-File-Name': encodeURIComponent(entry.name)},
    body: blob
  });
  const result = await response.json();
  if (result.size !== blob.size || !/^[0-9a-f]{64}$/.test(result.hash) ||
      (entry.hash && result.hash !== entry.hash)) {
    throw Error('附件校验失败，请核对原件「' + entry.name + '」。');
  }
  return result.hash;
}

function showStorageStatus() {
  const warning = $('#ledgerWarning');
  const messages = [migrationError, ledgerInfo?.notice, ledgerInfo?.backup?.error].filter(Boolean);
  warning.hidden = !messages.length;
  warning.textContent = messages.join('　');
  if (messages.length && page !== 'backup') {
    warning.insertAdjacentHTML('beforeend', btn('nav', '查看数据管理', 'next', 'link', 'backup'));
  }
}

function loadSnapshot(snapshot) {
  stateVersion = snapshot.version;
  state = snapshot.state;
  ledgerInfo = snapshot;
  syncPending = false;
  build();
  showStorageStatus();
}

async function writeLedger(next, added = [], mode = 'save', source) {
  const uploads = {};
  for (const entry of added) uploads[entry.id] = await uploadAttachment(entry);
  const snapshot = await ledgerJSON('', {version: stateVersion, state: next, uploads, mode, source});
  loadSnapshot(snapshot);
}

async function ledgerTask(work) {
  if (saveBusy || !ledgerInfo) return false;
  saveBusy = true;
  const shell = $('#shell');
  shell.inert = true;
  dlg.inert = true;
  displayQueue();
  try {
    await work();
    return true;
  } catch (err) {
    toast(err.message || '保存失败，请重新检查数据。');
    return false;
  } finally {
    dlg.inert = false;
    shell.inert = false;
    saveBusy = false;
    displayQueue();
  }
}

function persist(next) {
  return ledgerTask(() => writeLedger(next));
}

// 旧版附件所在的 IndexedDB。禁止升级或创建空库来掩盖附件缺失。
function openLegacyFiles() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('swb-files');
    req.onupgradeneeded = () => req.transaction.abort();
    req.onerror = () => reject(Error('无法读取此浏览器的旧附件库，请在原浏览器中重试。'));
    req.onsuccess = () => resolve(req.result);
  });
}

async function legacyBlob(id) {
  const database = await openLegacyFiles();
  try {
    return await new Promise((resolve, reject) => {
      const req = database.transaction('files', 'readonly').objectStore('files').get(id);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(Error('读取旧附件失败，请重试。'));
    });
  } finally {
    database.close();
  }
}

function legacyState(source) {
  const data = source && JSON.parse(source);
  if (!data) return null;
  const old = {...emptyLedger(), ...data};
  if (![old.projects, old.records, old.drafts].every(Array.isArray) ||
      !old.resolutions || typeof old.resolutions !== 'object') {
    throw Error('旧台账格式异常，请先核对旧版备份。');
  }
  return old.records.length || old.projects.length || old.drafts.length ||
    Object.keys(old.resolutions).length ? old : null;
}

async function migrated(source) {
  const encoded = new TextEncoder().encode(source);
  const hash = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  return ledgerInfo.migrations.includes(hex);
}

async function migrateBrowser() {
  migrationError = '';
  try {
    const source = localStorage.getItem(key);
    const old = legacyState(source);
    if (!old) {
      migrationStatus = '当前浏览器没有待迁移的旧台账。';
    } else if (await migrated(source)) {
      migrationStatus = '当前浏览器的旧台账已迁入数据库。';
    } else {
      const uploads = {};
      for (const record of old.records) {
        for (const entry of record.attach || []) {
          const file = await legacyBlob(entry.id);
          uploads[entry.id] = await uploadAttachment({...entry, file});
        }
      }
      const result = await ledgerJSON('', {
        mode: 'migrate', state: old, version: stateVersion, uploads, source
      });
      loadSnapshot(result);
      migrationStatus = '已迁移当前浏览器的旧台账，共 ' + old.records.length + ' 条业务记录。';
    }
  } catch (err) {
    migrationStatus = '';
    migrationError = '旧浏览器数据迁移未完成，请保留原浏览器数据并重试。' + (err.message || '');
  }
  showStorageStatus();
}

async function retryMigration() {
  const completed = await ledgerTask(async () => {
    loadSnapshot(await ledgerJSON());
    await migrateBrowser();
  });
  if (completed) {
    render();
    toast(migrationError || migrationStatus);
  }
}

async function backupNow() {
  toast('正在备份数据库和附件…');
  const ok = await ledgerTask(async () => {
    try {
      ledgerInfo.backup = await ledgerJSON('/backup', {});
    } catch (err) {
      ledgerInfo.backup.error = err.message;
      throw err;
    }
  });
  render();
  if (ok) toast(ledgerInfo.backup.error || '已备份到 E 盘');
}

async function syncLedger() {
  if (!ledgerInfo || saveBusy) return;
  if (dlg.open || zoom.open) {
    syncPending = true;
    return;
  }
  const before = stateVersion;
  try {
    const snapshot = await ledgerJSON();
    if (saveBusy || before !== stateVersion) return;
    if (dlg.open || zoom.open) {
      syncPending = true;
      return;
    }
    syncPending = false;
    if (snapshot.version === before) {
      ledgerInfo.backup = snapshot.backup;
      const changed = ['pendingBooks','retryBooks','pendingReasons'].some(k => JSON.stringify(ledgerInfo[k]||[]) !== JSON.stringify(snapshot[k]||[]));
      if (changed) {
        const completed = (ledgerInfo.retryBooks||[]).filter(id => snapshot.pendingBooks && !snapshot.pendingBooks.includes(id));
        ledgerInfo.pendingBooks=snapshot.pendingBooks;
        ledgerInfo.retryBooks=snapshot.retryBooks;
        ledgerInfo.pendingReasons=snapshot.pendingReasons;
        ledgerInfo.notice=snapshot.notice||'';
        if (completed.length) toast('原表已补入 '+completed.length+' 笔，回执可在业务详情查看。');
        if ($('#dueBooks')) $('#dueBooks').outerHTML=originalBookQueue();
        else if (page==='ledger'||page==='home') render();
      }
      showStorageStatus();
      if (page === 'backup') render();
      return;
    }
    loadSnapshot(snapshot);
    selected.clear();
    pg = 1;
    if (filter && !periodList.some(m => m.startsWith(filter.slice(0, 7))) && page !== 'photos') filter = '';
    if (projectFilter && !proj.some(p => p.name === projectFilter)) projectFilter = '';
    render();
  } catch (err) {
    toast(err.message || '无法同步数据库，请检查工作台服务。');
  }
}

function startupHelp(message) {
  $('#main').innerHTML = `<section class="panel loading">
    <h2>请从「启动工作台.cmd」打开</h2><p>${e(message)}</p>
    <p>如果以前直接打开过网页文件，可以先导出这里的旧台账，再到工作台「数据管理」选择「合并旧备份」。</p>
    <div class="actions">${http ? btn('retryLedger','重新连接','rotate','primary') : ''}${btn('oldExport','导出此浏览器的旧台账','down')}</div>
  </section>`;
}

async function startLedger() {
  if (saveBusy || ledgerInfo) return;
  if (!http) return startupHelp('本机数据库需要通过工作台服务访问。');
  saveBusy = true;
  $('#main').innerHTML = '<section class="panel loading">正在读取 E 盘数据库并检查旧台账…</section>';
  try {
    if (!window.SEED) throw Error('未能读取年度台账，请检查工作台服务。');
    loadSnapshot(await ledgerJSON());
    await migrateBrowser();
    render();
  } catch (err) {
    ledgerInfo = null;
    startupHelp(err.message);
  } finally {
    saveBusy = false;
  }
  if (ledgerInfo) { openChatLink(); if (typeof openWorkspaceLink === 'function') openWorkspaceLink(); }
}

window.addEventListener('focus', syncLedger);
setInterval(() => {
  if (ledgerInfo?.retryBooks?.length && !document.hidden && !saveBusy && !dlg.open && !zoom.open) syncLedger();
}, 30000);
window.addEventListener('storage', event => {
  if (event.key !== key || !event.newValue || !ledgerInfo) return;
  migrationStatus = '';
  migrationError = '旧版页面刚刚保存了数据，请关闭旧版页面，在数据管理中重试迁移。';
  showStorageStatus();
  if (page === 'backup' && !dlg.open && !saveBusy) render();
});
window.addEventListener('pageshow', event => { if (event.persisted) syncLedger(); });
for (const dialog of [dlg, zoom]) {
  dialog.addEventListener('close', () => { if (syncPending) syncLedger(); });
}
for (const type of ['drop', 'paste']) {
  document.addEventListener(type, event => {
    if (ledgerInfo && !saveBusy) return;
    if (type === 'paste' && !event.clipboardData?.files?.length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    resetDrag();
    toast('请等数据库准备好后再导入。');
  }, true);
}
window.addEventListener('beforeunload', event => {
  if (saveBusy && ledgerInfo) {
    event.preventDefault();
    event.returnValue = '';
  }
});
startLedger();
