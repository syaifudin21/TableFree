'use strict';
const http = require('node:http');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { connect, validateConfig, connectionDiagnostic, CONNECTION_ERRORS } = require('./backend.cjs');
const { createProfileStore } = require('./profiles.cjs');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 17321;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_PAGES = 64;
const MAX_CONNECTIONS = 16;
const PAGE_IDLE = 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const REQUEST_ID = /^[a-z0-9-]{8,64}$/;
const CONNECTION_ACTIONS = new Set(['connect','test','addDatabase']);
const BROWSER_FAILURES = new Set(['network','invalid_response','http']);
const CONNECT_STAGES = new Set(['validation','ssh','database_connect','database_probe','cleanup']);
const CONNECTION_DEADLINE = 28000;
const ASSETS = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/workspace-utils.js', ['workspace-utils.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
]);
const ACTIONS = new Set(['test','connect','disconnect','list','preview','query','databases','addDatabase','save','functions','functionDefinition',
  'profilesList','saveProfile','deleteProfile','browserReport','diagnosticPing','queryBatch','processes','cancelQuery','previewChanges','exportTable',
  'tableStructure','previewStructure','saveStructure','tableSchemas','previewCreateTable','createTable']);
const HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY'
};

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const errorMessage = err => String(err?.message || 'Operasi gagal.').slice(0,2500);
const apiError = (code,message) => Object.assign(new Error(message),{nusaCode:code});
const validRequestId = id => typeof id === 'string' && REQUEST_ID.test(id);
function respond(res, status, type, data) {
  res.writeHead(status,{...HEADERS,'Content-Type':type});
  res.end(data);
}
function json(res,status,data) {
  respond(res,status,'application/json; charset=utf-8',JSON.stringify(data));
}
function readBody(req) {
  return new Promise((resolve,reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', data => {
      size += data.length;
      if (size > MAX_BODY) {
        chunks.length = 0;
        reject(Object.assign(apiError('BODY_TOO_LARGE','Permintaan terlalu besar.'),{status:413}));
      } else chunks.push(data);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(apiError('INVALID_JSON','JSON tidak valid.'),{status:400})); }
    });
    req.on('error',reject);
    req.on('aborted',() => reject(new Error('Permintaan dibatalkan.')));
  });
}

