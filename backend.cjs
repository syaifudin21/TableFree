'use strict';
const net = require('node:net');
const tls = require('node:tls');
const { readFile } = require('node:fs/promises');
const { timingSafeEqual, createHash, randomBytes } = require('node:crypto');
const { Client: SSH } = require('ssh2');
const { Client: PG, Query: PGQuery } = require('pg');
const { createClient } = require('redis');

const CONNECTION_ERRORS = Object.freeze({
  CONFIG_INVALID:'Periksa pengaturan koneksi yang diisi.',
  SSH_FINGERPRINT_REQUIRED:'Masukkan fingerprint SSH yang sudah diverifikasi.',
  SSH_FINGERPRINT_MISMATCH:'Fingerprint host SSH tidak cocok. Periksa dengan admin sebelum mencoba lagi.',
  SSH_CREDENTIALS_MISSING:'Isi kata sandi SSH, pilih file kunci, atau gunakan ssh-agent.',
  SSH_KEY_INVALID:'Kunci SSH tidak dapat digunakan. Periksa format kunci dan passphrase.',
  SSH_AUTH_FAILED:'Autentikasi SSH ditolak. Periksa akun, kunci, atau kata sandi SSH.',
  SSH_FAILED:'Terowongan SSH gagal dibuka.',
  SSH_FORWARD_FAILED:'Bastion tidak dapat meneruskan koneksi ke database. Periksa alamat database dari bastion dan izin forwarding.',
  DB_AUTH_FAILED:'Autentikasi database ditolak. Periksa pengguna dan kata sandi.',
  DB_UNAVAILABLE:'Database belum siap menerima koneksi atau batas koneksinya tercapai.',
  DB_NOT_FOUND:'Database atau indeks tidak ditemukan.',
  DB_PERMISSION:'Akun tidak diizinkan melakukan pemeriksaan ini di database.',
  DB_CONNECT_FAILED:'Koneksi database gagal. Periksa pengaturan TLS, SSH, dan database.',
  DB_PROBE_FAILED:'Koneksi dibuka, tetapi database tidak menjawab pemeriksaan awal.',
  CONNECT_TIMEOUT:'Koneksi tidak siap sebelum batas waktu.',
  DNS_FAILED:'Nama host tidak dapat ditemukan dari proses TableFree.',
  NETWORK_UNREACHABLE:'Rute jaringan ke tujuan tidak tersedia. Periksa VPN atau jaringan.',
  CONNECTION_REFUSED:'Tujuan menolak koneksi. Periksa port dan layanan yang dituju.',
  CONNECTION_RESET:'Koneksi terputus sebelum pemeriksaan selesai.',
  TLS_CERTIFICATE:'Sertifikat TLS tidak dapat diverifikasi. Periksa CA dan nama host sertifikat.',
  TLS_FAILED:'Negosiasi TLS gagal. Periksa konfigurasi TLS di database.'
});
const STAGES = new Set(['validation','ssh','database_connect','database_probe','cleanup']);
function markedError(err, code, stage) {
  return Object.assign(new Error(err?.message || CONNECTION_ERRORS[code],{cause:err}),{nusaCode:code,nusaStage:stage,code:err?.code});
}
function connectionDiagnostic(err, fallback='database_connect') {
  if (typeof err?.nusaCode === 'string' && Object.hasOwn(CONNECTION_ERRORS,err.nusaCode))
    return {code:err.nusaCode,stage:STAGES.has(err.nusaStage) ? err.nusaStage : fallback};
  const stage = STAGES.has(fallback) ? fallback : 'database_connect';
  const native = err?.code;
  const message = typeof err?.message === 'string' ? err.message : '';
  let code;
  if (stage === 'validation') code = 'CONFIG_INVALID';
  else if (['ETIMEDOUT','ERR_SOCKET_CONNECTION_TIMEOUT'].includes(native) || err?.level === 'client-timeout' ||
      ['ConnectionTimeoutError','SocketTimeoutError','TimeoutReadError','TimeoutError'].includes(err?.constructor?.name) ||
      /^(timeout expired|Query read timeout|Connection terminated due to connection timeout)$/i.test(message)) code = 'CONNECT_TIMEOUT';
  else if (['ENOTFOUND','EAI_AGAIN','EAI_FAIL','EAI_NONAME'].includes(native)) code = 'DNS_FAILED';
  else if (['EHOSTUNREACH','ENETUNREACH','ENETDOWN','EHOSTDOWN','EACCES','EPERM'].includes(native)) code = 'NETWORK_UNREACHABLE';
  else if (native === 'ECONNREFUSED') code = 'CONNECTION_REFUSED';
  else if (['CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','CERT_REVOKED','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT','UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    'ERR_TLS_CERT_ALTNAME_INVALID'].includes(native)) code = 'TLS_CERTIFICATE';
  else if ((typeof native === 'string' && /^(ERR_TLS_|ERR_SSL_)/.test(native)) || /^The server does not support SSL connections$/i.test(message)) code = 'TLS_FAILED';
  else if (['ECONNRESET','EPIPE','ECONNABORTED'].includes(native) ||
    err?.constructor?.name === 'SocketClosedUnexpectedlyError' || /^Connection terminated unexpectedly$/i.test(message)) code = 'CONNECTION_RESET';
  else if (stage === 'ssh') {
    if (err?.level === 'client-authentication') code = 'SSH_AUTH_FAILED';
    else if (/^Cannot parse privateKey:|^Unsupported key format/i.test(message)) code = 'SSH_KEY_INVALID';
    else code = 'SSH_FAILED';
  } else if (['28P01','28000'].includes(native) || /^(NOAUTH|WRONGPASS)\b/.test(message)) code = 'DB_AUTH_FAILED';
  else if (native === '3D000' || /^ERR DB index is out of range\b/.test(message)) code = 'DB_NOT_FOUND';
  else if (native === '42501' || /^NOPERM\b/.test(message)) code = 'DB_PERMISSION';
  else if (['57P03','53300'].includes(native) || /^(LOADING|BUSY|CLUSTERDOWN)\b/.test(message)) code = 'DB_UNAVAILABLE';
  else code = stage === 'database_probe' ? 'DB_PROBE_FAILED' : 'DB_CONNECT_FAILED';
  return {code,stage};
}
function classifyConnection(err, stage) {
  const d = connectionDiagnostic(err,stage);
  return markedError(err,d.code,d.stage);
}
function host(s) {
  if (typeof s !== 'string' || (!net.isIP(s) && !/^[a-z0-9](?:[a-z0-9._-]{0,251}[a-z0-9])?$/i.test(s)))
    throw new Error('Nama host tidak valid.');
  return s;
}
function port(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error('Port harus antara 1 dan 65535.');
  return n;
}
function fingerprintMatches(key, fingerprint) {
  const actual = createHash('sha256').update(key).digest();
  const expected = Buffer.from(fingerprint.slice(7), 'base64');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}
function verifyTLS(target, cert) { return tls.checkServerIdentity(target, cert); }
function identifier(s) { return '"' + String(s).replaceAll('"', '""') + '"'; }
function tableIdentifier(s) {
  if (typeof s !== 'string' || !s || s.includes('\0') || Buffer.byteLength(s) > 63)
    throw new Error('Nama skema atau tabel tidak valid.');
  return identifier(s);
}
function boundedString(v, limit, label, fallback = '') {
  if (v == null) return fallback;
  if (typeof v !== 'string' || Buffer.byteLength(v) > limit || v.includes('\0'))
    throw new Error(label + ' tidak valid.');
  return v;
}
function validateConfig(input) {
  if (!input || typeof input !== 'object' || !['pg','redis'].includes(input.kind))
    throw new Error('Mesin database tidak didukung.');
  const kind = input.kind;
  const cfg = {
    kind, host: host(input.host), port: port(input.port), tls: input.tls === true,
    user: boundedString(input.user, 512, 'Pengguna'),
    password: boundedString(input.password, 65536, 'Kata sandi database'),
    database: boundedString(input.database, 512, 'Nama database') || (kind === 'pg' ? 'postgres' : '0')
  };
  if (kind === 'pg') {
    if (!cfg.user) throw new Error('Isi pengguna PostgreSQL.');
    if (Buffer.byteLength(cfg.database) > 63) throw new Error('Nama database PostgreSQL terlalu panjang.');
  } else if (!/^\d+$/.test(cfg.database) || Number(cfg.database) > 2147483647) {
    throw new Error('Database Redis harus berupa indeks numerik.');
  } else cfg.database = String(Number(cfg.database));
  if (input.ssh) {
    const s = input.ssh;
    cfg.ssh = {
      host: host(s.host), port: port(s.port),
      user: boundedString(s.user, 512, 'Pengguna SSH'),
      fingerprint: boundedString(s.fingerprint, 128, 'Fingerprint SSH'),
      password: boundedString(s.password, 65536, 'Kata sandi SSH'),
      privateKey: boundedString(s.privateKey, 131072, 'Kunci SSH'),
      passphrase: boundedString(s.passphrase, 65536, 'Passphrase SSH')
    };
  }
  if (!cfg.tls && !cfg.ssh && !['127.0.0.1','::1','localhost'].includes(cfg.host))
    throw new Error('Untuk host jarak jauh, aktifkan TLS atau SSH.');
  return cfg;
}
function isReadQuery(sql) {
  let i = 0;
  for (;;) {
    while (/\s/.test(sql[i] || '')) i++;
    if (sql.startsWith('--', i)) {
      const newline = sql.indexOf('\n', i);
      if (newline === -1) return false;
      i = newline + 1;
    } else if (sql.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (depth && i < sql.length) {
        if (sql.startsWith('/*', i)) { depth++; i += 2; }
        else if (sql.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) return false;
    } else return /^(SELECT|WITH|SHOW|VALUES|TABLE|EXPLAIN)\b/i.test(sql.slice(i));
  }
}
// Fetch one additional row to tell the user that there are more. The query runs
// inside a transaction which is always rolled back, closing the suspended portal.
// PostgreSQL's ordinary pg.Query would otherwise request every subsequent batch.
class PreviewQuery extends PGQuery {
  _getRows(connection) {
    connection.execute({ portal: this.portal, rows: 501 });
    connection.sync();
  }
  handlePortalSuspended() { /* Wait for ReadyForQuery instead of fetching again. */ }
}
class ExportQuery extends PGQuery {
  _getRows(connection) {
    connection.execute({portal:this.portal,rows:5001});
    connection.sync();
  }
  handleRowDescription(msg) {
    super.handleRowDescription(msg);
    this._accumulateRows = false;
  }
  handlePortalSuspended() { /* Stop at the single bounded fetch. */ }
}
function validateReadStatement(sql) {
  if (typeof sql !== 'string' || !sql.trim() || sql.includes('\0') || Buffer.byteLength(sql) > 100000)
    throw new Error('Masukkan satu pernyataan SQL (maks. 100.000 byte).');
  if (!isReadQuery(sql)) throw new Error('Editor hanya menerima kueri baca-saja (read-only). Gunakan edit sel untuk menyimpan perubahan.');
}
function resultBudget(columns, maximum) {
  const rows = [];
  let remaining = maximum - Buffer.byteLength(JSON.stringify(columns)) - 512;
  let truncated = false;
  return {
    rows, get truncated() { return truncated; },
    push(row,limit) {
      if (truncated) return;
      if (rows.length >= limit || row.some(cell=>typeof cell === 'string' && cell.length > remaining)) {
        truncated = true; return;
      }
      const bytes = Buffer.byteLength(JSON.stringify(row))+1;
      if (bytes > remaining) { truncated = true; return; }
      remaining -= bytes;
      rows.push(row);
    }
  };
}
const EDITABLE_TYPES = new Set([
  'text','varchar','bpchar','name','bool','int2','int4','int8','numeric','float4','float8',
  'date','time','timetz','timestamp','timestamptz','uuid','inet','cidr','macaddr','macaddr8','json','jsonb'
]);
const TABLE_META = `
  SELECT c.oid::text, i.indexrelid::text, a.attname::text, a.attnum,
         a.atttypid::text, a.atttypmod, a.attcollation::text, tn.nspname::text, t.typname::text,
         COALESCE(i.indexrelid IS NOT NULL AND a.attnum = ANY(k.conkey[1:i.indnkeyatts]),false),
         a.attgenerated <> '', a.attidentity <> '', a.attnotnull,
         pg_catalog.has_column_privilege(c.oid, a.attnum, 'UPDATE'),
         pg_catalog.has_column_privilege(c.oid, a.attnum, 'INSERT'),
         pg_catalog.has_table_privilege(c.oid,'INSERT'),
         pg_catalog.has_table_privilege(c.oid,'DELETE'),
         pg_catalog.has_table_privilege(c.oid,'SELECT'),
         d.oid::text, d.xmin::text
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_type AS t ON t.oid = a.atttypid
  LEFT JOIN pg_catalog.pg_namespace AS tn ON tn.oid = t.typnamespace
  LEFT JOIN pg_catalog.pg_constraint AS k ON k.conrelid = c.oid AND k.contype = 'p'
  LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = k.conindid AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indislive
  LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid=c.oid AND d.adnum=a.attnum
  WHERE n.nspname = $1 AND c.relname = $2 AND n.nspname <> 'information_schema'
    AND pg_catalog.left(n.nspname, 3) <> 'pg_' AND NOT pg_catalog.pg_is_in_recovery()
    AND c.relkind = 'r' AND c.relpersistence IN ('p', 'u') AND NOT c.relispartition AND NOT c.relhasrules
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits WHERE inhparent = c.oid OR inhrelid = c.oid)
  ORDER BY a.attnum
`;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_ROW_TOKENS = 2000;
const MAX_TABLE_TOKENS = 256;
const FUNCTION_CATALOG = `
  FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace
  WHERE p.prokind = 'f' AND n.nspname <> 'information_schema'
    AND pg_catalog.left(n.nspname,3) <> 'pg_'
    AND pg_catalog.has_schema_privilege(n.oid,'USAGE')
    AND pg_catalog.has_function_privilege(p.oid,'EXECUTE')
`;
function asTable(result) {
  return { columns: result.fields.map(f => f.name), rows: result.rows.slice(0, 500).map(row => row.map(v => {
    if (v === null) return null;
    if (Buffer.isBuffer(v)) return 'Biner (' + v.length + ' byte)';
    if (v instanceof Date) return v.toISOString();
    return (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 4096);
  })), detail: result.rows.length > 500 ? 'Menampilkan 500 baris pertama' : (result.rowCount ?? result.rows.length) + ' baris' };
}
const FILTER_TYPES = new Set([
  'bool','int2','int4','int8','numeric','float4','float8','text','varchar','bpchar','name',
  'uuid','date','time','timetz','timestamp','timestamptz','inet','cidr','macaddr','macaddr8','json','jsonb'
]);
const FILTER_COMPARE = new Map([
  ['eq','='],['neq','<>'],['gt','>'],['gte','>='],['lt','<'],['lte','<=']
]);
const RAW_COMP = new Map([['=','eq'],['<>','neq'],['!=','neq'],['>','gt'],['>=','gte'],['<','lt'],['<=','lte']]);
const FILTER_MAX_BYTES = 8192;
const RAW_SYNTAX = 'Filter Raw harus berupa satu kondisi WHERE. Gunakan kolom, nilai literal, operator perbandingan, AND/OR/NOT, IN, BETWEEN, IS NULL, atau LIKE/ILIKE.';

function tokenizeRaw(sql) {
  if (typeof sql !== 'string' || Buffer.byteLength(sql) > FILTER_MAX_BYTES || !sql.trim() || sql.includes('\0'))
    throw new Error('Isi kondisi Raw dengan maksimal 8 KiB teks.');
  const tokens = [];
  let at = 0;
  while (at < sql.length) {
    if (tokens.length >= 512) throw new Error('Kondisi Raw terlalu rumit.');
    if (/\s/.test(sql[at])) { at++; continue; }
    const prefix = sql[at];
    const escaped = (prefix === 'e' || prefix === 'E') && sql[at+1] === "'";
    if (prefix === '"' || prefix === "'" || escaped) {
      const quote = escaped ? "'" : prefix;
      if (escaped) at++;
      at++;
      let value = '';
      let closed = false;
      for (; at < sql.length; at++) {
        const ch = sql[at];
        if (ch === quote) {
          if (sql[at+1] === quote) { value += quote; at++; continue; }
          at++;
          closed = true;
          break;
        }
        if (escaped && ch === '\\') {
          const escapes = {'\\':'\\', "'":"'", n:'\n', r:'\r', t:'\t'};
          const next = sql[++at];
          if (!Object.hasOwn(escapes,next)) throw new Error('Escape Raw tidak didukung. Gunakan kutip ganda berulang atau escape umum di E-string.');
          value += escapes[next];
        } else value += ch;
      }
      if (!closed || (quote === '"' && !value)) throw new Error('Kutip filter Raw belum seimbang.');
      tokens.push({type:quote === '"' ? 'identifier' : 'string',value});
      continue;
    }
    const rest = sql.slice(at);
    const word = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(rest)?.[0];
    if (word) {
      tokens.push({type:'word',value:word.toLowerCase()});
      at += word.length;
      continue;
    }
    const number = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?/.exec(rest)?.[0];
    if (number) {
      tokens.push({type:'number',value:number});
      at += number.length;
      continue;
    }
    const op = /^(?:>=|<=|<>|!=|[=<>(),])/.exec(rest)?.[0];
    if (!op) throw new Error(RAW_SYNTAX);
    tokens.push({type:'syntax',value:op});
    at += op.length;
  }
  return tokens;
}

function compilePreviewFilter(filter, columns) {
  const values = [];
  const empty = {where:'',values};
  if (filter == null) return empty;
  if (typeof filter !== 'object' || Array.isArray(filter)) throw new Error('Filter tabel tidak valid.');

  function column(name) {
    if (typeof name !== 'string' || !columns.has(name))
      throw new Error('Kolom filter tidak ditemukan. Muat ulang tabel dan pilih kolom yang tersedia.');
    return {name, type:columns.get(name), sql:'t.'+identifier(name)};
  }
  function value(input, type) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input) || (Number.isInteger(input) && !Number.isSafeInteger(input)))
        throw new Error('Kirim angka besar filter sebagai teks, bukan sebagai angka JSON.');
      input = String(input);
    } else if (typeof input === 'boolean') input = String(input);
    if (typeof input !== 'string' || input.includes('\0') || Buffer.byteLength(input) > FILTER_MAX_BYTES)
      throw new Error('Nilai filter harus berupa teks, angka, atau boolean (maks. 8 KiB). Untuk NULL gunakan IS NULL.');
    if (values.length >= 128) throw new Error('Filter berisi terlalu banyak nilai.');
    values.push(input);
    return '$' + values.length + '::pg_catalog.' + identifier(type);
  }
  function scalar(c) {
    if (!FILTER_TYPES.has(c.type)) throw new Error('Tipe kolom ini hanya mendukung filter IS NULL dan IS NOT NULL.');
    return 'CAST(' + c.sql + ' AS pg_catalog.' + identifier(c.type) + ')';
  }
  function condition(c, operator, raw) {
    if (operator === 'is_null') return '(' + c.sql + ' IS NULL)';
    if (operator === 'is_not_null') return '(' + c.sql + ' IS NOT NULL)';
    if (FILTER_COMPARE.has(operator)) {
      const lhs = scalar(c);
      if (c.type === 'json') throw new Error('Kolom JSON tidak mendukung perbandingan langsung. Pakai LIKE atau ILIKE.');
      return '(' + lhs + ' OPERATOR(pg_catalog.' + FILTER_COMPARE.get(operator) + ') ' + value(raw,c.type) + ')';
    }
    if (['contains','starts','ends','like','ilike'].includes(operator)) {
      const lhs = scalar(c);
      if (typeof raw !== 'string') throw new Error('Filter pencocokan membutuhkan nilai teks.');
      if (['contains','starts','ends'].includes(operator)) {
        raw = raw.replace(/[\\%_]/g,ch=>'\\'+ch);
        if (operator !== 'starts') raw = '%' + raw;
        if (operator !== 'ends') raw += '%';
      }
      return '(CAST(' + lhs + ' AS pg_catalog.text) OPERATOR(pg_catalog.' + (operator === 'ilike' ? '~~*' : '~~') + ') ' + value(raw,'text') + ')';
    }
    throw new Error('Operator filter tidak didukung.');
  }
  if (filter.mode === 'columns') {
    if (!Array.isArray(filter.rules) || filter.rules.length > 32)
      throw new Error('Gunakan maksimal 32 aturan kolom.');
    if (!filter.rules.length) return empty;
    const where = filter.rules.map(rule => {
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error('Aturan filter tidak valid.');
      return condition(column(rule.column),rule.operator,rule.value);
    }).join(' AND ');
    return {where:' WHERE '+where,values};
  }
  if (filter.mode !== 'raw') throw new Error('Mode filter tidak didukung.');

  const tokens = tokenizeRaw(filter.sql);
  let cursor = 0, depth = 0;
  function take(type,v) {
    const token = tokens[cursor];
    if (token?.type !== type || (v !== undefined && token.value !== v)) return null;
    cursor++;
    return token;
  }
  const word = w => take('word',w);
  const syntax = s => take('syntax',s);
  function expect(x) { if (!x) throw new Error(RAW_SYNTAX); return x; }
  function literal() {
    const token = take('string') || take('number') || word('true') || word('false');
    return expect(token).value;
  }
  function predicate() {
    const ident = expect(take('identifier') || take('word'));
    const c = column(ident.value);
    const op = tokens[cursor]?.type === 'syntax' && RAW_COMP.get(tokens[cursor].value);
    if (op) {
      cursor++;
      return condition(c,op,literal());
    }
    if (word('is')) {
      const invert = Boolean(word('not'));
      if (word('null')) return condition(c,invert ? 'is_not_null' : 'is_null');
      const bool = word('true') || word('false') || word('unknown');
      if (!bool || c.type !== 'bool') throw new Error(RAW_SYNTAX);
      return '(' + scalar(c) + ' IS ' + (invert ? 'NOT ' : '') + bool.value.toUpperCase() + ')';
    }
    const invert = Boolean(word('not'));
    let result;
    if (word('in')) {
      expect(syntax('('));
      const parts = [condition(c,'eq',literal())];
      while (syntax(',')) parts.push(condition(c,'eq',literal()));
      expect(syntax(')'));
      result = '(' + parts.join(' OR ') + ')';
    } else if (word('between')) {
      const left = condition(c,'gte',literal());
      expect(word('and'));
      result = '(' + left + ' AND ' + condition(c,'lte',literal()) + ')';
    } else {
      const like = word('like') || word('ilike');
      if (like) result = condition(c,like.value,expect(take('string')).value);
      else if (!invert && c.type === 'bool') return '(' + scalar(c) + ')';
      else throw new Error(RAW_SYNTAX);
    }
    return invert ? '(NOT ' + result + ')' : result;
  }
  function atom() {
    if (++depth > 16) throw new Error('Filter Raw melebihi 16 tingkat kurung atau negasi.');
    try {
      if (word('not')) return '(NOT ' + atom() + ')';
      if (syntax('(')) {
        const nested = expression();
        expect(syntax(')'));
        return '(' + nested + ')';
      }
      return predicate();
    } finally { depth--; }
  }
  function conjunction() {
    const parts = [atom()];
    while (word('and')) parts.push(atom());
    return parts.length > 1 ? '(' + parts.join(' AND ') + ')' : parts[0];
  }
  function expression() {
    const parts = [conjunction()];
    while (word('or')) parts.push(conjunction());
    return parts.length > 1 ? '(' + parts.join(' OR ') + ')' : parts[0];
  }

  word('where');
  const result = expression();
  if (cursor !== tokens.length) throw new Error(RAW_SYNTAX);
  return {where:' WHERE '+result,values};
}

