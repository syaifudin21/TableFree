'use strict';
const { app, BrowserWindow, Menu, session, dialog } = require('electron');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createLocalServer } = require('./server.cjs');

const LOOPBACK='127.0.0.1', DESKTOP_PORT=17853;
const macWindow=process.platform==='darwin';
const macHeaderHeight=48, macLights={x:14,y:17};
const smoke=process.env.TABLEFREE_DESKTOP_SMOKE==='1' && process.argv.includes('--tablefree-smoke');
const smokeDir=smoke ? mkdtempSync(path.join(tmpdir(),'tablefree-desktop-test-')) : null;
app.setName('TableFree');
if (smokeDir) app.setPath('userData',smokeDir);
let server, window, origin, shuttingDown=false;
const desktopToken=randomBytes(32).toString('hex');

function loopbackURL(url) {
  try { return new URL(url).origin===origin; } catch { return false; }
}
function topLevelURL(url) {
  try { const dest=new URL(url);return dest.origin===origin && (dest.pathname==='/' || dest.pathname==='/index.html'); }
  catch { return false; }
}
function menu() {
  const items=[];
  if(macWindow) items.push({role:'appMenu'});
  else items.push({label:'TableFree',submenu:[{role:'quit',label:'Keluar'}]});
  items.push({role:'editMenu'},{label:'Tampilan',submenu:[
    {role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{type:'separator'},{role:'togglefullscreen'}]},{role:'windowMenu'});
  Menu.setApplicationMenu(Menu.buildFromTemplate(items));
}
function newWindow() {
  const context=session.fromPartition(smoke?'tablefree-smoke':'persist:tablefree-desktop');
  context.setPermissionCheckHandler((contents,permission,requestingOrigin)=>
    contents===window?.webContents && permission==='clipboard-sanitized-write' && loopbackURL(requestingOrigin));
  context.setPermissionRequestHandler((contents,permission,callback,details)=>
    callback(contents===window?.webContents && permission==='clipboard-sanitized-write' && loopbackURL(details.requestingUrl || contents.getURL())));
  context.setDevicePermissionHandler(()=>false);
  context.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,callback)=>
    callback({cancel:!loopbackURL(details.url)}));
  context.webRequest.onBeforeSendHeaders({urls:[origin+'/*']},(details,callback)=>{
    const headers={...details.requestHeaders};
    for(const k of Object.keys(headers)) if(k.toLowerCase()==='x-tablefree-desktop-token') delete headers[k];
    if(window && details.webContentsId===window.webContents.id) headers['X-TableFree-Desktop-Token']=desktopToken;
    callback({requestHeaders:headers});
  });
  const w=new BrowserWindow({
    title:'TableFree', width:1320,height:830,minWidth:800,minHeight:570,show:false,
    // Keep AppKit's red/yellow/green controls, but let the workspace bar fill the chrome.
    ...(macWindow?{titleBarStyle:'hidden',titleBarOverlay:{height:macHeaderHeight},trafficLightPosition:macLights}:{}),
    ...(process.platform==='win32'?{icon:path.join(__dirname,'build','icon.png')}:{}),
    webPreferences:{session:context,contextIsolation:true,sandbox:true,nodeIntegration:false,
      nodeIntegrationInWorker:false,nodeIntegrationInSubFrames:false,webSecurity:true,
      allowRunningInsecureContent:false,webviewTag:false,devTools:!app.isPackaged}
  });
  window=w;
  w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  w.webContents.on('will-navigate',(event,url)=>{if(!topLevelURL(url))event.preventDefault();});
  w.webContents.on('will-redirect',(event,url)=>{if(!topLevelURL(url))event.preventDefault();});
  w.webContents.on('will-attach-webview',event=>event.preventDefault());
  w.on('closed',()=>{if(window===w)window=null;});
  if(!smoke)w.once('ready-to-show',()=>w.show());
  return w;
}
async function startServer() {
  server=createLocalServer({
    profilesDir:path.join(app.getPath('userData'),'profiles'),
    desktopToken, macWindowChrome:macWindow
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(smoke?0:DESKTOP_PORT,LOOPBACK,()=>{
      server.off('error',reject);
      resolve();
    });
  });
  origin='http://'+LOOPBACK+':'+server.address().port;
}
async function smokeCheck(w) {
  const direct=await fetch(origin+'/');
  if(direct.status!==403) throw new Error('Akses loopback di luar desktop tidak ditolak.');
  const result=await w.webContents.executeJavaScript(`(async () => {
    const pageToken=document.querySelector('meta[name="nusa-token"]')?.content;
    const res=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','x-nusa-token':pageToken},
      body:JSON.stringify({action:'diagnosticPing',payload:{}})});
    const body=await res.json();
    const icon=document.querySelector('link[rel="icon"]');
    return {title:document.title,node:typeof require,ping:body.ok===true&&body.data===true,icon:icon?.href?.startsWith('data:image/svg+xml;base64,')};
  })()`);
  if(result.title!=='TableFree'||result.node!=='undefined'||!result.ping||!result.icon)
    throw new Error('Smoke test jendela TableFree gagal.');
  const chrome=await w.webContents.executeJavaScript(`(() => {
    const bar=document.querySelector('.topbar'), open=document.getElementById('open');
    const region=element=>getComputedStyle(element).getPropertyValue('-webkit-app-region');
    const controls=navigator.windowControlsOverlay;
    const titlebar=controls?.getTitlebarAreaRect();
    const rect=bar.getBoundingClientRect();
    const offset=open.getBoundingClientRect().left;
    return {mac:document.documentElement.dataset.windowChrome==='mac',drag:region(bar),click:region(open),
      top:rect.top,height:rect.height,offset,reserved:titlebar?.x || 0};
  })()`);
  if(macWindow){
    const point=w.getWindowButtonPosition();
    if(!chrome.mac||chrome.drag!=='drag'||chrome.click!=='no-drag'||chrome.top!==0||chrome.height<44||
       chrome.offset<Math.max(60,chrome.reserved)||point?.x!==macLights.x||point?.y!==macLights.y)
      throw new Error('Smoke test toolbar macOS menyatu gagal: '+JSON.stringify(chrome));
  }else if(chrome.mac)throw new Error('Toolbar macOS tidak boleh aktif di Windows/Linux.');
  console.log('PASS TableFree desktop: Electron renderer, loopback isolation, favicon, diagnostic ping, platform window chrome.');
}
async function boot() {
  try {
    await startServer();menu();
    const w=newWindow();
    await w.loadURL(origin+'/');
    if(smoke){await smokeCheck(w);app.exit(0);}
  } catch(err) {
    if(smoke){console.error(err.message);app.exit(1);return;}
    dialog.showErrorBox('TableFree',err.code==='EADDRINUSE' ?
      'Port lokal TableFree sudah dipakai. Tutup aplikasi lain yang menggunakan port '+DESKTOP_PORT+' lalu buka TableFree kembali.' :
      'TableFree tidak dapat membuka ruang kerja lokal.');
    app.quit();
  }
}
const locked=app.requestSingleInstanceLock();
if (!locked) app.quit();
else {
  app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus();}});
  app.whenReady().then(boot);
  app.on('activate',()=>{if(!window && origin && !shuttingDown){const w=newWindow();void w.loadURL(origin+'/');}});
  app.on('window-all-closed',()=>{if(process.platform!=='darwin') app.quit();});
  app.on('before-quit',()=>{
    shuttingDown=true;
    server?.close();
    server?.closeAllConnections();
  });
  app.on('quit',()=>{if(smokeDir)try{rmSync(smokeDir,{recursive:true,force:true});}catch{}});
}