function createLocalServer({connectDatabase=connect, assetsDir=__dirname, pageIdleMs=PAGE_IDLE,
  profilesDir=path.join(__dirname,'.nusadb-data'), connectDeadlineMs=CONNECTION_DEADLINE, desktopToken, macWindowChrome=false,
  diagnosticLog=line => process.stderr.write(line+'\n')}={}) {
  if (desktopToken !== undefined && (typeof desktopToken !== 'string' || !/^[0-9a-f]{64}$/.test(desktopToken)))
    throw new Error('Token desktop tidak valid.');
  const desktopSecret = desktopToken === undefined ? null : Buffer.from(desktopToken,'utf8');
  const pages = new Map();
  const profiles = createProfileStore(profilesDir);
  let isClosing = false;
  function note(ctx,event,fields={}) {
    // Only caller-selected enums, public status, and the validated correlation
    // ID may enter this record. Never print req, payload, config or Error.
    try {
      diagnosticLog(JSON.stringify({
        time:new Date().toISOString(), event, requestId:ctx.id, action:ctx.action,
        elapsedMs:Math.round(performance.now()-ctx.started), ...fields
      }));
    } catch { /* a log transport failure must not turn success into an API failure */ }
  }
  function fail(ctx,res,status,code,message,event='request_rejected',fields={}) {
    note(ctx,event,{code,status,...fields});
    if (!res.headersSent && !res.destroyed)
      json(res,status,{error:message,code,requestId:ctx.id});
  }
  const timer = setInterval(sweep,Math.min(60000, pageIdleMs));
  timer.unref();
  function sweep() {
    const threshold = Date.now() - pageIdleMs;
    for (const [token,page] of pages) {
      if (!page.pending && page.lastSeen < threshold) {
        pages.delete(token);
        void closePage(page);
      }
    }
  }
  function closeSession(entry) {
    if (!entry.closed) {
      entry.closed = true;
      entry.done = entry.tail.catch(() => {}).then(() => entry.db.close()).catch(() => {});
    }
    return entry.done;
  }
  async function closePage(page) {
    page.closed = true;
    for (const job of page.jobs.values()) job.controller.abort();
    const entries = [...page.sessions.values()];
    page.sessions.clear();
    await Promise.all(entries.map(closeSession));
  }
  function newPage() {
    sweep();
    if (pages.size >= MAX_PAGES) {
      // A normal reload leaves a token behind. Recycle the oldest empty page,
      // never silently interrupt a live database connection to make room.
      for (const [token,page] of pages) {
        if (!page.sessions.size && !page.pending) { pages.delete(token); break; }
      }
    }
    if (pages.size >= MAX_PAGES) throw Object.assign(new Error('Terlalu banyak halaman aktif. Tutup koneksi yang tidak dipakai.'),{status:429});
    const token = randomBytes(32).toString('base64url');
    pages.set(token,{sessions:new Map(),jobs:new Map(),lastSeen:Date.now(),pending:0,opening:0,closed:false});
    return token;
  }
  async function open(page, input, ctx, test=false) {
    const limits = test ? MAX_CONNECTIONS + 1 : MAX_CONNECTIONS;
    if (page.sessions.size + page.opening >= limits) throw apiError('CONNECTION_LIMIT','Batas koneksi untuk halaman ini tercapai.');
    ctx.stage = 'validation';
    let cfg;
    try { cfg = validateConfig(input); }
    catch (err) { throw apiError('CONFIG_INVALID',errorMessage(err)); }
    const route = {engine:cfg.kind, transport:cfg.ssh ? (cfg.tls ? 'ssh_tls' : 'ssh') : (cfg.tls ? 'tls' : 'direct')};
    let timer, ended = false;
    const onStage = stage => {
      if (!ended && CONNECT_STAGES.has(stage) && ctx.stage !== stage) {
        ctx.stage = stage;
        note(ctx,'connect_stage',{stage,...route});
      }
    };
    const deadline = new Promise((_,reject) => {
      timer = setTimeout(() => reject(apiError('CONNECT_TIMEOUT',CONNECTION_ERRORS.CONNECT_TIMEOUT)),connectDeadlineMs);
      ctx.cancel = () => reject(apiError('CLIENT_DISCONNECTED','Browser menutup permintaan.'));
      if (ctx.clientGone) ctx.cancel();
    });
    page.opening++;
    const work = (async () => {
      onStage(cfg.ssh ? 'ssh' : 'database_connect');
      const db = await connectDatabase(cfg,undefined,{onStage});
      if (test || ended || ctx.clientGone || isClosing || page.closed) {
        if (test) onStage('cleanup');
        await db.close();
        if (ended || ctx.clientGone || isClosing || page.closed)
          throw apiError('CLIENT_DISCONNECTED','Permintaan sudah ditutup.');
        return true;
      }
      const id = randomBytes(18).toString('base64url');
      page.sessions.set(id,{db,cfg,tail:Promise.resolve(),queued:0,closed:false});
      return {id,database:db.database ?? cfg.database};
    })();
    try {
      const data = await Promise.race([work,deadline]);
      note(ctx,'connect_success',{stage:'complete',...route});
      return data;
    } finally {
      ended = true;
      ctx.cancel = null;
      clearTimeout(timer);
      page.opening--;
    }
  }
  async function runJob(page, entry, input, ctx, single) {
    if (page.closed || entry.closed) throw apiError('CONNECTION_NOT_FOUND','Koneksi sudah ditutup.');
    if (page.jobs.size >= 6 || [...page.jobs.values()].some(job=>job.connectionId === input.id))
      throw apiError('QUERY_BUSY','Kueri masih berjalan di koneksi ini atau batas kueri aktif tercapai.');
    const id = randomBytes(18).toString('base64url');
    const job = {id,connectionId:input.id,startedAt:new Date().toISOString(),state:'running',controller:new AbortController()};
    page.jobs.set(id,job);
    ctx.cancel = () => { job.state = 'cancelling'; job.controller.abort(); };
    if (ctx.clientGone) ctx.cancel();
    try {
      const result = await entry.db.queryBatch(single ? [input.sql] : input.statements,{signal:job.controller.signal});
      if (!single) return result;
      if (result.failure) throw apiError(result.failure.code,result.failure.error);
      return result.results[0];
    } finally {
      ctx.cancel = null;
      page.jobs.delete(id);
    }
  }
  async function dispatch(page, action, input, ctx) {
    if (!isObject(input)) throw new Error('Isi permintaan tidak valid.');
    if (action === 'diagnosticPing') return true;
    if (action === 'browserReport') {
      if (!BROWSER_FAILURES.has(input.kind) || !validRequestId(input.requestId))
        throw apiError('INVALID_BROWSER_REPORT','Laporan browser tidak valid.');
      const minute = Math.floor(Date.now()/60000);
      if (page.reportMinute !== minute) { page.reportMinute = minute; page.reportCount = 0; }
      if (++page.reportCount > 20) throw apiError('BROWSER_REPORT_LIMIT','Batas laporan browser tercapai.');
      note(ctx,'browser_report',{kind:input.kind, relatedRequestId:input.requestId});
      return true;
    }
    if (action === 'profilesList') return profiles.list();
    if (action === 'saveProfile') return profiles.save(input.config,input.id);
    if (action === 'deleteProfile') return profiles.remove(input.id);
    if (action === 'processes') return {items:[...page.jobs.values()].map(({id,connectionId,startedAt,state})=>({id,connectionId,startedAt,state}))};
    if (action === 'cancelQuery') {
      const job = page.jobs.get(input.queryId);
      if (!job) throw apiError('QUERY_NOT_FOUND','Kueri tidak ditemukan atau sudah selesai.');
      job.state = 'cancelling';
      job.controller.abort();
      return true;
    }
    if (action === 'connect' || action === 'test') return open(page,input,ctx,action === 'test');
    const entry = page.sessions.get(input.id);
    if (!entry) throw apiError('CONNECTION_NOT_FOUND','Koneksi tidak ditemukan atau sudah ditutup.');
    if (action === 'disconnect') {
      page.sessions.delete(input.id);
      for (const job of page.jobs.values()) if (job.connectionId === input.id) {
        job.state = 'cancelling';
        job.controller.abort();
      }
      await closeSession(entry);
      return true;
    }
    if (action === 'addDatabase') {
      if (typeof input.database !== 'string' || !input.database)
        throw apiError('CONFIG_INVALID','Isi nama atau indeks database.');
      return open(page,{...entry.cfg,database:input.database},ctx);
    }
    if (action === 'queryBatch' || (action === 'query' && typeof entry.db.queryBatch === 'function'))
      return runJob(page,entry,input,ctx,action === 'query');
    if (entry.queued >= 24) throw new Error('Terlalu banyak permintaan untuk koneksi ini.');
    entry.queued++;
    const work = entry.tail.then(async () => {
      if (entry.closed) throw new Error('Koneksi sudah ditutup.');
      switch (action) {
        case 'list': return entry.db.list({pattern:input.pattern,cursor:input.cursor});
        case 'preview': return entry.db.preview({schema:input.schema,name:input.name,filter:input.filter,page:input.page});
        case 'exportTable': return entry.db.exportTable({schema:input.schema,name:input.name,filter:input.filter});
        case 'query': return entry.db.query(input.sql);
        case 'databases': return entry.db.databases();
        case 'functions': return entry.db.functions({pattern:input.pattern});
        case 'functionDefinition': return entry.db.functionDefinition(input.oid);
        case 'tableStructure': return entry.db.tableStructure({schema:input.schema,name:input.name});
        case 'previewStructure': return entry.db.previewStructure({structureToken:input.structureToken,operations:input.operations});
        case 'saveStructure': return entry.db.saveStructure({structureToken:input.structureToken,operations:input.operations,confirmDrop:input.confirmDrop});
        case 'tableSchemas': return entry.db.tableSchemas();
        case 'previewCreateTable': return entry.db.previewCreateTable({schema:input.schema,name:input.name,columns:input.columns});
        case 'createTable': return entry.db.createTable({schema:input.schema,name:input.name,columns:input.columns});
        case 'save': {
          const batch = input.tableToken !== undefined || input.inserts !== undefined || input.deletes !== undefined;
          return entry.db.save(batch ? {tableToken:input.tableToken,changes:input.changes,inserts:input.inserts,deletes:input.deletes} : input.changes);
        }
        case 'previewChanges': return entry.db.previewChanges({tableToken:input.tableToken,changes:input.changes,inserts:input.inserts,deletes:input.deletes});
        default: throw new Error('Aksi tidak didukung.');
      }
    });
    entry.tail = work.catch(() => {});
    try { return await work; }
    finally { entry.queued--; }
  }

  async function request(req,res,ctx) {
    const address = server.address();
    const expectedHost = address && HOST + ':' + address.port;
    if (req.socket.remoteAddress !== HOST || req.headers.host !== expectedHost)
      return fail(ctx,res,403,'HOST_REJECTED','Host lokal tidak valid.');
    if (desktopSecret) {
      const supplied=req.headers['x-tablefree-desktop-token'];
      if (typeof supplied!=='string' || !/^[0-9a-f]{64}$/.test(supplied) ||
          !timingSafeEqual(Buffer.from(supplied,'utf8'),desktopSecret))
        return fail(ctx,res,403,'DESKTOP_ONLY','Akses hanya melalui jendela TableFree desktop.');
    }
    if (isClosing) return fail(ctx,res,503,'SERVER_CLOSING','Server sedang ditutup.');
    if (req.method === 'GET' && ASSETS.has(req.url)) {
      const [file,type] = ASSETS.get(req.url);
      let data = await readFile(path.join(assetsDir,file));
      if (file === 'index.html') {
        data = data.toString('utf8');
        if (!data.includes('__NUSA_TOKEN__')) throw new Error('Token keamanan halaman tidak ditemukan.');
        data = data.replace('__NUSA_TOKEN__',newPage());
        if (desktopSecret && macWindowChrome) data = data.replace('<html lang="id">','<html lang="id" data-window-chrome="mac">');
      }
      return respond(res,200,type,data);
    }
    if (req.url !== '/api') return json(res,404,{error:'Halaman tidak ditemukan.'});
    if (req.method !== 'POST') return fail(ctx,res,405,'METHOD_REJECTED','Metode tidak diizinkan.');
    if (req.headers.origin !== 'http://' + expectedHost || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))
      return fail(ctx,res,403,'ORIGIN_REJECTED','Akses hanya dari halaman TableFree.');
    if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || ''))
      return fail(ctx,res,415,'CONTENT_TYPE_REJECTED','Format yang diharapkan: application/json.');
    const token = req.headers['x-nusa-token'];
    if (typeof token !== 'string' || !TOKEN.test(token) || !pages.has(token))
      return fail(ctx,res,403,'TOKEN_REJECTED','Token halaman tidak valid. Muat ulang TableFree.');
    const page = pages.get(token);
    if (Date.now() - page.lastSeen >= pageIdleMs && !page.pending) {
      pages.delete(token);
      void closePage(page);
      return fail(ctx,res,403,'PAGE_EXPIRED','Sesi halaman kedaluwarsa. Muat ulang TableFree.');
    }
    if (Number(req.headers['content-length']) > MAX_BODY) {
      res.setHeader('Connection','close');
      return fail(ctx,res,413,'BODY_TOO_LARGE','Permintaan terlalu besar.');
    }
    if (page.pending >= 48) return fail(ctx,res,429,'REQUEST_LIMIT','Terlalu banyak permintaan untuk halaman ini.');
    page.pending++;
    page.lastSeen = Date.now();
    try {
      const data = await readBody(req);
      if (!isObject(data) || !ACTIONS.has(data.action)) return fail(ctx,res,400,'ACTION_REJECTED','Aksi tidak didukung.');
      ctx.action = data.action;
      const connecting = CONNECTION_ACTIONS.has(ctx.action);
      if (connecting) note(ctx,'request_accepted',{stage:'validation'});
      try {
        const result = await dispatch(page,ctx.action,data.payload ?? {},ctx);
        if (!res.destroyed) json(res,200,{ok:true,data:result,...(ctx.fromBrowser ? {requestId:ctx.id} : {})});
      } catch (err) {
        const codes = ['CONFIG_INVALID','CONNECTION_LIMIT','CONNECTION_NOT_FOUND','CLIENT_DISCONNECTED',
          'INVALID_BROWSER_REPORT','BROWSER_REPORT_LIMIT','SAVE_RESULT_UNKNOWN','STRUCTURE_RESULT_UNKNOWN','QUERY_BUSY','QUERY_NOT_FOUND',
          'QUERY_CANCELLED','QUERY_BATCH_TIMEOUT','QUERY_RESULT_LIMIT','QUERY_FAILED',...Object.keys(CONNECTION_ERRORS)];
        if (connecting && !codes.includes(err.nusaCode)) {
          const d = connectionDiagnostic(err,ctx.stage);
          fail(ctx,res,200,d.code,CONNECTION_ERRORS[d.code],'connect_failure',{stage:d.stage});
        } else {
          const code = codes.includes(err.nusaCode) ? err.nusaCode : 'ACTION_FAILED';
          // SQL/constraint feedback stays in the originating browser response;
          // no underlying messages are copied to local diagnostic output.
          fail(ctx,res,200,code,errorMessage(err),connecting ? 'connect_failure' : 'action_failure',
            connecting ? {stage:ctx.stage ?? 'validation'} : {});
        }
      }
    } finally {
      page.pending--;
      page.lastSeen = Date.now();
    }
  }

  const server = http.createServer({headersTimeout:10000,requestTimeout:15000,maxHeaderSize:8192},(req,res) => {
    const supplied = req.headers['x-nusa-request-id'];
    const fromBrowser = validRequestId(supplied);
    const ctx = {id:fromBrowser ? supplied : randomBytes(12).toString('hex'), fromBrowser, started:performance.now()};
    res.setHeader('X-Nusa-Request-Id',ctx.id);
    if (req.url === '/api') res.once('close',() => {
      if (res.writableFinished) return;
      ctx.clientGone = true;
      note(ctx,'response_aborted',{code:'CLIENT_DISCONNECTED',stage:ctx.stage ?? 'http'});
      ctx.cancel?.();
    });
    request(req,res,ctx).catch(err => {
      if (!res.headersSent && !res.destroyed) {
        const code = err.nusaCode === 'BODY_TOO_LARGE' || err.nusaCode === 'INVALID_JSON' ? err.nusaCode : 'SERVER_FAILURE';
        fail(ctx,res,err.status || 500,code,err.status ? errorMessage(err) : 'Server lokal gagal memproses permintaan.');
      }
    });
  });
  server.on('close',() => {
    isClosing = true;
    clearInterval(timer);
    for (const page of pages.values()) void closePage(page);
    pages.clear();
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error('PORT harus berada pada rentang 1024–65535.');
    process.exitCode = 1;
  } else {
    const server = createLocalServer();
    server.on('error',err => {
      console.error(err.code === 'EADDRINUSE' ? 'Port sudah dipakai. Jalankan dengan PORT lain.' : 'Server lokal gagal dijalankan.');
      process.exitCode = 1;
    });
    server.listen(port,HOST,() => console.log('TableFree: http://' + HOST + ':' + port));
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal,() => {
      server.close();
      server.closeAllConnections();
    });
  }
}

module.exports = {createLocalServer};