const TYPE_ALIASES = new Map(Object.entries({
  smallint:'int2',int2:'int2',integer:'int4',int:'int4',int4:'int4',bigint:'int8',int8:'int8',
  real:'float4',float4:'float4','double precision':'float8',float8:'float8',
  numeric:'numeric',decimal:'numeric',boolean:'bool',bool:'bool',text:'text',
  varchar:'varchar','character varying':'varchar',char:'bpchar',character:'bpchar',bpchar:'bpchar',
  bytea:'bytea',uuid:'uuid',json:'json',jsonb:'jsonb',date:'date',interval:'interval',
  timestamp:'timestamp','timestamp without time zone':'timestamp',timestamptz:'timestamptz','timestamp with time zone':'timestamptz',
  time:'time','time without time zone':'time',timetz:'timetz','time with time zone':'timetz',
  inet:'inet',cidr:'cidr',macaddr:'macaddr',macaddr8:'macaddr8'
}));
const STRUCTURE_MAX_OPS = 50;
const STRUCTURE_MAX_COLUMNS = 100;
const MAX_STRUCTURE_TOKENS = 256;
const SYSTEM_COLS = new Set(['ctid','tableoid','xmin','xmax','cmin','cmax']);
function schemaIdentifier(schema) {
  const name = tableIdentifier(schema);
  if (schema === 'information_schema' || schema.startsWith('pg_')) throw new Error('Skema sistem tidak dapat diubah.');
  return name;
}
function newColumnIdentifier(name) {
  const quoted = tableIdentifier(name);
  if (!name.trim() || SYSTEM_COLS.has(name)) throw new Error('Nama kolom baru tidak valid.');
  return quoted;
}
function ddlType(spec) {
  if (typeof spec !== 'string' || spec.length > 80 || spec.includes('\0'))
    throw new Error('Tipe PostgreSQL tidak didukung.');
  const input = spec.trim().toLowerCase().replace(/\s+/g,' ');
  const m = /^([a-z0-9]+(?: [a-z0-9]+)*)(?: ?\( *(\d+) *(?:, *(\d+) *)?\))?(?: (with(?:out)? time zone))?$/.exec(input);
  const alias = m && (m[4] ? m[1]+' '+m[4] : m[1]);
  const type = TYPE_ALIASES.get(alias);
  if (!type) throw new Error('Tipe PostgreSQL tidak didukung.');
  const [, , first, second] = m;
  const a = Number(first), b = Number(second);
  let suffix = '';
  if (first !== undefined) {
    if (type === 'varchar' || type === 'bpchar') {
      if (a<1 || a>1000000 || second!==undefined) throw new Error('Panjang karakter harus antara 1 dan 1.000.000.');
      suffix = '('+a+')';
    } else if (type === 'numeric') {
      const scale = second === undefined ? 0 : b;
      if (a<1 || a>1000 || scale>a) throw new Error('Gunakan presisi numerik 1–1.000 dan skala 0 sampai presisi.');
      suffix = '('+a+','+scale+')';
    } else if (['timestamp','timestamptz','time','timetz'].includes(type)) {
      if (a<0 || a>6 || second!==undefined) throw new Error('Presisi waktu harus antara 0 dan 6.');
      suffix = '('+a+')';
    } else throw new Error('Tipe ini tidak menerima modifier.');
  } else if (alias === 'char' || alias === 'character') suffix = '(1)';
  return {type,sql:'pg_catalog.'+type+suffix};
}
function nullableFlag(value,fallback) {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error('Status NULL harus berupa boolean.');
  return value;
}
function structurePlan(schema,name,columns,operations) {
  if (!Array.isArray(operations) || !operations.length || operations.length > STRUCTURE_MAX_OPS)
    throw new Error('Siapkan 1–50 perubahan struktur.');
  const target = 'ALTER TABLE ONLY '+schemaIdentifier(schema)+'.'+tableIdentifier(name)+' ';
  const current = new Map(columns.map(c=>[c.name,{...c}]));
  const statements=[];
  let drops = 0;
  for (const op of operations) {
    if (!op || typeof op !== 'object' || Array.isArray(op)) throw new Error('Perubahan struktur tidak valid.');
    const quoted = tableIdentifier(op.name);
    const column = current.get(op.name);
    if (op.action === 'add') {
      newColumnIdentifier(op.name);
      if (column) throw new Error('Nama kolom sudah dipakai.');
      const next = ddlType(op.type);
      const nullable = nullableFlag(op.nullable,true);
      statements.push(target+'ADD COLUMN '+quoted+' '+next.sql+(nullable?'':' NOT NULL'));
      current.set(op.name,{name:op.name,type:op.type,nullable,identity:false,generated:false,primary:false});
      continue;
    }
    if (!column) throw new Error('Kolom tidak ditemukan dalam rencana perubahan.');
    switch(op.action) {
      case 'rename': {
        const newName = newColumnIdentifier(op.newName);
        if (op.name === op.newName) break;
        if (current.has(op.newName)) throw new Error('Nama kolom baru sudah dipakai.');
        statements.push(target+'RENAME COLUMN '+quoted+' TO '+newName);
        current.delete(op.name);
        current.set(op.newName,{...column,name:op.newName});
        break;
      }
      case 'type': {
        const type = ddlType(op.type);
        if (column.identity || column.generated) throw new Error('Tipe kolom identity atau generated tidak dapat diubah di sini.');
        const old = ddlType(column.type);
        if (old.sql === type.sql) break;
        statements.push(target+'ALTER COLUMN '+quoted+' TYPE '+type.sql);
        current.set(op.name,{...column,type:op.type});
        break;
      }
      case 'nullable': {
        const nullable = nullableFlag(op.nullable);
        if (nullable === column.nullable) break;
        if (nullable && (column.primary || column.identity)) throw new Error('Kolom primary key atau identity harus tetap NOT NULL.');
        statements.push(target+'ALTER COLUMN '+quoted+(nullable?' DROP NOT NULL':' SET NOT NULL'));
        current.set(op.name,{...column,nullable});
        break;
      }
      case 'drop':
        statements.push(target+'DROP COLUMN '+quoted+' RESTRICT');
        drops++;
        current.delete(op.name);
        break;
      default: throw new Error('Operasi struktur tidak didukung.');
    }
  }
  return {statements,drops};
}
function createTablePlan(schema,name,columns) {
  const target = 'CREATE TABLE '+schemaIdentifier(schema)+'.'+tableIdentifier(name);
  if (!name.trim()) throw new Error('Nama tabel baru tidak valid.');
  if (!Array.isArray(columns) || !columns.length || columns.length > STRUCTURE_MAX_COLUMNS)
    throw new Error('Tabel baru membutuhkan 1–100 kolom.');
  const seen=new Set(), primary=[], definitions=[];
  for (const c of columns) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('Kolom tabel baru tidak valid.');
    const n = newColumnIdentifier(c.name);
    if (seen.has(c.name)) throw new Error('Nama kolom tabel baru tidak boleh duplikat.');
    seen.add(c.name);
    const t = ddlType(c.type);
    if (c.primary !== undefined && typeof c.primary !== 'boolean') throw new Error('Primary key harus berupa boolean.');
    const nullable = nullableFlag(c.nullable,true);
    if (c.primary) {
      if (t.type === 'json') throw new Error('Kolom JSON tidak bisa menjadi primary key; gunakan tipe dengan indeks B-tree.');
      primary.push(n);
    }
    definitions.push(n+' '+t.sql+((c.primary || !nullable)?' NOT NULL':''));
  }
  if (primary.length>32) throw new Error('Primary key maksimal 32 kolom.');
  if (primary.length) definitions.push('PRIMARY KEY ('+primary.join(', ')+')');
  return {statements:[target+' ('+definitions.join(', ')+')']};
}
const STRUCTURE_CATALOG = `
  SELECT c.oid::text,c.relkind::text,c.relpersistence::text,c.relowner::text,
         c.relispartition,c.relhasrules,
         pg_catalog.pg_has_role(c.relowner,'USAGE') AND NOT pg_catalog.pg_is_in_recovery(),
         EXISTS (SELECT 1 FROM pg_catalog.pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid),
         a.attnum,a.attname::text,a.atttypid::text,a.atttypmod,a.attcollation::text,a.attnotnull,
         COALESCE(pg_catalog.to_jsonb(a)->>'attidentity',''),COALESCE(pg_catalog.to_jsonb(a)->>'attgenerated',''),
         COALESCE(i.indexrelid IS NOT NULL AND a.attnum=ANY(k.conkey[1:COALESCE((pg_catalog.to_jsonb(i)->>'indnkeyatts')::pg_catalog.int2,i.indnatts)]),false),
         pg_catalog.format_type(a.atttypid,a.atttypmod),d.oid::text,d.xmin::text,
         CASE WHEN COALESCE(pg_catalog.to_jsonb(a)->>'attgenerated','')='' THEN
           pg_catalog.left(pg_catalog.pg_get_expr(d.adbin,d.adrelid),8192) END
  FROM pg_catalog.pg_class AS c
  JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
  LEFT JOIN pg_catalog.pg_attribute AS a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
  LEFT JOIN pg_catalog.pg_constraint AS k ON k.conrelid=c.oid AND k.contype='p'
  LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid=k.conindid AND i.indisprimary
  LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid=c.oid AND d.adnum=a.attnum
  WHERE n.nspname=$1 AND c.relname=$2 AND n.nspname <> 'information_schema'
    AND pg_catalog.left(n.nspname,3)<>'pg_' AND pg_catalog.has_schema_privilege(n.oid,'USAGE')
    AND c.relkind IN ('r','p','v','m','f') AND c.relpersistence IN ('p','u')
    AND (pg_catalog.pg_has_role(c.relowner,'USAGE') OR pg_catalog.has_table_privilege(c.oid,'SELECT')
         OR pg_catalog.has_column_privilege(c.oid,a.attnum,'SELECT'))
  ORDER BY a.attnum
`;

