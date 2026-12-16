'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {createLocalServer}=require('../server.cjs');

test('desktop loopback requires both private desktop token and ordinary session token/origin',async t=>{
  const desktopToken=randomBytes(32).toString('hex');
  const log=[];
  const server=createLocalServer({
    desktopToken,diagnosticLog:line=>log.push(line),
    connectDatabase:async()=>assert.fail('health check must not access databases')
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port;
  const asset=async headers=>fetch(origin+'/',{headers});
  const unauth=await asset();
  assert.equal(unauth.status,403);
  assert.equal((await unauth.json()).code,'DESKTOP_ONLY');
  assert.equal((await asset({'x-tablefree-desktop-token':'0'.repeat(64)})).status,403);
  const headers={'x-tablefree-desktop-token':desktopToken};
  const page=await asset(headers);
  assert.equal(page.status,200);
  const body=await page.text();
  assert.match(body,/<title>TableFree<\/title>/);
  assert.doesNotMatch(body,/data-window-chrome/);
  assert.ok(!body.includes(desktopToken));
  const token=body.match(/name="nusa-token" content="([\w-]{43})"/)?.[1];
  assert.ok(token);
  async function ping(withOrigin, key){
    return fetch(origin+'/api',{method:'POST',headers:{...headers,origin:withOrigin,'x-nusa-token':key,'Content-Type':'application/json'},
      body:'{"action":"diagnosticPing","payload":{}}'});
  }
  assert.equal((await (await ping('https://untrusted.example.test',token)).json()).code,'ORIGIN_REJECTED');
  assert.equal((await (await ping(origin,'wrong-token')).json()).code,'TOKEN_REJECTED');
  assert.deepEqual(await(await ping(origin,token)).json(),{ok:true,data:true});
  assert.ok(log.every(line=>!line.includes(desktopToken)&&!line.includes(token)));
  assert.equal((await fetch(origin+'/.env',{headers})).status,404);
  assert.equal((await fetch(origin+'/.nusadb-data/profiles.json',{headers})).status,404);
});

test('macOS title-bar layout is only rendered in the authorized desktop shell',async t=>{
  const desktopToken=randomBytes(32).toString('hex');
  const entry=async options=>{
    const server=createLocalServer({macWindowChrome:true,diagnosticLog:()=>{},...options});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(async()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
    return 'http://127.0.0.1:'+server.address().port;
  };
  const browser=await entry({});
  assert.doesNotMatch(await(await fetch(browser)).text(),/data-window-chrome/);
  const desktop=await entry({desktopToken});
  assert.equal((await fetch(desktop)).status,403);
  for(const url of [desktop,desktop+'/index.html']){
    const page=await fetch(url,{headers:{'X-TableFree-Desktop-Token':desktopToken}});
    assert.equal(page.status,200);
    const html=await page.text();
    assert.match(html,/<html lang="id" data-window-chrome="mac">/);
    assert.equal((html.match(/<header class="topbar">/g)||[]).length,1);
    assert.ok(!html.includes(desktopToken));
  }
});
