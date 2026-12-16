'use strict';
const $ = id => document.getElementById(id);
const tableFreeIcon=document.getElementById('tablefree-favicon');
if (tableFreeIcon) {
  const value=getComputedStyle(document.documentElement).getPropertyValue('--nusa-art').trim();
  const match=/^url\("?((?:data:image\/(?:png|svg[+]xml);base64,)[A-Za-z0-9+/=]+)"?\)$/.exec(value);
  if (match) { tableFreeIcon.type=match[1].slice(5).split(';',1)[0]; tableFreeIcon.href=match[1]; }
}
const token = document.querySelector('meta[name="nusa-token"]').content;
const releaseVersion=document.querySelector('meta[name="nusa-version"]')?.content||'0.4.3';
const utils=globalThis.NusaWorkspaceUtils;
const svg = 'http://www.w3.org/2000/svg';
const paths = {
  plug:'M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-6 6v4m0-4a6 6 0 0 1-6-6V8z', history:'M3 12a9 9 0 1 1 4 7m-4-7v-5m0 5h5m4-5v5l3 2', folderPlus:'M3 7h6l2 2h10v10H3zm13 0V3m-2 2h4',
  database:'M4 6c0-2 3.6-3 8-3s8 1 8 3-3.6 3-8 3-8-1-8-3zm0 0v12c0 2 3.6 3 8 3s8-1 8-3V6M4 12c0 2 3.6 3 8 3s8-1 8-3',
  pulse:'M3 12h4l3-7 4 14 3-7h4', bookmark:'M6 4h12v16l-6-4-6 4z', plus:'M12 5v14M5 12h14', layers:'m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5',
  refresh:'M20 11a8 8 0 1 0-2 6m2-12v6h-6',
  terminal:'M5 7l5 5-5 5m8 0h6', panel:'M3 5h18v14H3zm12 0v14',
  sun:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0-5v2m0 14v2M3 12h2m14 0h2M5.6 5.6l1.5 1.5m9.8 9.8 1.5 1.5m0-12.8-1.5 1.5m-9.8 9.8-1.5 1.5',
  search:'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm5 11 5 5',
  table:'M4 4h16v16H4zm0 5h16M4 14h16M9 9v11m5-11v11',
  key:'M15 4a5 5 0 1 0 1 9l4 4v3h-3v-2h-2l-4-4',
  sliders:'M4 7h6m4 0h6M4 12h11m3 0h2M4 17h2m4 0h10M10 5v4m6 1v4m-8 1v4'
};
function icon(name) {
  const node = document.createElementNS(svg,'svg'); node.setAttribute('viewBox','0 0 24 24');node.setAttribute('aria-hidden','true');node.dataset.svg='';
  const p=document.createElementNS(svg,'path');p.setAttribute('d',paths[name]||paths.table);node.append(p);return node;
}
for (const node of document.querySelectorAll('[data-icon]')) node.append(icon(node.dataset.icon));
const elt = (tag,text,cls) => { const e=document.createElement(tag); if (text !== undefined) e.textContent=text; if (cls) e.className=cls; return e; };
function local(key,def) { try { return JSON.parse(localStorage.getItem(key)) ?? def; } catch { return def; } }
function remember(key,value) { try { localStorage.setItem(key,JSON.stringify(value)); } catch {} }
function say(msg) { $('status').replaceChildren(elt('span',undefined,'status-dot'),document.createTextNode(' '+msg)); }
function notice(node,text,ok=false) { node.textContent=text; node.dataset.ok=String(ok); }
const diagLogKey='nusadb.web.diagnostics.v1', diagQueueKey='nusadb.web.diagnostics.pending.v1';
const safeActions=new Set(['test','connect','disconnect','list','preview','query','databases','addDatabase','save','profilesList','saveProfile','deleteProfile','diagnosticPing','queryBatch','processes','cancelQuery','previewChanges','exportTable','tableStructure','previewStructure','saveStructure','tableSchemas','previewCreateTable','createTable']);
const safeBrowserKinds=new Set(['network','invalid_response','http']);
const idPattern=/^[a-z0-9-]{8,64}$/;
const codePattern=/^[A-Z_0-9]{2,48}$/;
const newId=()=>typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
function readArr(key){const arr=local(key,[]);return Array.isArray(arr)?arr:[];}
function diagRecord(action,kind,requestId,code){
  if(!safeActions.has(action)||!idPattern.test(requestId))return;
  const event={time:new Date().toISOString(),action,kind,requestId,code:codePattern.test(code||'')?code:undefined};
  remember(diagLogKey,[...readArr(diagLogKey),event].slice(-32));
  if(safeBrowserKinds.has(kind))remember(diagQueueKey,[...readArr(diagQueueKey),{kind,requestId}].slice(-16));
  if($('diagnosticDialog').open)renderDiag();
}
function renderDiag(){
  const rows=readArr(diagLogKey).filter(x=>x&&safeActions.has(x.action)&&idPattern.test(x.requestId)&&(['ok','server_error',...safeBrowserKinds].includes(x.kind)));
  const caption=rows.slice(-24).reverse().map(x=>{
    const date=new Date(x.time);const time=Number.isFinite(date.getTime())?date.toLocaleString('id-ID'):'—';
    return time+'  '+x.action+'  '+x.kind+(codePattern.test(x.code||'')?' / '+x.code:'')+'  '+x.requestId;
  });
  $('diagOutput').textContent=caption.join('\n')||'Belum ada kejadian koneksi yang dicatat.';
}
let flushRunning=false;
async function flushDiag(){
  if(flushRunning)return;
  const entries=readArr(diagQueueKey).filter(x=>x&&safeBrowserKinds.has(x.kind)&&idPattern.test(x.requestId)).slice(0,8);
  if(!entries.length)return;
  flushRunning=true;
  try{
    for(const event of entries){
      const result=await fetch('/api',{method:'POST',headers:{'content-type':'application/json','x-nusa-token':token,'x-nusa-request-id':newId()},body:JSON.stringify({action:'browserReport',payload:event}),cache:'no-store',signal:AbortSignal.timeout(4000)});
      if(!result.ok||!(await result.json())?.ok)break;
      remember(diagQueueKey,readArr(diagQueueKey).filter(x=>x?.requestId!==event.requestId));
    }
  }catch{}finally{flushRunning=false;}
}
const activityLabels={connect:'Sambungkan',test:'Tes koneksi',list:'Muat objek',preview:'Buka data tabel / key',query:'Jalankan SQL',queryBatch:'Jalankan SQL',save:'Simpan draf baris',
  previewChanges:'Pratinjau perubahan baris',cancelQuery:'Batalkan kueri',exportTable:'Ekspor tabel',functionDefinition:'Baca definisi fungsi',addDatabase:'Buka database',
  tableStructure:'Muat struktur tabel',previewStructure:'Pratinjau struktur',saveStructure:'Simpan struktur',previewCreateTable:'Pratinjau tabel baru',createTable:'Buat tabel'};