async function tunnel(config, target, targetPort, identityPath, onForwardFailure) {
  if (!/^SHA256:[a-zA-Z0-9+/]{43}=?$/.test(config.fingerprint || '')) throw markedError(null,'SSH_FINGERPRINT_REQUIRED','ssh');
  if (!config.user) throw new Error('Isi pengguna SSH.');
  let fingerprintDenied = false;
  const options = { host: host(config.host), port: port(config.port), username: config.user,
    readyTimeout: 8000, keepaliveInterval: 10000, keepaliveCountMax: 2,
    hostVerifier: key => {
      const matches = fingerprintMatches(key, config.fingerprint);
      if (!matches) fingerprintDenied = true;
      return matches;
    } };
  if (config.privateKey || identityPath) {
    try { options.privateKey = config.privateKey || await readFile(identityPath); }
    catch (err) { throw markedError(err,'SSH_KEY_INVALID','ssh'); }
    if (config.passphrase) options.passphrase = config.passphrase;
  } else if (config.password) options.password = config.password;
  else if (process.env.SSH_AUTH_SOCK) options.agent = process.env.SSH_AUTH_SOCK;
  else throw markedError(null,'SSH_CREDENTIALS_MISSING','ssh');
  const conn = new SSH();
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    // This tunnel serves a single client. Do not leave an open forward behind.
    if (server.listening) server.close();
    const onForward = (err, stream) => {
      if (err) { onForwardFailure?.(); socket.destroy(); return; }
      if (socket.destroyed) { stream.destroy(); return; }
      stream.on('error', () => socket.destroy());
      stream.on('close', () => socket.destroy());
      socket.on('close', () => stream.destroy());
      socket.pipe(stream).pipe(socket);
    };
    try { conn.forwardOut('127.0.0.1', socket.remotePort, target, targetPort, onForward); }
    catch { onForwardFailure?.(); socket.destroy(); }
  });
  function close() {
    if (server.listening) server.close();
    for (const s of sockets) s.destroy();
    conn.end();
  }
  conn.on('error', () => {});
  conn.on('close', () => { if (server.listening) server.close(); for (const s of sockets) s.destroy(); });
  try {
    await new Promise((resolve, reject) => {
      const earlyClose = () => reject(new Error('Koneksi SSH ditutup sebelum siap.'));
      conn.once('close', earlyClose);
      conn.once('ready', () => { conn.off('close', earlyClose); resolve(); });
      conn.once('error', reject);
      conn.connect(options);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return { port: server.address().port, close };
  } catch (err) {
    close();
    if (fingerprintDenied) throw markedError(err,'SSH_FINGERPRINT_MISMATCH','ssh');
    throw err;
  }
}

async function connect(input, identityPath, {onStage,jobMode=false}={}) {
  let config;
  try { config = validateConfig(input); }
  catch (err) { throw classifyConnection(err,'validation'); }
  const target = config.host;
  const targetPort = config.port;
  const dbName = config.database;
  let link, forwardFailed = false;
  if (config.ssh) {
    onStage?.('ssh');
    try { link = await tunnel(config.ssh, target, targetPort, identityPath, () => { forwardFailed = true; }); }
    catch (err) { throw classifyConnection(err,'ssh'); }
  }
  const endpoint = link ? '127.0.0.1' : target;
  const destPort = link?.port ?? targetPort;
  let pg, redis;
  const options = config.tls ? { rejectUnauthorized: true, checkServerIdentity: (_, cert) => verifyTLS(target, cert), ...(!net.isIP(target) ? {servername: target} : {}) } : false;
  const rowTokens = new Map();
  const tableTokens = new Map();
  const structureTokens = new Map();
  let closing;
  function close() {
    if (!closing) closing = (async () => {
      rowTokens.clear();
      tableTokens.clear();
      structureTokens.clear();
      redis?.destroy();
      if (link) link.close();
      if (pg) await pg.end().catch(() => {});
    })();
    return closing;
  }
  let stage = 'database_connect';
  const probe = () => { stage = 'database_probe'; onStage?.(stage); };
  onStage?.(stage);
  try {
    if (config.kind === 'pg') {
      // Passing an empty string directly would let pg pick up PGPASSWORD or
      // ~/.pgpass even though the user left this profile's password blank.
      pg = new PG({ host: endpoint, port: destPort, user: config.user, password: config.password || (() => ''), database: dbName,
        ssl: options, sslnegotiation: 'postgres', connectionTimeoutMillis: 8000, query_timeout: 12000,
        options: '-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=3000 -c idle_in_transaction_session_timeout=15000' });
      pg.on('error', () => {});
      await pg.connect();
      probe();
      if (jobMode) {
        // A dedicated worker closes its connection on cancel, never sends a
        // backend PID or cancellation key, and asks newer servers to check
        // disconnected clients during long-running statements.
        await pg.query("SELECT pg_catalog.set_config('client_connection_check_interval','1s',false) WHERE pg_catalog.current_setting('server_version_num')::integer >= 140000");
      } else await pg.query('SELECT 1');
    } else {
      redis = createClient({ socket: { host: endpoint, port: destPort, connectTimeout: 8000,
        reconnectStrategy: false, ...(options ? { tls: true, ...options } : {}) },
        database: Number(dbName), username: config.user || undefined, password: config.password || undefined,
        commandOptions: { timeout: 12000, rejectInFlight: true }, disableOfflineQueue: true });
      redis.on('error', () => {});
      // connectTimeout only covers opening the socket, not the Redis handshake.
      let handshakeTimedOut = false;
      const handshakeTimer = setTimeout(() => { handshakeTimedOut = true; redis.destroy(); }, 12000);
      try { await redis.connect(); }
      catch (err) { throw handshakeTimedOut ? markedError(err,'CONNECT_TIMEOUT',stage) : err; }
      finally { clearTimeout(handshakeTimer); }
      probe();
      await redis.ping();
    }
  } catch (err) {
    const failure = forwardFailed ? markedError(err,'SSH_FORWARD_FAILED','ssh') : classifyConnection(err,stage);
    await close().catch(() => {});
    throw failure;
  }
  const pgQuery = (text, values, raw = false) => pg.query({
    text, values, rowMode: 'array', queryMode: 'extended',
    ...(raw ? {types:{getTypeParser: () => value => value}} : {})
  });
  async function requirePG(fn) {
    if (!pg) throw new Error('Pilih koneksi PostgreSQL.');
    return fn();
  }
  async function getMetadata(schema, name) {
    let rows;
    try { ({rows} = await pgQuery(TABLE_META, [schema,name])); }
    catch (err) {
      // Older PostgreSQL versions can still browse, even if not all safe-edit
      // catalog fields exist. Do not silently downgrade genuine SQL errors.
      if (err.code === '42703') return null;
      throw err;
    }
    if (!rows.length) return null;
    const columns = rows.filter(row=>row[2] != null).map(([, , name, , , , , typeSchema, type, key, generated, identity, notNull, canUpdate, canInsert], index) =>
      ({name, index, key, type, notNull, supported: typeSchema === 'pg_catalog' && EDITABLE_TYPES.has(type),
        editable: canUpdate && !key && !generated && !identity && typeSchema === 'pg_catalog' && EDITABLE_TYPES.has(type),
        insertable: canInsert && !generated && !identity && typeSchema === 'pg_catalog' && EDITABLE_TYPES.has(type)}));
    const keys = columns.filter(c => c.key);
    const safeKeys = keys.length > 0 && keys.every(c=>c.supported && c.type !== 'json');
    const canMatchRows = safeKeys && rows[0][17];
    if (!canMatchRows) for (const c of columns) c.editable = false;
    const canInsertDefault = rows[0][15] === true;
    const canInsert = canInsertDefault || columns.some(c=>c.insertable);
    const canDelete = Boolean(canMatchRows && rows[0][16]);
    const canUpdate = columns.some(c=>c.editable);
    if (!canInsert && !canDelete && !canUpdate) return null;
    return {oid:rows[0][0],columns,keys,safeKeys,canInsert,canInsertDefault,canDelete,canUpdate,signature:JSON.stringify(rows)};
  }
  async function rollback() {
    try { await pg.query('ROLLBACK'); }
    catch (err) { await close(); throw err; }
  }
  function expireTokens() {
    const threshold = Date.now() - TOKEN_TTL_MS;
    for (const [collection,max] of [[rowTokens,MAX_ROW_TOKENS],[tableTokens,MAX_TABLE_TOKENS],[structureTokens,MAX_STRUCTURE_TOKENS]]) {
      for (const [k,t] of collection) {
        if (t.at > threshold) break;
        collection.delete(k);
      }
      while (collection.size > max) collection.delete(collection.keys().next().value);
    }
  }
  async function readStructure(schema,name) {
    const {rows} = await pgQuery(STRUCTURE_CATALOG,[schema,name]);
    if (!rows.length) throw new Error('Tabel tidak ditemukan atau struktur tidak dapat diakses.');
    const [oid,kind,persistence,owner,partition,rules,owns,inherited] = rows[0];
    const canEdit = kind === 'r' && ['p','u'].includes(persistence) && !partition && !rules && !inherited && owns === true;
    const columns = rows.filter(row=>row[9]!=null).map(row=>({
      name:row[9],type:row[17],nullable:!row[13],default:row[20],
      identity:Boolean(row[14]),generated:Boolean(row[15]),primary:Boolean(row[16])
    }));
    return {oid,owner,columns,canEdit,signature:JSON.stringify(rows)};
  }
  async function structureReadTransaction(work) {
    await pg.query('BEGIN READ ONLY');
    try {
      await pg.query('SET LOCAL search_path TO pg_catalog');
      return await work();
    } finally { await rollback(); }
  }
  async function tableStructure(schema,name) {
    schemaIdentifier(schema); tableIdentifier(name);
    return structureReadTransaction(async()=>{
      const snapshot=await readStructure(schema,name);
      let structureToken=null;
      if (snapshot.canEdit) {
        structureToken=randomBytes(24).toString('base64url');
        structureTokens.set(structureToken,{at:Date.now(),schema,name,...snapshot});
        expireTokens();
      }
      return {columns:snapshot.columns,canEdit:snapshot.canEdit,structureToken};
    });
  }
  function getStructureToken(token) {
    expireTokens();
    const found=structureTokens.get(token);
    if (!found) throw new Error('Token struktur tidak dikenal atau kedaluwarsa. Muat ulang struktur tabel.');
    return found;
  }
  function checkStructure(current,snapshot) {
    if (!current.canEdit || current.oid!==snapshot.oid || current.signature!==snapshot.signature)
      throw new Error('Struktur atau izin tabel berubah. Muat ulang sebelum menyimpan.');
  }
  function invalidateStructure(schema,name) {
    for (const collection of [rowTokens,tableTokens,structureTokens])
      for (const [token,r] of collection) if (r.schema===schema && r.name===name) collection.delete(token);
  }
  async function previewStructure(token,operations) {
    const snapshot=getStructureToken(token);
    return structureReadTransaction(async()=>{
      checkStructure(await readStructure(snapshot.schema,snapshot.name),snapshot);
      return structurePlan(snapshot.schema,snapshot.name,snapshot.columns,operations);
    });
  }
  async function ddlTransaction(work,onUnknown=()=>{}) {
    let committing=false;
    try {
      await pg.query('BEGIN READ WRITE');
      await pg.query('SET LOCAL search_path TO pg_catalog');
      const data=await work();
      committing=true;
      const result=await pg.query('COMMIT');
      if (result.command!=='COMMIT') throw new Error('Commit perubahan struktur tidak dikonfirmasi.');
      return data;
    } catch(err) {
      try { await rollback(); } catch {}
      if (committing && (!err.severity || /^(08|57P0)/.test(err.code || ''))) {
        onUnknown();
        throw Object.assign(new Error('Hasil perubahan struktur belum pasti. Muat ulang dan periksa sebelum mencoba lagi.'),
          {nusaCode:'STRUCTURE_RESULT_UNKNOWN'});
      }
      throw err;
    }
  }
  async function saveStructure(token,operations,confirmDrop) {
    const snapshot=getStructureToken(token);
    const plan=structurePlan(snapshot.schema,snapshot.name,snapshot.columns,operations);
    if (plan.drops && confirmDrop!==true)
      throw new Error('Konfirmasi penghapusan kolom diperlukan. Penghapusan permanen setelah tersimpan.');
    const clear=()=>invalidateStructure(snapshot.schema,snapshot.name);
    const result=await ddlTransaction(async()=>{
      checkStructure(await readStructure(snapshot.schema,snapshot.name),snapshot);
      const qualified=schemaIdentifier(snapshot.schema)+'.'+tableIdentifier(snapshot.name);
      try { await pg.query('LOCK TABLE ONLY '+qualified+' IN ACCESS EXCLUSIVE MODE NOWAIT'); }
      catch(err) {
        if(err.code==='55P03') throw new Error('Tabel sedang dipakai transaksi lain. Coba lagi setelah transaksi tersebut selesai.');
        throw err;
      }
      checkStructure(await readStructure(snapshot.schema,snapshot.name),snapshot);
      const deadline=Date.now()+24000;
      for (const statement of plan.statements) {
        if (Date.now()>deadline) throw new Error('Perubahan struktur terlalu lama dan dibatalkan.');
        await pgQuery(statement);
      }
      return {changed:plan.statements.length};
    },clear);
    if(result.changed) clear();
    return result;
  }
  async function tableSchemas() {
    const {rows}=await pgQuery(`
      SELECT n.nspname::text FROM pg_catalog.pg_namespace AS n
      WHERE n.nspname<>'information_schema' AND pg_catalog.left(n.nspname,3)<>'pg_'
        AND pg_catalog.has_schema_privilege(n.oid,'USAGE') AND pg_catalog.has_schema_privilege(n.oid,'CREATE')
      ORDER BY n.nspname LIMIT 500
    `);
    return {items:rows.map(([name])=>name)};
  }
  async function checkCreate(schema,name) {
    const {rows}=await pgQuery(`
      SELECT pg_catalog.has_schema_privilege(n.oid,'USAGE') AND pg_catalog.has_schema_privilege(n.oid,'CREATE'),
        EXISTS(SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace=n.oid AND c.relname=$2)
        OR EXISTS(SELECT 1 FROM pg_catalog.pg_type AS t WHERE t.typnamespace=n.oid AND t.typname=$2)
      FROM pg_catalog.pg_namespace AS n WHERE n.nspname=$1
    `,[schema,name]);
    if (!rows[0]?.[0]) throw new Error('Tidak ada izin USAGE dan CREATE pada skema tujuan.');
    if (rows[0][1]) throw new Error('Nama tabel sudah dipakai di skema ini.');
  }
  async function previewCreateTable(schema,name,columns) {
    const plan=createTablePlan(schema,name,columns);
    return structureReadTransaction(async()=>{
      await checkCreate(schema,name);
      return plan;
    });
  }
  async function createTable(schema,name,columns) {
    const plan=createTablePlan(schema,name,columns);
    return ddlTransaction(async()=>{
      await checkCreate(schema,name);
      await pgQuery(plan.statements[0]);
      return {schema,name};
    });
  }
  async function orderFor(schema, name, meta) {
    if (meta?.safeKeys)
      return {sql:' ORDER BY '+meta.keys.map(k=>'t.'+identifier(k.name)).join(', '), stable:true};
    const relation = await pgQuery(`
      SELECT c.relkind::text, EXISTS (SELECT 1 FROM pg_catalog.pg_inherits WHERE inhparent=c.oid),
        ARRAY(SELECT CASE WHEN tn.nspname = 'pg_catalog' AND typ.typname::text = ANY($3::pg_catalog.text[])
                    THEN a.attname::text ELSE NULL END
              FROM pg_catalog.pg_index AS idx
              CROSS JOIN LATERAL pg_catalog.unnest(idx.indkey) WITH ORDINALITY AS k(attnum,rank)
              JOIN pg_catalog.pg_attribute AS a ON a.attrelid=idx.indrelid AND a.attnum=k.attnum
              JOIN pg_catalog.pg_type AS typ ON typ.oid=a.atttypid
              JOIN pg_catalog.pg_namespace AS tn ON tn.oid=typ.typnamespace
              WHERE idx.indrelid=c.oid AND idx.indisprimary AND idx.indisvalid AND idx.indisready AND idx.indislive
                AND k.rank <= COALESCE((pg_catalog.to_jsonb(idx)->>'indnkeyatts')::pg_catalog.int2,idx.indnatts) ORDER BY k.rank)
      FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
      WHERE n.nspname=$1 AND c.relname=$2
    `,[schema,name,[...FILTER_TYPES].filter(t=>t !== 'json')]);
    const [kind,inherited,keys] = relation.rows[0] || [];
    const order = keys?.length && keys.every(k=>typeof k === 'string') ? keys.map(k=>'t.'+identifier(k)) : [];
    if (kind === 'r' && (!order.length || inherited)) order.push('t.tableoid','t.ctid');
    return {sql:order.length ? ' ORDER BY '+order.join(', ') : '', stable:Boolean(order.length)};
  }
  async function projectedTypes(qualified) {
    const {fields} = await pgQuery('SELECT t.* FROM ' + qualified + ' AS t LIMIT 0');
    const {rows} = await pgQuery(`SELECT typ.oid::text,typ.typname::text FROM pg_catalog.pg_type AS typ
      JOIN pg_catalog.pg_namespace AS n ON n.oid=typ.typnamespace
      WHERE n.nspname='pg_catalog' AND typ.oid=ANY($1::pg_catalog.oid[])`,[fields.map(f=>f.dataTypeID)]);
    const byOid = new Map(rows);
    return new Map(fields.map(f=>[f.name,byOid.get(String(f.dataTypeID))]));
  }
  async function pgPreview(schema, name, filter, page) {
    const offset = page?.offset ?? 0, limit = page?.limit ?? 100;
    if ((page != null && (typeof page !== 'object' || Array.isArray(page))) || !Number.isInteger(offset) ||
        offset < 0 || offset > 1000000 || !Number.isInteger(limit) || limit < 1 || limit > 500)
      throw new Error('Pagination tidak valid: offset 0–1.000.000 dan limit 1–500.');
    const qualified = tableIdentifier(schema) + '.' + tableIdentifier(name);
    await pg.query('BEGIN READ ONLY');
    try {
      await pg.query('SET LOCAL search_path TO pg_catalog');
      return await pgPreviewPage(schema,name,qualified,filter,offset,limit);
    } finally { await rollback(); }
  }
  async function pgPreviewPage(schema, name, qualified, filter, offset, limit) {
    const meta = await getMetadata(schema,name);
    const order = await orderFor(schema,name,meta);
    const {where,values} = filter == null ? {where:'',values:[]} :
      compilePreviewFilter(filter,await projectedTypes(qualified));
    const paging = ' LIMIT $' + (values.length+1) + '::pg_catalog.int8 OFFSET $' + (values.length+2) + '::pg_catalog.int8';
    const valuesWithPage = [...values,limit+1,offset];
    if (!meta) {
      const result = await pgQuery('SELECT t.* FROM '+qualified+' AS t'+where+order.sql+paging,valuesWithPage);
      const rows = result.rows.slice(0,limit);
      return {...asTable({...result,rows,rowCount:rows.length}),pagination:{
        offset,limit,hasNext:result.rows.length > limit && offset+limit <= 1000000,stable:order.stable
      }};
    }
    // Use PostgreSQL's exact text output rather than JS numbers/Dates for keys
    // and editable cells (bigints, microsecond timestamps, JSON, etc.).
    const rowVersions = meta.canUpdate || meta.canDelete;
    const result = await pgQuery('SELECT t.*' + (rowVersions ? ', t.xmin::text, t.ctid::text, t.tableoid::text' : '') +
      ' FROM ONLY ' + qualified + ' AS t' + where + order.sql + paging, valuesWithPage, true);
    const fields = rowVersions ? result.fields.slice(0,-3) : result.fields;
    const pageRows = result.rows.slice(0,limit);
    const rawRows = rowVersions ? pageRows.map(row=>row.slice(0,-3)) : pageRows;
    const table = {...asTable({...result,fields,rows:rawRows,rowCount:rawRows.length}),
      pagination:{offset,limit,hasNext:result.rows.length > limit && offset+limit <= 1000000,stable:order.stable}};
    if (fields.length !== meta.columns.length || !fields.every((f,i) => f.name === meta.columns[i].name)) return table;
    const tableToken = randomBytes(24).toString('base64url');
    tableTokens.set(tableToken,{at:Date.now(),schema,name,meta});
    const editRows = [], deleteRows = [];
    const tokens = pageRows.map((row,index) => {
      editRows[index] = deleteRows[index] = false;
      if (!rowVersions) return '';
      const [xmin,ctid,oid] = row.slice(-3);
      const keys = meta.keys.map(c => row[c.index]);
      if (oid !== meta.oid || !/^\d+$/.test(xmin) || !/^\(\d+,\d+\)$/.test(ctid) ||
        keys.some(k => k == null || Buffer.byteLength(k) > 4096)) return '';
      const canEdit = meta.canUpdate && !meta.columns.some(c => c.editable && row[c.index]?.length > 4096);
      if (!canEdit && !meta.canDelete) return '';
      editRows[index] = canEdit;
      deleteRows[index] = meta.canDelete;
      const token = randomBytes(24).toString('base64url');
      rowTokens.set(token,{at:Date.now(),schema,name,meta,keys,xmin,ctid,canEdit});
      return token;
    });
    expireTokens();
    return {...table, tableToken, canInsert:meta.canInsert, canInsertDefault:meta.canInsertDefault,
      editableColumns:meta.columns.map(c=>c.editable), insertColumns:meta.columns.map(c=>c.insertable),
      primaryKeyColumns:meta.columns.map(c=>Boolean(c.key)),
      ...(rowVersions ? {rowTokens:tokens} : {}), editRows, deleteRows};
  }
  async function saveChanges(request, dryRun=false) {
    const legacy = Array.isArray(request);
    if (!legacy && (!request || typeof request !== 'object')) throw new Error('Batch perubahan tidak valid.');
    const {tableToken,changes=[],inserts=[],deletes=[]} = legacy ? {changes:request} : request;
    if (!Array.isArray(changes) || !Array.isArray(inserts) || !Array.isArray(deletes) ||
        !(changes.length + inserts.length + deletes.length) || changes.length > 1000 || inserts.length+deletes.length > 100)
      throw new Error('Kirim maksimal 100 baris dan 1.000 nilai per penyimpanan.');
    expireTokens();
    const updates = new Map(), removals = new Map(), additions = [], seenRows = new Set();
    let target = tableTokens.get(tableToken);
    if ((tableToken !== undefined || inserts.length || deletes.length) && !target)
      throw new Error('Token tabel kedaluwarsa atau tidak dikenal. Muat ulang tabel sebelum menyimpan.');
    let valueCount = changes.length;

    function readRow(token) {
      const row = rowTokens.get(token);
      if (!row) throw new Error('Token baris kedaluwarsa atau tidak dikenal. Muat ulang tabel sebelum menyunting.');
      if (!target) target = row;
      if (row.schema !== target.schema || row.name !== target.name || row.meta.signature !== target.meta.signature)
        throw new Error('Simpan perubahan satu tabel dan satu struktur pada satu waktu.');
      return row;
    }
    function column(meta, selector) {
      return Number.isInteger(selector) ? meta.columns[selector] : meta.columns.find(c=>c.name === selector);
    }
    function checkedValue(column, value) {
      if ((value === null && column.notNull) || (value !== null &&
          (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value) > 65536)))
        throw new Error('Nilai sel tidak valid untuk kolom ini.');
      return value;
    }
    function uniqueRow(row) {
      const version = row.meta.oid + ':' + row.ctid + ':' + row.xmin;
      if (seenRows.has(version)) throw new Error('Satu baris tidak dapat disunting atau dihapus lebih dari sekali dalam batch.');
      seenRows.add(version);
    }
    for (const change of changes) {
      const token = change?.rowToken;
      const row = readRow(token);
      const col = column(row.meta,change.column);
      if (!col?.editable || !row.canEdit) throw new Error('Kolom ini tidak dapat disunting.');
      let entry = updates.get(token);
      if (!entry) { uniqueRow(row); entry = {row, changes:new Map()}; updates.set(token,entry); }
      if (entry.changes.has(col.name)) throw new Error('Satu sel muncul lebih dari sekali.');
      entry.changes.set(col.name,checkedValue(col,change.value));
    }
    for (const token of deletes) {
      const row = readRow(token);
      if (!row.meta.canDelete) throw new Error('Baris ini tidak dapat dihapus.');
      uniqueRow(row);
      removals.set(token,row);
    }
    for (const record of inserts) {
      if (!target.meta.canInsert) throw new Error('Tabel ini tidak dapat ditambah baris.');
      if (!Array.isArray(record?.values)) throw new Error('Kirim daftar nilai untuk setiap baris baru.');
      if (!record.values.length && !target.meta.canInsertDefault)
        throw new Error('Akun ini tidak memiliki izin menambah baris DEFAULT VALUES.');
      valueCount += record.values.length;
      if (valueCount > 1000) throw new Error('Simpan maksimal 1.000 nilai dalam satu permintaan.');
      const row = new Map();
      for (const cell of record.values) {
        const col = column(target.meta,cell?.column);
        if (!col?.insertable) throw new Error('Kolom ini tidak dapat diisi saat menambah baris.');
        if (row.has(col.name)) throw new Error('Satu kolom baris baru muncul lebih dari sekali.');
        row.set(col.name,checkedValue(col,cell.value));
      }
      additions.push(row);
    }
    if (updates.size + removals.size + additions.length > 100)
      throw new Error('Simpan maksimal 100 baris dalam satu permintaan.');

    const qualified = tableIdentifier(target.schema) + '.' + tableIdentifier(target.name);
    function rowMatch(row,live,values) {
      const where = live.keys.map((key,i) => {
        values.push(row.keys[i]);
        return 't.' + identifier(key.name) + ' = $' + values.length;
      });
      values.push(row.xmin,row.ctid,live.oid);
      where.push('t.xmin::text = $' + (values.length-2),
        't.ctid = $' + (values.length-1) + '::pg_catalog.tid', 't.tableoid = $' + values.length + '::pg_catalog.oid');
      return where.join(' AND ');
    }
    function consumeTokens() {
      if (tableToken !== undefined) tableTokens.delete(tableToken);
      for (const token of updates.keys()) rowTokens.delete(token);
      for (const token of removals.keys()) rowTokens.delete(token);
    }
    let commitStarted = false;
    try {
      await pg.query(dryRun ? 'BEGIN READ ONLY' : 'BEGIN READ WRITE');
      await pg.query('SET LOCAL search_path TO pg_catalog');
      // Hold the table identity across metadata validation and writes. An
      // implicit ACCESS SHARE lock also works with column-granular grants.
      await pg.query('SELECT 1 FROM ONLY ' + qualified + ' LIMIT 0');
      const live = await getMetadata(target.schema,target.name);
      if (!live || live.signature !== target.meta.signature) throw new Error('Struktur atau izin tabel berubah. Muat ulang tabel.');
      const summary = {updated:updates.size,inserted:additions.length,deleted:removals.size};
      const statements = [];
      for (const row of removals.values()) {
        const values = [];
        const match = rowMatch(row,live,values);
        statements.push({kind:'delete',sql:'DELETE FROM ONLY ' + qualified + ' AS t WHERE ' + match,values});
      }
      for (const {row,changes:cells} of updates.values()) {
        const values = [...cells.values()];
        const set = [...cells.keys()].map((name,i) => identifier(name) + ' = $' + (i+1)).join(', ');
        const match = rowMatch(row,live,values);
        statements.push({kind:'update',sql:'UPDATE ONLY ' + qualified + ' AS t SET ' + set + ' WHERE ' + match,values});
      }
      for (const cells of additions) {
        const values = [...cells.values()];
        const expression = cells.size ?
          ' (' + [...cells.keys()].map(identifier).join(', ') + ') VALUES (' + values.map((_,i)=>'$'+(i+1)).join(', ') + ')' :
          ' DEFAULT VALUES';
        statements.push({kind:'insert',sql:'INSERT INTO ' + qualified + expression,values});
      }
      if (dryRun) {
        await rollback();
        return {statements:statements.map(({sql,values})=>({sql,values})),summary};
      }
      const deadline = Date.now() + 20000;
      const checkTime = () => {
        if (Date.now() > deadline) throw new Error('Penyimpanan terlalu lama. Tidak ada perubahan yang diterapkan.');
      };
      const conflict = () => new Error('Baris berubah, tidak bisa disunting, atau sudah dihapus. Tidak ada perubahan yang disimpan. Muat ulang tabel.');
      for (const {kind,sql,values} of statements) {
        checkTime();
        const result = await pgQuery(sql,values);
        if (result.rowCount !== 1) {
          if (kind === 'insert') throw new Error('Satu baris baru tidak tersimpan. Semua perubahan dibatalkan.');
          throw conflict();
        }
      }
      commitStarted = true;
      const result = await pg.query('COMMIT');
      if (result.command !== 'COMMIT') throw new Error('Transaksi tidak dikonfirmasi tersimpan.');
      consumeTokens();
      return legacy ? {updated:updates.size} : summary;
    } catch (err) {
      try { await rollback(); } catch { /* preserve the original error */ }
      if (commitStarted && (!err.code || /^08|^57P0/.test(err.code))) {
        consumeTokens();
        throw Object.assign(new Error('Hasil penyimpanan belum dapat dipastikan. Muat ulang untuk memeriksa sebelum mencoba lagi.'),
          {nusaCode:'SAVE_RESULT_UNKNOWN'});
      }
      throw err;
    }
  }
  async function databases() {
    if (pg) {
      const result = await pgQuery("SELECT datname::text FROM pg_catalog.pg_database WHERE datallowconn AND NOT datistemplate AND pg_catalog.has_database_privilege(oid, 'CONNECT') ORDER BY datname LIMIT 2000");
      return result.rows.map(([name]) => name);
    }
    // Managed services and ACLs may decline CONFIG or INFO. Return at least
    // the current database, and permit entry of another numeric index.
    try {
      const number = Number((await redis.configGet('databases')).databases);
      if (Number.isInteger(number) && number > 0 && number <= 2000)
        return Array.from({length:number}, (_,i) => String(i));
    } catch {}
    const names = new Set([dbName]);
    try { for (const match of (await redis.info('keyspace')).matchAll(/^db(\d+):/gm)) names.add(match[1]); }
    catch {}
    return [...names].sort((a,b) => Number(a) - Number(b));
  }
  async function functionList(pattern) {
    const term = boundedString(pattern,1024,'Pencarian fungsi');
    const result = await pgQuery(`
      SELECT n.nspname::text, p.proname::text,
             pg_catalog.left(pg_catalog.pg_get_function_identity_arguments(p.oid),8192),p.oid::text
      ${FUNCTION_CATALOG}
        AND pg_catalog.strpos(pg_catalog.lower(n.nspname || '.' || p.proname),pg_catalog.lower($1)) > 0
      ORDER BY n.nspname,p.proname,p.oid LIMIT 500
    `,[term]);
    return {items:result.rows.map(([schema,name,signature,oid])=>({schema,name,signature,oid}))};
  }
  async function functionDefinition(oid) {
    if (Number.isInteger(oid)) oid = String(oid);
    if (typeof oid !== 'string' || !/^[0-9]{1,10}$/.test(oid) || Number(oid)<1 || Number(oid)>4294967295)
      throw new Error('ID fungsi tidak valid.');
    const result = await pgQuery(`
      SELECT schema_name,function_name,signature,
             pg_catalog.left(definition,65536),pg_catalog.length(definition)>65536,result_type
      FROM (
        SELECT n.nspname::text AS schema_name,p.proname::text AS function_name,
               pg_catalog.left(pg_catalog.pg_get_function_identity_arguments(p.oid),8192) AS signature,
               pg_catalog.pg_get_functiondef(p.oid) AS definition,
               pg_catalog.left(pg_catalog.pg_get_function_result(p.oid),8192) AS result_type
        ${FUNCTION_CATALOG}
          AND p.oid=$1::pg_catalog.oid OFFSET 0
      ) AS catalog_row
    `,[oid]);
    if (!result.rows.length) throw new Error('Fungsi tidak ditemukan atau tidak dapat diakses.');
    const [schema,name,signature,definition,truncated,resultType] = result.rows[0];
    return {schema,name,signature,definition,truncated,resultType};
  }
  async function readQuery(sql) {
    validateReadStatement(sql);
    await pg.query('BEGIN READ ONLY');
    try {
      const result = await new Promise((resolve,reject) => {
        const query = new PreviewQuery({text:sql,rowMode:'array',queryMode:'extended'});
        pg.query(query,(err,data)=>err ? reject(err) : resolve(data));
      });
      return asTable(result);
    } finally { await rollback(); }
  }
  async function queryBatch(statements,{signal}={}) {
    if (!Array.isArray(statements) || !statements.length || statements.length > 20)
      throw new Error('Jalankan 1–20 pernyataan baca-saja dalam batch.');
    let size = 0;
    for (const stmt of statements) { validateReadStatement(stmt); size += Buffer.byteLength(stmt); }
    if (size > 200000) throw new Error('Total SQL dalam batch maksimal 200.000 byte.');
    const results = [];
    let worker, stopCode, finished = false, resolveStop, remaining = 8*1024*1024;
    const stopped = new Promise(resolve => { resolveStop = resolve; });
    const failure = (index,code,err) => ({
      results,completed:results.length,failure:{index,code,error:
        err?.message?.slice(0,2500) || (code === 'QUERY_CANCELLED' ? 'Kueri dibatalkan.' :
          code === 'QUERY_BATCH_TIMEOUT' ? 'Batch kueri melewati batas waktu.' : 'Kueri gagal.')}
    });
    const stop = code => {
      if (stopCode || finished) return;
      stopCode = code;
      resolveStop(null);
      void worker?.close().catch(()=>{});
    };
    const onAbort = () => stop('QUERY_CANCELLED');
    signal?.addEventListener('abort',onAbort,{once:true});
    const timer = setTimeout(()=>stop('QUERY_BATCH_TIMEOUT'),35000);
    try {
      if (signal?.aborted) return failure(0,'QUERY_CANCELLED');
      const connecting = connect(config,identityPath,{jobMode:true}).then(async db => {
        if (finished || stopCode) { await db.close(); return null; }
        return db;
      });
      try { worker = await Promise.race([connecting,stopped]); }
      catch (err) {
        const d = connectionDiagnostic(err);
        return failure(0,d.code,new Error(CONNECTION_ERRORS[d.code]));
      }
      if (!worker || stopCode) return failure(0,stopCode || 'QUERY_CANCELLED');
      for (let i=0;i<statements.length;i++) {
        if (stopCode) return failure(i,stopCode);
        try {
          const table = await worker.query(statements[i]);
          if (stopCode) return failure(i,stopCode);
          const budget = resultBudget(table.columns,remaining);
          for (const row of table.rows) budget.push(row,500);
          if (budget.truncated) {
            table.rows = budget.rows;
            table.truncated = true;
            table.detail = 'Hasil dipotong pada batas ukuran batch.';
          }
          const size = Buffer.byteLength(JSON.stringify(table))+1;
          if (size > remaining) return failure(i,'QUERY_RESULT_LIMIT',new Error('Hasil batch mencapai batas 8 MiB.'));
          results.push(table);
          remaining -= size;
        } catch (err) {
          return stopCode ? failure(i,stopCode) : failure(i,'QUERY_FAILED',err);
        }
      }
      return {results,completed:results.length};
    } finally {
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',onAbort);
      await worker?.close().catch(()=>{});
    }
  }
  async function exportTable(schema,name,filter) {
    const qualified = tableIdentifier(schema)+'.'+tableIdentifier(name);
    await pg.query('BEGIN READ ONLY');
    try {
      await pg.query('SET LOCAL search_path TO pg_catalog');
      const order = await orderFor(schema,name,await getMetadata(schema,name));
      const {where,values} = filter == null ? {where:'',values:[]} :
        compilePreviewFilter(filter,await projectedTypes(qualified));
      const text = 'SELECT t.* FROM '+qualified+' AS t'+where+order.sql+' LIMIT 5001';
      let budget;
      const result = await new Promise((resolve,reject)=>{
        const query = new ExportQuery({text,values,rowMode:'array',queryMode:'extended',
          types:{getTypeParser:()=>value=>value}});
        query.on('row',(row,out)=>{
          budget ??= resultBudget(out.fields.map(f=>f.name),8*1024*1024);
          budget.push(row,5000);
        });
        pg.query(query,(err,data)=>err ? reject(err) : resolve(data));
      });
      return {columns:result.fields.map(f=>f.name),rows:budget?.rows ?? [],truncated:budget?.truncated ?? false};
    } finally { await rollback(); }
  }
  return {
    close, databases, database:dbName, kind:config.kind,
    tableStructure: ({schema,name})=>requirePG(()=>tableStructure(schema,name)),
    previewStructure: ({structureToken,operations})=>requirePG(()=>previewStructure(structureToken,operations)),
    saveStructure: ({structureToken,operations,confirmDrop})=>requirePG(()=>saveStructure(structureToken,operations,confirmDrop)),
    tableSchemas: ()=>requirePG(()=>tableSchemas()),
    previewCreateTable: ({schema,name,columns})=>requirePG(()=>previewCreateTable(schema,name,columns)),
    createTable: ({schema,name,columns})=>requirePG(()=>createTable(schema,name,columns)),
    functions: ({pattern}={}) => requirePG(() => functionList(pattern)),
    functionDefinition: oid => requirePG(() => functionDefinition(oid)),
    list: async ({pattern, cursor} = {}) => {
      if (pg) {
        const r = await pgQuery("SELECT table_schema, table_name, table_type FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema') AND position(lower($1) in lower(table_schema || '.' || table_name)) > 0 ORDER BY table_schema, table_name LIMIT 500", [pattern || '']);
        return { items:r.rows.map(([schema,name,type]) => ({schema,name,type})), cursor: '0' };
      }
      const next = await redis.scan(String(cursor || '0'), { MATCH: pattern || '*', COUNT: 150 });
      return {items: next.keys.map(name => ({name})), cursor: String(next.cursor)};
    },
    preview: async ({schema, name, filter, page}) => {
      if (pg) return pgPreview(schema,name,filter,page);
      if (filter != null || page != null) throw new Error('Filter dan pagination tabel hanya tersedia untuk PostgreSQL.');
      const [type, ttl] = await Promise.all([redis.type(name), redis.ttl(name)]);
      if (type === 'none') throw new Error('Key tidak ditemukan atau sudah kedaluwarsa.');
      let value = 'Pratinjau nilai belum tersedia untuk tipe ini.';
      if (type === 'string') {
        const length = await redis.strLen(name);
        value = await redis.getRange(name, 0, 4095);
        if (length > 4096) value += ' … (dipotong)';
      }
      return {columns:['Key','Tipe','TTL','Nilai'],rows:[[name,type,ttl === -1 ? 'Tanpa kedaluwarsa' : ttl === -2 ? 'Kedaluwarsa' : ttl + ' detik',value]],detail:'Pratinjau Redis'};
    },
    save: changes => requirePG(() => saveChanges(changes)),
    previewChanges: changes => requirePG(() => saveChanges(changes,true)),
    query: sql => requirePG(()=>readQuery(sql)),
    queryBatch: (statements,options) => requirePG(()=>queryBatch(statements,options)),
    exportTable: ({schema,name,filter}) => requirePG(()=>exportTable(schema,name,filter))
  };
}
module.exports = { connect, validateConfig, fingerprintMatches, identifier, host, port, asTable,
  connectionDiagnostic, CONNECTION_ERRORS, compilePreviewFilter };
