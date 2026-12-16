'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { connectionDiagnostic } = require('../backend.cjs');
const { createLocalServer } = require('../server.cjs');

const cfg = {kind:'pg',host:'private-db.example.test',port:5432,tls:true,user:'private-user',password:'PRIVATE-PASSWORD',database:'private-database'};
const id = 'diagnostic-connect-001';
const failure = Object.assign(new Error('raw error with private-db.example.test PRIVATE-PASSWORD and SELECT secret'),{code:'ECONNREFUSED'});
function diagnosticRecords(lines, requestId) {
  return lines.filter(l => l.requestId === requestId);
}

async function harness(t, connectDatabase, options={}) {
  const dir = await fs.mkdtemp(path.join(tmpdir(),'nusa-diag-'));
  await fs.writeFile(path.join(dir,'index.html'),'<meta name="nusa-token" content="__NUSA_TOKEN__">');
  const lines = [];
  const listeners = new Set();
  const server = createLocalServer({assetsDir:dir,profilesDir:path.join(dir,'.data'),connectDatabase,...options,
    diagnosticLog: line => {
      const record = JSON.parse(line);
      lines.push(record);
      for (const onRecord of listeners) onRecord(record);
    }});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port = server.address().port, origin = 'http://127.0.0.1:'+port;
  t.after(async () => {
    await new Promise(resolve => {server.close(resolve);server.closeAllConnections();});
    await fs.rm(dir,{recursive:true,force:true});
  });
  const html = await (await fetch(origin)).text();
  const token = html.match(/content="([\w-]{43})"/)[1];
  const headers = {'origin':origin,'content-type':'application/json','x-nusa-token':token,'x-nusa-request-id':id};
  const api = (action,payload, moreHeaders={}) => fetch(origin+'/api',{
    method:'POST',headers:{...headers,...moreHeaders},body:JSON.stringify({action,payload})
  });
  function waitForRecord(predicate) {
    const existing = lines.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise(resolve => {
      const listener = record => {
        if (predicate(record)) {listeners.delete(listener);resolve(record);}
      };
      listeners.add(listener);
    });
  }
  return {lines,api,port,headers,token,waitForRecord};
}

test('kode klasifikasi koneksi berasal dari kategori yang diketahui, bukan pesan jaringan mentah', () => {
  assert.deepEqual(connectionDiagnostic({code:'28P01'},'database_connect'),{code:'DB_AUTH_FAILED',stage:'database_connect'});
  assert.deepEqual(connectionDiagnostic({code:'ERR_TLS_CERT_ALTNAME_INVALID'},'database_connect'),{code:'TLS_CERTIFICATE',stage:'database_connect'});
  assert.deepEqual(connectionDiagnostic({level:'client-authentication'},'ssh'),{code:'SSH_AUTH_FAILED',stage:'ssh'});
  assert.deepEqual(connectionDiagnostic({code:'ENOTFOUND'},'ssh'),{code:'DNS_FAILED',stage:'ssh'});
  assert.deepEqual(connectionDiagnostic({code:'untrusted arbitrary string',message:'undetermined raw error'},'database_probe'),
    {code:'DB_PROBE_FAILED',stage:'database_probe'});
});

test('upaya koneksi memiliki ID untuk tahap, kegagalan, dan sukses tanpa mengungkap konfigurasi', async t => {
  let attempts = 0, closed = 0;
  const {api,lines,token} = await harness(t,async (_,path,trace) => {
    if (++attempts === 1) throw failure;
    trace.onStage('database_probe');
    return {close:async()=>{closed++;}};
  });
  const bad = await api('connect',cfg);
  assert.equal(bad.status,200);
  assert.equal(bad.headers.get('x-nusa-request-id'),id);
  const error = await bad.json();
  assert.equal(error.requestId,id);
  assert.equal(error.code,'CONNECTION_REFUSED');
  assert.doesNotMatch(error.error,/private|select|raw error/i);
  const records = diagnosticRecords(lines,id);
  assert.deepEqual(records.map(r=>r.event),['request_accepted','connect_stage','connect_failure']);
  assert.equal(records[2].stage,'database_connect');
  assert.equal(records[2].code,'CONNECTION_REFUSED');

  const testId = 'diagnostic-success-002';
  assert.deepEqual(await (await api('test',cfg,{'x-nusa-request-id':testId})).json(),{ok:true,data:true,requestId:testId});
  assert.equal(closed,1);
  assert.deepEqual(diagnosticRecords(lines,testId).map(r=>r.stage),['validation','database_connect','database_probe','cleanup','complete']);
  const allLogs = JSON.stringify(lines);
  for (const secret of [cfg.host,cfg.user,cfg.password,cfg.database,token,'SELECT secret','raw error']) assert.ok(!allLogs.includes(secret));
  assert.ok(lines.every(r=>Number.isFinite(r.elapsedMs) && r.time));
});