const activityEvents=new Map();
let activityVisible=local('nusadb.web.activity-log',true);
function logActivity(action,payload,state,elapsed,code,reply){
  const label=activityLabels[action];if(!label)return;
  const candidate=['connect','addDatabase'].includes(action)?reply?.id:payload?.id;
  const id=typeof candidate==='string'?candidate:null;
  const all=activityEvents.get(id)||[];
  all.unshift({label,state,elapsed:Math.max(0,Math.round(elapsed)),at:new Date(),code:codePattern.test(code||'')?code:''});
  activityEvents.set(id,all.slice(0,80));renderTableActivity();
}
function renderTableActivity(){
  const s=active(),panel=$('tableActivity');if(!panel)return;
  panel.hidden=!s;
  $('toggleTableActivity').setAttribute('aria-expanded',String(activityVisible));
  $('tableActivityRows').hidden=!activityVisible;
  const events=activityEvents.get(s?connectionId(s):null)||[];
  $('activityCount').textContent=events.length?events.length+' kejadian':'';
  $('clearTableActivity').disabled=!events.length;
  if(!activityVisible)return;
  const list=$('tableActivityRows');list.replaceChildren();
  if(!events.length){list.append(elt('li','Belum ada aktivitas pada koneksi ini.','muted'));return;}
  for(const row of events){
    const li=elt('li');const time=elt('time',row.at.toLocaleTimeString('id-ID'));time.dateTime=row.at.toISOString();
    li.append(time,elt('strong',row.state==='fail'?'Gagal':'OK',row.state==='fail'?'failed':'succeeded'),elt('span',row.label),elt('span',row.elapsed+' ms'+(row.code?' · '+row.code:''),'muted'));list.append(li);
  }
}
function toggleActivityLog(){
  if(!active())return;
  activityVisible=!activityVisible;remember('nusadb.web.activity-log',activityVisible);renderTableActivity();
}
$('toggleTableActivity').onclick=toggleActivityLog;$('activityDiag').onclick=openDiag;
$('clearTableActivity').onclick=()=>{const s=active();if(s){activityEvents.delete(connectionId(s));renderTableActivity();}};
function publicErrorDetail(code, fallback) {
  switch (code) {
    case 'ORIGIN_REJECTED': return 'Akses hanya dari halaman TableFree.';
    case 'TOKEN_REJECTED': return 'Token halaman tidak valid. Muat ulang TableFree.';
    case 'PAGE_EXPIRED': return 'Sesi halaman kedaluwarsa. Muat ulang TableFree.';
    case 'DNS_FAILED': return 'Nama host tidak dapat ditemukan dari proses TableFree.';
    default: return typeof fallback==='string'&&fallback?fallback:'Operasi gagal.';
  }
}
async function api(action,payload) {
  const requestId=newId(), started=performance.now();
  let r,value;
  try{
    r=await fetch('/api',{method:'POST',headers:{'content-type':'application/json','x-nusa-token':token,'x-nusa-request-id':requestId},body:JSON.stringify({action,payload}),cache:'no-store',signal:AbortSignal.timeout(45000)});
  }catch(e){
    const timeout=e?.name==='TimeoutError';
    const code=timeout?'BROWSER_TIMEOUT':'BROWSER_NETWORK';diagRecord(action,'network',requestId,code);logActivity(action,payload,'fail',performance.now()-started,code);
    void flushDiag();
    const check=action==='save'?' Hasil simpan belum diketahui; cek data sebelum mencoba lagi.':'';
    throw new Error((timeout?'Server lokal tidak merespons sebelum batas waktu.':'Browser tidak menerima respons dari server TableFree.')+check+' Ref: '+requestId);
  }
  try{value=await r.json();}
  catch{
    diagRecord(action,'invalid_response',requestId,'NOT_JSON');logActivity(action,payload,'fail',performance.now()-started,'NOT_JSON');void flushDiag();
    throw new Error('Respons server lokal bukan respons TableFree. Ref: '+requestId);
  }
  if(!r.ok||!value?.ok){
    const id=idPattern.test(value?.requestId||'')?value.requestId:requestId;
    const code=codePattern.test(value?.code||'')?value.code:(!r.ok?'HTTP_'+r.status:'REQUEST_FAILED');
    // A structured server failure is already captured by the server. Only
    // unclassified HTTP errors need the browser-report channel.
    diagRecord(action,!r.ok&&!value?.code?'http':'server_error',id,code);logActivity(action,payload,'fail',performance.now()-started,code);
    void flushDiag();
    const detail=publicErrorDetail(code,value?.error);
    throw new Error(detail+' ['+code+' · '+id+']');
  }
  if(['test','connect','diagnosticPing'].includes(action))diagRecord(action,'ok',requestId);
  logActivity(action,payload,value.data?.failure?'fail':'ok',performance.now()-started,value.data?.failure?.code,value.data);
  void flushDiag();return value.data;
}
function openDiag(){
  if($('diagnosticDialog').open)return;
  renderDiag();notice($('diagNotice'),'');$('diagnosticDialog').showModal();void flushDiag();
}
for(const id of ['diagOpen','diagFromConnect'])$(id).onclick=openDiag;
$('diagClose').onclick=()=>$('diagnosticDialog').close();
$('diagPing').onclick=async()=>{
  $('diagPing').disabled=true;
  try{await api('diagnosticPing',{});notice($('diagNotice'),'Browser berhasil mencapai server lokal. Database belum diuji.',true);}
  catch(e){notice($('diagNotice'),e.message);}
  finally{$('diagPing').disabled=false;renderDiag();}
};
$('diagCopy').onclick=async()=>{
  try{await navigator.clipboard.writeText($('diagOutput').textContent);notice($('diagNotice'),'Log ringkas disalin.',true);}
  catch{const range=document.createRange();range.selectNodeContents($('diagOutput'));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);notice($('diagNotice'),'Teks dipilih. Tekan ⌘C untuk menyalin.',true);}
};
window.addEventListener('online',()=>void flushDiag());
const sessions=new Map();
let current, editing, filterTimer, modalBusy=false, dbParent, dbBusy=false, profiles=[], selectedProfile='', profilesLoad;
const legacyKey='nusadb.web.profiles';
const active=()=>sessions.get(current);
const initialTheme=local('nusadb.theme','system');
$('theme').value=['system','light','dark'].includes(initialTheme)?initialTheme:'system';
function applyTheme() {
  const theme=$('theme').value;
  if (theme==='system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme=theme;
  remember('nusadb.theme',theme);
}
applyTheme();
$('theme').onchange=applyTheme;
$('spaceshortcut').checked=local('nusadb.web.spaceshortcut',false);
$('spaceshortcut').onchange=()=>remember('nusadb.web.spaceshortcut',$('spaceshortcut').checked);
let showInspector=local('nusadb.web.inspector', !matchMedia('(max-width:780px)').matches);
function inspectorLayout() {
  $('inspector').hidden=!showInspector;
  $('appgrid').classList.toggle('inspector-hidden',!showInspector);
  $('inspectorToggle').setAttribute('aria-pressed',String(showInspector));
}
$('inspectorToggle').onclick=()=>{showInspector=!showInspector;remember('nusadb.web.inspector',showInspector);inspectorLayout();};
inspectorLayout();

function makeSession(info,config) {
  return {id:info.id,connectionId:info.connectionId||info.id,tabType:info.tabType||'data',database:String(info.database ?? config.database),kind:config.kind,label:config.label||config.host,host:config.host,profileConfig:config,
    pattern:'',items:[],functions:[],cursor:'0',listVersion:0,seq:0,selected:null,result:null,view:'data',sql:'',queryOpen:info.tabType==='sql',queryResults:[],queryIndex:0,queryResultHidden:false,structure:null,structureOps:[],structureHistory:[],
    changes:new Map(),removed:new Set(),selectedRows:new Set(),rowAnchor:null,drafts:[],undoHistory:[],tablePrefs:new Map(),hiddenColumns:new Set(),functionSource:null,busy:false,cell:null,detail:'',resultType:null,loaded:false};
}
function connectionId(s){return s.connectionId||s.id;}
function connectionLabel(s){return s.label+' / '+s.database;}
function tabLabel(s){
  if(s.tabType==='sql')return 'SQL';
  if(s.selected)return objectName(s.selected);
  return 'Objek';
}
function tabsFor(id=active()?connectionId(active()):undefined){
  return id?[...sessions.values()].filter(s=>connectionId(s)===id):[];
}
let focusSequence=0;
const objectGroupOpen=new Map();
function recentlyFocused(tabs){return tabs.reduce((last,s)=>!last||(s.focusOrder||0)>(last.focusOrder||0)?s:last,null);}
function switchConnection(id){const last=recentlyFocused(tabsFor(id));if(last)switchTo(last);}
function connectionGroups(){
  const grouped=new Map();
  for(const tab of sessions.values()){
    const id=connectionId(tab);
    if(!grouped.has(id))grouped.set(id,[]);
    grouped.get(id).push(tab);
  }
  return grouped;
}
function newConnectionTab(previous,asSQL=false){
  const s=makeSession({id:newId(),connectionId:connectionId(previous),database:previous.database,tabType:asSQL?'sql':'data'},previous.profileConfig);
  s.pattern=previous.pattern;s.items=previous.items.slice();s.functions=previous.functions.slice();s.cursor=previous.cursor;s.loaded=previous.loaded;
  if(asSQL)s.resultType='query';
  sessions.set(s.id,s);
  return s;
}
function switchTo(s) {
  if(!sessions.has(s.id))return;
  finishEdit(true,false); current=s.id;s.focusOrder=++focusSequence;
  $('filter').value=s.pattern; $('sql').value=s.sql;
  renderAll();
  if (!s.loaded) void list(s,false);
}
function renderTabs() {
  const rail=$('connections'),tabs=$('tabs');rail.replaceChildren();tabs.replaceChildren();
  const conn=active()?connectionId(active()):null;
  for(const [id,views] of connectionGroups()){
    const s=recentlyFocused(views);
    const shortcut=elt('button',undefined,'rail-item');shortcut.type='button';shortcut.dataset.active=String(id===conn);shortcut.dataset.connectionId=id;
    shortcut.title=connectionLabel(s);shortcut.setAttribute('aria-label','Koneksi '+connectionLabel(s));shortcut.setAttribute('aria-pressed',String(id===conn));
    shortcut.append(icon(s.kind==='redis'?'layers':'database'),elt('span',s.label,'rail-name'),elt('small',s.database,'rail-database'));
    shortcut.onclick=()=>switchConnection(id);rail.append(shortcut);
  }
  for(const s of tabsFor(conn)){
    const isActive=s.id===current;
    const tab=elt('div',undefined,'tab');tab.dataset.active=String(isActive);tab.dataset.connectionId=conn;
    const name=elt('button');name.type='button';name.title=connectionLabel(s)+' › '+tabLabel(s);name.setAttribute('role','tab');name.setAttribute('aria-selected',String(isActive));
    name.append(icon(s.tabType==='sql'||s.resultType==='function'?'terminal':s.selected?'table':s.kind==='redis'?'layers':'database'),elt('span',tabLabel(s)));
    if(hasDrafts(s)) name.append(elt('span','•','dirty'));
    name.onclick=()=>switchTo(s);
    const close=elt('button','×','close');close.type='button';close.title='Tutup '+tabLabel(s);close.setAttribute('aria-label',close.title);close.disabled=s.busy;
    close.onclick=()=>void closeConnection(s);tab.append(name,close);tabs.append(tab);
  }
}
function renderAll() {
  const s=active();
  $('welcome').hidden=!!s;$('work').hidden=!s;
  $('dbLabel').textContent=s?.database??'Belum tersambung';
  $('breadcrumb').querySelector('b').textContent=s ? connectionLabel(s)+(s.selected||s.tabType==='sql'?'  ›  '+tabLabel(s):''):'Ruang kerja lokal';
  $('filter').disabled=!s;
  for(const k of ['addDb','sideAdd']) $(k).disabled=!s;
  $('newTable').hidden=s?.kind!=='pg';$('newTable').disabled=!s;
  $('refresh').disabled=!s||s.busy;
  $('queryToggle').disabled=s?.kind!=='pg';
  $('editor').hidden=!(s?.kind==='pg' && s.queryOpen);
  $('queryToggle').setAttribute('aria-pressed',String(s?.queryOpen||false));
  renderTabs();renderTree();renderResult();renderDetails();renderTableControls(s);renderWorkspaceExtras(s);renderTableActivity();
}
function objectName(item){return item.schema?item.schema+'.'+item.name:item.name;}
function objectEqual(a,b){
  if(a?.objectKind==='function'||b?.objectKind==='function')return a?.objectKind===b?.objectKind&&String(a?.oid)===String(b?.oid);
  return a?.name===b?.name&&a?.schema===b?.schema;
}
function makeObjectGroup(s,key,label){
  const id=connectionId(s);
  if(!objectGroupOpen.has(id))objectGroupOpen.set(id,new Map());
  const preferences=objectGroupOpen.get(id);
  const group=elt('details'),summary=elt('summary',label);
  group.open=preferences.get(key)??true;
  summary.onclick=e=>{
    e.preventDefault();
    group.open=!group.open;
    preferences.set(key,group.open);
  };
  group.append(summary);
  return group;
}
function renderTree() {
  const s=active(),root=$('tree');root.replaceChildren();
  $('objectsCount').textContent=String((s?.items.length||0)+(s?.functions.length||0));
  $('next').hidden=s?.kind!=='redis'||s.cursor==='0';
  if(!s||!s.loaded) return;
  if(!s.items.length&&!s.functions.length){root.append(elt('p',s.cursor==='0'?'Tidak ada objek.':'Tidak ada key pada halaman ini.','empty'));return;}
  if(s.functions.length){
    const group=makeObjectGroup(s,'functions','Functions · '+s.functions.length);
    for(const fn of s.functions){
      const b=elt('button',undefined,'tree-button');b.type='button';b.title=objectName(fn)+'('+fn.signature+')';b.dataset.active=objectEqual(s.selected,fn);
      b.append(icon('terminal'),elt('span',fn.name+'('+fn.signature+')'));
      b.onclick=()=>void openBrowserObject(s,fn,true);group.append(b);
    }
    root.append(group);
  }
  const groups=new Map();
  for (const item of s.items) {
    const name=s.kind==='redis'?'Key Redis':item.schema||'Tabel';
    if(!groups.has(name)) groups.set(name,[]);
    groups.get(name).push(item);
  }
  for(const [name,items] of groups) {
    const group=makeObjectGroup(s,'objects:'+name,name+' · '+items.length);
    for(const item of items) {
      const b=elt('button',undefined,'tree-button');b.type='button';b.title=objectName(item);b.dataset.active=objectEqual(s.selected,item);
      b.append(icon(s.kind==='redis'?'key':'table'),elt('span',item.name));
      b.onclick=()=>void openBrowserObject(s,item,false);group.append(b);
    }
    root.append(group);
  }
}
async function list(s,more) {
  if(!sessions.has(s.id)) return;
  const ver=++s.listVersion;
  try {
    const [r,fn]=await Promise.all([
      api('list',{id:connectionId(s),pattern:s.pattern,cursor:more?s.cursor:'0'}),
      s.kind==='pg'&&!more?api('functions',{id:connectionId(s),pattern:s.pattern}).catch(()=>null):null
    ]);
    if(ver!==s.listVersion || !sessions.has(s.id))return;
    const merged=more?new Map(s.items.map(i=>[JSON.stringify([i.schema,i.name]),i])):new Map();
    for(const i of r.items) merged.set(JSON.stringify([i.schema,i.name]),i);
    s.items=[...merged.values()];s.cursor=String(r.cursor??'0');s.loaded=true;
    if(s.kind==='pg'&&!more)s.functions=(Array.isArray(fn?.items)?fn.items:[]).map(i=>({...i,objectKind:'function'}));
    if(active()===s){renderTree();say((s.items.length+s.functions.length)+' objek'+(s.cursor==='0'?'':' · pemindaian belum selesai'));}
  } catch(e) { if(active()===s&&ver===s.listVersion) say(e.message); }
}
$('filter').oninput=()=>{
  const s=active();if(!s)return;
  s.pattern=$('filter').value.trim();s.listVersion++;clearTimeout(filterTimer);
  filterTimer=setTimeout(()=>void list(s,false),250);
};
$('next').onclick=()=>{if(active())void list(active(),true);};
const BATCH_LIMIT=100;
function rowFromEditKey(key){return Number(key.split(':',1)[0]);}
function hasRowDrafts(s){return !!(s?.changes.size||s?.removed.size||s?.drafts.length);}
function hasDrafts(s){return hasRowDrafts(s)||!!s?.structureOps.length;}
function batchRows(s,deleted=s.removed){
  return new Set([...deleted,...[...s.changes.keys()].map(rowFromEditKey)]).size+s.drafts.length;
}
function pendingLabel(s){
  if(!s)return '';
  const edits=[...s.changes.keys()].filter(k=>!s.removed.has(rowFromEditKey(k))).length;
  const pieces=[];
  if(s.structureOps.length)pieces.push(s.structureOps.length+' perubahan struktur');
  if(s.drafts.length)pieces.push('+'+s.drafts.length+' baris');
  if(s.removed.size)pieces.push('−'+s.removed.size+' baris');
  if(edits)pieces.push(edits+' edit sel');
  return pieces.join(' · ');
}
const MAX_DRAFT_UNDO=60;
function captureDraft(s,label){
  s.undoHistory.push({label,changes:new Map(s.changes),removed:new Set(s.removed),selectedRows:new Set(s.selectedRows),rowAnchor:s.rowAnchor,
    drafts:s.drafts.map(d=>({id:d.id,values:new Map(d.values)}))});
  if(s.undoHistory.length>MAX_DRAFT_UNDO)s.undoHistory.shift();
}
function undoDraft(s){
  if(!s||s.busy||s.resultType!=='preview')return false;
  if(s.structureHistory.length){s.structureOps=s.structureHistory.pop();renderAll();say('Perubahan struktur terakhir diurungkan.');return true;}
  if(!s.undoHistory.length)return false;
  finishEdit(false,false);
  const previous=s.undoHistory.pop();
  s.changes=previous.changes;s.removed=previous.removed;s.selectedRows=previous.selectedRows;s.rowAnchor=previous.rowAnchor;s.drafts=previous.drafts;
  renderAll();say('Diurungkan: '+previous.label+'.');
  return true;
}
function clearDrafts(s){s.changes.clear();s.removed.clear();s.selectedRows.clear();s.rowAnchor=null;s.drafts.length=0;s.undoHistory.length=0;s.structureOps.length=0;s.structureHistory.length=0;}
function forgetChanges(s,action) {
  if(!hasDrafts(s))return true;
  return confirm('Belum disimpan: '+pendingLabel(s)+'. Buang perubahan untuk '+action+'?');
}
async function closeConnection(s) {
  finishEdit(true,false);
  if(s.busy||!forgetChanges(s,'menutup tab'))return;
  const id=connectionId(s),disconnect=tabsFor(id).length===1;
  try {
    s.busy=true;s.closing=true;renderTabs();
    if(disconnect)await api('disconnect',{id});
    sessions.delete(s.id);
    if(disconnect){workspaceSplits.delete(id);objectGroupOpen.delete(id);activityEvents.delete(id);}
    if(current===s.id) {
      const next=recentlyFocused(tabsFor(id))||recentlyFocused([...sessions.values()]);
      if(next) switchTo(next); else{current=undefined;$('filter').value='';$('sql').value='';renderAll();}
    } else renderTabs();
    say(disconnect?'Koneksi ditutup.':'Tab ditutup. Koneksi tetap aktif.');
  } catch(e){say(e.message);}
  finally{s.busy=false;s.closing=false;renderTabs();}
}
async function openBrowserObject(view,item,isFunction=false){
  if(!view||!sessions.has(view.id)||view.closing)return;
  finishEdit(true,false);
  const kind=isFunction?'function':'preview',id=connectionId(view);
  const same=recentlyFocused(tabsFor(id).filter(s=>!s.closing&&s.resultType===kind&&objectEqual(s.selected,item)));
  if(same){
    switchTo(same);
    // Never reload a visited table implicitly: it could hold edits or filters.
    if(same.objectLoadFailed&&!hasDrafts(same))
      return isFunction?selectFunction(same,item):selectObject(same,item);
    return;
  }
  const occupied=Boolean(view.selected||view.resultType||view.busy||view.queryOpen||hasDrafts(view));
  const next=occupied?newConnectionTab(view):view;
  if(active()!==next)switchTo(next);
  return isFunction?selectFunction(next,item):selectObject(next,item);
}
async function selectObject(s,item,skipPrompt=false) {
  finishEdit(true,false);
  if(s.busy || (!skipPrompt&&!forgetChanges(s,'berpindah objek'))) return;
  if(!objectEqual(s.selected,item))s.hiddenColumns.clear();
  clearDrafts(s);s.structure=null;s.draftCell=null;s.selected=item;s.result=null;s.functionSource=null;s.resultType='preview';s.view='data';s.cell=null;s.objectLoadFailed=false;
  const seq=++s.seq;
  if(active()===s){renderAll();say('Memuat '+objectName(item)+'…');}
  try {
    const prefs=tablePrefs(s,item);
    const r=await api('preview',{id:connectionId(s),schema:item.schema,name:item.name,...(prefs?{page:prefs.page,...(prefs.applied?{filter:prefs.applied}:{})}:{})});
    if(seq!==s.seq||!sessions.has(s.id))return;
    s.result=r;
    if(active()===s){renderAll();say(r.detail||'Pratinjau siap.');}
  } catch(e){if(seq===s.seq){s.objectLoadFailed=true;if(active()===s)say(e.message);}}
}
async function selectFunction(s,fn){
  finishEdit(true,false);
  if(s.busy||!forgetChanges(s,'membuka definisi fungsi'))return;
  clearDrafts(s);s.selected=fn;s.result=null;s.functionSource=null;s.resultType='function';s.view='data';s.cell=null;s.objectLoadFailed=false;
  const seq=++s.seq;
  if(active()===s){renderAll();say('Memuat definisi '+objectName(fn)+'…');}
  try{
    const result=await api('functionDefinition',{id:connectionId(s),oid:fn.oid});
    if(seq!==s.seq||!sessions.has(s.id))return;
    s.functionSource=result;
    if(active()===s){renderAll();say('Definisi fungsi siap. Fungsi tidak dijalankan.');}
  }catch(e){if(seq===s.seq){s.objectLoadFailed=true;s.functionSource={error:e.message};if(active()===s){renderAll();say(e.message);}}}
}
function editKey(r,c){return r+':'+c;}
function display(s,r,c){const key=editKey(r,c);return s.changes.has(key)?s.changes.get(key).value:s.result.rows[r][c];}
function renderDetails() {
  const root=$('details');root.replaceChildren();
  const s=active();if(!s){root.append(elt('p','Pilih tabel, key, atau kolom untuk melihat detailnya.','muted'));return;}
  function d(label,value){const row=elt('dl',undefined,'detailrow');row.append(elt('dt',label),elt('dd',String(value??'NULL')));root.append(row);}
  d('Koneksi',s.label);d('Database',s.database);
  const saveThis=elt('button','Simpan koneksi ini');saveThis.type='button';
  saveThis.onclick=()=>openConnection({config:s.profileConfig},false);
  root.append(saveThis);
  if(s.selected) d(s.kind==='redis'?'Key':s.resultType==='function'?'Fungsi':'Objek',objectName(s.selected));
  if(s.resultType==='function'&&s.functionSource&&!s.functionSource.error){
    d('Parameter',s.functionSource.signature||'Tidak ada');
    if(s.functionSource.resultType)d('Tipe hasil',s.functionSource.resultType);
  }
  if(s.result){d('Kolom',s.result.columns.length);d('Baris tampil',s.result.rows.length);}
  if(s.cell&&s.result&&s.result.rows[s.cell.r]) {
    const {r,c}=s.cell;d('Sel dipilih',s.result.columns[c]);d('Nilai',display(s,r,c));
    if(s.rowDetailOpen){d('Detail baris',s.result.columns.map((col,i)=>col+': '+(display(s,r,i)??'NULL')).join('\n'));}
  }
}
function editable(s,r,c){return !s.busy&&!s.structureOps.length&&!s.removed.has(r)&&s.resultType==='preview'&&s.kind==='pg'&&s.result?.rowTokens?.[r]&&s.result?.editRows?.[r]!==false&&s.result?.editableColumns?.[c]===true;}
function pickCell(s,r,c) {
  s.cell={r,c};s.draftCell=null;
  const old=$('result').querySelector('td.selected');if(old)old.classList.remove('selected');
  $('result').querySelector('td[data-r="'+r+'"][data-c="'+c+'"]')?.classList.add('selected');
  renderDetails();
}
function editStarts(s,r,c) {
  if(!editable(s,r,c)) return;
  if(editing?.s===s&&editing.r===r&&editing.c===c)return;
  finishEdit(true,true);pickCell(s,r,c);
  let td=$('result').querySelector('td[data-r="'+r+'"][data-c="'+c+'"]');if(!td)return;
  const previous=display(s,r,c);const wrap=elt('div',undefined,'cell-editor');
  const inp=elt('input');inp.value=previous??'';inp.setAttribute('aria-label','Edit '+s.result.columns[c]);inp.spellcheck=false;
  const setNull=elt('button','NULL');setNull.type='button';setNull.title='Atur SQL NULL';
  const info={s,r,c,td,inp,previous};editing=info;td.classList.add('editing');wrap.append(inp,setNull);td.replaceChildren(wrap);
  inp.onkeydown=e=>{
    if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey){e.preventDefault();e.stopPropagation();finishEdit(true,true);}
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finishEdit(false,true);}
    if(e.key==='Tab'){finishEdit(true,true);}
  };
  setNull.onmousedown=e=>e.preventDefault();
  setNull.onclick=()=>{finishEdit(true,true,null);};
  inp.onblur=()=>{ if(editing===info)finishEdit(true,true); };
  inp.focus();inp.select();
}
function finishEdit(commit,redraw=true,forced) {
  const e=editing;if(!e)return;
  editing=null;
  if(commit){
    if(e.draft){
      const before=e.draft.values.get(e.c);
      const next=forced===DEFAULT_VALUE?undefined:forced===null?null:e.dirty?e.inp.value:before;
      if(next!==before){
        captureDraft(e.s,'isian baris baru');
        if(next===undefined)e.draft.values.delete(e.c);else e.draft.values.set(e.c,next);
      }
    } else {
      const val=forced!==undefined?forced:(e.previous===null&&e.inp.value===''?null:e.inp.value),key=editKey(e.r,e.c);
      const original=e.s.result.rows[e.r][e.c],before=e.s.changes.has(key)?e.s.changes.get(key).value:original;
      if(val!==before){
        const newRow=![...e.s.changes.keys()].some(k=>rowFromEditKey(k)===e.r);
        if(val!==original&&newRow&&batchRows(e.s)>=BATCH_LIMIT)say('Maksimal 100 baris per penyimpanan. Simpan batch ini dulu.');
        else{
          captureDraft(e.s,'edit sel');
          if(val===original)e.s.changes.delete(key);
          else e.s.changes.set(key,{rowToken:e.s.result.rowTokens[e.r],column:e.c,value:val});
        }
      }
    }
  }
  // Update only the edited cell, keeping a click elsewhere intact.
  if(redraw&&active()===e.s){
    if(e.draft) fillDraftCell(e.td,e.draft,e.c); else fillCell(e.td,e.s,e.r,e.c);
    renderModes(e.s);renderTabs();renderDetails();
  }
}
function fillCell(td,s,r,c) {
  const value=display(s,r,c);
  td.textContent=value===null?'NULL':String(value??'');
  td.classList.remove('editing');
  td.classList.toggle('isnull',value===null);
  td.classList.toggle('changed',s.changes.has(editKey(r,c)));
  td.title=value===null?'NULL':String(value??'');
}
const DEFAULT_VALUE=Symbol('sql-default');
function canAdd(s){return !!(tableReady(s)&&!s.structureOps.length&&s.result.tableToken&&s.result.canInsert===true);}
function canDelete(s,r){return !!(!s?.structureOps.length&&s?.result?.tableToken&&s.result.deleteRows?.[r]===true&&s.result.rowTokens?.[r]);}
function fillDraftCell(td,draft,c){
  const value=draft.values.get(c);
  td.textContent=value===undefined?'DEFAULT':value===null?'NULL':value;
  td.classList.remove('editing');
  td.classList.toggle('isnull',value===null);
  td.classList.toggle('isdefault',value===undefined);
  td.title=value===undefined?'Nilai bawaan database':value===null?'SQL NULL':value;
}
function editDraft(s,draft,c,td){
  if(s.busy||s.result?.insertColumns?.[c]!==true||!s.drafts.includes(draft))return;
  if(editing?.draft===draft&&editing.c===c)return;
  finishEdit(true,true);
  const wrap=elt('div',undefined,'cell-editor'),inp=elt('input'),previous=draft.values.get(c);
  inp.value=previous??'';inp.setAttribute('aria-label','Isi '+s.result.columns[c]+' baris baru');inp.spellcheck=false;
  const setNull=elt('button','NULL'),useDefault=elt('button','DEFAULT');
  setNull.type=useDefault.type='button';setNull.title='Atur SQL NULL';useDefault.title='Gunakan nilai bawaan';
  const info={s,draft,c,td,inp,dirty:false};editing=info;
  inp.oninput=()=>{info.dirty=true;};
  inp.onkeydown=e=>{
    if(e.key==='Enter'&&!e.metaKey&&!e.ctrlKey){e.preventDefault();e.stopPropagation();finishEdit(true,true);}
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();finishEdit(false,true);}
    if(e.key==='Tab')finishEdit(true,true);
  };
  setNull.onmousedown=useDefault.onmousedown=e=>e.preventDefault();
  setNull.onclick=()=>finishEdit(true,true,null);useDefault.onclick=()=>finishEdit(true,true,DEFAULT_VALUE);
  inp.onblur=()=>{if(editing===info)finishEdit(true,true);};
  td.classList.add('editing');wrap.append(inp,setNull,useDefault);td.replaceChildren(wrap);inp.focus();inp.select();
}
function renderModes(s) {
  if($('runAllBtn'))$('runAllBtn').disabled=s?.kind!=='pg'||s.busy;
  $('objectTitle').textContent=s?.resultType==='query'?'Hasil SQL':s?.selected?objectName(s.selected):'Pilih objek database';
  $('mode').textContent=s?.resultType==='function'?'Definisi fungsi':s?.resultType==='query'?'SQL baca saja':s?.result?.editableColumns?.some(Boolean)?'Klik ganda untuk edit':'Pratinjau';
  $('dataBar').hidden=s?.resultType==='function';
  $('rowsCount').textContent=(s?.result?.detail||'')+(s?.selectedRows.size?' · '+s.selectedRows.size+' dipilih':'');
  $('saveChanges').disabled=!hasDrafts(s)||s.busy;
  $('revert').disabled=!hasDrafts(s)||s.busy;
  if($('undoChanges'))$('undoChanges').disabled=!(s?.undoHistory.length||s?.structureHistory.length)||s.busy||s.resultType!=='preview';
  if($('saveChanges').firstChild?.nodeType===Node.TEXT_NODE)$('saveChanges').firstChild.textContent=s?.structureOps.length?'Simpan struktur ':'Simpan ';
  $('structureTab').disabled=!s?.result;
  $('structureTab').setAttribute('aria-pressed',String(s?.view==='structure'));
  $('dataTab').setAttribute('aria-pressed',String(s?.view!=='structure'));
  $('pending').textContent=hasDrafts(s)?'Belum disimpan: '+pendingLabel(s):'';
  $('addRows').hidden=!canAdd(s);
  $('addRows').disabled=!!s?.busy;
  const deletable=!!(tableReady(s)&&s.result.deleteRows?.some(Boolean));
  $('markRowsForDelete').hidden=!deletable;
  const selectedForDelete=s?[...s.selectedRows].filter(r=>canDelete(s,r)&&!s.removed.has(r)).length:0;
  $('markRowsForDelete').disabled=!deletable||s.busy||!selectedForDelete;
  $('markRowsForDelete').textContent=selectedForDelete?'Hapus '+selectedForDelete+' terpilih':'Hapus terpilih';
}
function highlightRow(tr,selected){
  tr.classList.toggle('row-selected',selected);
  tr.setAttribute('aria-selected',String(selected));
}
function paintRowSelection(s){
  if(active()!==s)return;
  for(const tr of $('result').querySelectorAll('tr[data-grid-row]'))highlightRow(tr,s.selectedRows.has(Number(tr.dataset.gridRow)));
  renderModes(s);
}
function selectGridRow(s,index,mods={}){
  if(!s.result?.rows[index]||s.removed.has(index))return;
  const toggle=mods.metaKey||mods.ctrlKey;
  if(mods.shiftKey){
    const anchor=s.rowAnchor??index;
    if(!toggle)s.selectedRows.clear();
    for(let i=Math.min(anchor,index);i<=Math.max(anchor,index);i++){
      if(s.result.rows[i]&&!s.removed.has(i))s.selectedRows.add(i);
    }
    s.rowAnchor=anchor;
  }else{
    if(!toggle)s.selectedRows.clear();
    if(toggle&&s.selectedRows.has(index))s.selectedRows.delete(index);
    else s.selectedRows.add(index);
    s.rowAnchor=index;
  }
  paintRowSelection(s);
}
function renderResult() {
  const s=active(),root=$('result');root.replaceChildren();renderModes(s);
  if(!s)return;
  if(s.resultType==='function'){
    if(!s.functionSource){root.append(elt('div','Memuat definisi fungsi…','empty'));return;}
    if(s.functionSource.error){root.append(elt('div',s.functionSource.error,'empty'));return;}
    const panel=elt('section',undefined,'function-view');
    const header=elt('div',undefined,'function-head');
    const signature=objectName(s.selected)+'('+(s.functionSource.signature||'')+')';
    const copy=elt('button','Salin definisi');copy.type='button';
    const source=elt('pre',s.functionSource.definition||'Definisi tidak tersedia.');source.tabIndex=0;
    source.setAttribute('aria-label','Definisi fungsi SQL');
    if(!s.functionSource.definition)copy.disabled=true;
    copy.onclick=async()=>{try{await navigator.clipboard.writeText(s.functionSource.definition);say('Definisi fungsi disalin.');}catch{const range=document.createRange();range.selectNodeContents(source);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);say('Tekan ⌘C untuk menyalin definisi yang dipilih.');}};
    header.append(elt('strong',signature),copy);panel.append(header);
    if(s.functionSource.truncated)panel.append(elt('p','Definisi dipotong pada batas pratinjau.','function-limit'));
    panel.append(source);root.append(panel);return;
  }
  if(!s.result){root.append(elt('div',s.tabType==='sql'?'Jalankan SQL baca saja untuk menampilkan hasil.':s.selected?'Memuat objek…':'Pilih tabel, fungsi, atau key dari panel kiri.','empty'));return;}
  if(s.view==='structure'&&s.kind==='pg'&&s.resultType==='preview'&&s.selected){renderStructureSheet(s,root);return;}
  const r=s.result,table=elt('table'),structure=s.view==='structure';
  const selectable=!structure&&s.resultType==='preview';
  if(selectable)table.classList.add('row-grid');
  const h=table.createTHead().insertRow();h.append(elt('th','#'));
  const gridColumns=r.columns.map((name,index)=>({name,index})).filter(({name})=>s.resultType!=='preview'||!s.hiddenColumns.has(name));
  const columns=structure?['Nama kolom','Bisa diedit']:gridColumns.map(({name})=>name);
  for(const col of columns){const th=elt('th',col);th.scope='col';h.append(th);}
  const b=table.createTBody();
  if(structure){r.columns.forEach((name,i)=>{const row=b.insertRow();row.append(elt('td',String(i+1),'rownum'),elt('td',name),elt('td',r.editableColumns?.[i]?'Ya':'Tidak'));});}
  else {
    s.drafts.forEach((draft,i)=>{
      const tr=b.insertRow();tr.classList.add('insert-draft');tr.dataset.draft=draft.id;
      const rownum=elt('td','Baru '+(i+1),'rownum');
      const remove=elt('button','×','row-undo');remove.type='button';remove.disabled=s.busy;remove.setAttribute('aria-label','Batalkan baris baru '+(i+1));
      remove.onclick=()=>{if(s.busy)return;finishEdit(false,false);captureDraft(s,'pembuangan baris baru');s.drafts=s.drafts.filter(d=>d!==draft);renderAll();};
      rownum.append(remove);tr.append(rownum);
      gridColumns.forEach(({name,index:c})=>{
        const td=tr.insertCell();td.dataset.draftColumn=c;td.dataset.draftId=draft.id;fillDraftCell(td,draft,c);
        td.onclick=e=>{if(e.target.closest('input,button'))return;s.draftCell={id:draft.id,c};s.cell=null;s.selectedRows.clear();s.rowAnchor=null;paintRowSelection(s);};
        if(r.insertColumns?.[c]===true){
          td.classList.add('canedit');td.tabIndex=0;
          td.ondblclick=()=>editDraft(s,draft,c,td);
          td.onkeydown=e=>{if(e.target===td&&e.key==='Enter'&&!e.metaKey&&!e.ctrlKey){e.preventDefault();editDraft(s,draft,c,td);}};
        }
      });
    });
    r.rows.forEach((row,i)=>{
      const tr=b.insertRow();
      const rownum=elt('td',String(i+1+(r.pagination?.offset||0)),'rownum');
      tr.append(rownum);
      if(s.removed.has(i)){
        tr.classList.add('marked-delete');
        const undo=elt('button','↶','row-undo');undo.type='button';undo.disabled=s.busy;undo.title='Batalkan hapus';undo.setAttribute('aria-label','Batalkan hapus baris '+(i+1+(r.pagination?.offset||0)));
        undo.onclick=()=>{if(s.busy)return;finishEdit(true,false);captureDraft(s,'pembatalan tanda hapus');s.removed.delete(i);renderAll();};
        rownum.append(undo);
      }
      if(selectable){
        tr.dataset.gridRow=i;highlightRow(tr,s.selectedRows.has(i));
        let recentControl=null;
        const pick=(e,via)=>{
          if(e.target.closest('input,textarea,select,button,[contenteditable=true]'))return;
          if(e.ctrlKey&&!e.metaKey){
            const now=performance.now();
            if(recentControl&&recentControl.via!==via&&now-recentControl.at<350){recentControl=null;return;}
            recentControl={via,at:now};
          }
          const td=e.target.closest('td[data-c]')||tr.querySelector('td[data-c]');
          if(td){if(document.activeElement!==td)td.focus({preventScroll:true});pickCell(s,i,Number(td.dataset.c));}
          selectGridRow(s,i,e);
        };
        tr.onclick=e=>pick(e,'click');
        tr.oncontextmenu=e=>{
          if(!e.ctrlKey||e.metaKey||e.target.closest('input,textarea,select,button,[contenteditable=true]'))return;
          e.preventDefault();pick(e,'contextmenu');
        };
      }
      gridColumns.forEach(({index:c})=>{
        const td=tr.insertCell();td.dataset.r=i;td.dataset.c=c;td.tabIndex=0;
        if(editable(s,i,c))td.classList.add('canedit');
        if(s.cell?.r===i&&s.cell?.c===c)td.classList.add('selected');
        fillCell(td,s,i,c);
        if(!selectable)td.onclick=()=>pickCell(s,i,c);
        td.ondblclick=e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey)editStarts(s,i,c);};
        td.onkeydown=e=>{if(e.target===td&&e.key==='Enter'&&!e.metaKey&&!e.ctrlKey&&editable(s,i,c)){e.preventDefault();editStarts(s,i,c);}};
      });
    });
  }
  if(!structure&&!r.rows.length&&!s.drafts.length)root.append(elt('div','Tidak ada baris.','empty'));
  root.append(table);
}
let addRowsTarget;
$('addRows').onclick=()=>{
  const s=active();if(!canAdd(s)||s.busy)return;
  finishEdit(true,false);
  const allowed=BATCH_LIMIT-batchRows(s);
  if(allowed<=0){say('Maksimal 100 baris per penyimpanan. Simpan atau batalkan draf dulu.');return;}
  addRowsTarget=s;$('addRowsCount').max=String(allowed);$('addRowsCount').value='1';$('addRowsDialog').showModal();$('addRowsCount').select();
};
$('addRowsCancel').onclick=()=>$('addRowsDialog').close();
$('addRowsForm').onsubmit=e=>{
  e.preventDefault();const s=addRowsTarget,n=Number($('addRowsCount').value);
  if(!s||s!==active()||!canAdd(s)||s.busy||!Number.isInteger(n)||n<1||n>BATCH_LIMIT-batchRows(s))return;
  captureDraft(s,'penambahan '+n+' baris');
  for(let i=0;i<n;i++)s.drafts.push({id:newId(),values:new Map()});
  $('addRowsDialog').close();renderAll();
  $('result').scrollTop=0;say(n+' baris draf ditambahkan. Klik ganda sel, lalu tekan ⌘S.');
};
$('markRowsForDelete').onclick=()=>{
  const s=active();if(!tableReady(s)||s.busy)return;finishEdit(true,false);
  const marked=new Set([...s.removed,...[...s.selectedRows].filter(r=>canDelete(s,r))]);
  if(batchRows(s,marked)>BATCH_LIMIT){say('Maksimal 100 baris per penyimpanan. Kurangi pilihan atau simpan perubahan sebelumnya.');return;}
  const n=marked.size-s.removed.size;if(!n)return;captureDraft(s,'penandaan hapus '+n+' baris');s.removed=marked;s.selectedRows.clear();s.rowAnchor=null;renderAll();
  say(n+' baris ditandai untuk dihapus. Baris belum dihapus sampai Anda menekan ⌘S.');
};
const filterOperators=[
  ['eq','Sama dengan (=)'],['neq','Tidak sama (≠)'],['gt','Lebih besar (>)'],['gte','Minimal (≥)'],['lt','Lebih kecil (<)'],
  ['lte','Maksimal (≤)'],['contains','Berisi'],['starts','Diawali'],['ends','Diakhiri'],
  ['like','LIKE'],['ilike','ILIKE'],['is_null','IS NULL'],['is_not_null','IS NOT NULL']
];
const noFilterValue=new Set(['is_null','is_not_null']);
const pageLimits=[25,50,100,250,500];
const initialPageLimit=()=>{const x=Number(local('nusadb.web.table-limit',100));return pageLimits.includes(x)?x:100;};
function tablePrefs(s,item=s?.selected) {
  if(s?.kind!=='pg'||!item)return null;
  const key=JSON.stringify([item.schema,item.name]);
  if(!s.tablePrefs.has(key))s.tablePrefs.set(key,{mode:'columns',raw:'',rules:[],open:false,applied:null,page:{offset:0,limit:initialPageLimit()},error:''});
  return s.tablePrefs.get(key);
}
function tableReady(s){return s?.kind==='pg'&&s.resultType==='preview'&&s.view==='data'&&s.selected&&s.result;}
function defaultRule(s){return {column:s.result?.columns?.[0]??'',operator:'eq',value:''};}
function renderTableControls(s){
  const show=!!tableReady(s); const prefs=show?tablePrefs(s):null;
  $('tableFilterToggle').hidden=!prefs;
  $('tableFilterToggle').setAttribute('aria-expanded',String(!!prefs?.open));
  $('tableFilterToggle').title=prefs?.applied?'Filter aktif (⌘F)':'Filter tabel (⌘F)';
  const toggleText=$('tableFilterToggle').lastChild;
  if(toggleText?.nodeType===Node.TEXT_NODE)toggleText.textContent=prefs?.applied?' Filter aktif':' Filter';
  $('tableFilterForm').hidden=!prefs?.open;
  $('pagination').hidden=!prefs;
  if(!prefs)return;
  const pagination=s.result.pagination;
  const offset=pagination?.offset??prefs.page.offset, limit=pagination?.limit??prefs.page.limit;
  const n=s.result.rows.length;
  $('pageLimit').value=String(limit);$('pageLimit').disabled=s.busy;
  $('pagePrev').disabled=s.busy||offset===0;
  $('pageNext').disabled=s.busy||!pagination?.hasNext;
  $('pageNumber').textContent='Hal. '+(Math.floor(offset/limit)+1);
  $('pageSummary').title=pagination?.stable===false?'View tidak memiliki urutan yang dijamin. Urutan baris bisa berubah.':'';
  $('pageSummary').textContent=n?(offset+1)+'–'+(offset+n)+(Number.isSafeInteger(pagination?.total)?' dari '+pagination.total:' baris'):'Tidak ada baris di halaman ini';
  if(!prefs.open)return;
  $('tableFilterMode').value=prefs.mode;$('tableFilterMode').disabled=s.busy;
  $('applyTableFilter').disabled=s.busy;$('clearTableFilter').disabled=s.busy;
  $('addFilterRule').disabled=s.busy||prefs.rules.length>=12;
  $('appliedFilter').hidden=!prefs.applied;
  $('rawFilterBox').hidden=prefs.mode!=='raw';$('rawFilterInput').value=prefs.raw;$('rawFilterInput').disabled=s.busy;
  $('filterRules').hidden=prefs.mode!=='columns';$('addFilterRule').hidden=prefs.mode!=='columns';
  $('tableFilterError').hidden=!prefs.error;$('tableFilterError').textContent=prefs.error;
  const rows=$('filterRules');rows.replaceChildren();
  if(prefs.mode!=='columns')return;
  if(!prefs.rules.length)prefs.rules.push(defaultRule(s));
  for(const [idx,rule] of prefs.rules.entries()){
    const row=elt('div',undefined,'filter-row');
    const column=elt('select',undefined,'filter-field');column.setAttribute('aria-label','Kolom '+(idx+1));
    for(const name of s.result.columns)column.add(new Option(name,name));
    if(!s.result.columns.includes(rule.column))rule.column=s.result.columns[0]||'';
    column.value=rule.column;column.disabled=s.busy;
    column.onchange=()=>{rule.column=column.value;};
    const operator=elt('select',undefined,'filter-operator');operator.setAttribute('aria-label','Operator '+(idx+1));
    for(const [id,label] of filterOperators)operator.add(new Option(label,id));
    operator.value=rule.operator;operator.disabled=s.busy;
    const input=elt('input',undefined,'filter-value');input.value=rule.value;input.placeholder='Nilai filter';input.spellcheck=false;
    input.setAttribute('aria-label','Nilai '+(idx+1));input.disabled=s.busy||noFilterValue.has(rule.operator);
    input.hidden=noFilterValue.has(rule.operator);input.oninput=()=>{rule.value=input.value;};
    operator.onchange=()=>{rule.operator=operator.value;input.hidden=input.disabled=noFilterValue.has(rule.operator);};
    const remove=elt('button','−');remove.type='button';remove.disabled=s.busy;remove.setAttribute('aria-label','Hapus kondisi '+(idx+1));
    remove.onclick=()=>{prefs.rules.splice(idx,1);renderTableControls(s);};
    row.append(column,operator,input,remove);rows.append(row);
  }
}
function setFilterError(s,error){
  const prefs=tablePrefs(s);if(!prefs)return;
  prefs.error=error;
  if(active()===s){$('tableFilterError').hidden=!error;$('tableFilterError').textContent=error;if(error)say(error);}
}
function revealFilter(s,force=false){
  if(!tableReady(s))return;
  const prefs=tablePrefs(s);prefs.open=force||!prefs.open;
  renderTableControls(s);
  if(prefs.open)($(prefs.mode==='raw'?'rawFilterInput':'tableFilterMode')).focus();
}
async function reloadTable(s,prefs,filter,page,action,saveLimit=false){
  if(!tableReady(s)||s.busy)return false;
  finishEdit(true,true);
  if(!forgetChanges(s,action))return false;
  const selected=s.selected;
  s.busy=true;prefs.error='';
  if(active()===s){renderTableControls(s);renderModes(s);say('Memuat hasil tabel…');}
  try{
    const r=await api('preview',{id:connectionId(s),schema:selected.schema,name:selected.name,page,...(filter?{filter}:{})});
    if(!sessions.has(s.id)||!objectEqual(s.selected,selected))return;
    prefs.applied=filter;prefs.page={offset:r.pagination?.offset??page.offset,limit:r.pagination?.limit??page.limit};
    if(saveLimit)remember('nusadb.web.table-limit',prefs.page.limit);
    s.result=r;s.cell=null;clearDrafts(s);
    if(active()===s)say(filter?'Filter diterapkan. '+r.rows.length+' baris di halaman ini.':r.detail||'Halaman tabel diperbarui.');
    return true;
  }catch(e){setFilterError(s,e.message);return false;}
  finally{s.busy=false;if(active()===s)renderAll();}
}
$('tableFilterToggle').onclick=()=>revealFilter(active());
$('tableFilterMode').onchange=()=>{const s=active(),p=tablePrefs(s);if(p){p.mode=$('tableFilterMode').value;p.error='';renderTableControls(s);}};
$('rawFilterInput').oninput=()=>{const p=tablePrefs(active());if(p)p.raw=$('rawFilterInput').value;};
$('addFilterRule').onclick=()=>{const s=active(),p=tablePrefs(s);if(!p||p.rules.length>=12)return;p.rules.push(defaultRule(s));renderTableControls(s);$('filterRules').lastElementChild?.querySelector('select')?.focus();};
$('tableFilterForm').onsubmit=e=>{
  e.preventDefault();const s=active(),p=tablePrefs(s);if(!p||s.busy)return;
  let filter;
  if(p.mode==='raw'){
    const sql=p.raw.trim();if(!sql){setFilterError(s,'Isi kondisi SQL atau pilih Bersihkan.');return;}
    filter={mode:'raw',sql};
  }else{
    if(!p.rules.length||p.rules.some(r=>!r.column)){setFilterError(s,'Pilih kolom dan operator untuk setiap kondisi.');return;}
    filter={mode:'columns',rules:p.rules.map(({column,operator,value})=>({column,operator,...(noFilterValue.has(operator)?{}:{value})}))};
  }
  void reloadTable(s,p,filter,{offset:0,limit:p.page.limit},'menerapkan filter');
};
$('clearTableFilter').onclick=async()=>{
  const s=active(),p=tablePrefs(s);if(!p||s.busy)return;
  if((p.applied||p.page.offset!==0)&&!(await reloadTable(s,p,null,{offset:0,limit:p.page.limit},'menghapus filter')))return;
  p.error='';p.raw='';p.rules=[defaultRule(s)];if(active()===s)renderTableControls(s);
};
$('pagePrev').onclick=()=>{const s=active(),p=tablePrefs(s);if(p&&p.page.offset>0)void reloadTable(s,p,p.applied,{offset:Math.max(0,p.page.offset-p.page.limit),limit:p.page.limit},'berpindah halaman');};
$('pageNext').onclick=()=>{const s=active(),p=tablePrefs(s);if(p&&s.result?.pagination?.hasNext)void reloadTable(s,p,p.applied,{offset:p.page.offset+p.page.limit,limit:p.page.limit},'berpindah halaman');};
$('pageLimit').onchange=()=>{const s=active(),p=tablePrefs(s),limit=Number($('pageLimit').value);if(!p||!pageLimits.includes(limit))return;$('pageLimit').value=String(p.page.limit);if(limit!==p.page.limit)void reloadTable(s,p,p.applied,{offset:0,limit},'mengubah jumlah baris',true);};

