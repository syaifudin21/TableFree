'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {randomBytes}=require('node:crypto');
const {once}=require('node:events');
const fs=require('node:fs/promises');
const {tmpdir}=require('node:os');
const path=require('node:path');
const {Client}=require('pg');
const {connect,identifier}=require('../backend.cjs');
const {createLocalServer}=require('../server.cjs');

const native={skip:!process.env.TEST_PG_PORT || process.env.TEST_PG_WRITE!=='1',timeout:22000};
const config={kind:'pg',host:'127.0.0.1',port:Number(process.env.TEST_PG_PORT || 5432),database:'postgres',user:'postgres',tls:false};
const nonce=label=>'nusa_'+label+'_'+randomBytes(5).toString('hex');
const adminClient=()=>new Client({...config,password:()=>''});
const names=(s,n)=>({schema:s,name:n});

test('HTTP meneruskan struktur, preview/drop confirm dan Tambah Tabel melalui koneksi halaman',async t=>{
  const assets=await fs.mkdtemp(path.join(tmpdir(),'nusa-structure-http-'));
  await fs.writeFile(path.join(assets,'index.html'),'<meta name="nusa-token" content="__NUSA_TOKEN__">');
  const seen=[];
  const server=createLocalServer({assetsDir:assets,profilesDir:path.join(assets,'profiles'),diagnosticLog:()=>{},
    connectDatabase:async()=>Object.fromEntries(['tableStructure','previewStructure','saveStructure','tableSchemas',
      'previewCreateTable','createTable','close'].map(action=>[action,async payload=>{
        seen.push([action,payload]);return {action};
      }]))});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
    await fs.rm(assets,{recursive:true,force:true});
  });
  const origin='http://127.0.0.1:'+server.address().port;
  const html=await(await fetch(origin)).text();
  const token=html.match(/content="([\w-]{43})"/)[1];
  const api=async(action,payload)=>(await fetch(origin+'/api',{method:'POST',
    headers:{origin,'content-type':'application/json','x-nusa-token':token},body:JSON.stringify({action,payload})})).json();
  const id=(await api('connect',config)).data.id;
  const ops=[{action:'drop',name:'old'}], cols=[{name:'id',type:'uuid',nullable:false,primary:true}];
  for (const [a,p] of [
    ['tableStructure',names('public','demo')],
    ['previewStructure',{structureToken:'snapshot',operations:ops}],
    ['saveStructure',{structureToken:'snapshot',operations:ops,confirmDrop:true}],
    ['tableSchemas',undefined],
    ['previewCreateTable',{...names('public','demo'),columns:cols}],
    ['createTable',{...names('public','demo'),columns:cols}]
  ]) {
    assert.deepEqual((await api(a,{id,...p})).data,{action:a});
    assert.deepEqual(seen.at(-1),[a,p]);
  }
});

