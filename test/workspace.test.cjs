'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomBytes } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {Client} = require('pg');
const {connect,identifier} = require('../backend.cjs');
const {createLocalServer} = require('../server.cjs');

const native = {skip:!process.env.TEST_PG_PORT || process.env.TEST_PG_WRITE !== '1',timeout:22000};
const config = {kind:'pg',host:'127.0.0.1',port:Number(process.env.TEST_PG_PORT || 5432),database:'postgres',user:'postgres',tls:false};
async function harness(t, connectDatabase=connect) {
  const dir = await fs.mkdtemp(path.join(tmpdir(),'nusa-workspace-'));
  await fs.writeFile(path.join(dir,'index.html'),'<meta name="nusa-token" content="__NUSA_TOKEN__">');
  await fs.writeFile(path.join(dir,'workspace-utils.js'),'// browser helpers');
  const server = createLocalServer({assetsDir:dir,profilesDir:path.join(dir,'data'),diagnosticLog:()=>{},connectDatabase});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  t.after(async()=>{
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    await fs.rm(dir,{recursive:true,force:true});
  });
  async function page() {
    const html=await (await fetch(origin)).text();
    const token=html.match(/content="([\w-]{43})"/)[1];
    return async (action,payload={})=>(await fetch(origin+'/api',{method:'POST',
      headers:{origin,'x-nusa-token':token,'content-type':'application/json'},body:JSON.stringify({action,payload})})).json();
  }
  return {page,origin};
}
async function poll(processes) {
  for(let i=0;i<80;i++){
    const jobs=await processes();
    if(jobs.length) return jobs[0];
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('job proses belum tercatat');
}

test('HTTP: job diisolasi per halaman, pembatalan tidak menerima PID, dan helper browser dapat dimuat',async t=>{
  const {page,origin}=await harness(t,async()=>{
    return {close:async()=>{},queryBatch:async (_, {signal})=>await new Promise(resolve=>{
      const finish=()=>resolve({results:[],completed:0,failure:{index:0,code:'QUERY_CANCELLED',error:'Kueri dibatalkan.'}});
      if(signal.aborted) finish(); else signal.addEventListener('abort',finish,{once:true});
    })};
  });
  const api=await page(), differentPage=await page();
  const asset=await fetch(origin+'/workspace-utils.js');
  assert.equal(asset.status,200);
  assert.match(asset.headers.get('content-type'),/javascript/);
  const id=(await api('connect',config)).data.id;
  const running=api('queryBatch',{id,statements:['SELECT 1']});
  const job=await poll(async()=> (await api('processes')).data.items);
  try {
    assert.equal(job.connectionId,id);
    assert.equal(job.state,'running');
    assert.ok(Number.isFinite(Date.parse(job.startedAt)));
    assert.deepEqual(Object.keys(job).sort(),['connectionId','id','startedAt','state']);
    assert.deepEqual((await differentPage('processes')).data.items,[]);
    assert.equal((await differentPage('cancelQuery',{queryId:job.id})).code,'QUERY_NOT_FOUND');
    assert.equal((await api('cancelQuery',{queryId:1234})).code,'QUERY_NOT_FOUND');
  } finally { assert.equal((await api('cancelQuery',{queryId:job.id})).data,true); }
  assert.equal((await running).data.failure.code,'QUERY_CANCELLED');
  assert.deepEqual((await api('processes')).data.items,[]);
});

test('PostgreSQL native: SQL batch read-only, hasil parsial dan pembatalan worker tanpa memutus tab',native,async t=>{
  const {page}=await harness(t), api=await page();
  const id=(await api('connect',config)).data.id;
  const result=(await api('queryBatch',{id,statements:['SELECT 11 AS first','SELECT 22 AS second']})).data;
  assert.equal(result.completed,2);
  assert.deepEqual(result.results.map(r=>r.rows[0][0]),['11','22']);
  const partial=(await api('queryBatch',{id,statements:['SELECT 5','SELECT 1/0','SELECT 9']})).data;
  assert.equal(partial.completed,1);
  assert.equal(partial.results[0].rows[0][0],'5');
  assert.equal(partial.failure.index,1);
  assert.equal(partial.failure.code,'QUERY_FAILED');
  assert.match((await api('queryBatch',{id,statements:['SELECT 1','CREATE TABLE forbidden (x int)']})).error,/read-only/);

  const running=api('queryBatch',{id,statements:['SELECT pg_catalog.pg_sleep(7)']});
  const job=await poll(async()=> (await api('processes')).data.items);
  await new Promise(r=>setTimeout(r,180));
  const start=Date.now();
  assert.equal((await api('cancelQuery',{queryId:job.id})).data,true);
  assert.equal((await running).data.failure.code,'QUERY_CANCELLED');
  assert.ok(Date.now()-start < 4000);
  assert.equal((await api('query',{id,sql:'SELECT 42'})).data.rows[0][0],'42');
});

test('PostgreSQL native: preview SQL tidak menulis, template dan parameter cocok dengan save, export filter dibatasi',native,async ()=>{
  const name='nusa_work_'+randomBytes(5).toString('hex'), table='public.'+identifier(name);
  const admin=new Client({...config,password:()=>''});
  await admin.connect();
  let db;
  try{
    await admin.query('CREATE TABLE '+table+' (id int PRIMARY KEY, label text)');
    await admin.query('INSERT INTO '+table+" SELECT i, CASE WHEN i<=300 THEN repeat('q',40000) ELSE 'short' END FROM generate_series(1,5300) AS s(i)");
    db=await connect(config);
    const filters={mode:'raw',sql:"id >= 301 AND label = 'short'"};
    const p=await db.preview({schema:'public',name,filter:filters,page:{offset:0,limit:2}});
    assert.deepEqual(p.primaryKeyColumns,[true,false]);
    const input={tableToken:p.tableToken,deletes:[p.rowTokens[0]],changes:[{rowToken:p.rowTokens[1],column:'label',value:"O' detail"}],
      inserts:[{values:[{column:'id',value:'6000'},{column:'label',value:'new'}]}]};
    const {statements,summary}=await db.previewChanges(input);
    assert.deepEqual(summary,{updated:1,inserted:1,deleted:1});
    assert.deepEqual(statements.map(s=>s.sql.split(' ')[0]),['DELETE','UPDATE','INSERT']);
    assert.ok(statements[0].sql.includes('t.xmin') && statements[0].sql.includes('t.ctid') && statements[0].sql.includes('t.tableoid'));
    assert.equal(statements[1].values[0],"O' detail");
    assert.doesNotMatch(statements[1].sql,/O' detail/);
    assert.deepEqual((await admin.query('SELECT id,label FROM '+table+' WHERE id IN (301,302,6000) ORDER BY id')).rows,[
      {id:301,label:'short'},{id:302,label:'short'}
    ]);
    const filtered=await db.exportTable({schema:'public',name,filter:filters});
    assert.deepEqual(filtered.columns,['id','label']);
    assert.equal(filtered.rows.length,5000);
    assert.equal(filtered.rows[0][0],'301');
    assert.equal(filtered.truncated,false);
    const limit=await db.exportTable({schema:'public',name,filter:{mode:'raw',sql:'id > 250'}});
    assert.equal(limit.rows.length,5000);
    assert.equal(limit.truncated,true);
    const byteLimited=await db.exportTable({schema:'public',name});
    assert.ok(byteLimited.rows.length > 0 && byteLimited.rows.length < 300);
    assert.equal(byteLimited.truncated,true);
    assert.ok(Buffer.byteLength(JSON.stringify(byteLimited)) <= 8*1024*1024);
    assert.deepEqual(await db.save(input),summary);
    assert.deepEqual((await admin.query('SELECT id,label FROM '+table+' WHERE id IN (301,302,6000) ORDER BY id')).rows,[
      {id:302,label:"O' detail"},{id:6000,label:'new'}
    ]);
  } finally {
    await db?.close();
    await admin.query('DROP TABLE IF EXISTS '+table);
    await admin.end();
  }
});