async function saveChanges(s) {
  finishEdit(true,true);
  if(!s||s.busy||!hasDrafts(s))return;
  if(s.structureOps.length){try{await showDDLPreview(s,true);}catch(e){say(e.message);}return;}
  const selected=s.selected;
  const changes=[...s.changes].filter(([key])=>!s.removed.has(rowFromEditKey(key))).map(([,value])=>value);
  const inserts=s.drafts.map(d=>({values:[...d.values].map(([column,value])=>({column,value}))}));
  const deletes=[...s.removed].map(r=>s.result.rowTokens[r]);
  if(batchRows(s)>BATCH_LIMIT||changes.length+inserts.reduce((n,row)=>n+row.values.length,0)>1000){say('Maksimal 100 baris dan 1.000 nilai dalam satu penyimpanan.');return;}
  s.busy=true;renderModes(s);
  try {
    const r=await api('save',{id:connectionId(s),changes,tableToken:s.result?.tableToken,inserts,deletes});
    clearDrafts(s);s.busy=false;
    if(selected) await selectObject(s,selected,true);
    if(active()===s){
      const summary=[[r.inserted,'ditambah'],[r.updated,'diperbarui'],[r.deleted,'dihapus']].filter(([count])=>count).map(([count,label])=>count+' baris '+label);
      say('Tersimpan: '+summary.join(', ')+'.');
    }
  }catch(e){if(active()===s)say(e.message);}
  finally{s.busy=false;if(active()===s){renderModes(s);renderTabs();}}
}
$('saveChanges').onclick=()=>void saveChanges(active());
if($('undoChanges'))$('undoChanges').onclick=()=>undoDraft(active());
$('revert').onclick=()=>{const s=active();if(!s||s.busy)return;finishEdit(false,false);clearDrafts(s);renderAll();say('Semua perubahan yang belum disimpan dibatalkan.');};
$('dataTab').onclick=()=>{const s=active();if(!s)return;finishEdit(true,false);s.view='data';renderResult();renderTableControls(s);};
$('structureTab').onclick=()=>{const s=active();if(!s)return;finishEdit(true,false);s.view='structure';renderResult();renderTableControls(s);if(s.kind==='pg'&&s.resultType==='preview')void loadStructure(s);};
$('refresh').onclick=()=>{const s=active();if(!s)return;void list(s,false);if(s.selected&&s.resultType==='preview')void selectObject(s,s.selected);if(s.selected&&s.resultType==='function')void selectFunction(s,s.selected);};
$('queryToggle').onclick=()=>{const s=active();if(!s||s.kind!=='pg')return;finishEdit(true,true);s.queryOpen=!s.queryOpen;$('editor').hidden=!s.queryOpen;$('queryToggle').setAttribute('aria-pressed',String(s.queryOpen));if(s.queryOpen)$('sql').focus();};
$('sql').oninput=()=>{if(active())active().sql=$('sql').value;};
async function runQuery(all=false) {
  const s=active();finishEdit(true,true);
  if(!s||s.kind!=='pg'||!s.queryOpen||s.busy||!forgetChanges(s,'menjalankan SQL'))return;
  const area=$('sql');
  const currentSQL=utils?utils.sqlAt(s.sql,area.selectionStart,area.selectionEnd):s.sql.trim();
  const statements=all?(utils?.splitSQL(s.sql).map(x=>x.text)||[]):(area.selectionStart!==area.selectionEnd&&utils?utils.splitSQL(currentSQL).map(x=>x.text):[currentSQL]);
  if(!statements.length||statements.some(sql=>!sql.trim())){say('Masukkan SQL terlebih dahulu.');return;}
  if(statements.length>20){say('Jalankan maksimal 20 statement dalam satu batch.');return;}
  clearDrafts(s);s.busy=true;const seq=++s.seq;say('Menjalankan SQL baca saja…');renderModes(s);
  try{
    const r=await api('queryBatch',{id:connectionId(s),statements});
    if(s.seq!==seq||!sessions.has(s.id))return;
    s.queryResults=r.results.map(x=>x.result||x);s.queryIndex=Math.max(0,s.queryResults.length-1);
    s.result=s.queryResults[s.queryIndex]||null;s.resultType='query';s.view='data';s.cell=null;s.queryResultHidden=false;
    if(active()===s){renderAll();say(r.failure?'Statement '+(r.failure.index+1)+' gagal: '+publicErrorDetail(r.failure.code,r.failure.error):all?r.completed+' statement selesai.':s.result?.detail||'Kueri selesai.');}
  }catch(e){if(active()===s)say(e.message);}
  finally{s.busy=false;if(active()===s){$('refresh').disabled=false;renderModes(s);renderTabs();renderWorkspaceExtras(s);}}
}
$('run').onclick=()=>void runQuery(false);
$('runAllBtn').onclick=()=>void runQuery(true);
function profilesUI(){
  $('profiles').replaceChildren(new Option('Koneksi baru',''));
  profiles.forEach(p=>$('profiles').add(new Option((p.config.label||p.config.host)+' · '+p.config.database,p.id)));
  $('profiles').value=selectedProfile;
  $('saveOnly').textContent=selectedProfile?'Simpan perubahan profil':'Simpan profil';
}
async function loadProfiles(){
  if(profilesLoad)return profilesLoad;
  profilesLoad=(async()=>{
    profiles=await api('profilesList',{});
    const legacy=local(legacyKey,[]);
    if(Array.isArray(legacy)&&legacy.length){
      const pending=[];
      for(const entry of legacy){
        try{await api('saveProfile',{config:entry});}catch{pending.push(entry);}
      }
      remember(legacyKey,pending);
      profiles=await api('profilesList',{});
      if(pending.length) notice($('savedNotice'),'Sebagian profil lama belum dapat dipindahkan. Pengaturan lamanya tetap ada di browser.');
    }
    profilesUI();renderSaved();
  })();
  try{await profilesLoad;}
  finally{profilesLoad=undefined;}
}
const profileMetaKey='nusadb.web.profile-appearance';
const environmentLabels={local:'Lokal',development:'Development',staging:'Staging',production:'Produksi'};
const connectionGroupsOpen=new Map();
const profileGroupsKey='nusadb.web.named-profile-groups', profileRecentKey='nusadb.web.recent-profiles';
let engineChoice='pg',returnToProfiles=false,hubMode='all',prefillGroup='',connectionPurpose='new';
function namedGroups(){return readArr(profileGroupsKey).filter(x=>typeof x==='string'&&x.length>0&&x.length<=60).slice(0,30);}
function groupOptions(){
  return [...new Set([...namedGroups(),...profiles.map(p=>connectionAppearance(p.id).group).filter(Boolean)])];
}
function renderGroupOptions(){
  $('savedGroupSuggestions').replaceChildren(...groupOptions().map(name=>new Option(name,name)));
}
function recordRecentProfile(id){
  if(!id)return;
  const next=[id,...readArr(profileRecentKey).filter(x=>typeof x==='string'&&x!==id)].slice(0,30);
  remember(profileRecentKey,next);
}
function hubModeTo(mode){
  hubMode=mode;
  $('savedAll').setAttribute('aria-pressed',String(mode==='all'));
  $('savedRecent').setAttribute('aria-pressed',String(mode==='recent'));
  $('savedSearch').placeholder=mode==='all'?'Cari koneksi…':'Cari koneksi terakhir…';
  renderSaved();
}
function connectionAppearance(id){
  const all=local(profileMetaKey,{});
  const meta=id&&all&&Object.hasOwn(all,id)?all[id]:null;
  return {group:typeof meta?.group==='string'?meta.group.slice(0,60):'',env:Object.hasOwn(environmentLabels,meta?.env||'')?meta.env:''};
}
function saveConnectionAppearance(id,remove=false){
  if(!/^[\w-]{24}$/.test(id))return;
  const old=local(profileMetaKey,{}),next=Object.assign(Object.create(null),old&&typeof old==='object'&&!Array.isArray(old)?old:{});
  delete next[id];
  if(!remove){
    const group=$('connectionGroup').value.trim().slice(0,60),env=$('connectionEnv').value;
    if(group||Object.hasOwn(environmentLabels,env))next[id]={group,env};
  }
  remember(profileMetaKey,Object.fromEntries(Object.entries(next).slice(-500)));
}
function inferredEnvironment(c){
  return ['localhost','127.0.0.1','::1'].includes(String(c.host||'').toLowerCase())?'local':'';
}
function renderSaved(){
  const list=$('savedList');list.replaceChildren();
  const search=$('savedSearch').value.toLocaleLowerCase('id').trim();
  const words=search.split(/\s+/).filter(Boolean);
  const recent=readArr(profileRecentKey);
  const source=hubMode==='recent'?recent.map(id=>profiles.find(p=>p.id===id)).filter(Boolean):profiles;
  const filtered=source.filter(p=>{
    const c=p.config,a=connectionAppearance(p.id),engine=c.kind==='pg'?'PostgreSQL':'Redis';
    const searchFields=[c.label,c.host,c.database,c.port,engine,a.group,a.env,environmentLabels[a.env]].filter(Boolean).join(' ').toLocaleLowerCase('id');
    return words.every(w=>searchFields.includes(w));
  });
  $('savedCount').textContent=(search?filtered.length+' / ':'')+source.length+' profil';
  const custom=hubMode==='all'?namedGroups().filter(name=>words.every(w=>name.toLocaleLowerCase('id').includes(w))):[];
  if(!source.length&&!custom.length){
    list.append(elt('li',hubMode==='recent'?'Belum ada profil yang baru digunakan.':'Belum ada profil. Klik + untuk membuat koneksi.', 'empty'));return;
  }
  if(!filtered.length&&!custom.length){list.append(elt('li','Tidak ada koneksi yang cocok dengan pencarian.','empty'));return;}
  const groups=new Map(custom.map(name=>[name,[]]));
  for(const p of filtered){
    const {group}=connectionAppearance(p.id),engine=p.config.kind==='pg'?'PostgreSQL':'Redis';
    const name=hubMode==='recent'?'Terakhir dipakai':group||engine;
    if(!groups.has(name))groups.set(name,[]);
    groups.get(name).push(p);
  }
  for(const [group,items] of groups){
    const section=elt('li'),details=elt('details',undefined,'connection-group');
    details.open=!!search||(connectionGroupsOpen.get(group)??true);
    const summary=elt('summary');
    const arrow=elt('span',details.open?'⌄':'›','folder-arrow');arrow.setAttribute('aria-hidden','true');
    const groupMark=elt('span',undefined,'folder-badge');groupMark.setAttribute('aria-hidden','true');groupMark.append(icon('plug'));
    summary.append(arrow,groupMark,elt('span',group),elt('span',String(items.length),'folder-count'));
    summary.onclick=e=>{e.preventDefault();details.open=!details.open;arrow.textContent=details.open?'⌄':'›';if(!search)connectionGroupsOpen.set(group,details.open);};
    const nested=elt('ul',undefined,'saved-group-inner');
    if(!items.length){
      const empty=elt('li',undefined,'saved-entry');
      const add=aButton('Tambah koneksi ke '+group,()=>openEnginePicker(true,group),'profile-open');
      empty.append(add);nested.append(empty);
    }
    for(const p of items){
      const c=p.config,a=connectionAppearance(p.id);
      const item=elt('li',undefined,'saved-entry'),info=elt('span',undefined,'saved-info'),actions=elt('div',undefined,'saved-actions');
      const engine=c.kind==='pg'?'PostgreSQL':'Redis',title=c.label||c.host;
      const badge=elt('span',c.kind==='pg'?'Pg':'Re','engine-mark');badge.dataset.engine=c.kind;badge.title=engine;badge.setAttribute('aria-hidden','true');
      const host=(String(c.port)===(c.kind==='pg'?'5432':'6379'))?c.host:c.host+':'+c.port;
      const subtitle=host+' : '+c.database+(c.ssh?' · SSH':'');
      const environment=a.env||inferredEnvironment(c);
      const titleLine=elt('span',undefined,'profile-title-line');titleLine.append(elt('strong',title));
      if(environment){const chip=elt('span',environmentLabels[environment],'profile-badge');chip.dataset.env=environment;titleLine.append(chip);}
      info.append(titleLine,elt('small',subtitle));info.title=subtitle;
      const use=elt('button',undefined,'profile-open'),edit=elt('button','Edit'),del=elt('button','Hapus','remove');
      use.append(badge,info);
      for(const [b,verb] of [[use,'Gunakan'],[edit,'Edit'],[del,'Hapus']]){b.type='button';b.setAttribute('aria-label',verb+' profil '+title);}
      use.onclick=()=>{ $('savedDialog').close();openConnection(p,false); };
      edit.onclick=()=>{ $('savedDialog').close();openConnection(p,true); };
      del.onclick=async()=>{
        if(!confirm('Hapus profil “'+title+'”? Tindakan ini tidak menutup koneksi aktif.'))return;
        del.disabled=true;
        try{await api('deleteProfile',{id:p.id});saveConnectionAppearance(p.id,true);profiles=profiles.filter(x=>x.id!==p.id);profilesUI();renderSaved();notice($('savedNotice'),'Profil dihapus.',true);}
        catch(e){notice($('savedNotice'),e.message);del.disabled=false;}
      };
      actions.append(edit,del);item.append(use,actions);nested.append(item);
    }
    details.append(summary,nested);section.append(details);list.append(section);
  }
}
async function openSaved(){
  if($('savedDialog').open||$('connection').open||$('databaseDialog').open||$('engineDialog').open)return;
  $('savedSearch').value='';hubModeTo('all');notice($('savedNotice'),'Memuat profil…',true);
  $('savedDialog').showModal();$('savedSearch').focus({preventScroll:true});
  try{await loadProfiles();if($('savedNotice').textContent==='Memuat profil…')notice($('savedNotice'),'');}
  catch(e){notice($('savedNotice'),e.message);}
}
for(const id of ['savedOpen','savedStart'])$(id).onclick=()=>void openSaved();
$('savedClose').onclick=()=>$('savedDialog').close();
$('savedSearch').oninput=renderSaved;
$('savedAll').onclick=()=>hubModeTo('all');
$('savedRecent').onclick=()=>hubModeTo('recent');
$('savedGroup').onclick=()=>{
  utility('Kelompok koneksi baru','profileGroup',body=>{
    const name=elt('input');name.maxLength=60;name.placeholder='Nama kelompok';name.setAttribute('aria-label','Nama kelompok baru');name.className='utility-search';
    const status=elt('p','','notice');
    function add(){
      const value=name.value.trim();
      if(!value){status.textContent='Isi nama kelompok.';return;}
      const groups=namedGroups();
      if(groups.length>=30&&!groups.includes(value)){status.textContent='Maksimal 30 kelompok.';return;}
      if(!groups.includes(value))remember(profileGroupsKey,[...groups,value]);
      $('savedSearch').value='';hubModeTo('all');closeUtility();notice($('savedNotice'),'Kelompok “'+value+'” siap dipakai.',true);
    }
    name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add();}};
    body.append(name,status,aButton('Buat kelompok',add,'primary'));name.focus();
  });
};
function chooseEngine(kind){
  engineChoice=kind==='redis'?'redis':'pg';
  $('enginePg').setAttribute('aria-pressed',String(engineChoice==='pg'));$('engineRedis').setAttribute('aria-pressed',String(engineChoice==='redis'));
}
function filterEngines(){
  const q=$('engineSearch').value.trim().toLocaleLowerCase('id');
  const choices=[['pg','enginePg','postgresql pg sql'],['redis','engineRedis','redis re key value']];
  const visible=choices.filter(([,id,searchable])=>{const show=searchable.includes(q);$(id).hidden=!show;return show;});
  $('engineNoResults').hidden=visible.length>0;$('engineContinue').disabled=!visible.length;
  if(visible.length&&!visible.some(([k])=>k===engineChoice))chooseEngine(visible[0][0]);
  return visible;
}
function openEnginePicker(fromProfiles=false,group=''){
  if(modalBusy||$('connection').open||$('databaseDialog').open||$('engineDialog').open)return;
  if($('savedDialog').open)$('savedDialog').close();
  returnToProfiles=fromProfiles;prefillGroup=group;chooseEngine('pg');$('engineSearch').value='';filterEngines();$('engineDialog').showModal();$('engineSearch').focus({preventScroll:true});
}
function closeEnginePicker(){
  $('engineDialog').close();prefillGroup='';if(returnToProfiles){returnToProfiles=false;void openSaved();}
}
function continueEngine(){
  if($('engineContinue').disabled)return;
  const kind=engineChoice,group=prefillGroup;returnToProfiles=false;prefillGroup='';
  $('engineDialog').close();openConnection(null,false,kind);if(group)$('connectionGroup').value=group;
}
$('savedNew').onclick=()=>openEnginePicker(true);
$('enginePg').onclick=()=>chooseEngine('pg');$('engineRedis').onclick=()=>chooseEngine('redis');
$('enginePg').ondblclick=$('engineRedis').ondblclick=continueEngine;
$('engineSearch').oninput=filterEngines;
$('engineCancel').onclick=closeEnginePicker;$('engineContinue').onclick=continueEngine;
$('engineDialog').addEventListener('cancel',e=>{e.preventDefault();closeEnginePicker();});
$('engineDialog').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target===$('engineSearch')){e.preventDefault();continueEngine();return;}
  if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&e.target!==$('engineSearch')){
    const visible=filterEngines();if(!visible.length)return;
    const at=visible.findIndex(([k])=>k===engineChoice),step=['ArrowLeft','ArrowUp'].includes(e.key)?-1:1;
    const [kind,id]=visible[(at+step+visible.length)%visible.length];
    e.preventDefault();chooseEngine(kind);$(id).focus();
  }
});
function showEngineFields(){
  const redis=$('kind').value==='redis',badge=$('connectionEngineBadge');
  badge.dataset.engine=redis?'redis':'pg';badge.textContent=redis?'Re':'Pg';
  $('connectionEngineName').textContent=redis?'REDIS':'POSTGRESQL';
  const label=redis?'Redis':'PostgreSQL';
  $('connectionTitle').textContent=(connectionPurpose==='edit'?'Edit koneksi ':'Koneksi ')+label;
  $('databaseFieldLabel').firstElementChild.textContent=redis?'Indeks database Redis':'Database';
}
function loadConfig(c={}){
  $('kind').value=c.kind||'pg';$('label').value=c.label||'';$('host').value=c.host||'';$('user').value=c.user||'';
  $('port').value=c.port??(c.kind==='redis'?6379:5432);$('database').value=c.database??(c.kind==='redis'?'0':'postgres');
  $('tls').checked=c.tls!==false;$('ssh').checked=!!c.ssh;$('sshFields').hidden=!c.ssh;
  for(const [id,key,def] of [['sshHost','host',''],['sshPort','port',22],['sshUser','user',''],['fingerprint','fingerprint','']])$(id).value=c.ssh?.[key]??def;
  const appearance=connectionAppearance(selectedProfile);$('connectionGroup').value=appearance.group;$('connectionEnv').value=appearance.env;showEngineFields();renderGroupOptions();paintStatusSwatches();
  clearSecrets();setSSHRequired();
}
function clearSecrets(){for(const i of ['password','sshPassword','passphrase','identity'])$(i).value='';}
function setSSHRequired(){for(const id of ['sshHost','sshPort','sshUser','fingerprint']){$(id).required=$('ssh').checked;$(id).disabled=!$('ssh').checked;}}
function openConnection(p=null,edit=false,kind='pg'){
  if(modalBusy||$('connection').open||$('databaseDialog').open||$('savedDialog').open||$('engineDialog').open)return;
  connectionPurpose=edit?'edit':'new';
  selectedProfile=p?.id||'';profilesUI();$('saveProfile').checked=false;loadConfig(p?.config||{kind});notice($('connectionError'),'');
  $('connection').showModal();$(edit||!p?'label':'password').focus();
  void loadProfiles().catch(e=>{if($('connection').open)notice($('connectionError'),e.message);});
}
for(const i of ['open','railAdd','start'])$(i).onclick=()=>openEnginePicker(false);
$('cancel').onclick=()=>{if(!modalBusy)$('connection').close();};
$('connection').addEventListener('cancel',e=>{if(modalBusy)e.preventDefault();});
$('connection').addEventListener('close',clearSecrets);
$('profiles').onchange=()=>{selectedProfile=$('profiles').value;loadConfig(profiles.find(p=>p.id===selectedProfile)?.config);profilesUI();};
$('kind').onchange=()=> {
  $('database').value=$('kind').value==='pg'?'postgres':'0';$('port').value=$('kind').value==='pg'?'5432':'6379';showEngineFields();
};
function paintStatusSwatches(){for(const b of document.querySelectorAll('.status-swatch'))b.setAttribute('aria-pressed',String(b.dataset.env===$('connectionEnv').value));}
$('connectionEnv').onchange=paintStatusSwatches;
for(const b of document.querySelectorAll('.status-swatch'))b.onclick=()=>{$('connectionEnv').value=b.dataset.env;paintStatusSwatches();};
$('ssh').onchange=()=>{$('sshFields').hidden=!$('ssh').checked;setSSHRequired();};
function baseConfig(){
  const c={kind:$('kind').value,tls:$('tls').checked};
  for(const i of ['label','host','port','user','database']) c[i]=$(i).value.trim();
  if($('ssh').checked)c.ssh={host:$('sshHost').value.trim(),port:$('sshPort').value,user:$('sshUser').value.trim(),fingerprint:$('fingerprint').value.trim()};
  return c;
}
async function saveProfileConfig(config){
  if(profilesLoad) await profilesLoad.catch(()=>{});
  const profile=await api('saveProfile',{...(selectedProfile?{id:selectedProfile}:{}),config});
  profiles=profiles.some(p=>p.id===profile.id)?profiles.map(p=>p.id===profile.id?profile:p):[profile,...profiles];
  saveConnectionAppearance(profile.id);selectedProfile=profile.id;profilesUI();renderSaved();
  return profile;
}
$('saveOnly').onclick=async()=>{
  if(modalBusy||!$('connectionForm').reportValidity())return;
  modalBusy=true;$('test').disabled=$('submit').disabled=$('saveOnly').disabled=true;
  try{await saveProfileConfig(baseConfig());notice($('connectionError'),'Profil tersimpan. Tidak ada koneksi yang dibuka.',true);}
  catch(e){notice($('connectionError'),e.message);}
  finally{modalBusy=false;$('test').disabled=$('submit').disabled=$('saveOnly').disabled=false;}
};
async function connection(test){
  const form=$('connectionForm');if(modalBusy||!form.reportValidity())return;
  modalBusy=true;$('test').disabled=$('submit').disabled=$('saveOnly').disabled=true;
  notice($('connectionError'),test?'Menguji koneksi…':'Menyambungkan…',true);
  try{
    const scrubbed=baseConfig(),c={...scrubbed,password:$('password').value};
    if(c.ssh){
      c.ssh={...c.ssh,password:$('sshPassword').value,passphrase:$('passphrase').value};
      const file=$('identity').files[0];
      if(file){if(file.size>65536)throw Error('File kunci SSH terlalu besar.');c.ssh.privateKey=await file.text();}
    }
    if(test){await api('test',c);notice($('connectionError'),'Tes berhasil. Tidak ada tab koneksi baru yang dibuka.',true);return;}
    const r=await api('connect',c);
    let profileError;
    if($('saveProfile').checked) try{await saveProfileConfig(scrubbed);}catch(e){profileError=e.message;}
    recordRecentProfile(selectedProfile);
    const s=makeSession(r,scrubbed);sessions.set(s.id,s);$('connection').close();switchTo(s);
    say(profileError?'Tersambung, tetapi profil belum tersimpan: '+profileError:'Tersambung ke '+connectionLabel(s)+'.');
  }catch(e){notice($('connectionError'),e.message);}
  finally{modalBusy=false;$('test').disabled=$('submit').disabled=$('saveOnly').disabled=false;}
}
$('connectionForm').onsubmit=e=>{e.preventDefault();void connection(false);};
$('test').onclick=()=>void connection(true);