test('PostgreSQL struktur: metadata, SQL preview tanpa tulis, mutasi atomik, lock dan konfirmasi DROP RESTRICT',native,async()=>{
  const name=nonce('structure'), qualified='public.'+identifier(name);
  const view='public.'+identifier(name+'_view');
  const admin=adminClient();await admin.connect();
  let db,other;
  try{
    await admin.query(`CREATE TABLE ${qualified} (id int PRIMARY KEY, qty integer DEFAULT 7,
      memo text, extra integer GENERATED ALWAYS AS (qty+1) STORED)`);
    await admin.query(`INSERT INTO ${qualified} (id) VALUES (1)`);
    db=await connect(config);other=await connect(config);
    const load=()=>db.tableStructure(names('public',name));
    const one=await load();
    assert.equal(one.canEdit,true);
    assert.ok(one.structureToken);
    assert.deepEqual(one.columns.map(c=>[c.name,c.type,c.nullable,c.identity,c.generated,c.primary]),[
      ['id','integer',false,false,false,true],['qty','integer',true,false,false,false],
      ['memo','text',true,false,false,false],['extra','integer',true,false,true,false]
    ]);
    assert.equal(one.columns[1].default,'7');
    assert.equal(one.columns[3].default,null);
    const row=await db.preview(names('public',name));
    const ops=[{action:'add',name:'created Note',type:'character varying(40)'},
      {action:'rename',name:'memo',newName:'details'},
      {action:'type',name:'id',type:'bigint'},
      {action:'nullable',name:'qty',nullable:false}];
    await assert.rejects(other.previewStructure({structureToken:one.structureToken,operations:ops}),/Token struktur/);
    const plan=await db.previewStructure({structureToken:one.structureToken,operations:ops});
    assert.equal(plan.drops,0);
    assert.equal(plan.statements.length,4);
    assert.match(plan.statements[0],/ADD COLUMN "created Note" pg_catalog\.varchar\(40\)/);
    assert.match(plan.statements[1],/RENAME COLUMN "memo" TO "details"/);
    assert.deepEqual((await load()).columns.map(c=>c.name),['id','qty','memo','extra']);
    assert.deepEqual(await db.saveStructure({structureToken:one.structureToken,operations:ops}),{changed:4});
    await assert.rejects(db.save([{rowToken:row.rowTokens[0],column:'memo',value:'stale'}]),/Token baris/);
    const two=await load();
    assert.deepEqual(two.columns.map(c=>c.name),['id','qty','details','extra','created Note']);
    assert.equal(two.columns[0].type,'bigint');
    assert.equal(two.columns[1].nullable,false);
    await assert.rejects(db.previewStructure({structureToken:two.structureToken,operations:[
      {action:'add',name:'unsafe',type:'text; SELECT 1'}]}),/Tipe PostgreSQL/);
    await assert.rejects(db.previewStructure({structureToken:two.structureToken,operations:[
      {action:'type',name:'extra',type:'bigint'}]}),/identity atau generated/);
    const fail=[{action:'add',name:'rolled back',type:'text'},
      {action:'nullable',name:'details',nullable:false}];
    await assert.rejects(db.saveStructure({structureToken:two.structureToken,operations:fail}),/contains null values/i);
    assert.equal((await load()).columns.some(c=>c.name==='rolled back'),false);

    await admin.query('BEGIN');
    try {
      await admin.query('SELECT 1 FROM '+qualified);
      await assert.rejects(db.saveStructure({structureToken:two.structureToken,operations:[
        {action:'rename',name:'details',newName:'busy'}]}),/sedang dipakai/);
    } finally {await admin.query('ROLLBACK');}

    const drop=[{action:'drop',name:'details'}];
    const dropping=await db.previewStructure({structureToken:two.structureToken,operations:drop});
    assert.equal(dropping.drops,1);
    assert.match(dropping.statements[0],/DROP COLUMN "details" RESTRICT$/);
    await assert.rejects(db.saveStructure({structureToken:two.structureToken,operations:drop,confirmDrop:'true'}),/Konfirmasi/);
    await admin.query('CREATE VIEW '+view+' AS SELECT details FROM '+qualified);
    const viewStructure=await db.tableStructure(names('public',name+'_view'));
    assert.deepEqual([viewStructure.canEdit,viewStructure.structureToken],[false,null]);
    await assert.rejects(db.saveStructure({structureToken:two.structureToken,operations:drop,confirmDrop:true}),/depend/i);
    await admin.query('DROP VIEW '+view);
    assert.deepEqual(await db.saveStructure({structureToken:two.structureToken,operations:drop,confirmDrop:true}),{changed:1});
    assert.equal((await load()).columns.some(c=>c.name==='details'),false);

    const stale=await load();
    await admin.query('ALTER TABLE '+qualified+' ALTER COLUMN qty SET DEFAULT 8');
    await assert.rejects(db.saveStructure({structureToken:stale.structureToken,operations:[
      {action:'add',name:'late',type:'text'}]}),/Struktur atau izin/);
  } finally {
    await other?.close();await db?.close();
    await admin.query('DROP VIEW IF EXISTS '+view);
    await admin.query('DROP TABLE IF EXISTS '+qualified);
    await admin.end();
  }
});

