'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createLocalServer } = require('../server.cjs');

const config = {kind:'pg',host:'127.0.0.1',port:5432,user:'synthetic',password:'synthetic-password',database:'one',tls:false};
async function setup(t, openImpl) {
  const assetsDir = await mkdtemp(path.join(tmpdir(),'nusadb-server-test-'));
  await writeFile(path.join(assetsDir,'index.html'), '<meta name="nusa-token" content="__NUSA_TOKEN__">');
  const server = createLocalServer({assetsDir,connectDatabase:openImpl});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await rm(assetsDir,{recursive:true,force:true});
  });
  async function page() {
    const response = await fetch(origin+'/');
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('x-frame-options'),'DENY');
    return (await response.text()).match(/content="([\w-]{43})"/)[1];
  }
  function call(token, action, payload, headers) {
    return fetch(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json','x-nusa-token':token,...headers},body:JSON.stringify({action,payload})});
  }
  return {origin,page,call,port:server.address().port};
}
async function mkDb(input) {
  return {database:input.database,close:async()=>{},list:async()=>({items:[]}),preview:async()=>({rows:[]}),
    query:async()=>({rows:[]}),databases:async()=>['one','two'],save:async c=>({updated:c.length})};
}

test('HTTP server memblokir host lain, origin asing, token hilang, metode dan sumber berkas yang tidak diizinkan',async t => {
  let connections = 0;
  const {origin,page,call,port} = await setup(t,c=>{ connections++; return mkDb(c); });
  const token = await page();
  assert.notEqual(await page(),token);
  const hostStatus = await new Promise((resolve,reject) => {
    http.get({hostname:'127.0.0.1',port,path:'/',headers:{host:'rebind.example:'+port}},res => {res.resume(); resolve(res.statusCode);}).on('error',reject);
  });
  assert.equal(hostStatus,403);
  assert.equal((await call(token,'test',config,{origin:'https://third-party.invalid'})).status,403);
  assert.equal((await call(token,'test',config,{'sec-fetch-site':'same-site'})).status,403);
  assert.equal((await call('invalid','test',config)).status,403);
  assert.equal((await call(token,'test',config,{'content-type':'text/plain'})).status,415);
  assert.equal((await fetch(origin+'/api',{method:'POST',body:'{}',headers:{'x-nusa-token':token,'content-type':'application/json'}})).status,403);
  const options = await fetch(origin+'/api',{method:'OPTIONS',headers:{origin:'https://third-party.invalid'}});
  assert.equal(options.status,405);
  assert.equal(options.headers.get('access-control-allow-origin'),null);
  for (const p of ['/backend.cjs','/package.json','/test/server.test.cjs','/../server.cjs']) assert.equal((await fetch(origin+p)).status,404);
  assert.equal(connections,0);
});

test('tes koneksi sementara; tab database independen, dan token halaman tidak dapat membuka sesi lain',async t => {
  const live = new Set();
  const {origin,page,call} = await setup(t,async c => {
    const db = await mkDb(c);
    live.add(db);
    db.close = async () => { live.delete(db); };
    return db;
  });
  const a = await page(), b = await page();
  const api = async (...args) => (await call(...args)).json();
  assert.deepEqual(await api(a,'test',config),{ok:true,data:true});
  assert.equal(live.size,0);
  const r = await api(a,'connect',config);
  assert.equal(r.ok,true);
  assert.equal(r.data.database,'one');
  assert.deepEqual(Object.keys(r.data).sort(),['database','id']);
  assert.doesNotMatch(JSON.stringify(r),/synthetic-password/);
  assert.match((await api(b,'list',{id:r.data.id})).error,/tidak ditemukan/);
  assert.deepEqual((await api(a,'databases',{id:r.data.id})).data,['one','two']);
  const d = await api(a,'addDatabase',{id:r.data.id,database:'two'});
  assert.notEqual(d.data.id,r.data.id);
  assert.equal(d.data.database,'two');
  assert.equal(live.size,2);
  assert.deepEqual(await api(a,'save',{id:d.data.id,changes:[{}]}),{ok:true,data:{updated:1}});
  assert.deepEqual(await api(a,'disconnect',{id:r.data.id}),{ok:true,data:true});
  assert.equal(live.size,1);
  assert.deepEqual(await api(a,'list',{id:d.data.id}),{ok:true,data:{items:[]}});
  assert.equal((await fetch(origin+'/api',{method:'POST',headers:{origin,'x-nusa-token':a,'content-type':'application/json'},body:'{'})).status,400);
});

test('operasi satu koneksi berurutan tanpa menghambat koneksi lain', async t => {
  let notifyStarted, release;
  const started = new Promise(r => { notifyStarted = r; });
  const unblock = new Promise(r => { release = r; });
  const {page,call} = await setup(t,async c => {
    const db = await mkDb(c);
    if (c.database === 'one') db.query = async () => { notifyStarted(); await unblock; return 'first'; };
    return db;
  });
  const token = await page();
  const api = async (...args) => (await call(token,...args)).json();
  const first = (await api('connect',config)).data.id;
  const second = (await api('addDatabase',{id:first,database:'two'})).data.id;
  const query = api('query',{id:first,sql:'SELECT 1'});
  try {
    await started;
    const other = await api('list',{id:second});
    assert.deepEqual(other,{ok:true,data:{items:[]}});
    let finished = false;
    const queued = api('list',{id:first}).then(result => {finished = true; return result;});
    await new Promise(r => setTimeout(r,50));
    assert.equal(finished,false);
    release();
    assert.deepEqual(await query,{ok:true,data:'first'});
    assert.deepEqual(await queued,{ok:true,data:{items:[]}});
  } finally { release(); }
});