async function openDatabaseDialog(){
  const s=active();if(!s||dbBusy||$('connection').open||$('databaseDialog').open)return;
  dbParent=s;
  $('databaseName').value='';$('databaseName').placeholder=s.kind==='redis'?'Mis. 1':'Mis. analytics';
  $('databasePick').replaceChildren(new Option('Masukkan sendiri',''));$('databasePickLabel').hidden=s.kind==='redis';
  notice($('databaseError'),'');$('databaseDialog').showModal();$('databaseName').focus();
  if(s.kind==='redis'){notice($('databaseError'),'Masukkan indeks Redis, misalnya 1.',true);return;}
  try{
    const options=await api('databases',{id:connectionId(s)});
    if(dbParent!==s||!$('databaseDialog').open)return;
    for(const name of options)if(String(name)!==s.database)$('databasePick').add(new Option(name,name));
  }catch(e){if(dbParent===s&&$('databaseDialog').open)notice($('databaseError'),'Daftar database tidak tersedia. Anda masih bisa memasukkan namanya.',true);}
}
for(const i of ['addDb','sideAdd'])$(i).onclick=()=>void openDatabaseDialog();
$('databaseCancel').onclick=()=>{if(!dbBusy)$('databaseDialog').close();};
$('databaseDialog').addEventListener('cancel',e=>{if(dbBusy)e.preventDefault();});
$('databasePick').onchange=()=>{$('databaseName').value=$('databasePick').value;};
$('databaseForm').onsubmit=async e=>{
  e.preventDefault();const s=dbParent;if(!s||dbBusy)return;
  const name=$('databaseName').value.trim();if(!name)return;
  dbBusy=true;$('databaseSubmit').disabled=true;
  try{
    const r=await api('addDatabase',{id:connectionId(s),database:name});
    const next=makeSession(r,{...s.profileConfig,database:name});sessions.set(next.id,next);$('databaseDialog').close();switchTo(next);say('Database '+name+' dibuka di tab baru.');
  }catch(err){notice($('databaseError'),err.message);}
  finally{dbBusy=false;$('databaseSubmit').disabled=false;}
};

