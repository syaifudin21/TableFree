'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {createProfileStore} = require('../profiles.cjs');
const {createLocalServer} = require('../server.cjs');

const routing = {
  kind:'pg',host:'db.example.test',port:'5432',tls:true,user:'client',database:'main',
  label:'  Koneksi tim  ', password:'DB SECRET', privateKey:'TOP SECRET', passphrase:'UNUSED SECRET',
  ssh:{host:'ssh.example.test',port:'22',user:'bridge',fingerprint:'SHA256:'+'A'.repeat(43),password:'SSH SECRET',
    passphrase:'KEY PASSPHRASE',privateKey:'PRIVATE KEY',proxyCommand:'ignore me'},
  unknown:'IGNORE ME'
};

async function withDirectory(t) {
  const temp = await fs.mkdtemp(path.join(tmpdir(),'nusadb-profiles-test-'));
  t.after(() => fs.rm(temp,{recursive:true,force:true}));
  return {temp,dir:path.join(temp,'.nusadb-data')};
}

test('profil bertahan setelah restart, tanpa kredensial, dengan direktori 0700 dan file 0600',async t => {
  const {dir} = await withDirectory(t);
  const store = createProfileStore(dir);
  assert.deepEqual(await store.list(),[]);
  await assert.rejects(fs.stat(dir),{code:'ENOENT'});
  const first = await store.save(routing);
  assert.equal(first.config.label,'Koneksi tim');
  assert.deepEqual(Object.keys(first.config).sort(),['database','host','kind','label','port','ssh','tls','user']);
  assert.deepEqual(Object.keys(first.config.ssh).sort(),['fingerprint','host','port','user']);
  assert.equal(first.config.port,5432);
  const file = path.join(dir,'profiles.json');
  if(process.platform!=='win32'){
    assert.equal((await fs.stat(dir)).mode & 0o777,0o700);
    assert.equal((await fs.stat(file)).mode & 0o777,0o600);
  }
  assert.doesNotMatch(await fs.readFile(file,'utf8'),/secret|passphrase|private key|password|proxyCommand|ignore me/i);
  assert.deepEqual(await fs.readdir(dir),['profiles.json']);
  const reloaded = createProfileStore(dir);
  assert.deepEqual(await reloaded.list(),[first]);
  const migrated = await reloaded.save({...routing,label:undefined});
  assert.deepEqual(migrated,first);
  const updated = await reloaded.save({...routing,database:'second',label:'Perbarui'},first.id);
  assert.equal(updated.id,first.id);
  assert.equal(updated.config.database,'second');
  assert.deepEqual(await store.list(),[updated]);
  assert.equal(await reloaded.remove(first.id),true);
  assert.deepEqual(await store.list(),[]);
});

test('profil yang hilang, tidak valid, atau rusak tidak disisipkan atau ditimpa',async t => {
  const {dir} = await withDirectory(t);
  const store = createProfileStore(dir);
  await assert.rejects(store.save(routing,'A'.repeat(24)),/tidak ditemukan/);
  await assert.rejects(store.save({...routing,tls:false,ssh:null}),/TLS atau SSH/);
  await assert.rejects(store.save({...routing,label:'A'.repeat(121)}),/Nama profil/);
  const first = await store.save(routing);
  await assert.rejects(store.remove('B'.repeat(24)),/tidak ditemukan/);
  assert.deepEqual(await store.list(),[first]);
  const file = path.join(dir,'profiles.json');
  await fs.writeFile(file,'{broken');
  await assert.rejects(store.save(routing,first.id),/tidak dapat dibaca/);
  assert.equal(await fs.readFile(file,'utf8'),'{broken');
});

test('penyimpanan paralel tidak kehilangan profil dan menolak symlink',async t => {
  const {temp,dir} = await withDirectory(t);
  const store = createProfileStore(dir);
  await Promise.all(Array.from({length:12},(_,i) => store.save({...routing,database:'test'+i})));
  assert.equal((await store.list()).length,12);
  const target = path.join(temp,'unrelated');
  await fs.writeFile(target,'do not change',{mode:0o600});
  const file = path.join(dir,'profiles.json');
  await fs.rename(file,file+'.backup');
  try { await fs.symlink(target,file); }
  catch(err) { if(process.platform==='win32' && ['EPERM','EACCES'].includes(err.code)) return; throw err; }
  // Windows menolak symlink lebih awal lewat lstat; POSIX membuka dengan O_NOFOLLOW.
  const linkRejected=process.platform==='win32' ? /File profil bukan file biasa/ : /tidak dapat diakses/;
  await assert.rejects(store.save(routing),linkRejected);
  assert.equal(await fs.readFile(target,'utf8'),'do not change');
});

test('API profil membutuhkan token halaman dan penyimpanan tidak tersedia sebagai berkas HTTP',async t => {
  const {temp,dir} = await withDirectory(t);
  await fs.writeFile(path.join(temp,'index.html'), '<meta name="nusa-token" content="__NUSA_TOKEN__">');
  const server = createLocalServer({assetsDir:temp,profilesDir:dir});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => new Promise(resolve => {server.close(resolve);server.closeAllConnections();}));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const doc = await (await fetch(origin)).text();
  const token = doc.match(/content="([\w-]{43})"/)[1];
  const call = (action,payload,headers={}) => fetch(origin+'/api',{
    method:'POST',headers:{origin,'x-nusa-token':token,'content-type':'application/json',...headers},
    body:JSON.stringify({action,payload})
  });
  const api = async (...args) => (await call(...args)).json();
  assert.equal((await call('profilesList',{}, {'x-nusa-token':'invalid'})).status,403);
  assert.equal((await call('saveProfile',{config:routing},{origin:'https://third-party.invalid'})).status,403);
  assert.deepEqual(await api('profilesList',{}),{ok:true,data:[]});
  const receipt = await api('saveProfile',{config:routing});
  assert.equal(receipt.ok,true);
  assert.doesNotMatch(JSON.stringify(receipt),/secret|password/i);
  assert.deepEqual((await api('profilesList',{})).data,[receipt.data]);
  assert.equal((await fetch(origin+'/.nusadb-data/profiles.json')).status,404);
  assert.deepEqual(await api('deleteProfile',{id:receipt.data.id}),{ok:true,data:true});
  assert.deepEqual((await api('profilesList',{})).data,[]);
});
