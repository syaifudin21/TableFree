'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomBytes } = require('node:crypto');
const { Client } = require('pg');
const { connect, compilePreviewFilter, identifier } = require('../backend.cjs');

const fields = new Map([['score','int4'],['active','bool'],['Display Name','text'],['tags','_text']]);

test('filter kolom memeriksa nama/operator/proyeksi dan mengikat nilai secara terpisah', () => {
  const result = compilePreviewFilter({mode:'columns',rules:[
    {column:'Display Name',operator:'contains',value:'literal%_\\word'},
    {column:'score',operator:'gte',value:'9007199254740993'},
    {column:'active',operator:'eq',value:false},
    {column:'tags',operator:'is_not_null'}
  ]},fields);
  assert.deepEqual(result.values,['%literal\\%\\_\\\\word%','9007199254740993','false']);
  assert.match(result.where,/t\."Display Name".*\$1::pg_catalog\."text".*AND.*\$2::pg_catalog\."int4"/);
  assert.doesNotMatch(result.where,/literal|9007199254740993/);
  assert.throws(()=>compilePreviewFilter({mode:'columns',rules:[{column:'missing',operator:'eq',value:'x'}]},fields),/tidak ditemukan/);
  assert.throws(()=>compilePreviewFilter({mode:'columns',rules:[{column:'tags',operator:'eq',value:'x'}]},fields),/IS NULL/);
  assert.throws(()=>compilePreviewFilter({mode:'columns',rules:[{column:'score',operator:'neq',value:null}]},fields),/IS NULL/);
  assert.throws(()=>compilePreviewFilter({mode:'columns',rules:[{column:'score',operator:'eq',value:9007199254740993}]},fields),/angka besar/);
});

