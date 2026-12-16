'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { createConnection } = require('node:net');
const { once } = require('node:events');
const { Server: SSH, utils } = require('ssh2');
const { connect, fingerprintMatches, host, port, identifier, asTable } = require('../backend.cjs');

test('validasi endpoint dan pengutipan identifier', () => {
  assert.equal(host('::1'), '::1');
  assert.equal(port('5432'), 5432);
  assert.throws(() => host('https://server'));
  assert.throws(() => port('65536'));
  assert.equal(identifier('weird"name'), '"weird""name"');
});

test('fingerprint host harus cocok persis', () => {
  const key = Buffer.from('test-key');
  const hash = 'SHA256:' + createHash('sha256').update(key).digest('base64url').replaceAll('-', '+').replaceAll('_', '/');
  assert.equal(fingerprintMatches(key,hash),true);
  assert.equal(fingerprintMatches(Buffer.from('other'),hash),false);
});

test('hasil mempertahankan null dan nama kolom duplikat', () => {
  const r = asTable({fields:[{name:'x'},{name:'x'}],rows:[[null, 'a']],rowCount:1});
  assert.deepEqual(r.columns,['x','x']);
  assert.deepEqual(r.rows,[[null,'a']]);
});

test('host non-lokal tidak boleh tanpa TLS atau SSH', async () => {
  await assert.rejects(connect({kind:'redis',host:'db.example.com',port:6379,tls:false,database:'0'}), /TLS atau SSH/);
});

test('PostgreSQL: daftar, pratinjau, SQL baca saja', {skip:!process.env.TEST_PG_PORT,timeout:20000}, async () => {
  const db = await connect({kind:'pg',host:'127.0.0.1',port:process.env.TEST_PG_PORT,user:'postgres',database:'postgres',tls:false});
  try {
    const {items} = await db.list({pattern:'nusa_fixture'});
    assert.ok(items.some(x => x.name === 'nusa_fixture'));
    assert.deepEqual((await db.preview({schema:'public',name:'nusa_fixture'})).rows,[['alpha']]);
    assert.equal((await db.query('SELECT generate_series(1, 600) AS n')).rows.length, 500);
    assert.deepEqual((await db.query('SELECT 42 AS answer')).rows,[['42']]);
    await assert.rejects(db.query("INSERT INTO nusa_fixture VALUES ('oops')"),/read-only/i);
    await assert.rejects(db.query('SELECT 1; SELECT 2'),/multiple commands/i);
    assert.deepEqual((await db.query('SELECT count(*) FROM nusa_fixture')).rows,[['1']]);
  } finally { await db.close(); }
});