window.addEventListener('pagehide',e=>{
  if(e.persisted)return;
  for(const id of new Set([...sessions.values()].map(connectionId))) void fetch('/api',{method:'POST',headers:{'content-type':'application/json','x-nusa-token':token},body:JSON.stringify({action:'disconnect',payload:{id}}),keepalive:true}).catch(()=>{});
});
window.addEventListener('beforeunload',e=>{if(!editing&&![...sessions.values()].some(hasDrafts))return;e.preventDefault();e.returnValue='';});

let utilityMode='', utilityCleanup=null, sidebarOff=local('nusadb.web.sidebar-hidden',false);
const workspaceSplits=new Map();
function utility(title,mode,content) {
  utilityCleanup?.();utilityCleanup=null;utilityMode=mode;
  $('utilityHeading').textContent=title;$('utilityBody').replaceChildren();
  if(!$('utilityDialog').open)$('utilityDialog').showModal();
  content($('utilityBody'));
}
$('utilityClose').onclick=()=>$('utilityDialog').close();
$('utilityDialog').addEventListener('close',()=>{if($('utilityDialog').open)return;utilityCleanup?.();utilityCleanup=null;utilityMode='';});
function closeUtility(){if($('utilityDialog').open)$('utilityDialog').close();}
function aButton(text,fn,cls){const b=elt('button',text,cls);b.type='button';b.onclick=()=>void safely(fn);return b;}
async function safely(fn){try{await fn();}catch(err){say(err.message||'Perintah gagal.');}}
function downloadText(name,type,text) {
  const url=URL.createObjectURL(new Blob([text],{type})),a=elt('a');
  a.href=url;a.download=name.replace(/[^a-zA-Z0-9._-]/g,'_');document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
async function clipboardWrite(text){
  if(!navigator.clipboard?.writeText)throw Error('Clipboard belum tersedia di browser ini.');
  await navigator.clipboard.writeText(text);say('Disalin ke clipboard.');
}
function textPanel(title,text,mode='text',extras) {
  utility(title,mode,body=>{
    if(extras)body.append(extras);
    const pre=elt('pre',text,'utility-pre');pre.tabIndex=0;
    body.append(pre,aButton('Salin teks',()=>clipboardWrite(text)));
  });
}
function renderWorkspaceExtras(s) {
  const workspaceSplit=s?workspaceSplits.get(connectionId(s)):null;
  $('appgrid').classList.toggle('sidebar-hidden',sidebarOff);
  document.querySelector('.sidebar').hidden=sidebarOff;
  $('resultDeck').hidden=!!s?.queryResultHidden&&!workspaceSplit;
  $('result').hidden=!!s?.queryResultHidden;
  $('work').classList.toggle('query-only',!!s?.queryResultHidden);
  const switcher=$('queryResultsSwitcher');
  switcher.hidden=!(s?.queryResults.length>1);
  if(!switcher.hidden){
    switcher.replaceChildren(...s.queryResults.map((_,i)=>new Option('Hasil '+(i+1),String(i))));
    switcher.value=String(s.queryIndex);
  }
  const split=$('splitView');split.hidden=!workspaceSplit;
  split.replaceChildren();
  if(workspaceSplit){
    const header=elt('header');header.append(elt('strong',workspaceSplit.title),aButton('Tutup',()=>{workspaceSplits.delete(connectionId(s));renderWorkspaceExtras(active());}));split.append(header);
    split.append(elt('p','Cuplikan baca saja · '+workspaceSplit.rows.length+' baris','muted'));
    const table=elt('table'),h=table.createTHead().insertRow(),body=table.createTBody();
    for(const c of workspaceSplit.columns)h.append(elt('th',c));
    for(const row of workspaceSplit.rows){const tr=body.insertRow();for(const c of row)tr.append(elt('td',c??'NULL'));}
    split.append(table);
  }
}
$('queryResultsSwitcher').onchange=()=>{
  const s=active();if(!s||s.resultType!=='query')return;
  s.queryIndex=Number($('queryResultsSwitcher').value);s.result=s.queryResults[s.queryIndex];renderResult();renderDetails();
};
function newView(asSQL) {
  const previous=active();
  if(!previous){void openSaved();return;}
  if(previous.closing)throw Error('Koneksi sedang ditutup.');
  if(asSQL&&previous.kind!=='pg')throw Error('Editor SQL hanya untuk PostgreSQL.');
  switchTo(newConnectionTab(previous,asSQL));
  if(asSQL)$('sql').focus();
}
function moveTab(offset) {
  const list=tabsFor();
  if(list.length<2)return;
  const at=list.findIndex(x=>x.id===current);
  switchTo(list[(at+offset+list.length)%list.length]);
}
function selectTab(number) {const s=tabsFor()[number-1];if(s)switchTo(s);}
function toggleSidebar(){sidebarOff=!sidebarOff;remember('nusadb.web.sidebar-hidden',sidebarOff);renderWorkspaceExtras(active());}
function toggleResults(){
  const s=active();if(!s?.queryOpen)return;
  s.queryResultHidden=!s.queryResultHidden;renderWorkspaceExtras(s);if(s.queryResultHidden)$('sql').focus();
}
function splitRight(){
  const s=active();if(!s)return;
  const id=connectionId(s);
  if(workspaceSplits.has(id)){workspaceSplits.delete(id);renderWorkspaceExtras(s);return;}
  if(!s.result)throw Error('Buka tabel atau hasil SQL dulu untuk membuat panel pembanding.');
  workspaceSplits.set(id,{title:s.selected?objectName(s.selected):'Hasil SQL',columns:s.result.columns.slice(),rows:s.result.rows.slice(0,100).map(r=>r.slice())});
  renderWorkspaceExtras(s);
}
function chooseConnection(){
  const choices=[];
  for(const [id,views] of connectionGroups()){
    const s=recentlyFocused(views);
    choices.push({title:connectionLabel(s),detail:(s.kind==='pg'?'PostgreSQL':'Redis')+' · '+views.length+' tab',run:()=>switchConnection(id)});
  }
  choices.push({title:'Buka daftar koneksi tersimpan',run:()=>openSaved()},{title:'Koneksi baru',run:()=>openEnginePicker(false)});
  picker('Pilih koneksi',choices);
}
function picker(title,choices,queryText=''){
  let update;
  utility(title,'picker',body=>{
    const input=elt('input',undefined,'utility-search');input.placeholder=queryText||'Cari…';input.setAttribute('aria-label',queryText||'Cari pilihan');
    const list=elt('div',undefined,'utility-options');let filtered=[],selected=0;body.append(input,list);
    const run=item=>{if(!item)return;closeUtility();void safely(item.run);};
    const render=()=>{
      const words=input.value.toLocaleLowerCase('id').trim().split(/\s+/).filter(Boolean);
      filtered=choices.filter(c=>words.every(w=>(c.title+' '+(c.detail||'')).toLocaleLowerCase('id').includes(w))).slice(0,300);
      selected=Math.max(0,Math.min(selected,filtered.length-1));list.replaceChildren();
      filtered.forEach((item,i)=>{
        const b=elt('button',undefined,'utility-option');b.type='button';b.dataset.selected=String(i===selected);
        const s=elt('span',item.title);if(item.detail)s.append(elt('small',item.detail));b.append(s);
        if(item.key)b.append(elt('kbd',item.key));
        b.onclick=()=>run(item);list.append(b);
      });
      if(!filtered.length)list.append(elt('p','Tidak ada hasil.','empty'));
      list.children[selected]?.scrollIntoView({block:'nearest'});
    };
    input.oninput=()=>{selected=0;render();};
    input.onkeydown=e=>{
      if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();selected+=e.key==='ArrowUp'?-1:1;render();}
      else if(e.key==='Enter'){e.preventDefault();run(filtered[selected]);}
    };render();input.focus();update=()=>{if($('utilityBody').contains(input)&&$('utilityDialog').open)render();};
  });
  return update;
}
function openAnything(commandsOnly=false){
  const s=active(),items=[];
  if(s&&!commandsOnly){
    for(const obj of s.items)items.push({title:objectName(obj),detail:s.kind==='pg'?'Tabel / view':'Key Redis',run:()=>openBrowserObject(s,obj,false)});
    for(const fn of s.functions)items.push({title:objectName(fn)+'('+fn.signature+')',detail:'Function PostgreSQL',run:()=>openBrowserObject(s,fn,true)});
  }
  const commandItems=keyCommands.filter(cmd=>cmd.ready?.()!==false).map(cmd=>({title:cmd.label,detail:cmd.group,key:showChord(getChord(cmd)),run:cmd.run}));
  const start=items.length;
  items.push(...commandItems);
  const update=picker(commandsOnly?'Perintah TableFree':'Open Anything',items,commandsOnly?'Cari perintah…':'Cari tabel, fungsi, database, atau perintah…');
  if(s?.kind==='pg'&&!commandsOnly){
    void api('databases',{id:connectionId(s)}).then(known=>{
      if(active()!==s)return;
      const entries=known.slice(0,200).filter(name=>String(name)!==s.database)
        .map(name=>({title:String(name),detail:'Buka database di tab baru',run:()=>openDatabaseNamed(s,name)}));
      items.splice(start,0,...entries);update?.();
    }).catch(()=>{});
  }
}
async function openDatabaseNamed(s,name){
  const result=await api('addDatabase',{id:connectionId(s),database:String(name)});
  const next=makeSession(result,{...s.profileConfig,database:String(name)});
  sessions.set(next.id,next);switchTo(next);say('Database '+name+' dibuka.');
}