test('diagnosticPing dan pelaporan browser tetap memerlukan Origin dan token yang benar',async t => {
  const {api,lines,token} = await harness(t,async () => assert.fail('tidak boleh menghubungi database'));
  assert.deepEqual(await (await api('diagnosticPing',{})).json(),{ok:true,data:true,requestId:id});
  const denied = await api('diagnosticPing',{},{origin:'https://private-injected-origin.example'});
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).code,'ORIGIN_REJECTED');
  const badToken = await api('browserReport',{kind:'http',requestId:id},{'x-nusa-token':'not-the-token'});
  assert.equal(badToken.status,403);
  assert.equal((await badToken.json()).code,'TOKEN_REJECTED');
  const invalid = await api('browserReport',{kind:'untrusted raw report',requestId:id});
  assert.equal((await invalid.json()).code,'INVALID_BROWSER_REPORT');
  const legit = await api('browserReport',{kind:'network',requestId:'browser-lost-request-003',message:'raw browser error PRIVATE-PASSWORD'});
  assert.equal((await legit.json()).ok,true);
  const event = lines.find(r=>r.event==='browser_report');
  assert.equal(event.kind,'network');
  assert.equal(event.relatedRequestId,'browser-lost-request-003');
  assert.doesNotMatch(JSON.stringify(lines),/injected-origin|not-the-token|raw browser|PRIVATE-PASSWORD|raw report/i);
  assert.ok(!JSON.stringify(lines).includes(token));
  const fresh = await api('diagnosticPing',{},{'x-nusa-request-id':'BAD!!'});
  assert.match(fresh.headers.get('x-nusa-request-id'),/^[0-9a-f]{24}$/);
});

test('batas waktu mengembalikan kode terstruktur dan menutup koneksi yang siap terlambat',async t => {
  let opened, stopped;
  const late = new Promise(resolve=>{opened=resolve;});
  const closed = new Promise(resolve=>{stopped=resolve;});
  const {api,lines} = await harness(t,() => late,{connectDeadlineMs:40});
  try {
    const response = await (await api('connect',cfg)).json();
    assert.equal(response.code,'CONNECT_TIMEOUT');
    assert.equal(response.requestId,id);
    assert.equal(lines.find(r=>r.event==='connect_failure').code,'CONNECT_TIMEOUT');
  } finally { opened({close:async()=>{stopped();}}); }
  await closed;
  assert.equal(lines.some(r=>r.event==='connect_success'),false);
});

test('browser yang memutus sambungan tercatat, tanpa meneruskan sesi terlambat',async t => {
  let opened, stopped;
  const late = new Promise(resolve=>{opened=resolve;});
  const closed = new Promise(resolve=>{stopped=resolve;});
  const {port,headers,waitForRecord} = await harness(t,() => late);
  const req = http.request({hostname:'127.0.0.1',port,path:'/api',method:'POST',headers});
  req.on('error',()=>{});
  req.end(JSON.stringify({action:'connect',payload:cfg}));
  try {
    await waitForRecord(r=>r.requestId===id && r.event==='connect_stage');
    req.destroy();
    const aborted = await waitForRecord(r=>r.requestId===id && r.event==='response_aborted');
    assert.equal(aborted.code,'CLIENT_DISCONNECTED');
  } finally {
    req.destroy();
    opened({close:async()=>{stopped();}});
  }
  await closed;
});
