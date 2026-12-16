'use strict';
const { constants } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { validateConfig } = require('./backend.cjs');

const PROFILE_ID = /^[\w-]{24}$/;
const MAX_FILE = 1024 * 1024;
const MAX_PROFILES = 500;
const owner = process.getuid?.();
// Windows AppData owns access through inherited ACLs rather than POSIX modes.
const privateMode = (info,mode) => process.platform === 'win32' || (info.mode & 0o777) === mode;

function publicConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Pengaturan profil tidak valid.');
  let {kind, host, port, tls, user, database, ssh, label} = input;
  if (ssh) {
    // Copy only routing fields. Secrets are neither read nor passed to the store.
    const {host, port, user, fingerprint} = ssh;
    ssh = {host,port,user,fingerprint};
  }
  ({kind,host,port,tls,user,database,ssh} = validateConfig({kind,host,port,tls,user,database,ssh}));
  const result = {kind,host,port,tls,user,database};
  if (ssh) {
    const {host,port,user,fingerprint} = ssh;
    result.ssh = {host,port,user,fingerprint};
  }
  if (label != null) {
    if (typeof label !== 'string' || [...label].length > 120 || /[\u0000-\u001f\u007f]/.test(label))
      throw new Error('Nama profil tidak valid (maks. 120 karakter).');
    if (label.trim()) result.label = label.trim();
  }
  return result;
}
function sameConnection(a,b) {
  const route = ({label,...rest}) => JSON.stringify(rest);
  return route(a) === route(b);
}
function verifyId(id) {
  if (typeof id !== 'string' || !PROFILE_ID.test(id))
    throw new Error('ID profil tidak valid.');
}

function createProfileStore(directory) {
  const file = path.join(directory,'profiles.json');
  let tail = Promise.resolve();
  function serial(work) {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  }

  async function privateDirectory(create=false) {
    let stat;
    try { stat = await fs.lstat(directory); }
    catch (err) {
      if (err.code !== 'ENOENT') throw err;
      if (!create) return false;
      try { await fs.mkdir(directory,{mode:0o700}); }
      catch (err) { if (err.code !== 'EEXIST') throw err; }
      stat = await fs.lstat(directory);
    }
    if (!stat.isDirectory() || (owner !== undefined && stat.uid !== owner) || !privateMode(stat,0o700))
      throw new Error('Folder profil harus berupa direktori privat (izin 0700).');
    return true;
  }

  async function readProfiles() {
    if (!(await privateDirectory())) return [];
    let handle;
    try {
      if (process.platform === 'win32' && !(await fs.lstat(file)).isFile())
        throw new Error('File profil bukan file biasa.');
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    }
    catch (err) { if (err.code === 'ENOENT') return []; throw err; }
    try {
      const st = await handle.stat();
      if (!st.isFile() || (owner !== undefined && st.uid !== owner) || !privateMode(st,0o600))
        throw new Error('File profil harus berupa file privat (izin 0600).');
      if (st.size > MAX_FILE) throw new Error('File profil terlalu besar.');
      try {
        const decoded = JSON.parse(await handle.readFile('utf8'));
        if (decoded.version !== 1 || !Array.isArray(decoded.profiles) || decoded.profiles.length > MAX_PROFILES)
          throw new Error('Format profil tidak dikenal.');
        const seen = new Set();
        return decoded.profiles.map(profile => {
          verifyId(profile.id);
          if (seen.has(profile.id)) throw new Error('ID profil duplikat.');
          seen.add(profile.id);
          return {id:profile.id,config:publicConfig(profile.config)};
        });
      } catch {
        throw new Error('File profil tidak dapat dibaca. Isinya tidak diubah.');
      }
    } finally { await handle.close(); }
  }

  async function writeProfiles(profiles) {
    const content = JSON.stringify({version:1,profiles},null,2) + '\n';
    if (Buffer.byteLength(content) > MAX_FILE) throw new Error('Penyimpanan profil mencapai batas ukuran.');
    await privateDirectory(true);
    const temp = path.join(directory,'.profiles-' + randomBytes(16).toString('hex'));
    let opened = false;
    try {
      const handle = await fs.open(temp,'wx',0o600);
      opened = true;
      try { await handle.writeFile(content,'utf8'); await handle.sync(); }
      finally { await handle.close(); }
      await fs.rename(temp,file);
      opened = false;
    } finally {
      if (opened) await fs.unlink(temp).catch(() => {});
    }
  }
  function guard(work) {
    return serial(async () => {
      try { return await work(); }
      catch (err) {
        if (err.code) throw new Error('Penyimpanan profil lokal tidak dapat diakses. Periksa izin folder proyek.');
        throw err;
      }
    });
  }
  return {
    list: () => guard(readProfiles),
    save: (input,id) => guard(async () => {
      const config = publicConfig(input);
      if (id !== undefined) verifyId(id);
      const profiles = await readProfiles();
      if (id !== undefined) {
        const index = profiles.findIndex(p => p.id === id);
        if (index < 0) throw new Error('Profil tidak ditemukan.');
        const updated = {id,config};
        profiles[index] = updated;
        await writeProfiles(profiles);
        return updated;
      }
      const prior = profiles.find(p => sameConnection(p.config,config));
      if (prior) return prior;
      if (profiles.length >= MAX_PROFILES) throw new Error('Jumlah profil mencapai batas.');
      const item = {id:randomBytes(18).toString('base64url'),config};
      await writeProfiles([...profiles,item]);
      return item;
    }),
    remove: id => guard(async () => {
      verifyId(id);
      const profiles = await readProfiles();
      const index = profiles.findIndex(p => p.id === id);
      if (index < 0) throw new Error('Profil tidak ditemukan.');
      profiles.splice(index,1);
      await writeProfiles(profiles);
      return true;
    })
  };
}

module.exports = {createProfileStore};