test('Raw menerima kondisi terbatas, kutip SQL, dan nilai literal tanpa menyisipkan SQL mentah', () => {
  const r = compilePreviewFilter({mode:'raw',sql:`WHERE ("Display Name" ILIKE 'O''Brien%' OR active IS FALSE)
    AND NOT (score IN (1, 2.5) OR score NOT BETWEEN 5 AND 12) AND tags IS NOT NULL`},fields);
  assert.deepEqual(r.values,["O'Brien%",'1','2.5','5','12']);
  assert.match(r.where,/OPERATOR\(pg_catalog\.~~\*\)/);
  assert.match(r.where,/IS FALSE/);
  assert.doesNotMatch(r.where,/O'Brien%|2\.5/);
  const e = compilePreviewFilter({mode:'raw',sql:"\"Display Name\" = E'line\\nsecond'"},fields);
  assert.deepEqual(e.values,['line\nsecond']);
  const literal = compilePreviewFilter({mode:'raw',sql:`"Display Name" = 'semicolon; -- text'`},fields);
  assert.deepEqual(literal.values,['semicolon; -- text']);
  for (const sql of [
    'score = 2; SELECT 3',
    'score = (SELECT 3)',
    'score = abs(2)',
    'abs(score) > 3',
    'score = score',
    'score = 3 /* komentar */',
    'score = 3::int',
    't.score = 3',
    'score IN ()',
    "score = 'tidak tertutup",
    "score = E'\\u0041'",
    '('.repeat(17) + 'score=1' + ')'.repeat(17)
  ]) assert.throws(()=>compilePreviewFilter({mode:'raw',sql},fields), Error, sql);
});

test('PostgreSQL: filter/pagination berurutan, view tanpa kunci, batas 500, dan token edit tepat satu per baris', {
  skip:!process.env.TEST_PG_PORT || process.env.TEST_PG_WRITE !== '1',timeout:25000
}, async () => {
  const name = 'nusa_filter_'+randomBytes(5).toString('hex');
  const table = 'public.'+identifier(name);
  const view = 'public.'+identifier(name+'_view');
  const heap = 'public.'+identifier(name+'_heap');
  const config={kind:'pg',host:'127.0.0.1',port:Number(process.env.TEST_PG_PORT),database:'postgres',user:'postgres',tls:false};
  const admin = new Client({...config,password:()=>''});
  await admin.connect();
  let db;
  try {
    await admin.query('CREATE TABLE '+table+' (id bigint PRIMARY KEY, label text, score int, active boolean)');
    await admin.query('INSERT INTO '+table+' SELECT i, NULL, i, (i % 2 = 0) FROM generate_series(503,1,-1) AS s(i)');
    await admin.query('UPDATE '+table+' SET label=$1 WHERE id=1',["O'Brien"]);
    await admin.query('UPDATE '+table+' SET label=$1 WHERE id=2',['symbol%_\\tail']);
    await admin.query('UPDATE '+table+' SET label=$1 WHERE id=3',['symbolXXtail']);
    await admin.query('CREATE VIEW '+view+' AS SELECT id, label FROM '+table);
    await admin.query('CREATE TABLE '+heap+' AS SELECT id, label FROM '+table+' LIMIT 3');
    db = await connect(config);
    const preview = (filter, page, selected=name) => db.preview({schema:'public',name:selected,filter,page});
    const page1 = await preview(undefined,{limit:500,offset:0});
    const page2 = await preview(undefined,{limit:500,offset:500});
    assert.deepEqual(page1.pagination,{offset:0,limit:500,hasNext:true,stable:true});
    assert.equal(page1.rows.length,500);
    assert.equal(page1.rowTokens.length,500);
    assert.deepEqual(page2.rows.map(r=>r[0]),['501','502','503']);
    assert.equal(page2.rowTokens.length,3);
    assert.equal(page2.pagination.hasNext,false);

    const raw = {mode:'raw',sql:"WHERE score BETWEEN 1 AND 10 AND (active OR label = 'O''Brien')"};
    const first = await preview(raw,{offset:0,limit:2});
    const next = await preview(raw,{offset:2,limit:2});
    const last = await preview(raw,{offset:4,limit:2});
    assert.deepEqual([...first.rows,...next.rows,...last.rows].map(r=>r[0]),['1','2','4','6','8','10']);
    assert.equal(last.pagination.hasNext,false);
    assert.equal(first.rowTokens.length,2);
    const result = await preview({mode:'columns',rules:[
      {column:'label',operator:'contains',value:'%_\\'},
      {column:'score',operator:'lte',value:'10'}
    ]},{limit:2,offset:0});
    assert.deepEqual(result.rows.map(r=>r[0]),['2']);
    assert.deepEqual(await db.save([{rowToken:result.rowTokens[0],column:'label',value:'edited safely'}]),{updated:1});
    const article = await preview({mode:'raw',sql:"id = 2 AND label = 'edited safely'"},{offset:0,limit:2},name+'_view');
    assert.equal(article.rows[0][0],'2');
    assert.equal(article.pagination.stable,false);
    assert.equal(article.rowTokens,undefined);
    const withoutKey = await preview({mode:'raw',sql:'label IS NULL OR label ILIKE \'o%\''},
      {offset:0,limit:2},name+'_heap');
    assert.equal(withoutKey.pagination.stable,true);
    assert.equal(withoutKey.rowTokens,undefined);
    for (const page of [{offset:-1,limit:50},{offset:0,limit:501},{offset:1000001,limit:50}])
      await assert.rejects(preview(undefined,page),/Pagination tidak valid/);
    await assert.rejects(preview({mode:'raw',sql:'id = (SELECT 1)'}),/kondisi WHERE/);
    assert.equal((await db.query('SELECT 42')).rows[0][0],'42');
  } finally {
    await db?.close();
    await admin.query('DROP VIEW IF EXISTS '+view);
    await admin.query('DROP TABLE IF EXISTS '+heap+', '+table);
    await admin.end();
  }
});

test('Redis tidak menjalankan filter atau pagination PostgreSQL', {skip:!process.env.TEST_REDIS_PORT}, async () => {
  const db = await connect({kind:'redis',host:'127.0.0.1',port:Number(process.env.TEST_REDIS_PORT),database:'0',tls:false});
  try {
    await assert.rejects(db.preview({name:'fixture',filter:{mode:'raw',sql:'x = 1'}}),/hanya tersedia untuk PostgreSQL/);
    await assert.rejects(db.preview({name:'fixture',page:{offset:0,limit:25}}),/hanya tersedia untuk PostgreSQL/);
  } finally { await db.close(); }
});