function selectSQLChange(transform,expandLine=false){
  const s=active();if(!s?.queryOpen||s.busy)return;
  const a=$('sql'),src=a.value;
  let start=a.selectionStart,end=a.selectionEnd;
  if(expandLine){
    start=src.lastIndexOf('\n',Math.max(0,start)-1)+1;
    const next=src.indexOf('\n',end===start?end:Math.max(start,end-1));end=next<0?src.length:next;
  }else if(start===end) {
    const scope=utils?.splitSQL(src).find(x=>x.start<=start&&x.end>=start);
    if(scope){start=scope.start;end=scope.end;}else{start=0;end=src.length;}
  }
  const selection=src.slice(start,end),replaced=transform(selection);
  a.setRangeText(replaced,start,end,'select');s.sql=a.value;a.focus();
}
function openSQLFind(replace){
  const s=active();if(!s?.queryOpen)return;
  utility(replace?'Cari dan ganti di SQL':'Cari teks di SQL','sqlfind',body=>{
    const fields=elt('div',undefined,'utility-fields');
    const find=elt('input');find.setAttribute('aria-label','Teks SQL yang dicari');
    const label=elt('label','Cari teks');label.append(find);fields.append(label);
    const a=$('sql');if(a.selectionEnd>a.selectionStart)find.value=a.value.slice(a.selectionStart,a.selectionEnd);
    const next=elt('input');next.setAttribute('aria-label','Teks pengganti');
    if(replace){const l=elt('label','Ganti dengan');l.append(next);fields.append(l);}
    const status=elt('p','', 'muted');status.setAttribute('role','status');
    let cursor=a.selectionEnd;const ranges=[];
    function highlight(){
      if(!find.value)return status.textContent='Isi teks yang dicari.';
      const src=a.value;
      let at=src.indexOf(find.value,cursor);if(at<0)at=src.indexOf(find.value);
      if(at<0)return status.textContent='Tidak ditemukan.';
      const end=at+find.value.length;cursor=end;ranges[0]=at;ranges[1]=end;a.setSelectionRange(at,end);
      status.textContent='Ditemukan pada karakter '+(at+1)+'.';return at;
    }
    const controls=elt('div',undefined,'utility-controls');
    controls.append(aButton('Cari berikutnya',highlight),aButton('Tampilkan pilihan di editor',()=>{const match=ranges.length?ranges:null;closeUtility();a.focus();if(match)a.setSelectionRange(...match);}));
    if(replace) controls.append(aButton('Ganti satu',()=>{
      if(active()!==s||!find.value)return;
      const match=ranges.length&&a.value.slice(ranges[0],ranges[1])===find.value?ranges[0]:highlight();
      if(typeof match!=='number')return;
      a.setRangeText(next.value,match,match+find.value.length,'select');
      cursor=match+next.value.length;ranges.length=0;s.sql=a.value;status.textContent='Satu kemunculan diganti.';
    }),aButton('Ganti semua',()=>{
      if(active()!==s||!find.value)return;
      const source=a.value, parts=source.split(find.value);
      if(parts.length<2){status.textContent='Tidak ditemukan.';return;}
      a.value=parts.join(next.value);s.sql=a.value;ranges.length=0;cursor=0;status.textContent=(parts.length-1)+' kemunculan diganti.';
    }));
    find.oninput=()=>{cursor=0;ranges.length=0;};find.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();highlight();}};
    body.append(fields,controls,status);find.focus();find.select();
  });
}
function saveSQLFile(){
  const s=active();if(!s?.queryOpen||!s.sql.trim())throw Error('Belum ada skrip SQL untuk disimpan.');
  downloadText(s.database+'-query.sql','text/plain;charset=utf-8',s.sql);say('Skrip SQL diunduh.');
}
function currentPayload(s) {
  return {id:connectionId(s),tableToken:s.result?.tableToken,
    changes:[...s.changes].filter(([key])=>!s.removed.has(rowFromEditKey(key))).map(([,value])=>value),
    inserts:s.drafts.map(d=>({values:[...d.values].map(([column,value])=>({column,value}))})),
    deletes:[...s.removed].map(r=>s.result.rowTokens[r])};
}
async function previewSQL(){
  const s=active();finishEdit(true,true);
  if(!hasDrafts(s)||s.busy)throw Error('Belum ada perubahan draf untuk dipratinjau.');
  if(s.structureOps.length){await showDDLPreview(s,false);return;}
  const result=await api('previewChanges',currentPayload(s));
  if(active()!==s)return;
  const lines=result.statements.map((entry,i)=>
    '-- '+(i+1)+'\n'+entry.sql+(entry.values.length?'\n-- Parameter: '+JSON.stringify(entry.values):'')
  );
  textPanel('Pratinjau perubahan SQL',lines.join('\n\n'),'preview',elt('p','Ini hanya pratinjau. Parameter ditampilkan terpisah dan tidak ada SQL yang dijalankan.','muted'));
}
function discardPending(){
  const s=active();if(!s||s.busy)return;
  finishEdit(true,true);
  if(!hasDrafts(s)||!confirm('Buang semua perubahan draf pada tabel ini?'))return;
  clearDrafts(s);renderAll();say('Semua perubahan draf dibuang.');
}
async function exportData(){
  const s=active();if(!tableReady(s))return;
  const selected=s.selected, prefs=tablePrefs(s);
  say('Menyiapkan ekspor CSV tanpa draf yang belum disimpan…');
  const data=await api('exportTable',{id:connectionId(s),schema:selected.schema,name:selected.name,filter:prefs?.applied});
  downloadText(objectName(selected)+'.csv','text/csv;charset=utf-8','\ufeff'+utils.exportCSV(data.columns,data.rows));
  say(data.rows.length+' baris diekspor.'+(data.truncated?' Hasil dibatasi sesuai ukuran maksimum.':''));
}
function openJobs(){
  utility('Process List · TableFree','jobs',body=>{
    body.append(elt('p','Hanya kueri SQL dari halaman TableFree ini. Membatalkan kueri tidak menutup tab database.','muted'));
    const list=elt('div',undefined,'utility-options'),state=elt('p','','muted');
    let updating=false;
    const refresh=async()=>{
      if(updating||utilityMode!=='jobs'||!$('utilityDialog').open)return;
      updating=true;
      try{
        const {items}=await api('processes',{});
        if(utilityMode!=='jobs'||!$('utilityDialog').open)return;
        list.replaceChildren();
        if(!items.length)list.append(elt('p','Tidak ada kueri TableFree yang berjalan.','empty'));
        for(const item of items){
          const label=[...sessions.values()].find(s=>connectionId(s)===item.connectionId);
          const row=elt('div',undefined,'keymap-row');row.append(elt('span',(label?connectionLabel(label):'Kueri lokal')+' · '+(item.state==='cancelling'?'sedang dibatalkan':'berjalan')));
          const b=aButton('Batalkan kueri',async()=>{b.disabled=true;await api('cancelQuery',{queryId:item.id});state.textContent='Pembatalan diminta.';});
          b.disabled=item.state==='cancelling';row.append(b);list.append(row);
        }
      }catch(e){state.textContent=e.message;}finally{updating=false;}
    };
    body.append(list,state,aButton('Muat ulang daftar',refresh));void refresh();
    const interval=setInterval(()=>void refresh(),1500);utilityCleanup=()=>clearInterval(interval);
  });
}
function chosenRows(s){
  const indexes=[...s.selectedRows];
  return indexes.filter(i=>s.result?.rows[i]&&!s.removed.has(i)).sort((a,b)=>a-b);
}
function addDraftCopies(s,rows,description){
  finishEdit(true,true);
  if(!canAdd(s)||s.busy||!rows.length)return;
  if(batchRows(s)+rows.length>BATCH_LIMIT)throw Error('Maksimal 100 baris per penyimpanan.');
  captureDraft(s,description);
  for(const values of rows)s.drafts.push({id:newId(),values});
  renderAll();$('result').scrollTop=0;say(rows.length+' baris ditambahkan sebagai draf.');
}
function duplicateRows(){
  const s=active();if(!canAdd(s)||s.busy)return;
  const chosen=chosenRows(s);
  if(!chosen.length)throw Error('Pilih baris yang mau diduplikat.');
  const rows=chosen.map(r=>new Map(s.result.columns.flatMap((_,i)=>
    s.result.insertColumns?.[i]===true&&!s.result.primaryKeyColumns?.[i]?[[i,display(s,r,i)]]:[])));
  addDraftCopies(s,rows,'duplikasi '+rows.length+' baris');say(rows.length+' baris diduplikat sebagai draf. Isi ulang primary key manual jika diperlukan.');
}
function selectionCell(s){
  if(!s?.result||s.resultType!=='preview')return null;
  if(s.draftCell){
    const d=s.drafts.find(x=>x.id===s.draftCell.id),c=s.draftCell.c;
    if(d&&Number.isInteger(c))return {draft:d,c,value:d.values.get(c)};
  }
  if(s.cell&&s.result.rows[s.cell.r])return {...s.cell,value:display(s,s.cell.r,s.cell.c)};
  return null;
}
async function copyGrid(cells){
  const s=active();finishEdit(true,true);
  if(!s?.result||s.resultType!=='preview')return;
  if(cells){const cell=selectionCell(s);if(!cell)throw Error('Pilih sel yang mau disalin.');await clipboardWrite(String(cell.value??''));return;}
  const chosen=chosenRows(s);if(!chosen.length)throw Error('Klik baris yang mau disalin. Gunakan ⌘/Ctrl atau Shift untuk memilih lebih dari satu.');
  await clipboardWrite(utils.encodeTSV(chosen.map(r=>s.result.columns.map((_,c)=>display(s,r,c)))));
}
function mutateCellValue(s,cell,value,label) {
  if(!cell||!tableReady(s)||s.busy)throw Error('Pilih sel yang bisa diedit.');
  if(cell.draft){
    if(!s.result.insertColumns?.[cell.c])throw Error('Kolom ini tidak dapat diisi.');
    if(cell.value===value)return;
    captureDraft(s,label);
    if(value===undefined)cell.draft.values.delete(cell.c);else cell.draft.values.set(cell.c,value);
  }else{
    if(value===undefined||!editable(s,cell.r,cell.c))throw Error('Sel ini tidak dapat diubah dengan nilai tersebut.');
    if(cell.value===value)return;
    const key=editKey(cell.r,cell.c),original=s.result.rows[cell.r][cell.c];
    if(value!==original&&![...s.changes.keys()].some(k=>rowFromEditKey(k)===cell.r)&&batchRows(s)>=BATCH_LIMIT)throw Error('Maksimal 100 baris per penyimpanan.');
    captureDraft(s,label);
    if(value===original)s.changes.delete(key);else s.changes.set(key,{rowToken:s.result.rowTokens[cell.r],column:cell.c,value});
  }
  renderAll();say('Nilai diubah sebagai draf. Tekan ⌘S untuk menyimpan.');
}
function pasteText(s,text,cellOnly){
  if(active()!==s||!tableReady(s)||s.busy)return;
  if(cellOnly){mutateCellValue(s,selectionCell(s),text,'tempel nilai sel');return;}
  if(!canAdd(s))throw Error('Tabel ini tidak mengizinkan penambahan baris.');
  const parsed=utils.parseTSV(text);
  const insertable=s.result.columns.map((_,i)=>i).filter(i=>s.result.insertColumns?.[i]);
  const rows=parsed.map(row=>{
    const aligned=row.length===s.result.columns.length;
    if(!aligned&&row.length>insertable.length)throw Error('Jumlah kolom tempelan tidak cocok dengan tabel.');
    return new Map(row.flatMap((value,i)=>{
      const col=aligned?i:insertable[i];return s.result.insertColumns?.[col]?[[col,value]]:[];
    }));
  });
  addDraftCopies(s,rows,'tempel '+rows.length+' baris');
}
async function pasteGrid(cellOnly){
  const s=active();if(!tableReady(s))return;
  let text;
  try {text=await navigator.clipboard.readText();}
  catch{
    utility(cellOnly?'Tempel ke sel':'Tempel baris TSV','paste',body=>{
      const fields=elt('div',undefined,'utility-fields'),area=elt('textarea'),label=elt('label','Tempel dari clipboard di sini');
      label.append(area);fields.append(label);
      const apply=aButton('Masukkan sebagai draf',()=>{pasteText(s,area.value,cellOnly);closeUtility();},'primary');
      body.append(fields,apply);area.focus();
    });return;
  }
  pasteText(s,text,cellOnly);
}
function markChosenRows(){
  const s=active();if(!tableReady(s)||s.busy)return;
  renderModes(s);
  if(!$('markRowsForDelete').disabled)$('markRowsForDelete').click();
}
function quickLook(){
  const s=active(),cell=selectionCell(s);if(!cell)throw Error('Pilih sel yang ingin dilihat.');
  textPanel('Quick Look · '+s.result.columns[cell.c],cell.value===undefined?'DEFAULT':cell.value===null?'NULL':String(cell.value));
}
function quickValue(){
  const s=active(),cell=selectionCell(s);if(!cell)throw Error('Pilih sel yang ingin diubah.');
  utility('Set Value · '+s.result.columns[cell.c],'value',body=>{
    const a=elt('input');a.value=cell.value??'';a.setAttribute('aria-label','Nilai sel');a.className='utility-search';
    const controls=elt('div',undefined,'utility-controls');
    const apply=value=>{mutateCellValue(s,cell,value,'set nilai sel');closeUtility();};
    controls.append(aButton('Set NULL',()=>apply(null)),aButton('Set EMPTY',()=>apply('')));
    if(cell.draft)controls.append(aButton('Set DEFAULT',()=>apply(undefined)));
    controls.append(aButton('Terapkan nilai',()=>apply(a.value),'primary'));body.append(a,controls);a.focus();a.select();
  });
}
function tableDetails(){
  const s=active();if(!tableReady(s)||!s.cell)return;
  s.rowDetailOpen=!s.rowDetailOpen;showInspector=s.rowDetailOpen;inspectorLayout();renderDetails();
}
function chooseColumns(){
  const s=active();if(!tableReady(s))return;
  utility('Kolom yang ditampilkan','columns',body=>{
    const list=elt('div',undefined,'utility-options');
    for(const name of s.result.columns){
      const l=elt('label',undefined,'keymap-row'),check=elt('input');check.type='checkbox';check.checked=!s.hiddenColumns.has(name);
      check.onchange=()=>{
        if(!check.checked&&s.result.columns.length-s.hiddenColumns.size<=1){check.checked=true;say('Sisakan minimal satu kolom.');return;}
        if(check.checked)s.hiddenColumns.delete(name);else s.hiddenColumns.add(name);renderResult();
      };l.append(elt('span',name),check);list.append(l);
    }
    body.append(list,aButton('Tampilkan semua',()=>{s.hiddenColumns.clear();renderResult();chooseColumns();}));
  });
}
function focusGrid(r,c){
  const td=$('result').querySelector('td[data-r="'+r+'"][data-c="'+c+'"]');
  if(!td)return false;td.focus();td.click();td.scrollIntoView({block:'nearest',inline:'nearest'});return true;
}
function jumpEdge(last){
  const s=active();if(!tableReady(s)||!s.result.rows.length)return;
  const c=s.result.columns.findIndex(name=>!s.hiddenColumns.has(name));
  const r=last?s.result.rows.length-1:0;focusGrid(r,s.cell?.c??c)||focusGrid(r,c);
}
function jumpDialog(){
  const s=active();if(!tableReady(s))return;
  utility('Lompat di halaman ini','jump',body=>{
    const input=elt('input');input.placeholder='Nomor baris, nama kolom, atau nilai';input.className='utility-search';input.setAttribute('aria-label','Tujuan lompat');
    const go=()=>{
      const q=input.value.trim(),visible=s.result.columns.map((name,i)=>({name,i})).filter(x=>!s.hiddenColumns.has(x.name));
      if(!q)return;
      let row=s.cell?.r||0,col=visible[0]?.i;
      if(/^\d+$/.test(q))row=Number(q)-1-(s.result.pagination?.offset||0);
      else{
        const name=visible.find(c=>c.name.toLowerCase()===q.toLowerCase());
        if(name)col=name.i;
        else{
          const i=s.result.rows.findIndex((_,r)=>visible.some(c=>String(display(s,r,c.i)??'').toLowerCase().includes(q.toLowerCase())));
          if(i<0){say('Nilai tidak ditemukan di halaman ini.');return;}
          row=i;col=visible.find(c=>String(display(s,row,c.i)??'').toLowerCase().includes(q.toLowerCase())).i;
        }
      }
      if(row<0||row>=s.result.rows.length){say('Nomor baris tidak ada di halaman ini.');return;}
      closeUtility();focusGrid(row,col);
    };
    input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();go();}};
    body.append(input,aButton('Lompat',go,'primary'));input.focus();
  });
}