test('PostgreSQL Tambah Tabel: izin skema, preview nonmutasi, PK komposit dan nama konflik',native,async()=>{
  const schema=nonce('create'), privateSchema=nonce('readonly');
  const role=nonce('creator'), reader=nonce('reader');
  const admin=adminClient();await admin.connect();
  let db,readerDb;
  try{
    await admin.query('CREATE ROLE '+identifier(role)+' LOGIN');
    await admin.query('CREATE ROLE '+identifier(reader)+' LOGIN');
    await admin.query('CREATE SCHEMA '+identifier(schema)+' AUTHORIZATION '+identifier(role));
    await admin.query('CREATE SCHEMA '+identifier(privateSchema));
    await admin.query('GRANT USAGE ON SCHEMA '+identifier(schema)+' TO '+identifier(reader));
    await admin.query('GRANT USAGE ON SCHEMA '+identifier(privateSchema)+' TO '+identifier(role));
    db=await connect({...config,user:role});
    const {items}=await db.tableSchemas();
    assert.ok(items.includes(schema));
    assert.ok(!items.includes(privateSchema) && !items.includes('pg_catalog'));
    const name='Items "daily"';
    const columns=[
      {name:'tenant ID',type:'uuid',nullable:true,primary:true},
      {name:'seq',type:'bigint',primary:true},
      {name:'last seen',type:'timestamp(3) with time zone'},
      {name:'qty',type:'decimal(10,2)',nullable:false},
      {name:'note',type:'text'}
    ];
    await assert.rejects(db.previewCreateTable({...names(privateSchema,name),columns}),/izin USAGE dan CREATE/);
    await assert.rejects(db.previewCreateTable({...names(schema,name),columns:[...columns,columns[1]]}),/duplikat/);
    await assert.rejects(db.previewCreateTable({...names(schema,name),columns:[{name:'ctid',type:'text'}]}),/tidak valid/);
    const preview=await db.previewCreateTable({...names(schema,name),columns});
    assert.match(preview.statements[0],/CREATE TABLE .*"Items ""daily""".*PRIMARY KEY \("tenant ID", "seq"\)/);
    assert.match(preview.statements[0],/"last seen" pg_catalog\.timestamptz\(3\)/);
    assert.doesNotMatch(preview.statements[0],/IF NOT EXISTS/);
    await assert.rejects(db.tableStructure(names(schema,name)),/tidak ditemukan/);
    assert.deepEqual(await db.createTable({...names(schema,name),columns}),names(schema,name));
    await assert.rejects(db.createTable({...names(schema,name),columns}),/sudah dipakai/);
    const s=await db.tableStructure(names(schema,name));
    assert.ok(s.canEdit);
    assert.deepEqual(s.columns.filter(c=>c.primary).map(c=>[c.name,c.nullable]),[['tenant ID',false],['seq',false]]);
    await admin.query('GRANT SELECT ON '+identifier(schema)+'.'+identifier(name)+' TO '+identifier(reader));
    readerDb=await connect({...config,user:reader});
    const readonly=await readerDb.tableStructure(names(schema,name));
    assert.equal(readonly.canEdit,false);
    assert.equal(readonly.structureToken,null);
    assert.equal(readonly.columns.length,5);
    assert.ok(!(await readerDb.tableSchemas()).items.includes(schema));
  } finally {
    await readerDb?.close();await db?.close();
    await admin.query('DROP SCHEMA IF EXISTS '+identifier(schema)+' CASCADE');
    await admin.query('DROP SCHEMA IF EXISTS '+identifier(privateSchema)+' CASCADE');
    await admin.query('DROP ROLE IF EXISTS '+identifier(role));
    await admin.query('DROP ROLE IF EXISTS '+identifier(reader));
    await admin.end();
  }
});