test('Redis: koneksi langsung dan melalui SSH; tolak fingerprint salah', {skip:!process.env.TEST_REDIS_PORT,timeout:20000}, async () => {
  const {createClient} = require('redis');
  const config = {kind:'redis',host:'127.0.0.1',port:process.env.TEST_REDIS_PORT,database:'0',tls:false};
  const admin = createClient({socket:{host:config.host,port:Number(config.port)}});
  await admin.connect();
  await admin.set('nusa:fixture','halo');
  admin.destroy();
  const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1',format:'pem'},publicKeyEncoding:{type:'pkcs1',format:'pem'}});
  const fingerprint = 'SHA256:' + createHash('sha256').update(utils.parseKey(privateKey).getPublicSSH()).digest('base64').replace(/=$/,'');
  const server = new SSH({hostKeys:[privateKey]});
  server.on('connection', conn => {
    conn.on('error',() => {});
    conn.on('authentication', ctx => ctx.username === 'test' && ctx.method === 'password' && ctx.password === 'fixture' ? ctx.accept() : ctx.reject(['password']));
    conn.on('tcpip', (accept,reject,info) => {
      if (info.destIP !== '127.0.0.1' || info.destPort !== Number(config.port)) {reject();return;}
      const sock = createConnection({host:info.destIP,port:info.destPort});
      sock.once('connect', () => { const stream=accept(); if (!stream) return sock.destroy(); stream.on('error',()=>sock.destroy()); stream.on('close',()=>sock.destroy()); sock.pipe(stream).pipe(sock); });
      sock.on('error', () => sock.destroy());
    });
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  const ssh = {host:'127.0.0.1',port:server.address().port,user:'test',password:'fixture',fingerprint};
  try {
    await assert.rejects(connect({...config,ssh:{...ssh,fingerprint:'SHA256:'+'A'.repeat(43)}}), /Host denied|verification/i);
    for (const profile of [config,{...config,ssh}]) {
      const db = await connect(profile);
      try {
        const r = await db.list({pattern:'nusa:*',cursor:'0'});
        assert.deepEqual(r.items,[{name:'nusa:fixture'}]);
        const preview=await db.preview({name:'nusa:fixture'});
        assert.deepEqual(preview.rows,[['nusa:fixture','string','Tanpa kedaluwarsa','halo']]);
      } finally { await db.close(); }
    }
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test('PostgreSQL: edit sel aman, primary key komposit, nilai NULL, dan seluruh batch batal saat konflik', {
  skip:!process.env.TEST_PG_PORT || process.env.TEST_PG_WRITE !== '1',timeout:25000
}, async () => {
  const {randomBytes} = require('node:crypto');
  const {Client} = require('pg');
  const config = {kind:'pg',host:'127.0.0.1',port:Number(process.env.TEST_PG_PORT),user:'postgres',database:'postgres',tls:false};
  const name = 'nusa_write_' + randomBytes(6).toString('hex');
  const q = 'public.' + identifier(name);
  const view = 'public.' + identifier(name + '_v');
  const admin = new Client({...config,password: () => ''});
  let db;
  await admin.connect();
  try {
    await admin.query('CREATE TABLE ' + q + ` (
      grp text NOT NULL,
      id bigint NOT NULL,
      value text,
      qty int NOT NULL,
      generated_qty int GENERATED ALWAYS AS (qty * 2) STORED,
      PRIMARY KEY (grp, id)
    )`);
    await admin.query('CREATE VIEW ' + view + ' AS SELECT * FROM ' + q);
    await admin.query('INSERT INTO ' + q + ' (grp,id,value,qty) VALUES ($1,$2,$3,$4),($5,$6,$7,$8)',
      ['group', '9007199254740993', 'first', 10, 'group', '9007199254740994', 'second', 20]);
    db = await connect(config);
    assert.ok((await db.databases()).includes('postgres'));
    const p = await db.preview({schema:'public',name});
    assert.deepEqual(p.columns,['grp','id','value','qty','generated_qty']);
    assert.deepEqual(p.editableColumns,[false,false,true,true,false]);
    assert.equal(typeof p.rowTokens[0],'string');
    const pick = (table,id) => table.rowTokens[table.rows.findIndex(r => r[1] === id)];
    const a = pick(p,'9007199254740993');
    const b = pick(p,'9007199254740994');
    const dbOther = await connect(config);
    try { await assert.rejects(dbOther.save([{rowToken:a,column:'value',value:'wrong'}]), /tidak dikenal/); }
    finally { await dbOther.close(); }
    for (const column of ['id','generated_qty','not-a-column'])
      await assert.rejects(db.save([{rowToken:a,column,value:'2'}]), /tidak dapat disunting/);
    assert.equal((await db.preview({schema:'public',name:name+'_v'})).rowTokens,undefined);
    await assert.rejects(db.query(' /* a /* nested */ comment */ UPDATE ' + q + ' SET value=NULL'), /read-only/);
    const injectedText = "quoted'; SELECT 42; --";
    assert.deepEqual(await db.save([{rowToken:a,column:'value',value:injectedText},{rowToken:b,column:2,value:null}]), {updated:2});
    assert.deepEqual((await admin.query('SELECT value FROM ' + q + ' ORDER BY id')).rows.map(r=>r.value), [injectedText,null]);
    await assert.rejects(db.save([{rowToken:a,column:'value',value:'used'}]), /tidak dikenal/);

    const next = await db.preview({schema:'public',name});
    await admin.query('UPDATE ' + q + ' SET value=$1 WHERE id=$2',['external','9007199254740994']);
    await assert.rejects(db.save([
      {rowToken:pick(next,'9007199254740993'),column:'value',value:'must roll back'},
      {rowToken:pick(next,'9007199254740994'),column:'value',value:'stale'}
    ]), /Baris berubah/);
    assert.deepEqual((await admin.query('SELECT value FROM ' + q + ' ORDER BY id')).rows.map(r=>r.value), [injectedText,'external']);

    const beforeAlter = await db.preview({schema:'public',name});
    await admin.query('ALTER TABLE ' + q + ' ADD COLUMN added text');
    await assert.rejects(db.save([{rowToken:beforeAlter.rowTokens[0],column:'value',value:'old schema'}]), /Struktur atau izin tabel berubah/);
    assert.equal((await db.query('SELECT 42 AS answer')).rows[0][0],'42');
  } finally {
    await db?.close();
    await admin.query('DROP VIEW IF EXISTS ' + view);
    await admin.query('DROP TABLE IF EXISTS ' + q);
    await admin.end();
  }
});