const GROUP={workspace:'Workspace & koneksi',sql:'Editor SQL',table:'Data tabel',nav:'Navigasi & panel'};
const commandsById=new Map();
const keyCommands=[];
function key(id,label,group,chord,run,scope='global',ready){
  const v={id,label,group:GROUP[group],chord,run,scope,ready};keyCommands.push(v);commandsById.set(id,v);return v;
}
const hasTab=()=>!!active(), hasGrid=()=>!!tableReady(active()), hasSQL=()=>!!active()?.queryOpen;
key('anything','Open Anything','workspace','Meta+P',()=>openAnything(false));
key('commands','Buka daftar perintah','workspace','Meta+Shift+Space',()=>openAnything(true));
key('connections','Daftar koneksi tersimpan','workspace','Meta+N',openSaved);
key('database','Pilih database','workspace','Meta+K',openDatabaseDialog,'global',hasTab);
key('switch-connection','Pilih koneksi','workspace','Meta+Shift+K',chooseConnection);
key('sql-tab','Tab editor SQL baru','workspace','Meta+E',()=>newView(true));
key('new-tab','Tab workspace baru','workspace','Meta+T',()=>newView(false));
key('close-tab','Tutup tab saat ini','workspace','Meta+W',()=>{if(active())void closeConnection(active());},'global',hasTab);
key('save','Simpan / commit draf','workspace','Meta+S',()=>saveChanges(active()),'global',()=>hasDrafts(active())||!!editing);
key('sql-preview','Pratinjau SQL perubahan','workspace','Meta+Shift+P',previewSQL,'global',()=>hasDrafts(active())||!!editing);
key('discard','Buang semua draf','workspace','Meta+Shift+Delete',discardPending,'global',()=>hasDrafts(active())||!!editing);
key('undo','Urungkan tindakan draf','workspace','Meta+Z',()=>undoDraft(active()),'grid',()=>!!(active()?.undoHistory.length||active()?.structureHistory.length));
key('reload','Muat ulang workspace','workspace','Meta+R',()=>$('refresh').click(),'global',hasTab);
key('export','Ekspor tabel PostgreSQL ke CSV','workspace','Meta+Shift+E',exportData,'global',hasGrid);
key('optional-space','Open Anything dengan ⌘Space (opsional)','workspace','Meta+Space',()=>openAnything(false),'global',()=>$('spaceshortcut').checked);
key('run','Jalankan statement atau teks pilihan','sql','Meta+Enter',()=>runQuery(false),'sql',hasSQL);
key('run-all','Jalankan semua statement','sql','Meta+Shift+Enter',()=>runQuery(true),'sql',hasSQL);
key('jobs','Process List TableFree','sql','Meta+Period',openJobs);
key('format','Rapikan SQL pilihan atau statement','sql','Meta+I',()=>selectSQLChange(src=>utils.transformSQL(src,'format')),'sql',hasSQL);
key('compact','Padatkan SQL pilihan atau statement','sql','Meta+Shift+I',()=>selectSQLChange(src=>utils.transformSQL(src,'compact')),'sql',hasSQL);
key('line-comment','Tambah/hapus komentar baris','sql','Meta+Slash',()=>selectSQLChange(src=>utils.toggleSQLComment(src,'line'),true),'sql',hasSQL);
key('block-comment','Tambah/hapus komentar blok','sql','Meta+Alt+Slash',()=>selectSQLChange(src=>utils.toggleSQLComment(src,'block')),'sql',hasSQL);
key('find-sql','Cari teks di editor SQL','sql','Meta+F',()=>openSQLFind(false),'sql',hasSQL);
key('replace-sql','Cari dan ganti di editor SQL','sql','Meta+Alt+F',()=>openSQLFind(true),'sql',hasSQL);
key('download-sql','Unduh skrip SQL','sql','Meta+Shift+S',saveSQLFile,'sql',hasSQL);
key('add-rows','Tambah baris baru','table','Meta+I',()=>$('addRows').click(),'table',()=>canAdd(active()));
key('duplicate','Duplikat baris sebagai draf','table','Meta+D',duplicateRows,'table',()=>canAdd(active()));
key('copy-rows','Salin baris terpilih','table','Meta+C',()=>copyGrid(false),'table',hasGrid);
key('copy-cell','Salin sel terpilih','table','Meta+Shift+C',()=>copyGrid(true),'table',hasGrid);
key('paste-rows','Tempel baris TSV sebagai draf','table','Meta+V',()=>pasteGrid(false),'table',()=>canAdd(active()));
key('paste-cell','Tempel nilai ke sel','table','Meta+Shift+V',()=>pasteGrid(true),'table',hasGrid);
key('delete-rows','Tandai baris terpilih untuk dihapus','table','Delete',markChosenRows,'table',hasGrid);
function openPickedEditor(){
  const s=active(),sel=selectionCell(s);if(!sel)return false;
  if(sel.draft){
    const cell=$('result').querySelector('td[data-draft-id="'+sel.draft.id+'"][data-draft-column="'+sel.c+'"]');
    if(cell&&s.result.insertColumns?.[sel.c]){editDraft(s,sel.draft,sel.c,cell);return true;}return false;
  }
  if(!editable(s,sel.r,sel.c))return false;editStarts(s,sel.r,sel.c);return true;
}
key('edit-enter','Edit sel terpilih','table','Enter',openPickedEditor,'table',()=>!!selectionCell(active())&&hasGrid());
key('edit-tab','Edit sel terpilih via Tab','table','Tab',openPickedEditor,'table',()=>!!selectionCell(active())&&hasGrid());
key('row-detail','Buka / tutup detail baris','table','Space',tableDetails,'table',()=>!!active()?.cell&&hasGrid());
key('quicklook','Quick Look nilai sel','table','Meta+Enter',quickLook,'table',()=>!!selectionCell(active())&&hasGrid());
key('set-value','Set Value: isi, NULL, atau DEFAULT','table','Alt+Enter',quickValue,'table',()=>!!selectionCell(active())&&hasGrid());
const hasTableSurface=()=>{const s=active();return s?.kind==='pg'&&s.resultType==='preview'&&s.selected&&s.result;};
key('filter','Tampilkan panel filter tabel','table','Meta+F',()=>{
  const s=active();if(!hasTableSurface())return;
  if(s.view!=='data'){s.view='data';renderResult();}
  revealFilter(s,true);
},'table',hasTableSurface);
key('columns','Pilih kolom yang ditampilkan','table','Meta+Alt+F',chooseColumns,'table',hasGrid);
key('first-row','Lompat ke baris pertama di halaman','table','Meta+ArrowUp',()=>jumpEdge(false),'table',hasGrid);
key('last-row','Lompat ke baris terakhir di halaman','table','Meta+ArrowDown',()=>jumpEdge(true),'table',hasGrid);
key('previous-page','Halaman tabel sebelumnya','table','Meta+ArrowLeft',()=>$('pagePrev').click(),'table',hasGrid);
key('next-page','Halaman tabel berikutnya','table','Meta+ArrowRight',()=>$('pageNext').click(),'table',hasGrid);
key('previous-tab','Tab sebelumnya','nav','Meta+BracketLeft',()=>moveTab(-1),'global',hasTab);
key('next-tab','Tab berikutnya','nav','Meta+BracketRight',()=>moveTab(1),'global',hasTab);
for(let n=1;n<=9;n++)key('tab-'+n,'Pindah langsung ke tab '+n,'nav','Meta+'+n,()=>selectTab(n),'global',()=>tabsFor().length>=n);
key('split','Buka / tutup pembanding di kanan','nav','Meta+Shift+D',splitRight,'global',()=>!!active()?.result);
key('data','Tampilan data tabel','nav','Meta+Control+BracketLeft',()=>$('dataTab').click(),'global',hasTableSurface);
key('structure','Tampilan struktur tabel','nav','Meta+Control+BracketRight',()=>$('structureTab').click(),'global',hasTableSurface);
key('jump','Lompat ke baris, kolom, atau nilai','nav','Meta+L',jumpDialog,'table',hasGrid).alternate='Control+G';
key('sidebar','Tampilkan / sembunyikan sidebar kiri','nav','Meta+0',toggleSidebar);
key('results','Tampilkan / sembunyikan hasil query','nav','Control+Backquote',toggleResults,'global',hasSQL);
key('console','Tampilkan / sembunyikan log di bawah tabel','nav','Meta+Control+C',toggleActivityLog,'global',hasTab);
key('diagnostics','Buka diagnostik koneksi','nav','',openDiag);
key('create-table','Tambah tabel PostgreSQL','workspace','',openCreateTable,'global',()=>active()?.kind==='pg');
key('settings','Buka Pengaturan dan Keymap','nav','Meta+Comma',openSettings);
function eventKey(e) {
  const physical={Period:'Period',Comma:'Comma',Slash:'Slash',Backquote:'Backquote',BracketLeft:'BracketLeft',BracketRight:'BracketRight',Backspace:'Delete',Delete:'Delete',Space:'Space'};
  if(physical[e.code])return physical[e.code];
  if(/^Key[A-Z]$/.test(e.code))return e.code.slice(-1);
  if(/^Digit[0-9]$/.test(e.code))return e.code.slice(-1);
  if(e.key===' '||e.key==='Backspace')return e.key===' '?'Space':'Delete';
  return e.key?.length===1?e.key.toUpperCase():e.key;
}
function chordForEvent(e){return [e.metaKey?'Meta':null,e.ctrlKey?'Control':null,e.altKey?'Alt':null,e.shiftKey?'Shift':null,eventKey(e)].filter(Boolean).join('+');}
const userKeymap=(()=>{const x=local('nusadb.web.keymap',{});return (x&&typeof x==='object'&&!Array.isArray(x))?x:{};})();
function getChord(v) {return Object.hasOwn(userKeymap,v.id)?(typeof userKeymap[v.id]==='string'?userKeymap[v.id]:''):v.chord;}
function showChord(value){
  const keys={Meta:'⌘',Control:'⌃',Alt:'⌥',Shift:'⇧',Enter:'↵',Delete:'⌫',ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Space:'Spasi',
    BracketLeft:'[',BracketRight:']',Slash:'/',Period:'.',Backquote:'`',Comma:','};
  return value?value.split('+').map(k=>keys[k]||k).join(' '):'—';
}
let captureCommand=null;
function openSettings(focusId=null) {
  utility('Pengaturan','settings',body=>{
    const details=elt('details');details.open=true;details.append(elt('summary','Umum & tampilan'));
    const prefs=elt('div',undefined,'utility-fields');
    function field(name,control){const l=elt('label',name);l.append(control);prefs.append(l);}
    const theme=elt('select');theme.setAttribute('aria-label','Tema aplikasi');
    for(const [value,label] of [['system','Ikuti sistem'],['light','Terang'],['dark','Gelap']])theme.add(new Option(label,value));
    theme.value=$('theme').value;theme.onchange=()=>{$('theme').value=theme.value;applyTheme();};field('Tema',theme);
    const limit=elt('select');limit.setAttribute('aria-label','Baris standar per halaman');
    for(const n of pageLimits)limit.add(new Option(String(n),String(n)));limit.value=String(initialPageLimit());
    limit.onchange=()=>remember('nusadb.web.table-limit',Number(limit.value));field('Baris default per halaman baru',limit);
    const checkbox=(name,checked,change)=>{
      const c=elt('input');c.type='checkbox';c.checked=checked;c.setAttribute('aria-label',name);c.onchange=()=>change(c.checked);
      const l=elt('label',undefined,'utility-controls');l.append(c,elt('span',name));prefs.append(l);
    };
    checkbox('Tampilkan sidebar kiri',!sidebarOff,x=>{sidebarOff=!x;remember('nusadb.web.sidebar-hidden',sidebarOff);renderWorkspaceExtras(active());});
    checkbox('Tampilkan panel detail kanan',showInspector,x=>{showInspector=x;remember('nusadb.web.inspector',x);inspectorLayout();});
    checkbox('Tampilkan panel log di bawah tabel',activityVisible,x=>{activityVisible=x;remember('nusadb.web.activity-log',x);renderTableActivity();});
    checkbox('Aktifkan ⌘Space', $('spaceshortcut').checked,x=>{$('spaceshortcut').checked=x;remember('nusadb.web.spaceshortcut',x);});
    details.append(prefs);body.append(details);
    const keys=elt('details');keys.open=true;keys.append(elt('summary','Keymap · semua pintasan'));
    keys.append(elt('p','Klik kombinasi untuk merekam pengganti. Kombinasi bawaan browser atau macOS kadang tidak diteruskan ke aplikasi; gunakan tombol Perintah atau ubah keymap.','muted'));
    const status=elt('p','','muted');status.id='keymapStatus';status.setAttribute('role','status');
    const list=elt('div',undefined,'utility-options');list.id='keymapRows';
    const redraw=()=>{
      list.replaceChildren();
      for(const group of Object.values(GROUP)){
        list.append(elt('strong',group,'eyebrow'));
        for(const cmd of keyCommands.filter(x=>x.group===group)){
          const row=elt('div',undefined,'keymap-row');row.dataset.command=cmd.id;row.dataset.capturing=String(captureCommand===cmd.id);
          const text=elt('span',cmd.label);
          if(cmd.alternate&&!Object.hasOwn(userKeymap,cmd.id))text.append(elt('small','Alternatif: '+showChord(cmd.alternate)));
          const actions=elt('span',undefined,'utility-controls'),record=aButton(captureCommand===cmd.id?'Tekan pintasan…':showChord(getChord(cmd)),()=>{
            captureCommand=cmd.id;status.textContent='Tekan kombinasi baru untuk '+cmd.label+'. Escape untuk batal.';redraw();
          });
          record.setAttribute('aria-label','Ubah pintasan '+cmd.label);
          const disable=aButton('×',()=>{
            userKeymap[cmd.id]='';remember('nusadb.web.keymap',userKeymap);captureCommand=null;status.textContent='Pintasan dinonaktifkan.';redraw();
          });
          disable.title='Nonaktifkan pintasan';disable.setAttribute('aria-label','Nonaktifkan pintasan '+cmd.label);
          actions.append(record,disable);row.append(text,actions);list.append(row);
        }
      }
      if(focusId)list.querySelector('[data-command="'+focusId+'"]')?.scrollIntoView({block:'nearest'});
    };
    const controls=elt('div',undefined,'utility-controls');
    controls.append(aButton('Reset semua pintasan',()=>{
      for(const id of Object.keys(userKeymap))delete userKeymap[id];
      captureCommand=null;remember('nusadb.web.keymap',userKeymap);status.textContent='Pintasan bawaan dipulihkan.';redraw();
    }));
    keys.append(status,list,controls);body.append(keys);redraw();
    const about=elt('details');about.open=true;about.append(elt('summary','Tentang TableFree'),elt('p','TableFree Web · Versi '+releaseVersion),elt('p','Klien PostgreSQL dan Redis lokal. Proses SQL hanya menampilkan kueri dari halaman ini.','muted'));
    body.append(about);
    utilityCleanup=()=>{captureCommand=null;};
  });
}
function captureKeymap(e){
  const cmd=commandsById.get(captureCommand);
  if(!cmd)return;
  const state=$('keymapStatus'),keyValue=eventKey(e);
  e.preventDefault();e.stopPropagation();
  if(keyValue==='Escape'){captureCommand=null;openSettings(cmd.id);$('keymapStatus').textContent='Perekaman dibatalkan.';return;}
  if(['Shift','Control','Alt','Meta','Unidentified','Process'].includes(keyValue))return;
  if(!(e.metaKey||e.ctrlKey||e.altKey)&&!['Delete','Tab','Enter','Space','F2','F3','F4','F6','F7','F8','F9','F10'].includes(keyValue)){state.textContent='Gunakan ⌘, ⌃, atau ⌥ bersama tombol lain.';return;}
  const chord=chordForEvent(e);
  const conflict=keyCommands.find(x=>x.id!==cmd.id&&
    (x.scope===cmd.scope||x.scope==='global'||cmd.scope==='global'||(x.scope==='grid'&&cmd.scope==='table')||(x.scope==='table'&&cmd.scope==='grid'))&&
    (getChord(x)===chord||(!Object.hasOwn(userKeymap,x.id)&&x.alternate===chord)));
  if(conflict){state.textContent=showChord(chord)+' sudah dipakai “'+conflict.label+'”.';return;}
  userKeymap[cmd.id]=chord;remember('nusadb.web.keymap',userKeymap);captureCommand=null;openSettings(cmd.id);$('keymapStatus').textContent='Pintasan disimpan: '+showChord(chord)+'.';
}
$('commandOpen').onclick=()=>void safely(()=>openAnything(true));
$('settingsOpen').onclick=()=>openSettings();
function keyboardScope(target){
  if(target instanceof HTMLElement){
    if(target.closest('#sql'))return 'sql';
    if(target.isContentEditable||target.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]), select'))return 'input';
  }
  return hasTableSurface()?'table':'global';
}
document.addEventListener('keydown',e=>{
  if($('utilityDialog').open&&utilityMode==='settings'&&captureCommand){captureKeymap(e);return;}
  if(e.defaultPrevented||e.isComposing)return;
  const modal=['connection','engineDialog','databaseDialog','savedDialog','diagnosticDialog','addRowsDialog','utilityDialog'].some(id=>$(id).open);
  if(modal){
    const consoleKey=commandsById.get('console');
    if($('diagnosticDialog').open&&getChord(consoleKey)===chordForEvent(e)){e.preventDefault();$('diagnosticDialog').close();}
    return;
  }
  const scope=keyboardScope(e.target),chord=chordForEvent(e);
  const matching=keyCommands.filter(x=>(getChord(x)&&getChord(x)===chord)||(!Object.hasOwn(userKeymap,x.id)&&x.alternate===chord));
  let cmd=matching.find(x=>x.scope===scope&&x.scope!=='global');
  if(!cmd&&scope!=='input'&&scope!=='sql')cmd=matching.find(x=>x.scope==='grid');
  if(!cmd)cmd=matching.find(x=>x.scope==='global');
  if(!cmd||cmd.ready?.()===false)return;
  if(scope==='input'&&cmd.scope!=='global')return;
  if(['edit-enter','edit-tab','row-detail','delete-rows'].includes(cmd.id)&&
      !(e.target instanceof HTMLElement&&e.target.closest('#result')))return;
  if(['edit-enter','edit-tab'].includes(cmd.id)){
    if(openPickedEditor())e.preventDefault();
    return;
  }
  e.preventDefault();void safely(cmd.run);
},false);


const builtinColumnTypes=['text','varchar(255)','smallint','integer','bigint','numeric(12,2)','real','double precision','boolean','date','timestamp','timestamptz','uuid','jsonb','bytea'];
function columnTypeOptions(){
  const types=elt('datalist');types.id='ddl-types';
  for(const type of builtinColumnTypes)types.append(new Option(type,type));
  return types;
}
function fieldIn(parent,label,input,cls){
  const outer=elt('label',undefined,cls);
  if(cls==='ddl-check')outer.append(input,elt('span',label));else outer.append(elt('span',label),input);
  parent.append(outer);return input;
}
function validIdentifier(raw){return raw.trim()&&new TextEncoder().encode(raw.trim()).length<=63&&!raw.includes('\0');}

async function loadStructure(s,force=false){
  if(!s||s.kind!=='pg'||s.resultType!=='preview'||!s.selected||!sessions.has(s.id))return;
  if(!force&&s.structure)return;
  const item=s.selected;
  const state={loading:true,read:null,error:''};s.structure=state;
  if(active()===s&&s.view==='structure')renderResult();
  try{
    const info=await api('tableStructure',{id:connectionId(s),schema:item.schema,name:item.name});
    if(!sessions.has(s.id)||s.structure!==state||!objectEqual(s.selected,item))return;
    state.read=info;
  }catch(e){state.error=e.message;}
  finally{state.loading=false;if(active()===s&&s.view==='structure'&&s.structure===state)renderResult();}
}
function projectedColumns(s){
  const columns=(s.structure?.read?.columns||[]).map(c=>({...c}));
  for(const op of s.structureOps){
    const i=columns.findIndex(c=>c.name===op.name);
    if(op.action==='add')columns.push({name:op.name,type:op.type,nullable:op.nullable!==false,default:null,new:true});
    else if(i>=0){
      if(op.action==='drop'){columns[i].dropped=true;}
      else if(op.action==='rename')columns[i].name=op.newName;
      else if(op.action==='type')columns[i].type=op.type;
      else if(op.action==='nullable')columns[i].nullable=op.nullable;
    }
  }
  return columns;
}
function canDraftStructure(s){
  return !!(s?.kind==='pg'&&s.resultType==='preview'&&s.structure?.read?.canEdit&&s.structure.read.structureToken&&!hasRowDrafts(s)&&!s.busy);
}
function stageStructure(s,operation){
  if(!canDraftStructure(s))throw Error('Simpan atau buang draf baris terlebih dahulu.');
  if(s.structureOps.length>=25)throw Error('Simpan maksimal 25 perubahan struktur sekaligus.');
  s.structureHistory.push(s.structureOps.slice());s.structureOps.push(operation);renderAll();say('Perubahan struktur masih berupa draf.');
}
function operationLabel(op){
  if(op.action==='add')return 'Tambah kolom '+op.name+' ('+op.type+')';
  if(op.action==='rename')return 'Ubah nama '+op.name+' → '+op.newName;
  if(op.action==='type')return 'Ubah tipe '+op.name+' → '+op.type;
  if(op.action==='nullable')return op.name+': '+(op.nullable?'boleh NULL':'NOT NULL');
  return 'Hapus kolom '+op.name;
}
function structurePrompt(s,action,col){
  if(!canDraftStructure(s))return;
  if(action==='drop'){stageStructure(s,{action,name:col.name});return;}
  if(action==='nullable'){stageStructure(s,{action,name:col.name,nullable:!col.nullable});return;}
  const title=action==='add'?'Tambah kolom':action==='rename'?'Ganti nama kolom':'Ubah tipe kolom';
  utility(title,'structureForm',body=>{
    const fields=elt('div',undefined,'ddl-fields'),type=elt('input'),name=elt('input'),nullable=elt('input');
    name.maxLength=63;type.maxLength=80;type.setAttribute('list','ddl-types');nullable.type='checkbox';nullable.checked=true;
    if(action==='add'||action==='rename')fieldIn(fields,action==='rename'?'Nama baru':'Nama kolom',name);
    if(action==='add'||action==='type'){fieldIn(fields,'Tipe PostgreSQL',type);fields.append(columnTypeOptions());type.value=action==='add'?'text':col.type;}
    if(action==='add')fieldIn(fields,'Boleh NULL',nullable,'ddl-check');
    const status=elt('p','','notice');status.setAttribute('role','status');
    function submit(){
      const n=name.value.trim(),t=type.value.trim();
      if((action==='add'||action==='rename')&&!validIdentifier(n)){status.textContent='Isi nama kolom yang valid, maksimal 63 byte.';return;}
      if((action==='add'||action==='type')&&!t){status.textContent='Pilih tipe data.';return;}
      if(action==='rename'&&n===col.name){closeUtility();return;}
      if(action==='type'&&t===col.type){closeUtility();return;}
      const op=action==='add'?{action,name:n,type:t,nullable:nullable.checked}:action==='rename'?{action,name:col.name,newName:n}:{action,name:col.name,type:t};
      try{stageStructure(s,op);closeUtility();}catch(e){status.textContent=e.message;}
    }
    for(const i of [name,type])i.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit();}};
    body.append(fields,status,aButton('Tambah ke draf',submit,'primary'));(action==='type'?type:name).focus();
  });
}
function renderStructureSheet(s,root){
  const panel=elt('section',undefined,'structure-panel');root.append(panel);
  const st=s.structure;
  if(!st||st.loading){panel.append(elt('p','Memuat metadata struktur tabel…','empty'));return;}
  if(st.error){panel.append(elt('p',st.error,'empty'),aButton('Coba lagi',()=>loadStructure(s,true)));return;}
  if(!st.read)return;
  const allowed=canDraftStructure(s);
  const header=elt('header');header.append(elt('strong','Kolom · '+objectName(s.selected)));
  const add=aButton('Tambah kolom',()=>structurePrompt(s,'add'), 'primary');add.disabled=!allowed;header.append(add);
  if(hasRowDrafts(s))header.append(elt('span','Simpan atau buang draf baris sebelum mengedit struktur.','muted'));
  else if(!st.read.canEdit)header.append(elt('span','Struktur baca saja untuk tabel atau peran ini.','muted'));
  if(s.structureOps.length)header.append(aButton('Pratinjau SQL',()=>showDDLPreview(s,false)));
  panel.append(header);
  if(s.structureOps.length){
    const pending=elt('ol',undefined,'structure-ops');
    s.structureOps.forEach((op,index)=>{
      const li=elt('li');li.append(elt('span',operationLabel(op)));
      const remove=aButton('Buang',()=>{
        if(s.busy)return;s.structureHistory.push(s.structureOps.slice());s.structureOps.splice(index,1);renderAll();
      });remove.setAttribute('aria-label','Buang '+operationLabel(op));remove.disabled=s.busy;li.append(remove);pending.append(li);
    });panel.append(pending);
  }
  const table=elt('table',undefined,'structure-columns'),headers=table.createTHead().insertRow(),rows=table.createTBody();
  for(const key of ['Kolom','Tipe','Nullable','Default / kunci','Aksi'])headers.append(elt('th',key));
  for(const col of projectedColumns(s)){
    const row=rows.insertRow();if(col.dropped)row.classList.add('marked-delete');if(col.new)row.classList.add('insert-draft');
    for(const cell of [col.name,col.type,col.nullable?'Ya':'Tidak',[col.primary?'PK':'',col.identity?'Identity':'',col.generated?'Generated':'',col.default??''].filter(Boolean).join(' · ')||'—'])row.append(elt('td',cell));
    const actions=elt('div',undefined,'ddl-actions'),cell=row.insertCell();cell.append(actions);
    if(!col.dropped&&allowed){
      actions.append(aButton('Ganti nama',()=>structurePrompt(s,'rename',col)));
      if(!col.generated&&!col.identity)actions.append(aButton('Ubah tipe',()=>structurePrompt(s,'type',col)));
      if(!col.primary&&!col.identity)actions.append(aButton(col.nullable?'Wajib diisi':'Boleh NULL',()=>structurePrompt(s,'nullable',col)));
      actions.append(aButton('Hapus kolom',()=>structurePrompt(s,'drop',col)));
    }
  }
  panel.append(table);
}
async function showDDLPreview(s,commit){
  if(!canDraftStructure(s)||!s.structureOps.length)return;
  const token=s.structure.read.structureToken,operations=s.structureOps.map(op=>({...op})),snapshot=JSON.stringify(operations);
  const preview=await api('previewStructure',{id:connectionId(s),structureToken:token,operations});
  if(active()!==s||s.structure?.read?.structureToken!==token||JSON.stringify(s.structureOps)!==snapshot)return;
  const stat=elt('p','','notice');stat.setAttribute('role','status');
  const sql=preview.statements.join('\n');
  if(!commit){textPanel('Pratinjau SQL struktur',sql,'structurePreview',elt('p','Belum dijalankan.','muted'));return;}
  utility('Terapkan perubahan struktur','ddlCommit',body=>{
    const statement=elt('pre',sql,'utility-pre'),controls=elt('div',undefined,'utility-controls');
    const confirmation=elt('input');confirmation.type='checkbox';
    const submit=aButton('Terapkan struktur',async()=>{
      if(active()!==s||s.busy||s.structure?.read?.structureToken!==token||JSON.stringify(s.structureOps)!==snapshot)return;
      if(preview.drops&&!confirmation.checked)return;
      s.busy=true;submit.disabled=true;stat.textContent='Menerapkan struktur…';
      try {
        const r=await api('saveStructure',{id:connectionId(s),structureToken:token,operations,confirmDrop:confirmation.checked});
        clearDrafts(s);s.busy=false;closeUtility();
        const selected=s.selected;void list(s,false);
        await selectObject(s,selected,true);
        if(active()===s){s.view='structure';renderAll();void loadStructure(s,true);say(r.changed+' perubahan struktur disimpan.');}
      }catch(e){stat.textContent=e.message;submit.disabled=Boolean(preview.drops&&!confirmation.checked);}
      finally{s.busy=false;}
    },'primary');
    controls.append(submit);body.append(elt('p','SQL ini akan dijalankan dalam satu transaksi. Tidak ada CASCADE.','muted'),statement);
    if(preview.drops){
      const label=elt('label',undefined,'ddl-confirm-drop');label.append(confirmation,elt('span','Saya paham '+preview.drops+' kolom dan data di dalamnya akan dihapus.'));
      submit.disabled=true;confirmation.onchange=()=>{submit.disabled=!confirmation.checked||s.busy;};body.append(label);
    }
    body.append(stat,controls);
  });
}
async function openCreateTable(){
  const s=active();if(s?.kind!=='pg'||s.closing)return;
  let schemas=[];
  try{const r=await api('tableSchemas',{id:connectionId(s)});schemas=Array.isArray(r.items)?r.items:[];}
  catch(e){say(e.message);return;}
  if(active()!==s)return;
  if(!schemas.length){say('Tidak ada skema yang mengizinkan pembuatan tabel.');return;}
  const cfg={schema:schemas.includes('public')?'public':schemas[0],name:'',columns:[{name:'',type:'text',nullable:true,primary:false}]};
  function createForm(){
    utility('Tambah tabel PostgreSQL','tableCreate',body=>{
      const fields=elt('div',undefined,'ddl-fields'),schema=elt('select'),name=elt('input'),rows=elt('div',undefined,'create-table-cols'),status=elt('p','','notice');
      name.value=cfg.name;name.maxLength=63;name.oninput=()=>{cfg.name=name.value;};
      for(const item of schemas)schema.add(new Option(item,item));
      schema.value=cfg.schema;schema.onchange=()=>{cfg.schema=schema.value;};
      fieldIn(fields,'Skema',schema);fieldIn(fields,'Nama tabel',name);
      const paint=()=>{
        rows.replaceChildren();
        for(const [i,col] of cfg.columns.entries()){
          const row=elt('div',undefined,'create-table-row'),cn=elt('input'),type=elt('input'),nullable=elt('input'),pk=elt('input');
          cn.placeholder='Kolom '+(i+1);cn.setAttribute('aria-label','Nama kolom '+(i+1));cn.value=col.name;cn.maxLength=63;
          cn.oninput=()=>{col.name=cn.value;};
          type.setAttribute('aria-label','Tipe kolom '+(i+1));type.setAttribute('list','ddl-types');type.value=col.type;type.maxLength=80;type.oninput=()=>{col.type=type.value;};
          nullable.type=pk.type='checkbox';nullable.checked=col.nullable&&!col.primary;nullable.disabled=col.primary;pk.checked=col.primary;
          nullable.onchange=()=>{col.nullable=nullable.checked;};
          pk.onchange=()=>{col.primary=pk.checked;nullable.checked=!col.primary&&col.nullable;nullable.disabled=col.primary;};
          const del=aButton('×',()=>{if(cfg.columns.length>1){cfg.columns.splice(i,1);paint();}});
          del.setAttribute('aria-label','Hapus kolom formulir '+(i+1));del.disabled=cfg.columns.length===1;
          row.append(cn,type);fieldIn(row,'Boleh NULL',nullable,'ddl-check');fieldIn(row,'PK',pk,'ddl-check');row.append(del);rows.append(row);
        }
      };
      paint();
      const buttons=elt('div',undefined,'utility-controls');
      const add=aButton('Tambah kolom',()=>{if(cfg.columns.length<30){cfg.columns.push({name:'',type:'text',nullable:true,primary:false});paint();rows.lastElementChild?.querySelector('input')?.focus();}});
      const review=aButton('Pratinjau SQL',async()=>{
        if(active()!==s||s.closing)return;
        if(!validIdentifier(cfg.name)||cfg.columns.some(c=>!validIdentifier(c.name)||!c.type.trim())){status.textContent='Isi nama tabel dan nama serta tipe untuk setiap kolom.';return;}
        const payload={id:connectionId(s),schema:cfg.schema,name:cfg.name.trim(),columns:cfg.columns.map(c=>({name:c.name.trim(),type:c.type.trim(),nullable:c.primary?false:c.nullable,primary:c.primary}))};
        review.disabled=true;
        try{
          const plan=await api('previewCreateTable',payload);
          if(utilityMode!=='tableCreate'||active()!==s)return;
          utility('Pratinjau tabel baru','tableCreatePreview',view=>{
            const note=elt('p','','notice');note.setAttribute('role','status');
            const go=aButton('Buat tabel',async()=>{
              if(active()!==s||s.closing)return;go.disabled=true;
              try {
                const r=await api('createTable',payload);closeUtility();
                await list(s,false);
                if(active()&&connectionId(active())===connectionId(s)){
                  const source=active();await openBrowserObject(source,{schema:r.schema,name:r.name,type:'BASE TABLE'},false);say('Tabel '+r.schema+'.'+r.name+' dibuat.');
                }
              }catch(e){note.textContent=e.message;go.disabled=false;}
            },'primary');
            const actions=elt('div',undefined,'utility-controls');actions.append(aButton('Kembali',createForm),go);
            view.append(elt('pre',plan.statements.join('\n'),'utility-pre'),note,actions);
          });
        }catch(e){status.textContent=e.message;}finally{review.disabled=false;}
      },'primary');
      buttons.append(add,elt('span',undefined,'spacer'),review);
      body.append(fields,columnTypeOptions(),rows,status,buttons);name.focus();
    });
  }
  createForm();
}
$('newTable').onclick=()=>void safely(openCreateTable);
renderAll();
void openSaved();
